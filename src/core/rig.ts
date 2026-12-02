/**
 * 程序化数字人骨骼 Rig（纯数学核心，不依赖 three）。
 *
 * 约定：
 * - 身体坐标系：Y 向上，Z 朝向观众（正面），X 向右（屏幕右侧 = 角色左手侧）。
 * - 每根骨骼的“自身段”沿本地 +Y 延伸，长度为 BoneDef.length；
 *   链式子骨骼（上臂→前臂→腕、指节→指节）的 localPos = (0, 父.length, 0)。
 * - 手指本地框架与手掌朝向一致：+Y=手指方向，+Z=掌心法线，+X=弯曲轴
 *   （curl 正角度绕 +X 把手指转向掌心，解剖学正确）。
 * - solveFrame 是纯函数：相同输入必然得到相同 PoseFrame（确定性的根基）。
 */
import {
  V, Q, clamp, type Vec3, type Quat,
} from './math';
import type { BoneId, HandShape, PoseFrame } from './types';
import {
  detectCapsuleCollisions, detectCapsuleSphereCollisions, segmentSegmentDistance,
  type Capsule, type PairHit, type Sphere,
} from './collision';

export type HandSide = 'L' | 'R';
export type FingerName = 'thumb' | 'index' | 'middle' | 'ring' | 'pinky';
export const FINGERS: FingerName[] = ['thumb', 'index', 'middle', 'ring', 'pinky'];

export const fingerBoneId = (side: HandSide, f: FingerName, j: number): BoneId =>
  `${f}${side}${j}` as BoneId;

export const ALL_BONE_IDS: BoneId[] = [
  'spine', 'chest', 'neck', 'head',
  'shoulderL', 'upperArmL', 'forearmL', 'handL',
  'shoulderR', 'upperArmR', 'forearmR', 'handR',
  ...FINGERS.flatMap((f) => [0, 1, 2].map((j) => fingerBoneId('L', f, j))),
  ...FINGERS.flatMap((f) => [0, 1, 2].map((j) => fingerBoneId('R', f, j))),
];

/* ---------------- 尺寸（米） ---------------- */
const L = {
  spine: 0.32, chest: 0.18, neck: 0.08, head: 0.18,
  clavicle: 0.119, upperArm: 0.30, forearm: 0.27, palm: 0.088,
  // 指节长度 [近, 中, 远]
  thumb: [0.040, 0.032, 0.026],
  index: [0.046, 0.034, 0.026],
  middle: [0.050, 0.038, 0.028],
  ring: [0.046, 0.034, 0.026],
  pinky: [0.038, 0.028, 0.022],
};

const RADIUS = {
  spine: 0.135, chest: 0.15, neck: 0.046, head: 0.112,
  clavicle: 0.052, upperArm: 0.055, forearm: 0.047, palm: 0.034,
  thumb: [0.0125, 0.0105, 0.009],
  index: [0.0105, 0.009, 0.0075],
  middle: [0.011, 0.0095, 0.008],
  ring: [0.010, 0.0085, 0.007],
  pinky: [0.0085, 0.0075, 0.0065],
};

/** 每关节最大弯曲角（弧度），顺序 [MCP/根, PIP/中, DIP/远]；拇指为 [CMC,MCP,IP] */
export const MAX_CURL: Record<FingerName, [number, number, number]> = {
  thumb: [1.15, 1.45, 1.25],
  index: [1.42, 1.85, 1.45],
  middle: [1.45, 1.9, 1.5],
  ring: [1.45, 1.88, 1.48],
  pinky: [1.4, 1.8, 1.4],
};

export interface BoneDef {
  id: BoneId;
  parent: BoneId | null;
  /** 相对父骨骼本地坐标系的平移（three Bone.position） */
  localPos: Vec3;
  /** 绑定（rest）本地旋转 */
  restLocalQuat: Quat;
  /** 自身段长度（沿本地 +Y） */
  length: number;
  radius: number;
  radiusEnd: number;
  group: 'torso' | 'head' | 'arm' | 'hand' | 'finger';
  /** 是否为父骨骼 +Y 链式延续（共享关节，碰撞跳过） */
  chainContinuation: boolean;
  finger?: { side: HandSide; finger: FingerName; joint: number };
}

