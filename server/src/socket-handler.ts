import { Server } from 'socket.io';
import { Server as HTTPServer } from 'http';
import http from 'http';
import { roomManager } from './room-manager.js';
import { ClientToServerEvents, ServerToClientEvents, TransformState } from './types.js';
import { validatePDB, parsePDB, centerMolecule } from './pdb-parser.js';

const BROADCAST_THROTTLE = 16;

// #region debug-point dbg-server-setup
const DBG_HOST = 'localhost';
const DBG_PORT = 9229;
const DBG_PATH = '/log';
let dbgAttempts = 0;
let dbgAvailable = true;
const dbgReport = (event: string, data: Record<string, any> = {}) => {
  if (!dbgAvailable) return;
  try {
    const body = JSON.stringify({ source: 'server', event, serverTs: Date.now(), ...data });
    const req = http.request({
      host: DBG_HOST, port: DBG_PORT, path: DBG_PATH, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      timeout: 200,
    });
    req.on('error', () => { dbgAttempts++; if (dbgAttempts > 10) dbgAvailable = false; });
    req.on('timeout', () => req.destroy());
    req.write(body);
    req.end();
  } catch {
    dbgAttempts++; if (dbgAttempts > 10) dbgAvailable = false;
  }
};
const roomLastTransformWrite = new Map<string, { ts: number; socketId: string; transform: TransformState }>();
// #endregion

interface LastBroadcast {
  transform: number;
  highlight: number;
}

const userLastBroadcast = new Map<string, LastBroadcast>();

