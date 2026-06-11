import { RoomState, User, TransformState, MoleculeData } from './types.js';
import { v4 as uuidv4 } from 'uuid';

const ROOM_TTL = 2 * 60 * 60 * 1000;

export class RoomManager {
  private rooms: Map<string, RoomState> = new Map();

  createRoom(name?: string): string {
    const roomId = uuidv4().slice(0, 8);
    const now = Date.now();
    this.rooms.set(roomId, {
      id: roomId,
      name: name || `房间 ${roomId}`,
      users: new Map(),
      sessionIndex: new Map(),
      molecule: null,
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: 1,
      },
      highlightedAtoms: [],
      createdAt: now,
      lastActivity: now,
    });
    return roomId;
  }

  getRoom(roomId: string): RoomState | undefined {
    return this.rooms.get(roomId);
  }

  hasRoom(roomId: string): boolean {
    return this.rooms.has(roomId);
  }

  addUser(roomId: string, socketId: string, userName: string, sessionId?: string): { user: User; replacedOld: boolean; oldSocketId?: string } | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;

    let replacedOld = false;
    let oldSocketId: string | undefined;

    if (sessionId) {
      const existingSocketId = room.sessionIndex.get(sessionId);
      if (existingSocketId && existingSocketId !== socketId) {
        const oldUser = room.users.get(existingSocketId);
        if (oldUser) {
          room.users.delete(existingSocketId);
          if (oldUser.isHost) oldUser.isHost = false;
          replacedOld = true;
          oldSocketId = existingSocketId;
        }
      }
      room.sessionIndex.set(sessionId, socketId);
    }

    const wasEmpty = room.users.size === 0;
    const colors = ['#ff6b6b', '#4ecdc4', '#45b7d1', '#f9ca24', '#6c5ce7', '#a29bfe', '#fd79a8', '#00b894'];

    let color: string;
    if (replacedOld && oldSocketId) {
      const prev = room.users.get(oldSocketId);
      color = prev?.color || colors[room.users.size % colors.length];
    } else {
      color = colors[room.users.size % colors.length];
    }

    const isHost = wasEmpty;
    const user: User = {
      id: socketId,
      sessionId: sessionId || '',
      name: userName,
      color,
      roomId,
      isHost,
    };

    room.users.set(socketId, user);

    if (!isHost && replacedOld && oldSocketId && room.users.size === 1) {
      user.isHost = true;
    }

    room.lastActivity = Date.now();
    return { user, replacedOld, oldSocketId };
  }

  removeUser(roomId: string, userId: string): User | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;

    const user = room.users.get(userId);
    if (!user) return null;

    room.users.delete(userId);
    if (user.sessionId) {
      room.sessionIndex.delete(user.sessionId);
    }
    room.lastActivity = Date.now();

    if (user.isHost && room.users.size > 0) {
      const firstUser = room.users.values().next().value as User;
      firstUser.isHost = true;
    }

    return user;
  }

  getUsers(roomId: string): User[] {
    const room = this.rooms.get(roomId);
    return room ? Array.from(room.users.values()) : [];
  }

  updateTransform(roomId: string, transform: TransformState): void {
    const room = this.rooms.get(roomId);
    if (room) {
      room.transform = transform;
      room.lastActivity = Date.now();
    }
  }

  setHighlightedAtoms(roomId: string, atomIds: number[]): void {
    const room = this.rooms.get(roomId);
    if (room) {
      room.highlightedAtoms = atomIds;
      room.lastActivity = Date.now();
    }
  }

  setMolecule(roomId: string, molecule: MoleculeData): void {
    const room = this.rooms.get(roomId);
    if (room) {
      room.molecule = molecule;
      room.lastActivity = Date.now();
    }
  }

  cleanup(): number {
    const now = Date.now();
    let removed = 0;
    for (const [roomId, room] of this.rooms) {
      if (room.users.size === 0 && now - room.lastActivity > ROOM_TTL) {
        this.rooms.delete(roomId);
        removed++;
      }
    }
    return removed;
  }
}

export const roomManager = new RoomManager();

setInterval(() => {
  const removed = roomManager.cleanup();
  if (removed > 0) {
    console.log(`[RoomManager] 清理了 ${removed} 个过期房间`);
  }
}, 5 * 60 * 1000);