export interface RigDef {
  bones: Record<BoneId, BoneDef>;
  /** 拓扑顺序（父先子后） */
  order: BoneId[];
  restWorldPos: Record<BoneId, Vec3>;
  restWorldQuat: Record<BoneId, Quat>;
  /** 手部规范布局（手本地坐标，拇指侧 +X，已按左右镜像） */
  layout: Record<HandSide, FingerLayout[]>;
}

interface FingerLayout {
  finger: FingerName;
  /** 根关节（MCP/CMC）在手本地坐标 */
  root: Vec3;
  /** 零弯曲时基方向（单位，手本地） */
  baseDir: Vec3;
  lengths: [number, number, number];
  radii: [number, number, number];
}

/* ---------------- 构造 Rig ---------------- */

function basisQuat(y: Vec3, zRef: Vec3): Quat {
  const Y = V.norm(y);
  let Z = V.sub(zRef, V.scale(Y, V.dot(zRef, Y)));
  if (V.len(Z) < 1e-6) Z = [0, 0, 1];
  Z = V.norm(Z);
  const X = V.norm(V.cross(Y, Z)); // X = Y × Z  => X×Y=Z（右手系）
  return Q.fromBasis(X, Y, Z);
}

function buildLayout(side: HandSide): FingerLayout[] {
  const m = side === 'L' ? 1 : -1; // 规范布局为“左手式”（拇指在 +X），右手镜像
  const defs: Array<[FingerName, Vec3, Vec3]> = [
    // [finger, root(x,y,z), baseDir]
    ['thumb', [0.052 * m, 0.030, 0.006], V.norm([0.78 * m, 0.55, 0.28])],
    ['index', [0.030 * m, 0.088, 0.000], V.norm([0.10 * m, 1.0, 0.02])],
    ['middle', [0.008 * m, 0.092, 0.000], V.norm([0.0, 1.0, 0.0])],
    ['ring', [-0.014 * m, 0.088, 0.000], V.norm([-0.08 * m, 1.0, 0.02])],
    ['pinky', [-0.034 * m, 0.080, 0.000], V.norm([-0.17 * m, 1.0, 0.03])],
  ];
  return defs.map(([finger, root, baseDir]) => ({
    finger, root, baseDir,
    lengths: L[finger] as [number, number, number],
    radii: RADIUS[finger] as [number, number, number],
  }));
}

/** 计算一只手在 bind 姿态下的世界关节点与每根指骨的世界方向 */
function buildRestHand(side: HandSide, wrist: Vec3, handY: Vec3, handZRef: Vec3) {
  const qHand = basisQuat(handY, handZRef);
  const layout = buildLayout(side);
  const fingerJoints: Record<string, Vec3[]> = {}; // finger -> 4 points (MCP,PIP,DIP,tip) world
  const boneDirs: Record<string, Vec3> = {}; // boneId -> segment dir world
  for (const fl of layout) {
    const localPts: Vec3[] = [fl.root];
    let p = fl.root;
    for (let j = 0; j < 3; j++) {
      const d = fl.baseDir; // rest 零弯曲
      p = V.add(p, V.scale(d, fl.lengths[j]));
      localPts.push(p);
    }
    const worldPts = localPts.map((pt) => V.add(wrist, Q.rotate(qHand, pt)));
    fingerJoints[fl.finger] = worldPts;
    for (let j = 0; j < 3; j++) {
      const bid = fingerBoneId(side, fl.finger, j);
      boneDirs[bid] = V.norm(V.sub(worldPts[j + 1], worldPts[j]));
    }
  }
  const knuckleCenter = V.add(wrist, Q.rotate(qHand, [0, L.palm, 0]));
  boneDirs[`hand${side}` as BoneId] = V.norm(V.sub(knuckleCenter, wrist));
  return { qHand, fingerJoints, boneDirs, knuckleCenter, layout };
}

let cachedRig: RigDef | null = null;