export function setupSocketIO(httpServer: HTTPServer): Server {
  const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST'],
      credentials: true,
    },
    transports: ['websocket', 'polling'],
    pingInterval: 10000,
    pingTimeout: 5000,
  });

  io.on('connection', (socket) => {
    console.log(`[Socket] 新连接: ${socket.id}`);
    userLastBroadcast.set(socket.id, { transform: 0, highlight: 0 });

    // #region debug-point dbg-server-connection
    dbgReport('socket:connection', { socketId: socket.id, handshakeTime: Date.now() });
    socket.on('disconnecting', () => {
      const rooms = Array.from(socket.rooms).filter(r => r !== socket.id);
      const roomInfo: Record<string, any> = {};
      for (const r of rooms) {
        const room = roomManager.getRoom(r);
        if (room) {
          roomInfo[r] = {
            userCountBefore: room.users.size,
            users: Array.from(room.users.values()).map(u => ({ id: u.id, name: u.name, isHost: u.isHost, sid: u.sessionId })),
          };
        }
      }
      dbgReport('socket:disconnecting', { socketId: socket.id, rooms: roomInfo, ts: Date.now() });
    });
    // #endregion

    socket.on('room:join', (data, callback) => {
      try {
        let { roomId, userName, sessionId } = data;
        userName = (userName || '匿名用户').slice(0, 20);
        sessionId = (sessionId || '').slice(0, 64) || undefined;

        if (!roomId || !roomManager.hasRoom(roomId)) {
          roomId = roomManager.createRoom();
        }

        const addResult = roomManager.addUser(roomId, socket.id, userName, sessionId);
        if (!addResult) {
          callback({ success: false, roomId, isHost: false, selfId: socket.id });
          socket.emit('error', '加入房间失败');
          return;
        }
        const { user, replacedOld, oldSocketId } = addResult;

        socket.join(roomId);
        callback({ success: true, roomId, isHost: user.isHost, selfId: socket.id });

        if (replacedOld && oldSocketId && oldSocketId !== socket.id) {
          try {
            const oldSock = io.sockets.sockets.get(oldSocketId);
            if (oldSock) {
              oldSock.leave(roomId);
              oldSock.emit('error', '已在其他位置重新连接');
              dbgReport('room:join:replaced_old_socket', { oldSocketId, newSocketId: socket.id, roomId, userName });
            }
            socket.to(roomId).emit('user:left', oldSocketId);
          } catch (e) {
            console.warn('[Socket] 清理旧连接失败:', e);
          }
        }

        const room = roomManager.getRoom(roomId)!;
        const moleculeMeta = room.molecule
          ? { name: room.molecule.name, atomCount: room.molecule.atoms.length, bondCount: room.molecule.bonds.length }
          : null;

        const statePayload = {
          users: Array.from(room.users.values()).map(u => ({
            id: u.id,
            sessionId: u.sessionId,
            name: u.name,
            color: u.color,
            roomId: u.roomId,
          })),
          transform: room.transform,
          highlightedAtoms: room.highlightedAtoms,
          moleculeMeta,
          selfId: socket.id,
        };

        // #region debug-point dbg-roomstate-tx
        const payloadBytes = Buffer.byteLength(JSON.stringify(statePayload));
        dbgReport('room:state:tx', {
          toSocketId: socket.id,
          roomId,
          userName,
          isHost: user.isHost,
          hasMoleculeMeta: !!moleculeMeta,
          moleculeMeta,
          payloadBytes,
          userCount: statePayload.users.length,
          sessionIds: statePayload.users.map(u => u.sessionId).join('|'),
          replacedOld,
          oldSocketId: oldSocketId || '',
        });
        // #endregion

        socket.emit('room:state', statePayload);

        if (room.molecule) {
          process.nextTick(() => {
            try {
              socket.emit('molecule:update', room.molecule!);
              dbgReport('molecule:update:separate_tx', {
                toSocketId: socket.id, roomId,
                name: room.molecule!.name,
                atoms: room.molecule!.atoms.length,
                bytes: Buffer.byteLength(JSON.stringify(room.molecule!)),
              });
            } catch (e) {
              console.error('[Socket] 独立 molecule:update 发送失败:', e);
            }
          });
        }

        if (!replacedOld) {
          socket.to(roomId).emit('user:joined', user);
        }
        console.log(`[Socket] ${userName}(${socket.id}${sessionId ? ' sid:' + sessionId : ''}) 加入房间 ${roomId}${replacedOld ? ' (替换旧连接)' : ''}`);
      } catch (err) {
        console.error('[Socket] room:join 错误:', err);
        callback({ success: false, roomId: '', isHost: false, selfId: socket.id });
      }
    });

    socket.on('room:leave', () => {
      const rooms = Array.from(socket.rooms);
      for (const roomId of rooms) {
        if (roomId !== socket.id && roomManager.hasRoom(roomId)) {
          roomManager.removeUser(roomId, socket.id);
          socket.to(roomId).emit('user:left', socket.id);
          console.log(`[Socket] ${socket.id} 离开房间 ${roomId}`);
        }
      }
    });

    socket.on('transform:update', (transform: TransformState) => {
      const rooms = Array.from(socket.rooms);
      const now = Date.now();
      const last = userLastBroadcast.get(socket.id)!;

      if (now - last.transform < BROADCAST_THROTTLE) return;

      const nanCheck = [
        transform?.position?.x, transform?.position?.y, transform?.position?.z,
        transform?.rotation?.x, transform?.rotation?.y, transform?.rotation?.z, transform?.scale,
      ];
      const hasNaN = nanCheck.some(n => typeof n !== 'number' || !isFinite(n));
      const badScale = typeof transform?.scale !== 'number' || transform.scale <= 0.001 || transform.scale > 1000;
      if (hasNaN || badScale) {
        dbgReport('transform:dropped_illegal', {
          socketId: socket.id,
          hasNaN,
          badScale,
          scale: transform?.scale,
          payload: JSON.stringify(transform).slice(0, 400),
        });
        return;
      }

      const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
      transform = {
        position: {
          x: clamp(transform.position.x, -500, 500),
          y: clamp(transform.position.y, -500, 500),
          z: clamp(transform.position.z, -500, 500),
        },
        rotation: {
          x: transform.rotation.x,
          y: transform.rotation.y,
          z: transform.rotation.z,
        },
        scale: clamp(transform.scale, 0.01, 100),
      };

      last.transform = now;

      for (const roomId of rooms) {
        if (roomId !== socket.id && roomManager.hasRoom(roomId)) {
          // #region debug-point dbg-transform-race
          const prevWrite = roomLastTransformWrite.get(roomId);
          const deltaMs = prevWrite ? (now - prevWrite.ts) : -1;
          const sameSocket = prevWrite ? prevWrite.socketId === socket.id : true;
          const raceWindowHit = prevWrite && deltaMs >= 0 && deltaMs < 50 && !sameSocket;
          if (raceWindowHit || deltaMs >= 0 && deltaMs < 10 || Math.random() < 0.005) {
            dbgReport('transform:rx', {
              roomId,
              socketId: socket.id,
              deltaMsFromLastWrite: deltaMs,
              sameSocketAsPrevWrite: sameSocket,
              raceWindowHit: !!raceWindowHit,
              rotX: +transform.rotation.x.toFixed(4),
              rotY: +transform.rotation.y.toFixed(4),
              rotZ: +transform.rotation.z.toFixed(4),
            });
          }
          roomLastTransformWrite.set(roomId, { ts: now, socketId: socket.id, transform });
          // #endregion
          roomManager.updateTransform(roomId, transform);
          socket.to(roomId).emit('transform:update', transform, socket.id);
        }
      }
    });

    socket.on('atoms:highlight', (atomIds: number[]) => {
      const rooms = Array.from(socket.rooms);
      const now = Date.now();
      const last = userLastBroadcast.get(socket.id)!;

      if (now - last.highlight < 50) return;
      last.highlight = now;

      for (const roomId of rooms) {
        if (roomId !== socket.id && roomManager.hasRoom(roomId)) {
          roomManager.setHighlightedAtoms(roomId, atomIds);
          socket.to(roomId).emit('atoms:highlight', atomIds, socket.id);
        }
      }
    });

    socket.on('molecule:request', () => {
      const rooms = Array.from(socket.rooms);
      for (const roomId of rooms) {
        if (roomId !== socket.id) {
          const room = roomManager.getRoom(roomId);
          if (room?.molecule) {
            socket.emit('molecule:update', room.molecule);
          }
        }
      }
    });

    socket.on('ping:request', (timestamp: number) => {
      socket.emit('ping:response', timestamp);
    });

    socket.on('disconnect', () => {
      const rooms = Array.from(socket.rooms);
      for (const roomId of rooms) {
        if (roomId !== socket.id && roomManager.hasRoom(roomId)) {
          roomManager.removeUser(roomId, socket.id);
          socket.to(roomId).emit('user:left', socket.id);
        }
      }
      userLastBroadcast.delete(socket.id);
      console.log(`[Socket] 断开连接: ${socket.id}`);
    });
  });

  return io;
}

export function broadcastMoleculeUpdate(io: Server, roomId: string, pdbContent: string, moleculeName: string): boolean {
  const validation = validatePDB(pdbContent);
  if (!validation.valid) {
    return false;
  }

  try {
    let molecule = parsePDB(pdbContent, moleculeName);
    molecule = centerMolecule(molecule);
    roomManager.setMolecule(roomId, molecule);
    roomManager.updateTransform(roomId, {
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: 1,
    });
    roomManager.setHighlightedAtoms(roomId, []);

    io.to(roomId).emit('molecule:update', molecule);
    io.to(roomId).emit('transform:update', {
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: 1,
    }, 'server');
    io.to(roomId).emit('atoms:highlight', [], 'server');

    console.log(`[Socket] 房间 ${roomId} 分子更新: ${molecule.name} (${molecule.atoms.length}原子)`);
    return true;
  } catch (err) {
    console.error('[broadcastMoleculeUpdate] 错误:', err);
    return false;
  }
}
