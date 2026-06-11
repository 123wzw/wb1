// WebAssembly 分子计算模块
// 包含：力场计算、四元数旋转、平移、质心计算、RMSD计算

// -------------------- 向量数学工具 --------------------

function sqr(x: f32): f32 { return x * x; }

function normalize3(x: f32, y: f32, z: f32): f32 {
  const len: f32 = f32(Math.sqrt(sqr(x) + sqr(y) + sqr(z)));
  return len > 1e-8 ? 1.0 / len : 0.0;
}

// -------------------- 四元数旋转 --------------------
// positions: Float32Array (x,y,z interleaved), count: 原子数量
// q = [qx, qy, qz, qw], 原地旋转每个坐标

export function rotateQuaternion(
  positions: usize,
  count: i32,
  qx: f32,
  qy: f32,
  qz: f32,
  qw: f32
): void {
  const pos: f32[] = changetype<f32[]>(positions);
  const invLen: f32 = f32(1.0 / Math.sqrt(sqr(qx) + sqr(qy) + sqr(qz) + sqr(qw)));
  const x: f32 = qx * invLen;
  const y: f32 = qy * invLen;
  const z: f32 = qz * invLen;
  const w: f32 = qw * invLen;

  const xx: f32 = x * x;
  const yy: f32 = y * y;
  const zz: f32 = z * z;
  const xy: f32 = x * y;
  const xz: f32 = x * z;
  const yz: f32 = y * z;
  const wx: f32 = w * x;
  const wy: f32 = w * y;
  const wz: f32 = w * z;

  const m00: f32 = 1.0 - 2.0 * (yy + zz);
  const m01: f32 = 2.0 * (xy - wz);
  const m02: f32 = 2.0 * (xz + wy);
  const m10: f32 = 2.0 * (xy + wz);
  const m11: f32 = 1.0 - 2.0 * (xx + zz);
  const m12: f32 = 2.0 * (yz - wx);
  const m20: f32 = 2.0 * (xz - wy);
  const m21: f32 = 2.0 * (yz + wx);
  const m22: f32 = 1.0 - 2.0 * (xx + yy);

  for (let i: i32 = 0; i < count; i++) {
    const idx: i32 = i * 3;
    const px: f32 = pos[idx];
    const py: f32 = pos[idx + 1];
    const pz: f32 = pos[idx + 2];

    pos[idx]     = m00 * px + m01 * py + m02 * pz;
    pos[idx + 1] = m10 * px + m11 * py + m12 * pz;
    pos[idx + 2] = m20 * px + m21 * py + m22 * pz;
  }
}

// -------------------- 平移 --------------------

export function applyTranslation(
  positions: usize,
  count: i32,
  tx: f32,
  ty: f32,
  tz: f32
): void {
  const pos: f32[] = changetype<f32[]>(positions);
  for (let i: i32 = 0; i < count; i++) {
    const idx: i32 = i * 3;
    pos[idx]     += tx;
    pos[idx + 1] += ty;
    pos[idx + 2] += tz;
  }
}

// -------------------- 质心计算 --------------------
// 将结果写入 out (Float32Array, 长度3)

export function computeCenterOfMass(
  positions: usize,
  count: i32,
  out: usize
): void {
  const pos: f32[] = changetype<f32[]>(positions);
  const result: f32[] = changetype<f32[]>(out);
  let cx: f32 = 0.0;
  let cy: f32 = 0.0;
  let cz: f32 = 0.0;
  const n: f32 = f32(count);

  for (let i: i32 = 0; i < count; i++) {
    const idx: i32 = i * 3;
    cx += pos[idx];
    cy += pos[idx + 1];
    cz += pos[idx + 2];
  }

  result[0] = cx / n;
  result[1] = cy / n;
  result[2] = cz / n;
}

// -------------------- 简化版力场计算 --------------------
// 计算 Lennard-Jones + 简单键长约束 的合力
// positions: 原子坐标 (count*3), forces: 输出力向量 (count*3)
// 仅计算非键相互作用的排斥分量，用于模拟时避免原子穿透

