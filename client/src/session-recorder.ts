import {
  RecordingSession, RecordingEntry, RecordingEventType,
  TransformState, MoleculeData, User,
} from './types';

export type RecordingPlaybackCallbacks = {
  onTransform: (transform: TransformState, userId: string) => void;
  onHighlight: (atomIds: number[], userId: string) => void;
  onMolecule: (molecule: MoleculeData) => void;
  onUserEvent: (type: 'joined' | 'left', user: Partial<User> & { id: string }) => void;
  onTick?: (elapsedMs: number, totalMs: number, progress: number) => void;
  onComplete?: () => void;
};

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export class SessionRecorder {
  private session: RecordingSession | null = null;
  private startTimestamp = 0;
  private molecules: Map<string, MoleculeData> = new Map();
  private activeMoleculeId: string | null = null;
  private transformThrottleMap = new Map<string, number>();
  private transformMinIntervalMs = 40;
  private isPaused = false;

  constructor(private options: { transformThrottleMs?: number } = {}) {
    this.transformMinIntervalMs = options.transformThrottleMs ?? 40;
  }

  isRecording(): boolean { return this.session !== null && !this.isPaused; }
  getSession(): RecordingSession | null { return this.session; }

  start(config: {
    roomId?: string;
    initialTransform: TransformState;
    initialHighlights: number[];
    initialMolecule?: MoleculeData;
  }) {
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
          name: config.initialMolecule!.name,
          atomCount: config.initialMolecule!.atoms.length,
          bondCount: config.initialMolecule!.bonds.length,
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
    if (this.session) this.isPaused = true;
  }
  resume() {
    if (this.session) this.isPaused = false;
  }

  private record(type: RecordingEventType, payload: any, userId?: string, moleculeRef?: string): void {
    if (!this.session || this.isPaused) return;
    const entry = {
      id: `e_${this.session.entries.length.toString(36)}_${newId().slice(0, 4)}`,
      t: performance.now() - this.startTimestamp,
      type,
      userId,
      payload,
      moleculeRef,
    } as unknown as RecordingEntry;
    this.session.entries.push(entry);
    this.session.durationMs = entry.t;
  }

  recordTransform(transform: TransformState, userId: string) {
    if (!this.session || this.isPaused) return;
    const last = this.transformThrottleMap.get(userId) ?? 0;
    const elapsed = performance.now() - this.startTimestamp;
    if (elapsed - last < this.transformMinIntervalMs) return;
    this.transformThrottleMap.set(userId, elapsed);
    this.session.meta.transformCount++;
    this.record('transform:update', transform, userId);
  }

  recordHighlight(atomIds: number[], userId: string) {
    if (!this.session || this.isPaused) return;
    this.session.meta.highlightCount++;
    this.record('atoms:highlight', [...atomIds], userId);
  }

  recordMolecule(molecule: MoleculeData, userId?: string) {
    if (!this.session || this.isPaused) return;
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

  recordUserJoined(user: User) {
    if (!this.session || this.isPaused) return;
    this.session.meta.userCount = new Set([
      ...this.session.entries.filter(e => e.type === 'user:joined').map(e => (e as any).payload.userId),
      user.id,
    ]).size;
    this.record('user:joined', { userId: user.id, name: user.name, color: user.color }, user.id);
  }

  recordUserLeft(userId: string, userName?: string) {
    if (!this.session || this.isPaused) return;
    this.record('user:left', { userId, name: userName }, userId);
  }

  recordMarker(label: string) {
    this.record('recording:marker', { label });
  }

  finish(): RecordingSession | null {
    if (!this.session) return null;
    const session = this.session;
    session.durationMs = Math.max(session.durationMs, performance.now() - this.startTimestamp);
    const users = new Set<string>();
    for (const e of session.entries) {
      if (e.type === 'user:joined') users.add((e as any).payload.userId);
      if (e.type === 'user:left') users.delete((e as any).payload.userId);
    }
    session.meta.userCount = Math.max(session.meta.userCount, users.size);
    this.session = null;
    this.molecules.clear();
    this.activeMoleculeId = null;
    this.transformThrottleMap.clear();
    this.isPaused = false;
    return session;
  }

  cancel(): void {
    this.session = null;
    this.molecules.clear();
    this.activeMoleculeId = null;
    this.transformThrottleMap.clear();
    this.isPaused = false;
  }

  exportAsBlob(session?: RecordingSession | null): Blob {
    const s = session ?? this.session;
    return new Blob([JSON.stringify(s, null, 0)], { type: 'application/json' });
  }

  downloadAsFile(filename?: string, session?: RecordingSession | null): void {
    const s = session ?? this.session;
    if (!s) return;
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
  private session: RecordingSession;
  private cbs: RecordingPlaybackCallbacks;
  private timerId: number | null = null;
  private startTime = 0;
  private elapsedOffset = 0;
  private index = 0;
  private playing = false;
  private playSpeed = 1;
  private _currentTime = 0;

  constructor(session: RecordingSession, callbacks: RecordingPlaybackCallbacks) {
    this.session = session;
    this.cbs = callbacks;
  }

  getDuration(): number { return this.session.durationMs; }
  getCurrentTime(): number { return this._currentTime; }
  isPlaying(): boolean { return this.playing; }
  setSpeed(speed: number) { this.playSpeed = Math.max(0.1, Math.min(10, speed)); }

  private tick() {
    if (!this.playing) return;
    const now = performance.now();
    this._currentTime = this.elapsedOffset + (now - this.startTime) * this.playSpeed;

    while (this.index < this.session.entries.length) {
      const entry = this.session.entries[this.index];
      if (entry.t > this._currentTime) break;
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

  private dispatch(entry: RecordingEntry) {
    switch (entry.type) {
      case 'transform:update':
        this.cbs.onTransform((entry as any).payload, (entry as any).userId ?? 'replay');
        break;
      case 'atoms:highlight':
        this.cbs.onHighlight((entry as any).payload, (entry as any).userId ?? 'replay');
        break;
      case 'molecule:update': {
        const ref = (entry as any).moleculeRef as string | undefined;
        const mol = ref ? this.session.molecules[ref] : undefined;
        if (mol) this.cbs.onMolecule(mol);
        break;
      }
      case 'user:joined':
        this.cbs.onUserEvent('joined', (entry as any).payload);
        break;
      case 'user:left':
        this.cbs.onUserEvent('left', (entry as any).payload);
        break;
    }
  }

  play() {
    if (this.playing) return;
    this.playing = true;
    this.startTime = performance.now();
    this.tick();
  }

  pause() {
    this.playing = false;
    if (this.timerId != null) { clearTimeout(this.timerId); this.timerId = null; }
    this.elapsedOffset = this._currentTime;
  }

  stop() {
    this.pause();
    this.index = 0;
    this._currentTime = 0;
    this.elapsedOffset = 0;
  }

  seek(ms: number) {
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
    if (wasPlaying) this.play();
  }

  dispose() {
    this.pause();
  }

  static async fromFile(file: File): Promise<RecordingSession> {
    const text = await file.text();
    const data = JSON.parse(text);
    if (!data || !data.entries || !data.initialState) {
      throw new Error('无效的录制文件格式');
    }
    return data as RecordingSession;
  }
}
