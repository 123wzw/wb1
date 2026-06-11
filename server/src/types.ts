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
  sessionId: string;
  name: string;
  color: string;
  roomId: string;
  isHost: boolean;
}

export interface RoomState {
  id: string;
  name: string;
  users: Map<string, User>;
  sessionIndex: Map<string, string>;
  molecule: MoleculeData | null;
  transform: TransformState;
  highlightedAtoms: number[];
  createdAt: number;
  lastActivity: number;
}

export interface ServerToClientEvents {
  'user:joined': (user: User) => void;
  'user:left': (userId: string) => void;
  'room:state': (state: {
    users: Omit<User, 'isHost'>[];
    transform: TransformState;
    highlightedAtoms: number[];
    moleculeMeta: { name: string; atomCount: number; bondCount: number } | null;
    selfId: string;
  }) => void;
  'transform:update': (transform: TransformState, userId: string) => void;
  'atoms:highlight': (atomIds: number[], userId: string) => void;
  'molecule:update': (molecule: MoleculeData) => void;
  'ping:response': (timestamp: number) => void;
  'error': (message: string) => void;
}

export interface ClientToServerEvents {
  'room:join': (data: { roomId: string; userName: string; sessionId?: string }, callback: (response: { success: boolean; roomId: string; isHost: boolean; selfId: string }) => void) => void;
  'room:leave': () => void;
  'transform:update': (transform: TransformState) => void;
  'atoms:highlight': (atomIds: number[]) => void;
  'molecule:request': () => void;
  'ping:request': (timestamp: number) => void;
}
