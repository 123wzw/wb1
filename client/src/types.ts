export interface Vector3 {
  x: number;
  y: number;
  z: number;
}

export interface Atom {
  id: number;
  element: string;
  position: Vector3;
  chainId?: string;
  residueName?: string;
  residueNumber?: number;
}

export interface Bond {
  atom1: number;
  atom2: number;
  order: number;
}

export interface MoleculeData {
  name: string;
  atoms: Atom[];
  bonds: Bond[];
}

export interface TransformState {
  position: Vector3;
  rotation: Vector3;
  scale: number;
}

export interface User {
  id: string;
  sessionId?: string;
  name: string;
  color: string;
  roomId: string;
  isHost?: boolean;
}

export interface RoomState {
  users: User[];
  transform: TransformState;
  highlightedAtoms: number[];
  moleculeMeta: { name: string; atomCount: number; bondCount: number } | null;
  molecule: MoleculeData | null;
  selfId: string;
}

export interface WASMModule {
  memory: WebAssembly.Memory;
  computeForceField(positions: number, count: number, forces: number): void;
  rotateQuaternion(positions: number, count: number, qx: number, qy: number, qz: number, qw: number): void;
  applyTranslation(positions: number, count: number, tx: number, ty: number, tz: number): void;
  computeCenterOfMass(positions: number, count: number, out: number): void;
  computeRMSD(positions1: number, positions2: number, count: number): number;
}

export interface LatencySample {
  timestamp: number;
  latency: number;
}

export type RecordingEventType =
  | 'transform:update'
  | 'atoms:highlight'
  | 'molecule:update'
  | 'user:joined'
  | 'user:left'
  | 'recording:marker';

export interface RecordingEntryBase {
  id: string;
  t: number;
  type: RecordingEventType;
  userId?: string;
}

export interface RecordingTransformEntry extends RecordingEntryBase {
  type: 'transform:update';
  payload: TransformState;
}

export interface RecordingHighlightEntry extends RecordingEntryBase {
  type: 'atoms:highlight';
  payload: number[];
}

export interface RecordingMoleculeEntry extends RecordingEntryBase {
  type: 'molecule:update';
  payload: { name: string; atomCount: number; bondCount: number };
  moleculeRef?: string;
}

export interface RecordingUserEntry extends RecordingEntryBase {
  type: 'user:joined' | 'user:left';
  payload: { userId: string; name?: string; color?: string };
}

export interface RecordingMarkerEntry extends RecordingEntryBase {
  type: 'recording:marker';
  payload: { label: string };
}

export type RecordingEntry =
  | RecordingTransformEntry
  | RecordingHighlightEntry
  | RecordingMoleculeEntry
  | RecordingUserEntry
  | RecordingMarkerEntry;

export interface RecordingSession {
  version: 1;
  sessionId: string;
  createdAt: number;
  durationMs: number;
  roomId?: string;
  initialState: {
    transform: TransformState;
    highlightedAtoms: number[];
    molecule?: { name: string; atomCount: number; bondCount: number };
  };
  molecules: Record<string, MoleculeData>;
  entries: RecordingEntry[];
  meta: {
    userCount: number;
    transformCount: number;
    highlightCount: number;
    atomCount?: number;
  };
}

export interface PerformanceTuningOptions {
  enableLOD: boolean;
  lodAtomThreshold: number;
  forcePointsMode: boolean;
  instancedMesh: boolean;
  bondRenderLimit: number;
  pointSize: number;
  dynamicPixelRatio: boolean;
}

export const DEFAULT_PERF_TUNING: PerformanceTuningOptions = {
  enableLOD: true,
  lodAtomThreshold: 1500,
  forcePointsMode: false,
  instancedMesh: true,
  bondRenderLimit: 5000,
  pointSize: 2.4,
  dynamicPixelRatio: true,
};

declare global {
  interface Window {
    __wasm?: Promise<WASMModule>;
  }
}
