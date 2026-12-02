/**
 * 碰撞检测：胶囊体（线段+半径）之间、胶囊与球体之间的最近距离。
 * 全部为纯函数，供合成期安全求解、预览期高亮、导出前全量校验共用。
 */
import { V, type Vec3 } from './math';

export interface Capsule {
  id: string;
  /** 线段起点（关节） */
  a: Vec3;
  /** 线段终点 */
  b: Vec3;
  /** 半径 */
  r: number;
  /** 分组：palm / finger / arm / body / head */
  group: string;
  /** 附加标签（如 finger:indexL:1） */
  tag?: string;
}

export interface Sphere {
  id: string;
  c: Vec3;
  r: number;
  group: string;
}

/** 点到线段的最近点与距离 */
export function pointSegmentDistance(p: Vec3, a: Vec3, b: Vec3): { dist: number; closest: Vec3; t: number } {
  const ab = V.sub(b, a);
  const len2 = V.dot(ab, ab);
  let t = len2 < 1e-12 ? 0 : V.dot(V.sub(p, a), ab) / len2;
  t = Math.max(0, Math.min(1, t));
  const closest = V.add(a, V.scale(ab, t));
  return { dist: V.dist(p, closest), closest, t };
}

/**
 * 两条线段的最近点（Ericson Real-Time Collision Detection 算法）。
 * 返回距离与两线段上的最近点。
 */
export function segmentSegmentDistance(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): {
  dist: number;
  c1: Vec3;
  c2: Vec3;
} {
  const d1 = V.sub(q1, p1);
  const d2 = V.sub(q2, p2);
  const r = V.sub(p1, p2);
  const a = V.dot(d1, d1);
  const e = V.dot(d2, d2);
  const f = V.dot(d2, r);
  let s: number, t: number;

  if (a <= 1e-12 && e <= 1e-12) {
    return { dist: V.dist(p1, p2), c1: V.clone(p1), c2: V.clone(p2) };
  }
  if (a <= 1e-12) {
    s = 0;
    t = Math.max(0, Math.min(1, f / e));
  } else {
    const c = V.dot(d1, r);
    if (e <= 1e-12) {
      t = 0;
      s = Math.max(0, Math.min(1, -c / a));
    } else {
      const b = V.dot(d1, d2);
      const denom = a * e - b * b;
      s = denom !== 0 ? Math.max(0, Math.min(1, (b * f - c * e) / denom)) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = Math.max(0, Math.min(1, -c / a));
      } else if (t > 1) {
        t = 1;
        s = Math.max(0, Math.min(1, (b - c) / a));
      }
    }
  }
  const c1 = V.add(p1, V.scale(d1, s));
  const c2 = V.add(p2, V.scale(d2, t));
  return { dist: V.dist(c1, c2), c1, c2 };
}

/** 两胶囊表面间隙：>0 分离，<0 穿透（绝对值为穿透深度） */
export function capsuleGap(c1: Capsule, c2: Capsule): number {
  const { dist } = segmentSegmentDistance(c1.a, c1.b, c2.a, c2.b);
  return dist - c1.r - c2.r;
}

export function capsuleSphereGap(c: Capsule, s: Sphere): number {
  const { dist } = pointSegmentDistance(s.c, c.a, c.b);
  return dist - c.r - s.r;
}

export interface PairHit {
  a: string;
  b: string;
  gap: number;          // 表面间隙（负=穿透）
  penetration: number;  // 穿透深度米
  groupA: string;
  groupB: string;
}

/**
 * 检测胶囊列表中的穿模对。
 * @param tolerance 允许的接触容差（米）：gap < -tolerance 才算穿透
 * @param skipPairs 跳过的 id 对集合（如同一根手指相邻节、根关节与手掌）
 */
export function detectCapsuleCollisions(
  capsules: Capsule[],
  tolerance = 0.003,
  skipPairs: Set<string> = new Set(),
): PairHit[] {
  const hits: PairHit[] = [];
  for (let i = 0; i < capsules.length; i++) {
    for (let j = i + 1; j < capsules.length; j++) {
      const c1 = capsules[i];
      const c2 = capsules[j];
      const key = [c1.id, c2.id].sort().join('|');
      if (skipPairs.has(key)) continue;
      const gap = capsuleGap(c1, c2);
      if (gap < -tolerance) {
        hits.push({
          a: c1.id, b: c2.id, gap,
          penetration: -gap,
          groupA: c1.group, groupB: c2.group,
        });
      }
    }
  }
  return hits.sort((x, y) => y.penetration - x.penetration);
}

/** 胶囊 vs 球体（身体）检测 */
export function detectCapsuleSphereCollisions(capsules: Capsule[], spheres: Sphere[], tolerance = 0.003): PairHit[] {
  const hits: PairHit[] = [];
  for (const c of capsules) {
    for (const s of spheres) {
      const gap = capsuleSphereGap(c, s);
      if (gap < -tolerance) {
        hits.push({
          a: c.id, b: s.id, gap, penetration: -gap,
          groupA: c.group, groupB: s.group,
        });
      }
    }
  }
  return hits.sort((x, y) => y.penetration - x.penetration);
}

/** 构造跳过对：同一手指相邻 phalanx、手指根与手掌代理（根节本就嵌在掌内） */
export function buildFingerSkipPairs(capsules: Capsule[]): Set<string> {
  const skip = new Set<string>();
  const byTag = new Map<string, Capsule[]>();
  for (const c of capsules) {
    if (!c.tag) continue;
    const m = c.tag.match(/^finger:([LR]):(\w+):(\d)$/);
    if (!m) continue;
    const key = `${m[1]}:${m[2]}`;
    if (!byTag.has(key)) byTag.set(key, []);
    byTag.get(key)!.push(c);
  }
  for (const list of byTag.values()) {
    list.sort((a, b) => a.tag!.localeCompare(b.tag!));
    for (let i = 0; i < list.length - 1; i++) {
      skip.add([list[i].id, list[i + 1].id].sort().join('|'));
    }
    // 近端指节（joint 0）与手掌代理跳过
    const proximal = list.find((c) => c.tag?.endsWith(':0'));
    const palm = capsules.find((c) => c.id === 'palm:' + (proximal?.tag?.split(':')[1] === 'L' ? 'L' : 'R'));
    if (proximal && palm) skip.add([proximal.id, palm.id].sort().join('|'));
  }
  return skip;
}
