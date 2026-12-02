/**
 * 纯数学工具：向量 / 四元数 / 插值 / 确定性哈希。
 * 不依赖 three.js，保证核心合成管线可在 Node 下做确定性与碰撞验证。
 * 所有四元数统一为 [x, y, z, w]，所有向量为 [x, y, z]。
 */

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export const V = {
  add(a: Vec3, b: Vec3): Vec3 {
    return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  },
  sub(a: Vec3, b: Vec3): Vec3 {
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  },
  scale(a: Vec3, s: number): Vec3 {
    return [a[0] * s, a[1] * s, a[2] * s];
  },
  dot(a: Vec3, b: Vec3): number {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  },
  cross(a: Vec3, b: Vec3): Vec3 {
    return [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ];
  },
  len(a: Vec3): number {
    return Math.hypot(a[0], a[1], a[2]);
  },
  dist(a: Vec3, b: Vec3): number {
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  },
  norm(a: Vec3): Vec3 {
    const l = Math.hypot(a[0], a[1], a[2]);
    if (l < 1e-12) return [0, 0, 0];
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  lerp(a: Vec3, b: Vec3, t: number): Vec3 {
    return [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
    ];
  },
  clone(a: Vec3): Vec3 {
    return [a[0], a[1], a[2]];
  },
};

export const Q = {
  identity(): Quat {
    return [0, 0, 0, 1];
  },
  /** 绕单位轴旋转 angle 弧度 */
  fromAxisAngle(axis: Vec3, angle: number): Quat {
    const n = V.norm(axis);
    const s = Math.sin(angle / 2);
    return [n[0] * s, n[1] * s, n[2] * s, Math.cos(angle / 2)];
  },
  /** 四元数乘法 a*b（先作用 b 再作用 a） */
  mul(a: Quat, b: Quat): Quat {
    const [ax, ay, az, aw] = a;
    const [bx, by, bz, bw] = b;
    return [
      aw * bx + ax * bw + ay * bz - az * by,
      aw * by - ax * bz + ay * bw + az * bx,
      aw * bz + ax * by - ay * bx + az * bw,
      aw * bw - ax * bx - ay * by - az * bz,
    ];
  },
  conjugate(q: Quat): Quat {
    return [-q[0], -q[1], -q[2], q[3]];
  },
  normalize(q: Quat): Quat {
    const l = Math.hypot(q[0], q[1], q[2], q[3]);
    if (l < 1e-12) return [0, 0, 0, 1];
    return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
  },
  /** 用四元数旋转向量 */
  rotate(q: Quat, v: Vec3): Vec3 {
    // q * (0,v) * q^-1
    const qv: Vec3 = [q[0], q[1], q[2]];
    const w = q[3];
    const t = V.scale(V.cross(qv, v), 2);
    const part1 = V.add(v, V.scale(t, w));
    const part2 = V.scale(V.cross(qv, t), 1);
    return V.add(part1, part2);
  },
  /** 最短弧 slerp */
  slerp(a: Quat, b: Quat, t: number): Quat {
    let qa = Q.normalize(a);
    let qb = Q.normalize(b);
    let cos = qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3];
    if (cos < 0) {
      qb = [-qb[0], -qb[1], -qb[2], -qb[3]];
      cos = -cos;
    }
    if (cos > 0.9995) {
      return Q.normalize([
        qa[0] + (qb[0] - qa[0]) * t,
        qa[1] + (qb[1] - qa[1]) * t,
        qa[2] + (qb[2] - qa[2]) * t,
        qa[3] + (qb[3] - qa[3]) * t,
      ]);
    }
    const theta = Math.acos(Math.min(1, cos));
    const sinTheta = Math.sin(theta);
    const w1 = Math.sin((1 - t) * theta) / sinTheta;
    const w2 = Math.sin(t * theta) / sinTheta;
    return Q.normalize([
      qa[0] * w1 + qb[0] * w2,
      qa[1] * w1 + qb[1] * w2,
      qa[2] * w1 + qb[2] * w2,
      qa[3] * w1 + qb[3] * w2,
    ]);
  },
  /** 由右手正交基 (x,y,z) 构造四元数（列向量基） */
  fromBasis(x: Vec3, y: Vec3, z: Vec3): Quat {
    // 旋转矩阵列 = x,y,z
    const m00 = x[0], m01 = y[0], m02 = z[0];
    const m10 = x[1], m11 = y[1], m12 = z[1];
    const m20 = x[2], m21 = y[2], m22 = z[2];
    const trace = m00 + m11 + m22;
    let q: Quat;
    if (trace > 0) {
      const s = Math.sqrt(trace + 1) * 2;
      q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s];
    } else if (m00 > m11 && m00 > m22) {
      const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
      q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
    } else if (m11 > m22) {
      const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
      q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
    } else {
      const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
      q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
    }
    return Q.normalize(q);
  },
  /** 绕世界/局部轴的欧拉角（XYZ 顺序，与 three Euler 'XYZ' 一致的组合 q = qx*qy*qz） */
  fromEulerXYZ(x: number, y: number, z: number): Quat {
    const qx = Q.fromAxisAngle([1, 0, 0], x);
    const qy = Q.fromAxisAngle([0, 1, 0], y);
    const qz = Q.fromAxisAngle([0, 0, 1], z);
    return Q.mul(Q.mul(qx, qy), qz);
  },
  /** 转欧拉 XYZ（用于录制页滑块回显） */
  toEulerXYZ(q: Quat): Vec3 {
    const [x, y, z, w] = Q.normalize(q);
    // 与 three Euler XYZ 对应的旋转矩阵元素
    const m13 = 2 * (x * z + w * y); // row0 col2
    const m23 = 2 * (y * z - w * x); // row1 col2
    const m33 = 1 - 2 * (x * x + y * y); // row2 col2
    const m22 = 1 - 2 * (x * x + z * z); // row1 col1
    const m32 = 2 * (y * z + w * x); // row2 col1
    const m31 = 2 * (x * y - w * z); // row2 col0
    const cy = Math.hypot(m33, m23);
    const ey = Math.asin(Math.max(-1, Math.min(1, m31)));
    let ex: number, ez: number;
    if (Math.abs(cy) > 1e-6) {
      ex = Math.atan2(m32, m22);
      ez = Math.atan2(m23, m13);
    } else {
      ex = Math.atan2(-m22, m23);
      ez = 0;
    }
    return [ex, ey, ez];
  },
};