export function getRig(): RigDef {
  if (cachedRig) return cachedRig;

  const restPos: Record<string, Vec3> = {};
  const restDir: Record<string, Vec3> = {}; // 每骨段方向（世界）
  const parentOf: Record<string, BoneId | null> = {};
  const chainCont: Record<string, boolean> = {};
  const groupOf: Record<string, BoneDef['group']> = {};
  const lenOf: Record<string, number> = {};
  const radOf: Record<string, number> = {};
  const radEndOf: Record<string, number> = {};
  const fingerMeta: Record<string, BoneDef['finger']> = {};

  const setBone = (
    id: BoneId, parent: BoneId | null, pos: Vec3, dir: Vec3 | null,
    length: number, radius: number, radiusEnd: number,
    group: BoneDef['group'], chainContinuation: boolean,
    finger?: BoneDef['finger'],
  ) => {
    restPos[id] = V.clone(pos);
    if (dir) restDir[id] = V.norm(dir);
    parentOf[id] = parent;
    chainCont[id] = chainContinuation;
    groupOf[id] = group;
    lenOf[id] = length;
    radOf[id] = radius;
    radEndOf[id] = radiusEnd;
    if (finger) fingerMeta[id] = finger;
  };

  // 躯干
  setBone('spine', null, [0, 0.92, 0], [0, 1, 0], L.spine, RADIUS.spine, RADIUS.chest, 'torso', false);
  setBone('chest', 'spine', [0, 1.24, 0], [0, 1, 0], L.chest, RADIUS.chest, RADIUS.neck, 'torso', true);
  setBone('neck', 'chest', [0, 1.42, 0], [0, 1, 0], L.neck, RADIUS.neck, RADIUS.head, 'head', true);
  setBone('head', 'neck', [0, 1.50, 0], [0, 1, 0], L.head, RADIUS.head, RADIUS.head * 0.9, 'head', true);

  const layout: Record<HandSide, FingerLayout[]> = { L: buildLayout('L'), R: buildLayout('R') };

  for (const side of ['L', 'R'] as HandSide[]) {
    const sx = side === 'L' ? 1 : -1;
    // 锁骨：胸侧锚点 -> 肩点
    const cInner: Vec3 = [0.09 * sx, 1.355, 0.0];
    const sShoulder: Vec3 = [0.205 * sx, 1.385, 0.0];
    const dClav = V.sub(sShoulder, cInner);
    setBone(`shoulder${side}` as BoneId, 'chest', cInner, dClav, V.len(dClav), RADIUS.clavicle, RADIUS.upperArm, 'arm', false);

    // 上臂 rest 方向
    const d1 = V.norm([0.31 * sx, -0.93, 0.19]);
    const elbow = V.add(sShoulder, V.scale(d1, L.upperArm));
    setBone(`upperArm${side}` as BoneId, `shoulder${side}` as BoneId, sShoulder, d1, L.upperArm, RADIUS.upperArm, RADIUS.forearm, 'arm', true);

    // 前臂
    const d2 = V.norm([0.12 * sx, -0.82, 0.56]);
    const wrist = V.add(elbow, V.scale(d2, L.forearm));
    setBone(`forearm${side}` as BoneId, `upperArm${side}` as BoneId, elbow, d2, L.forearm, RADIUS.forearm, RADIUS.palm, 'arm', true);

    // 手（bind 放松姿态）
    const handY = V.norm([0.08 * sx, -0.85, 0.52]);
    const restHand = buildRestHand(side, wrist, handY, [0, 0.15, 1]);
    setBone(`hand${side}` as BoneId, `forearm${side}` as BoneId, wrist, restHand.boneDirs[`hand${side}` as BoneId], L.palm, RADIUS.palm, RADIUS.palm * 0.8, 'hand', true);

    // 手指
    for (const fl of restHand.layout) {
      let parent: BoneId = `hand${side}` as BoneId;
      for (let j = 0; j < 3; j++) {
        const bid = fingerBoneId(side, fl.finger, j);
        const jp = restHand.fingerJoints[fl.finger][j];
        setBone(
          bid, parent, jp, restHand.boneDirs[bid],
          fl.lengths[j], fl.radii[j], fl.radii[j] * 0.82,
          'finger', j > 0,
          { side, finger: fl.finger, joint: j },
        );
        parent = bid;
      }
    }
  }

  // 拓扑顺序（父先子后）——按 ALL_BONE_IDS 的层级依赖排序
  const order: BoneId[] = [];
  const visited = new Set<string>();
  const visit = (id: BoneId) => {
    if (visited.has(id)) return;
    const p = parentOf[id];
    if (p) visit(p);
    visited.add(id);
    order.push(id);
  };
  ALL_BONE_IDS.forEach(visit);

  // 由 rest 世界变换推导每个骨的 localPos / restLocalQuat
  const restWorldQuat: Record<string, Quat> = {};
  const bones = {} as Record<BoneId, BoneDef>;
  const worldQ: Record<string, Quat> = {};
  for (const id of order) {
    const parent = parentOf[id];
    const qw = basisQuat(restDir[id], [0, 0, 1]);
    // 对手指/手，Z 参考改用近似掌心方向会更稳；这里 basisQuat 用 +Z 参考即可（胶囊对称）
    restWorldQuat[id] = qw;
    worldQ[id] = qw;
    let localPos: Vec3;
    let restLocalQuat: Quat;
    if (!parent) {
      localPos = V.clone(restPos[id]);
      restLocalQuat = qw;
    } else {
      const qp = restWorldQuat[parent];
      localPos = Q.rotate(Q.conjugate(qp), V.sub(restPos[id], restPos[parent]));
      restLocalQuat = Q.normalize(Q.mul(Q.conjugate(qp), qw));
    }
    bones[id] = {
      id, parent, localPos, restLocalQuat,
      length: lenOf[id], radius: radOf[id], radiusEnd: radEndOf[id],
      group: groupOf[id], chainContinuation: chainCont[id],
      finger: fingerMeta[id],
    };
  }

  cachedRig = { bones, order, restWorldPos: restPos as Record<BoneId, Vec3>, restWorldQuat: restWorldQuat as Record<BoneId, Quat>, layout };
  return cachedRig;
}