const LJ_EPS: f32 = 0.01;
const LJ_SIGMA: f32 = 1.5;
const LJ_SIGMA6: f32 = sqr(LJ_SIGMA) * sqr(LJ_SIGMA) * sqr(LJ_SIGMA);
const LJ_SIGMA12: f32 = LJ_SIGMA6 * LJ_SIGMA6;
const LJ_CUTOFF_SQ: f32 = 25.0;
const LJ_CUTOFF_INV: f32 = 1.0 / 25.0;
const SHIFT: f32 = 4.0 * LJ_EPS * (LJ_SIGMA12 * sqr(LJ_CUTOFF_INV) * sqr(LJ_CUTOFF_INV) * sqr(LJ_CUTOFF_INV)
                                 - LJ_SIGMA6 * LJ_CUTOFF_INV * LJ_CUTOFF_INV * LJ_CUTOFF_INV);

export function computeForceField(
  positions: usize,
  count: i32,
  forces: usize
): void {
  const pos: f32[] = changetype<f32[]>(positions);
  const frc: f32[] = changetype<f32[]>(forces);

  for (let i: i32 = 0; i < count; i++) {
    const fi: i32 = i * 3;
    frc[fi] = 0.0;
    frc[fi + 1] = 0.0;
    frc[fi + 2] = 0.0;
  }

  for (let i: i32 = 0; i < count; i++) {
    const idx1: i32 = i * 3;
    const xi: f32 = pos[idx1];
    const yi: f32 = pos[idx1 + 1];
    const zi: f32 = pos[idx1 + 2];
    const fi: i32 = i * 3;

    for (let j: i32 = i + 1; j < count; j++) {
      const idx2: i32 = j * 3;
      let dx: f32 = pos[idx2] - xi;
      let dy: f32 = pos[idx2 + 1] - yi;
      let dz: f32 = pos[idx2 + 2] - zi;

      const r2: f32 = sqr(dx) + sqr(dy) + sqr(dz);
      if (r2 > LJ_CUTOFF_SQ || r2 < 1e-4) continue;

      const invR2: f32 = 1.0 / r2;
      const invR6: f32 = invR2 * invR2 * invR2;
      const invR12: f32 = invR6 * invR6;
      const sigma6InvR6: f32 = LJ_SIGMA6 * invR6;
      const sigma12InvR12: f32 = LJ_SIGMA12 * invR12;

      let dUdr: f32 = 4.0 * LJ_EPS * (-12.0 * sigma12InvR12 + 6.0 * sigma6InvR6) * invR2;
      dUdr += SHIFT * 0.02;

      const fdx: f32 = dUdr * dx;
      const fdy: f32 = dUdr * dy;
      const fdz: f32 = dUdr * dz;

      const fj: i32 = j * 3;
      frc[fi]     -= fdx;
      frc[fi + 1] -= fdy;
      frc[fi + 2] -= fdz;
      frc[fj]     += fdx;
      frc[fj + 1] += fdy;
      frc[fj + 2] += fdz;
    }
  }
}

// -------------------- RMSD 计算 --------------------

export function computeRMSD(
  positions1: usize,
  positions2: usize,
  count: i32
): f32 {
  const p1: f32[] = changetype<f32[]>(positions1);
  const p2: f32[] = changetype<f32[]>(positions2);
  let sum: f32 = 0.0;

  for (let i: i32 = 0; i < count; i++) {
    const idx: i32 = i * 3;
    const dx: f32 = p1[idx] - p2[idx];
    const dy: f32 = p1[idx + 1] - p2[idx + 1];
    const dz: f32 = p1[idx + 2] - p2[idx + 2];
    sum += sqr(dx) + sqr(dy) + sqr(dz);
  }

  return f32(Math.sqrt(sum / f32(count)));
}

// -------------------- 欧拉角转四元数 --------------------
// 返回通过 out: Float32Array(4) = [qx, qy, qz, qw]

export function eulerToQuaternion(
  roll: f32,
  pitch: f32,
  yaw: f32,
  out: usize
): void {
  const cr: f32 = f32(Math.cos(roll * 0.5));
  const sr: f32 = f32(Math.sin(roll * 0.5));
  const cp: f32 = f32(Math.cos(pitch * 0.5));
  const sp: f32 = f32(Math.sin(pitch * 0.5));
  const cy: f32 = f32(Math.cos(yaw * 0.5));
  const sy: f32 = f32(Math.sin(yaw * 0.5));

  const q: f32[] = changetype<f32[]>(out);
  q[0] = sr * cp * cy - cr * sp * sy;
  q[1] = cr * sp * cy + sr * cp * sy;
  q[2] = cr * cp * sy - sr * sp * cy;
  q[3] = cr * cp * cy + sr * sp * sy;
}