export const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const smoothstep = (t: number): number => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

export const easeInOutCubic = (t: number): number => {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};

export const easeOutCubic = (t: number): number => {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3);
};

/** 确定性 FNV-1a 哈希（字符串） */
export function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** 对数值结构做稳定序列化（四舍五入到 5 位小数，消除浮点噪声）后哈希 */
export function stableHash(value: unknown): string {
  const seen = new WeakSet<object>();
  const round = (n: number) => {
    const r = Math.round(n * 1e5) / 1e5;
    return Object.is(r, -0) ? 0 : r;
  };
  const walk = (v: unknown): string => {
    if (typeof v === 'number') return String(round(v));
    if (typeof v === 'string') return JSON.stringify(v);
    if (typeof v === 'boolean') return v ? '1' : '0';
    if (v === null || v === undefined) return 'n';
    if (Array.isArray(v)) return '[' + v.map(walk).join(',') + ']';
    if (typeof v === 'object') {
      if (seen.has(v as object)) return '"cycle"';
      seen.add(v as object);
      const o = v as Record<string, unknown>;
      const keys = Object.keys(o).sort();
      return '{' + keys.map((k) => JSON.stringify(k) + ':' + walk(o[k])).join(',') + '}';
    }
    return String(v);
  };
  return hashString(walk(value));
}

/** 基于种子的确定性伪随机（mulberry32）。合成主路径不使用随机；保留给可选微变化。 */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
