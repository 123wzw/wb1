import type { WASMModule } from './types';

export type { WASMModule };

const PAGE_SIZE = 65536;
const INITIAL_PAGES = 32;
const MAX_PAGES = 256;

export async function loadWASM(): Promise<WASMModule> {
  if (window.__wasm) return window.__wasm;

  const memory = new WebAssembly.Memory({
    initial: INITIAL_PAGES,
    maximum: MAX_PAGES,
  });

  const importObject = {
    env: { memory },
    wasi_snapshot_preview1: {
      fd_write: () => 0,
      fd_close: () => 0,
      fd_seek: () => 0,
      fd_read: () => 0,
      environ_get: () => 0,
      environ_sizes_get: () => 0,
      proc_exit: () => 0,
      random_get: () => 0,
    },
  };

  try {
    const response = await fetch('/wasm/molecule.wasm');
    if (!response.ok) throw new Error('WASM 加载失败: ' + response.status);
    const bytes = await response.arrayBuffer();
    const result = await WebAssembly.instantiate(bytes, importObject);
    const exports = result.instance.exports as any;

    const module: WASMModule = {
      memory,
      computeForceField: (positions: number, count: number, forces: number) =>
        exports.computeForceField(positions, count, forces),
      rotateQuaternion: (positions: number, count: number, qx: number, qy: number, qz: number, qw: number) =>
        exports.rotateQuaternion(positions, count, qx, qy, qz, qw),
      applyTranslation: (positions: number, count: number, tx: number, ty: number, tz: number) =>
        exports.applyTranslation(positions, count, tx, ty, tz),
      computeCenterOfMass: (positions: number, count: number, out: number) =>
        exports.computeCenterOfMass(positions, count, out),
      computeRMSD: (positions1: number, positions2: number, count: number) =>
        exports.computeRMSD(positions1, positions2, count),
    };

    window.__wasm = Promise.resolve(module);
    console.log('[WASM] 模块加载成功');
    return module;
  } catch (err) {
    console.warn('[WASM] 加载失败，使用 JS 降级实现:', err);
    return createJSFallback();
  }
}

function createJSFallback(): WASMModule {
  return {
    memory: null as any,
    computeForceField(positionsOffset: number, count: number, forcesOffset: number) {
      console.warn('[WASM Fallback] computeForceField 未实现');
    },
    rotateQuaternion(positionsOffset: number, count: number, qx: number, qy: number, qz: number, qw: number) {
      console.warn('[WASM Fallback] rotateQuaternion 未实现');
    },
    applyTranslation(positionsOffset: number, count: number, tx: number, ty: number, tz: number) {
      console.warn('[WASM Fallback] applyTranslation 未实现');
    },
    computeCenterOfMass(positionsOffset: number, count: number, outOffset: number) {
      console.warn('[WASM Fallback] computeCenterOfMass 未实现');
    },
    computeRMSD() { return 0; },
  };
}

export function createPositionBuffer(wasm: WASMModule, count: number): {
  offset: number;
  array: Float32Array;
} {
  const size = count * 3;
  const byteSize = size * 4;
  const pageBytes = PAGE_SIZE;
  const pagesNeeded = Math.ceil(byteSize / pageBytes);
  if (!wasm.memory) {
    return { offset: 0, array: new Float32Array(size) };
  }
  const currentPages = wasm.memory.buffer.byteLength / pageBytes;
  if (pagesNeeded > currentPages) {
    wasm.memory.grow(pagesNeeded - currentPages + 1);
  }
  const array = new Float32Array(wasm.memory.buffer, 0, size);
  return { offset: 0, array };
}