/* ---------------- 正向运动学 ---------------- */

/** 由本地姿态计算全部骨骼世界变换（缺失骨骼回退 rest） */
export function fkPose(rig: RigDef, pose: PoseFrame): {
  worldPos: Record<BoneId, Vec3>;
  worldQuat: Record<BoneId, Quat>;
} {
  const worldPos = {} as Record<BoneId, Vec3>;
  const worldQuat = {} as Record<BoneId, Quat>;
  for (const id of rig.order) {
    const def = rig.bones[id];
    const localQ = pose[id] ?? def.restLocalQuat;
    if (!def.parent) {
      worldPos[id] = V.clone(def.localPos);
      worldQuat[id] = Q.normalize(localQ);
    } else {
      const pq = worldQuat[def.parent];
      worldPos[id] = V.add(worldPos[def.parent], Q.rotate(pq, def.localPos));
      worldQuat[id] = Q.normalize(Q.mul(pq, localQ));
    }
  }
  return { worldPos, worldQuat };
}

/** 计算每根骨的段胶囊（世界坐标） */
export function boneCapsules(rig: RigDef, worldPos: Record<BoneId, Vec3>, worldQuat: Record<BoneId, Quat>): Capsule[] {
  const caps: Capsule[] = [];
  for (const id of rig.order) {
    const def = rig.bones[id];
    if (def.radius <= 0) continue;
    const a = worldPos[id];
    const b = V.add(a, Q.rotate(worldQuat[id], [0, def.length, 0] as Vec3));
    const group = def.group === 'finger' ? 'finger' : def.group === 'hand' ? 'palm' : def.group === 'head' ? 'head' : def.group === 'torso' ? 'body' : 'arm';
    const tag = def.finger ? `finger:${def.finger.side}:${def.finger.finger}:${def.finger.joint}` : def.id;
    caps.push({ id, a: V.clone(a), b, r: def.radius, group, tag });
  }
  return caps;
}

/** 身体球体/代理（头） */
export function bodySpheres(rig: RigDef, worldPos: Record<BoneId, Vec3>, worldQuat: Record<BoneId, Quat>): Sphere[] {
  const headCenter = V.add(worldPos.head, Q.rotate(worldQuat.head, [0, 0.10, 0] as Vec3));
  return [{ id: 'headSphere', c: headCenter, r: 0.115, group: 'head' }];
}

/** 构造链式相邻跳过对（共享关节，天然接触不算穿模） */
export function chainSkipPairs(rig: RigDef): Set<string> {
  const skip = new Set<string>();
  for (const id of rig.order) {
    const def = rig.bones[id];
    if (def.parent) {
      // 父子骨段在关节处相接：跳过直接父子对
      skip.add([id, def.parent].sort().join('|'));
    }
  }
  return skip;
}

/* ---------------- 手部链求解 + 防穿模松弛 ---------------- */

