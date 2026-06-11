const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export class SessionRecorder {
    options;
    session = null;
    startTimestamp = 0;
    molecules = new Map();
    activeMoleculeId = null;
    transformThrottleMap = new Map();
    transformMinIntervalMs = 40;
    isPaused = false;
    constructor(options = {}) {
        this.options = options;
        this.transformMinIntervalMs = options.transformThrottleMs ?? 40;
    }
    isRecording() { return this.session !== null && !this.isPaused; }
    getSession() { return this.session; }
    start(config) {
        const molId = config.initialMolecule ? `mol_${newId()}` : undefined;
        if (config.initialMolecule && molId) {
            this.molecules.set(molId, config.initialMolecule);
            this.activeMoleculeId = molId;
        }
        this.startTimestamp = performance.now();
        this.transformThrottleMap.clear();
        this.isPaused = false;
        this.session = {
            version: 1,
            sessionId: `rec_${newId()}`,
            createdAt: Date.now(),
            durationMs: 0,
            roomId: config.roomId,
            initialState: {
                transform: { ...config.initialTransform },
                highlightedAtoms: [...config.initialHighlights],
                molecule: molId ? {
                    name: config.initialMolecule.name,
                    atomCount: config.initialMolecule.atoms.length,
                    bondCount: config.initialMolecule.bonds.length,
                } : undefined,
            },
            molecules: {},
            entries: [],
            meta: { userCount: 0, transformCount: 0, highlightCount: 0, atomCount: config.initialMolecule?.atoms.length ?? 0 },
        };
        if (molId && config.initialMolecule) {
            this.session.molecules[molId] = config.initialMolecule;
        }
    }
    pause() {
        if (this.session)
            this.isPaused = true;
    }
    resume() {
        if (this.session)
            this.isPaused = false;
    }
    record(type, payload, userId, moleculeRef) {
        if (!this.session || this.isPaused)
            return;
        const entry = {
            id: `e_${this.session.entries.length.toString(36)}_${newId().slice(0, 4)}`,
            t: performance.now() - this.startTimestamp,
            type,
            userId,
            payload,
            moleculeRef,
        };
        this.session.entries.push(entry);
        this.session.durationMs = entry.t;
    }
    recordTransform(transform, userId) {
        if (!this.session || this.isPaused)
            return;
        const last = this.transformThrottleMap.get(userId) ?? 0;
        const elapsed = performance.now() - this.startTimestamp;
        if (elapsed - last < this.transformMinIntervalMs)
            return;
        this.transformThrottleMap.set(userId, elapsed);
        this.session.meta.transformCount++;
        this.record('transform:update', transform, userId);
    }
    recordHighlight(atomIds, userId) {
        if (!this.session || this.isPaused)
            return;
        this.session.meta.highlightCount++;
        this.record('atoms:highlight', [...atomIds], userId);
    }
    recordMolecule(molecule, userId) {
        if (!this.session || this.isPaused)
            return;
        const molId = `mol_${this.session.entries.length}_${newId().slice(0, 6)}`;
        this.molecules.set(molId, molecule);
        this.session.molecules[molId] = molecule;
        this.activeMoleculeId = molId;
        this.session.meta.atomCount = molecule.atoms.length;
        this.record('molecule:update', {
            name: molecule.name,
            atomCount: molecule.atoms.length,
            bondCount: molecule.bonds.length,
        }, userId, molId);
    }
    recordUserJoined(user) {
        if (!this.session || this.isPaused)
            return;
        this.session.meta.userCount = new Set([
            ...this.session.entries.filter(e => e.type === 'user:joined').map(e => e.payload.userId),
            user.id,
        ]).size;
        this.record('user:joined', { userId: user.id, name: user.name, color: user.color }, user.id);
    }
    recordUserLeft(userId, userName) {
        if (!this.session || this.isPaused)
            return;
        this.record('user:left', { userId, name: userName }, userId);
    }
    recordMarker(label) {
        this.record('recording:marker', { label });
    }
    finish() {
        if (!this.session)
            return null;
        const session = this.session;
        session.durationMs = Math.max(session.durationMs, performance.now() - this.startTimestamp);
        const users = new Set();
        for (const e of session.entries) {
            if (e.type === 'user:joined')
                users.add(e.payload.userId);
            if (e.type === 'user:left')
                users.delete(e.payload.userId);
        }
        session.meta.userCount = Math.max(session.meta.userCount, users.size);
        this.session = null;
        this.molecules.clear();
        this.activeMoleculeId = null;
        this.transformThrottleMap.clear();
        this.isPaused = false;
        return session;
    }
    cancel() {
        this.session = null;
        this.molecules.clear();
        this.activeMoleculeId = null;
        this.transformThrottleMap.clear();
        this.isPaused = false;
    }
    exportAsBlob(session) {
        const s = session ?? this.session;
        return new Blob([JSON.stringify(s, null, 0)], { type: 'application/json' });
    }
    downloadAsFile(filename, session) {
        const s = session ?? this.session;
        if (!s)
            return;
        const blob = this.exportAsBlob(s);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const ts = new Date(s.createdAt).toISOString().slice(0, 19).replace(/[:T]/g, '-');
        a.href = url;
        a.download = filename ?? `molecule-session-${s.sessionId.slice(-6)}-${ts}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    }
}
export class SessionPlayback {
    session;
    cbs;
    timerId = null;
    startTime = 0;
    elapsedOffset = 0;
    index = 0;
    playing = false;
    playSpeed = 1;
    _currentTime = 0;
    constructor(session, callbacks) {
        this.session = session;
        this.cbs = callbacks;
    }
    getDuration() { return this.session.durationMs; }
    getCurrentTime() { return this._currentTime; }
    isPlaying() { return this.playing; }
    setSpeed(speed) { this.playSpeed = Math.max(0.1, Math.min(10, speed)); }
    tick() {
        if (!this.playing)
            return;
        const now = performance.now();
        this._currentTime = this.elapsedOffset + (now - this.startTime) * this.playSpeed;
        while (this.index < this.session.entries.length) {
            const entry = this.session.entries[this.index];
            if (entry.t > this._currentTime)
                break;
            this.dispatch(entry);
            this.index++;
        }
        const progress = this.session.durationMs > 0
            ? Math.min(1, this._currentTime / this.session.durationMs)
            : 0;
        this.cbs.onTick?.(this._currentTime, this.session.durationMs, progress);
        if (this._currentTime >= this.session.durationMs) {
            this.playing = false;
            this.timerId = null;
            this.cbs.onComplete?.();
            return;
        }
        this.timerId = window.setTimeout(() => this.tick(), 16);
    }
    dispatch(entry) {
        switch (entry.type) {
            case 'transform:update':
                this.cbs.onTransform(entry.payload, entry.userId ?? 'replay');
                break;
            case 'atoms:highlight':
                this.cbs.onHighlight(entry.payload, entry.userId ?? 'replay');
                break;
            case 'molecule:update': {
                const ref = entry.moleculeRef;
                const mol = ref ? this.session.molecules[ref] : undefined;
                if (mol)
                    this.cbs.onMolecule(mol);
                break;
            }
            case 'user:joined':
                this.cbs.onUserEvent('joined', entry.payload);
                break;
            case 'user:left':
                this.cbs.onUserEvent('left', entry.payload);
                break;
        }
    }
    play() {
        if (this.playing)
            return;
        this.playing = true;
        this.startTime = performance.now();
        this.tick();
    }
    pause() {
        this.playing = false;
        if (this.timerId != null) {
            clearTimeout(this.timerId);
            this.timerId = null;
        }
        this.elapsedOffset = this._currentTime;
    }
    stop() {
        this.pause();
        this.index = 0;
        this._currentTime = 0;
        this.elapsedOffset = 0;
    }
    seek(ms) {
        const wasPlaying = this.playing;
        this.pause();
        this.index = 0;
        this._currentTime = Math.max(0, Math.min(this.session.durationMs, ms));
        this.elapsedOffset = this._currentTime;
        while (this.index < this.session.entries.length && this.session.entries[this.index].t <= this._currentTime) {
            this.dispatch(this.session.entries[this.index]);
            this.index++;
        }
        const progress = this.session.durationMs > 0 ? this._currentTime / this.session.durationMs : 0;
        this.cbs.onTick?.(this._currentTime, this.session.durationMs, progress);
        if (wasPlaying)
            this.play();
    }
    dispose() {
        this.pause();
    }
    static async fromFile(file) {
        const text = await file.text();
        const data = JSON.parse(text);
        if (!data || !data.entries || !data.initialState) {
            throw new Error('无效的录制文件格式');
        }
        return data;
    }
}
//# sourceMappingURL=session-recorder.js.map