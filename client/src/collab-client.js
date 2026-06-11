import { io } from 'socket.io-client';
// #region debug-point dbg-setup
const DBG_SERVER = 'http://localhost:9229';
const dbgClientId = Math.random().toString(36).slice(2, 10);
const dbgReport = (event, data = {}) => {
    try {
        const body = JSON.stringify({ source: 'client', clientId: dbgClientId, event, ...data });
        navigator.sendBeacon?.(`${DBG_SERVER}/log`, body) ||
            fetch(`${DBG_SERVER}/log`, { method: 'POST', body, headers: { 'Content-Type': 'application/json' }, keepalive: true });
    }
    catch { /* 静默忽略 */ }
};
if (typeof window !== 'undefined') {
    window.__dbgReport = dbgReport;
    window.__dbgClientId = dbgClientId;
}
export class CollabClient {
    socket = null;
    roomId = '';
    userId = '';
    isHost = false;
    callbacks = {};
    latencySamples = [];
    pingInterval = null;
    sessionId = '';
    lastUserName = '';
    reconnectLock = false;
    // #region debug-point dbg-counters
    _dbgListenersSetupCount = 0;
    _dbgTransformRxCounter = 0;
    _dbgRoomStateRxCounter = 0;
    _dbgMoleculeRxCounter = 0;
    // #endregion
    getOrCreateSessionId() {
        try {
            let sid = localStorage.getItem('mol_session_id');
            if (!sid || sid.length < 8) {
                sid = 's_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
                localStorage.setItem('mol_session_id', sid);
            }
            return sid;
        }
        catch {
            return 's_' + Math.random().toString(36).slice(2, 14);
        }
    }
    connect(callbacks = {}) {
        return new Promise((resolve, reject) => {
            this.callbacks = callbacks;
            this.sessionId = this.getOrCreateSessionId();
            // #region debug-point dbg-connect
            dbgReport('connect:start', { time: Date.now(), sessionId: this.sessionId });
            // #endregion
            this.socket = io({
                transports: ['websocket', 'polling'],
                reconnection: true,
                reconnectionDelay: 1000,
                reconnectionDelayMax: 5000,
            });
            this.socket.on('connect', () => {
                this.userId = this.socket.id || '';
                // #region debug-point dbg-connect-success
                dbgReport('connect:success', {
                    socketId: this.userId, time: Date.now(),
                    prevUserId: this.__prevUid || '',
                    sessionId: this.sessionId,
                    isReconnect: !!this.__prevUid,
                    hadRoomBefore: !!this.roomId,
                });
                this.__prevUid = this.userId;
                // #endregion
                this.setupListeners();
                this.startLatencyMonitor();
                if (this.roomId && this.lastUserName && !this.reconnectLock) {
                    this.reconnectLock = true;
                    dbgReport('auto_rejoin:start', { roomId: this.roomId, userName: this.lastUserName });
                    this.joinRoom(this.roomId, this.lastUserName)
                        .then(r => dbgReport('auto_rejoin:result', { ...r }))
                        .catch(e => dbgReport('auto_rejoin:fail', { error: String(e) }))
                        .finally(() => { this.reconnectLock = false; });
                }
                resolve();
            });
            this.socket.on('connect_error', (err) => {
                // #region debug-point dbg-connect-error
                dbgReport('connect:error', { error: String(err) });
                // #endregion
                reject(err);
            });
            // #region debug-point dbg-reconnect
            this.socket.on('reconnect', (attempt) => {
                dbgReport('socket:reconnect_event', { attempt, socketId: this.socket?.id, hadRoomId: !!this.roomId, lastRoomId: this.roomId, sessionId: this.sessionId });
            });
            this.socket.on('reconnect_attempt', (n) => {
                dbgReport('socket:reconnect_attempt', { attempt: n });
            });
            // #endregion
        });
    }
    setupListeners() {
        if (!this.socket)
            return;
        // #region debug-point dbg-setup-listeners
        this._dbgListenersSetupCount++;
        dbgReport('setupListeners:called', { count: this._dbgListenersSetupCount, socketId: this.socket.id });
        // #endregion
        const eventsToClear = ['user:joined', 'user:left', 'room:state', 'transform:update', 'atoms:highlight', 'molecule:update', 'error', 'ping:response'];
        for (const ev of eventsToClear) {
            this.socket.off(ev);
        }
        this.socket.on('user:joined', (user) => {
            this.callbacks.onUserJoined?.(user);
        });
        this.socket.on('user:left', (userId) => {
            this.callbacks.onUserLeft?.(userId);
        });
        this.socket.on('room:state', (state) => {
            // #region debug-point dbg-roomstate
            this._dbgRoomStateRxCounter++;
            const molPresent = !!state.molecule;
            const molAtoms = state.molecule?.atoms?.length ?? 0;
            const payloadBytes = new TextEncoder().encode(JSON.stringify(state)).length;
            const usersIds = state.users.map(u => u.id).join(',');
            const meta = state.moleculeMeta;
            dbgReport('room:state:rx', {
                count: this._dbgRoomStateRxCounter,
                hasMolecule: molPresent,
                hasMoleculeMeta: !!meta,
                metaName: meta?.name,
                metaAtoms: meta?.atomCount,
                moleculeAtoms: molAtoms,
                payloadBytes,
                userCount: state.users.length,
                userIds: usersIds,
                selfId: state.selfId,
            });
            // #endregion
            if (state.selfId) {
                this.userId = state.selfId;
            }
            if (meta && !state.molecule && meta.atomCount > 0) {
                dbgReport('molecule:auto_request', { metaName: meta.name, metaAtoms: meta.atomCount });
                setTimeout(() => this.requestMolecule(), 50);
            }
            this.callbacks.onRoomState?.(state);
        });
        this.socket.on('transform:update', (transform, userId) => {
            // #region debug-point dbg-transform-rx
            this._dbgTransformRxCounter++;
            const nanCheck = [
                transform?.position?.x, transform?.position?.y, transform?.position?.z,
                transform?.rotation?.x, transform?.rotation?.y, transform?.rotation?.z, transform?.scale,
            ];
            const hasNaN = nanCheck.some(n => typeof n !== 'number' || !isFinite(n));
            dbgReport('transform:rx', {
                count: this._dbgTransformRxCounter,
                fromUserId: userId,
                isSelf: userId === this.userId,
                hasNaN,
                payload: hasNaN ? JSON.stringify(transform) : undefined,
            });
            if (hasNaN) {
                dbgReport('transform:nan_detected', { payload: JSON.stringify(transform), from: userId });
                return;
            }
            // #endregion
            if (userId !== this.userId) {
                this.callbacks.onTransformUpdate?.(transform, userId);
            }
        });
        this.socket.on('atoms:highlight', (atomIds, userId) => {
            if (userId !== this.userId) {
                this.callbacks.onAtomsHighlight?.(atomIds, userId);
            }
        });
        this.socket.on('molecule:update', (molecule) => {
            // #region debug-point dbg-molecule-rx
            this._dbgMoleculeRxCounter++;
            dbgReport('molecule:update:rx', {
                count: this._dbgMoleculeRxCounter,
                name: molecule.name,
                atoms: molecule.atoms?.length ?? 0,
                bonds: molecule.bonds?.length ?? 0,
                payloadBytes: new TextEncoder().encode(JSON.stringify(molecule)).length,
            });
            // #endregion
            this.callbacks.onMoleculeUpdate?.(molecule);
        });
        this.socket.on('error', (msg) => {
            this.callbacks.onError?.(msg);
        });
        this.socket.on('ping:response', (timestamp) => {
            const latency = Date.now() - timestamp;
            this.latencySamples.push(latency);
            if (this.latencySamples.length > 10)
                this.latencySamples.shift();
            const avgLatency = this.latencySamples.reduce((a, b) => a + b, 0) / this.latencySamples.length;
            this.callbacks.onLatencyUpdate?.(avgLatency);
        });
    }
    startLatencyMonitor() {
        this.pingInterval = window.setInterval(() => {
            this.socket?.emit('ping:request', Date.now());
        }, 2000);
    }
    joinRoom(roomId, userName) {
        return new Promise((resolve, reject) => {
            if (!this.socket) {
                reject(new Error('未连接'));
                return;
            }
            const finalUserName = userName || '匿名用户';
            const finalRoomId = roomId || '';
            this.lastUserName = finalUserName;
            // #region debug-point dbg-join-start
            dbgReport('room:join:start', {
                requestedRoomId: finalRoomId || '(auto-create)',
                userName: finalUserName,
                socketId: this.socket.id,
                sessionId: this.sessionId,
            });
            // #endregion
            this.socket.emit('room:join', { roomId: finalRoomId, userName: finalUserName, sessionId: this.sessionId }, (response) => {
                if (response.success) {
                    this.roomId = response.roomId;
                    this.isHost = response.isHost;
                    if (response.selfId) {
                        this.userId = response.selfId;
                    }
                }
                // #region debug-point dbg-join-response
                dbgReport('room:join:response', {
                    ...response,
                    socketId: this.socket.id,
                    sessionId: this.sessionId,
                });
                // #endregion
                resolve(response);
            });
        });
    }
    leaveRoom() {
        this.socket?.emit('room:leave');
        this.roomId = '';
        this.isHost = false;
    }
    sendTransform(transform) {
        // #region debug-point dbg-send-transform
        const nanCheck = [
            transform?.position?.x, transform?.position?.y, transform?.position?.z,
            transform?.rotation?.x, transform?.rotation?.y, transform?.rotation?.z, transform?.scale,
        ];
        const hasNaN = nanCheck.some(n => typeof n !== 'number' || !isFinite(n));
        const rotZero = Math.abs(transform.rotation.x) < 0.0001 && Math.abs(transform.rotation.y) < 0.0001 && Math.abs(transform.rotation.z) < 0.0001;
        const posZero = Math.abs(transform.position.x) < 0.0001 && Math.abs(transform.position.y) < 0.0001 && Math.abs(transform.position.z) < 0.0001;
        if (hasNaN || rotZero || posZero || Math.random() < 0.05) {
            dbgReport('transform:tx', {
                toRoomId: this.roomId,
                socketId: this.userId,
                hasNaN,
                rotZero,
                posZero,
                scaleOne: Math.abs(transform.scale - 1) < 0.0001,
                payload: hasNaN ? JSON.stringify(transform) : undefined,
            });
        }
        if (hasNaN) {
            dbgReport('transform:dropped_local_nan', { payload: JSON.stringify(transform) });
            return;
        }
        // #endregion
        this.socket?.emit('transform:update', transform);
    }
    sendHighlight(atomIds) {
        this.socket?.emit('atoms:highlight', atomIds);
    }
    requestMolecule() {
        this.socket?.emit('molecule:request');
    }
    async uploadPDB(file) {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('roomId', this.roomId);
        const response = await fetch('/api/upload', {
            method: 'POST',
            body: formData,
        });
        if (!response.ok) {
            const err = await response.json().catch(() => ({ error: '上传失败' }));
            throw new Error(err.error || `HTTP ${response.status}`);
        }
        return response.json();
    }
    async loadSample(name) {
        const res = await fetch(`/api/sample/${name}`);
        if (!res.ok)
            throw new Error('示例分子不存在');
        const text = await res.text();
        const blob = new Blob([text], { type: 'chemical/x-pdb' });
        const file = new File([blob], `${name}.pdb`, { type: 'chemical/x-pdb' });
        await this.uploadPDB(file);
    }
    getRoomId() { return this.roomId; }
    getUserId() { return this.userId; }
    getIsHost() { return this.isHost; }
    isConnected() { return !!this.socket?.connected; }
    disconnect() {
        if (this.pingInterval)
            clearInterval(this.pingInterval);
        this.socket?.disconnect();
        this.socket = null;
    }
}
//# sourceMappingURL=collab-client.js.map