export interface HandSolveInput {
  side: HandSide;
  wrist: Vec3;
  palmNormal: Vec3;
  fingerDir: Vec3;
  shape: HandShape;
  safe?: boolean;
}

export interface FingerChainGeom {
  finger: FingerName;
  side: HandSide;
  /** 手本地坐标 4 点：MCP/PIP/DIP/tip */
  jointsLocal: Vec3[];
  dirsLocal: Vec3[];
  curlRad: number[];
  lengths: [number, number, number];
  radii: [number, number, number];
}

export interface HandChainResult {
  qHand: Quat;
  basis: { x: Vec3; y: Vec3; z: Vec3 };
  chains: FingerChainGeom[];
  /** 手本地胶囊（含手掌代理） */
  localCapsules: Capsule[];
}

function handBasis(palmNormal: Vec3, fingerDir: Vec3): { x: Vec3; y: Vec3; z: Vec3; q: Quat } {
  const y = V.norm(fingerDir);
  let z = V.sub(palmNormal, V.scale(y, V.dot(palmNormal, y)));
  if (V.len(z) < 1e-6) z = [0, 0, 1];
  z = V.norm(z);
  const x = V.norm(V.cross(y, z));
  return { x, y, z, q: Q.fromBasis(x, y, z) };
}

/** 由掌心法向 + 手指指向构造稳定正交的手部旋转（供过渡 slerp 使用） */
export function handBasisQuat(palmNormal: Vec3, fingerDir: Vec3): Quat {
  return handBasis(palmNormal, fingerDir).q;
}

function buildHandLocalCapsules(chains: FingerChainGeom[], palmLen: number): Capsule[] {
  const caps: Capsule[] = [
    { id: 'palm', a: [0, 0, 0], b: [0, palmLen, 0], r: RADIUS.palm, group: 'palm', tag: 'palm' },
  ];
  for (const ch of chains) {
    for (let j = 0; j < 3; j++) {
      caps.push({
        id: `cap:${ch.side}:${ch.finger}:${j}`,
        a: ch.jointsLocal[j],
        b: ch.jointsLocal[j + 1],
        r: ch.radii[j],
        group: 'finger',
        tag: `finger:${ch.side}:${ch.finger}:${j}`,
      });
    }
  }
  return caps;
}

/** 求解一只手的手指链；safe=true 时做确定性碰撞松弛，保证不穿模 */
export function solveHand(input: HandSolveInput): HandChainResult {
  const rig = getRig();
  const basis = handBasis(input.palmNormal, input.fingerDir);
  const layout = rig.layout[input.side];
  const m = input.side === 'L' ? 1 : -1;

  // 每根手指的弯曲倍率（松弛用）与展开增量
  const curlMul: Record<FingerName, number> = { thumb: 1, index: 1, middle: 1, ring: 1, pinky: 1 };
  const spreadAdd: Record<FingerName, number> = { thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 };

  const computeChains = (): FingerChainGeom[] =>
    layout.map((fl) => {
      const maxC = MAX_CURL[fl.finger];
      const curlRad: number[] = [0, 1, 2].map((j) => {
        const v = clamp(input.shape.curl[`${fl.finger}${j}`] ?? 0, 0, 1);
        return v * maxC[j] * curlMul[fl.finger];
      });
      // 基方向：规范布局方向 + 手型并拢/展开 + 松弛展开。
      // 注意：fl.root[0] 已按左右手镜像，展开旋转在手本地坐标系进行，
      // 正 x（拇指侧）手指应向 +X 展开：绕 +Z 的正角把 +Y 转向 -X，故符号取 -sign(rootX)。
      const close = clamp(input.shape.fingerClose ?? 0.5, 0, 1);
      const spreadAmount = (1 - close) * 0.20 + spreadAdd[fl.finger];
      const base = V.clone(fl.baseDir);
      const rootSign = fl.root[0] >= 0 ? 1 : -1;
      const spreadAng = -rootSign * spreadAmount * (fl.finger === 'thumb' ? 0.7 : 1);
      const d0 = Q.rotate(Q.fromAxisAngle([0, 0, 1], spreadAng), base);

      const axis = V.norm(V.cross(d0, [0, 0, 1] as Vec3)); // 弯曲轴（手本地）
      const jointsLocal: Vec3[] = [V.clone(fl.root)];
      const dirsLocal: Vec3[] = [];
      let p = V.clone(fl.root);
      let cum = 0;
      for (let j = 0; j < 3; j++) {
        cum += curlRad[j];
        const dj = Q.rotate(Q.fromAxisAngle(axis, cum), d0);
        dirsLocal.push(dj);
        p = V.add(p, V.scale(dj, fl.lengths[j]));
        jointsLocal.push(V.clone(p));
      }
      return {
        finger: fl.finger, side: input.side, jointsLocal, dirsLocal, curlRad,
        lengths: fl.lengths, radii: fl.radii,
      };
    });

  let chains = computeChains();
  if (input.safe !== false) {
    // 确定性松弛：最多 16 轮，按穿透对削减相关手指弯曲 / 增加展开
    for (let iter = 0; iter < 16; iter++) {
      const localCaps = buildHandLocalCapsules(chains, L.palm);
      const skip = new Set<string>();
      // 相邻指节跳过 + 近端指节与手掌跳过
      for (const ch of chains) {
        for (let j = 0; j < 2; j++) {
          skip.add([`cap:${ch.side}:${ch.finger}:${j}`, `cap:${ch.side}:${ch.finger}:${j + 1}`].sort().join('|'));
        }
        skip.add([`cap:${ch.side}:${ch.finger}:0`, 'palm'].sort().join('|'));
      }
      const hits = detectCapsuleCollisions(localCaps, 0.0025, skip);
      if (hits.length === 0) break;
      const touched = new Set<FingerName>();
      for (const h of hits) {
        for (const id of [h.a, h.b]) {
          const mm = id.match(/^cap:[LR]:(\w+):\d$/);
          if (mm) touched.add(mm[1] as FingerName);
        }
      }
      for (const f of touched) {
        curlMul[f] *= 0.88;
        spreadAdd[f] = Math.min(0.35, spreadAdd[f] + 0.05);
      }
      chains = computeChains();
    }
  }

  const localCapsules = buildHandLocalCapsules(chains, L.palm);
  return { qHand: basis.q, basis: { x: basis.x, y: basis.y, z: basis.z }, chains, localCapsules };
}

/** 手部本地点/方向 → 世界 */
export function handLocalToWorld(hand: HandChainResult, wrist: Vec3, local: Vec3): Vec3 {
  return V.add(wrist, Q.rotate(hand.qHand, local));
}

/* ---------------- 两骨 IK ---------------- */

function solveTwoBoneIK(S: Vec3, W: Vec3, l1: number, l2: number, poleHint: Vec3): { E: Vec3; d1: Vec3; d2: Vec3 } {
  const d = V.sub(W, S);
  let dist = V.len(d);
  const maxR = l1 + l2 - 0.002;
  const minR = Math.abs(l1 - l2) + 0.002;
  dist = clamp(dist, minR, maxR);
  const dir = V.norm(d);
  const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  let pole = V.sub(poleHint, V.scale(dir, V.dot(poleHint, dir)));
  if (V.len(pole) < 1e-6) pole = [0, 0, 1];
  pole = V.norm(pole);
  const E = V.add(S, V.add(V.scale(dir, a), V.scale(pole, h)));
  const d1 = V.norm(V.sub(E, S));
  const d2 = V.norm(V.sub(W, E));
  return { E, d1, d2 };
}

/* ---------------- 整帧求解 ---------------- */

export interface TorsoSolve {
  headPitch?: number; headYaw?: number; headRoll?: number;
  breath?: number; // 已计算的呼吸正弦值 -1..1
}

export interface FrameSolveInput {
  hands: Record<HandSide, HandSolveInput>;
  torso?: TorsoSolve;
  /** 是否做最终全身碰撞检测 */
  checkCollision?: boolean;
}

export interface SolvedFrame {
  pose: PoseFrame;
  worldPos: Record<BoneId, Vec3>;
  worldQuat: Record<BoneId, Quat>;
  capsules: Capsule[];
  spheres: Sphere[];
  collisions: PairHit[];
  handResults: Record<HandSide, HandChainResult>;
}

const BODY_Z_REF: Vec3 = [0, 0, 1];

/** 对一个完整本地姿态做 FK + 胶囊 + 全身碰撞检测（录制关键帧直采路径共用） */
export function evaluatePose(pose: PoseFrame, checkCollision = true): {
  worldPos: Record<BoneId, Vec3>;
  worldQuat: Record<BoneId, Quat>;
  capsules: Capsule[];
  spheres: Sphere[];
  collisions: PairHit[];
} {
  const rig = getRig();
  const fk = fkPose(rig, pose);
  const capsules = boneCapsules(rig, fk.worldPos, fk.worldQuat);
  const spheres = bodySpheres(rig, fk.worldPos, fk.worldQuat);
  let collisions: PairHit[] = [];
  if (checkCollision) {
    const fingerCaps = capsules.filter((c) => c.group === 'finger');
    const palmCaps = capsules.filter((c) => c.group === 'palm');
    const handCaps = [...fingerCaps, ...palmCaps];

    // 1) 手部自碰撞（手指-手指、手指-手掌、双手之间）。
    //    跳过同指相邻节与“根节↔自己手掌”（骨骼父子关系，根关节本就嵌在掌内）。
    const handSkip = new Set<string>();
    for (const id of rig.order) {
      const def = rig.bones[id];
      if (def.parent && (def.group === 'finger' || def.group === 'hand')) {
        handSkip.add([id, def.parent].sort().join('|'));
      }
    }
    const handHits = detectCapsuleCollisions([...fingerCaps, ...palmCaps], 0.004, handSkip);

    // 2) 手/指 vs 身体代理（躯干 body、头颈 head、双臂 arm）。
    //    不做代理之间的互检（躯干/肩/臂在关节处天然相接，不属于穿模）。
    const bodyCaps = capsules.filter((c) => c.group === 'body' || c.group === 'head' || c.group === 'arm');
    const bodyHits: PairHit[] = [];
    for (const hc of handCaps) {
      for (const bc of bodyCaps) {
        // 跳过自己的掌↔前臂（腕关节共享端点）
        if (hc.group === 'palm') {
          const side = hc.id.endsWith('L') ? 'L' : 'R';
          if (bc.id === `forearm${side}`) continue;
        }
        // 拇指根（thumb0）解剖上紧邻腕部/桡侧，与同侧前臂代理的重叠属关节区
        const thumbRoot = hc.id.match(/^thumb([LR])0$/);
        if (thumbRoot && bc.id === `forearm${thumbRoot[1]}`) continue;
        const { dist } = segmentSegmentDistance(hc.a, hc.b, bc.a, bc.b);
        const gap = dist - hc.r - bc.r;
        if (gap < -0.004) {
          bodyHits.push({ a: hc.id, b: bc.id, gap, penetration: -gap, groupA: hc.group, groupB: bc.group });
        }
      }
    }
    const sphereHits = detectCapsuleSphereCollisions(handCaps, spheres, 0.004);

    collisions = [...handHits, ...bodyHits, ...sphereHits].sort((a, b) => b.penetration - a.penetration);
  }
  return { worldPos: fk.worldPos, worldQuat: fk.worldQuat, capsules, spheres, collisions };
}

export function solveFrame(input: FrameSolveInput): SolvedFrame {
  const rig = getRig();
  const pose: PoseFrame = {};
  const wp: Partial<Record<BoneId, Vec3>> = {};
  const wq: Partial<Record<BoneId, Quat>> = {};

  const setLocal = (id: BoneId, localQ: Quat) => {
    const def = rig.bones[id];
    pose[id] = Q.normalize(localQ);
    const parent = def.parent;
    if (!parent) {
      wp[id] = V.clone(def.localPos);
      wq[id] = pose[id]!;
    } else {
      const pq = wq[parent]!;
      wp[id] = V.add(wp[parent]!, Q.rotate(pq, def.localPos));
      wq[id] = Q.normalize(Q.mul(pq, pose[id]!));
    }
  };

  /** 以“期望世界旋转”设置骨骼（自动换算本地），并推进 FK */
  const setWorld = (id: BoneId, qw: Quat) => {
    const def = rig.bones[id];
    if (!def.parent) {
      setLocal(id, qw);
    } else {
      const pqw = wq[def.parent]!;
      setLocal(id, Q.normalize(Q.mul(Q.conjugate(pqw), qw)));
    }
  };

  // ---- 躯干链（含呼吸/头部表情偏移） ----
  const torso = input.torso ?? {};
  const breath = torso.breath ?? 0;
  const breathQ = Q.fromAxisAngle([1, 0, 0], breath * 0.012);
  setWorld('spine', Q.mul(breathQ, rig.bones.spine.restLocalQuat));
  setWorld('chest', Q.mul(Q.fromAxisAngle([1, 0, 0], breath * 0.008), rig.bones.chest.restLocalQuat));
  setWorld('neck', Q.mul(Q.fromEulerXYZ((torso.headPitch ?? 0) * 0.5, (torso.headYaw ?? 0) * 0.4, (torso.headRoll ?? 0) * 0.5), rig.bones.neck.restLocalQuat));
  setWorld('head', Q.mul(Q.fromEulerXYZ(torso.headPitch ?? 0, torso.headYaw ?? 0, torso.headRoll ?? 0), rig.bones.head.restLocalQuat));
  setWorld('shoulderL', rig.bones.shoulderL.restLocalQuat);
  setWorld('shoulderR', rig.bones.shoulderR.restLocalQuat);

  const handResults = {} as Record<HandSide, HandChainResult>;

  for (const side of ['L', 'R'] as HandSide[]) {
    const hi = input.hands[side];
    const sx = side === 'L' ? 1 : -1;

    // 肩点 S = upperArm 骨原点（由锁骨 FK 得到）
    const upperId = `upperArm${side}` as BoneId;
    const shoulderId = `shoulder${side}` as BoneId;
    const S = V.add(wp[shoulderId]!, Q.rotate(wq[shoulderId]!, rig.bones[upperId].localPos));

    const handRes = solveHand(hi);
    handResults[side] = handRes;

    // 腕目标可达性钳制由 IK 内部处理
    const poleHint: Vec3 = [0.35 * sx, -0.85, -0.28];
    const ik = solveTwoBoneIK(S, hi.wrist, L.upperArm, L.forearm, poleHint);

    // 上臂 / 前臂世界旋转（+Y 对齐段方向）
    setWorld(upperId, basisQuat(ik.d1, BODY_Z_REF));
    setWorld(`forearm${side}` as BoneId, basisQuat(ik.d2, BODY_Z_REF));
    // 手世界旋转 = 朝向基
    setWorld(`hand${side}` as BoneId, handRes.qHand);

    // 手指世界旋转
    for (const ch of handRes.chains) {
      for (let j = 0; j < 3; j++) {
        const bid = fingerBoneId(side, ch.finger, j);
        const wj0 = handLocalToWorld(handRes, hi.wrist, ch.jointsLocal[j]);
        const wj1 = handLocalToWorld(handRes, hi.wrist, ch.jointsLocal[j + 1]);
        const dirW = V.norm(V.sub(wj1, wj0));
        // Z 参考取掌心世界方向
        const zRef = Q.rotate(handRes.qHand, [0, 0, 1] as Vec3);
        setWorld(bid, basisQuat(dirW, zRef));
      }
    }
  }

  // ---- 权威 FK + 碰撞（用完整 pose 重算，保证与最终应用一致） ----
  const evalResult = evaluatePose(pose, input.checkCollision !== false);

  return {
    pose,
    worldPos: evalResult.worldPos,
    worldQuat: evalResult.worldQuat,
    capsules: evalResult.capsules,
    spheres: evalResult.spheres,
    collisions: evalResult.collisions,
    handResults,
  };
}

/** 静止中性手目标（非活动手/过渡端点使用）；palmNormal 与 fingerDir 必须近似正交 */
export function neutralHandTarget(side: HandSide): HandSolveInput {
  const sx = side === 'L' ? 1 : -1;
  return {
    side,
    wrist: [0.17 * sx, 1.02, 0.27],
    // 手指朝向前下方；掌心朝向上前方（两向量点积≈0，基架稳定）
    palmNormal: V.norm([0.05 * sx, 0.78, 0.62]),
    fingerDir: V.norm([0.14 * sx, -0.62, 0.77]),
    shape: relaxedShape(),
    safe: true,
  };
}

/** 放松手型（半开，手指自然微弯） */
export function relaxedShape(): HandShape {
  const curl: Record<string, number> = {};
  for (const f of FINGERS) {
    const base = f === 'thumb' ? 0.25 : 0.12;
    curl[`${f}0`] = base;
    curl[`${f}1`] = base + 0.08;
    curl[`${f}2`] = base + 0.12;
  }
  return { curl, thumbSpread: 0.5, fingerClose: 0.35 };
}
