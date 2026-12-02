/**
 * 时间线采样层：把 CompiledTimeline 的块采样为每帧的骨骼姿态 + 表情运行时状态。
 * 纯函数、无时钟/随机依赖：同一 t 永远得到同一 FrameState —— 确定性三承诺之一。
 */
import {
  V, Q, clamp, lerp, smoothstep, easeInOutCubic, easeOutCubic, stableHash, type Vec3,
} from './math';
import {
  solveFrame, evaluatePose, fkPose,
  neutralHandTarget, handBasisQuat,
  type HandSolveInput, type FrameSolveInput, type SolvedFrame,
} from './rig';
import { faceFor } from './words';
import type {
  CompiledTimeline, FaceBinding, FrameEndpoints, HandShape, HandTargetSnapshot,
  PoseFrame, RecordedClip, SignWord, TimelineBlock, Viseme,
} from './types';
import { segmentSegmentDistance, pointSegmentDistance, type Capsule, type PairHit } from './collision';
import type { BoneId } from './types';

export interface FaceRuntime {
  expression: FaceBinding['expression'];
  browRaise: number;
  browFurrow: number;
  mouthSmile: number;
  mouthOpen: number;
  eyeClose: number;
  blink: number;
  headPitch: number;
  headYaw: number;
  headRoll: number;
  viseme: Viseme;
}

export interface FrameState {
  time: number;
  phase: 'action' | 'transition';
  label?: string;
  text?: string;
  pose: PoseFrame;
  worldPos: Record<BoneId, Vec3>;
  worldQuat: Record<BoneId, [number, number, number, number]>;
  capsules: Capsule[];
  collisions: PairHit[];
  face: FaceRuntime;
  maxPenetration: number;
}

export const NEUTRAL_FACE: FaceBinding = faceFor('neutral', '');

/* ---------------- 运动关键帧采样 ---------------- */

const EASE_FNS: Record<string, (t: number) => number> = {
  linear: (t) => t,
  smooth: smoothstep,
  easeInOut: easeInOutCubic,
  easeOut: (t) => 1 - Math.pow(1 - t, 3),
};

function sampleEase(ease: string | undefined, f: number): number {
  return (EASE_FNS[ease ?? 'smooth'] ?? smoothstep)(clamp(f, 0, 1));
}

/** 在词条运动关键帧上采样 u∈[0,1]，得到每只手的目标快照 */
export function wordHandsAt(word: SignWord, u: number): {
  L: HandTargetSnapshot; R: HandTargetSnapshot;
} {
  const keys = word.motion;
  const uk = clamp(u, 0, 1);
  let i0 = 0;
  for (let i = 0; i < keys.length - 1; i++) {
    if (uk >= keys[i].t && uk <= keys[i + 1].t) { i0 = i; break; }
    i0 = keys.length - 2;
  }
  const k0 = keys[i0];
  const k1 = keys[Math.min(i0 + 1, keys.length - 1)];
  const span = Math.max(1e-6, k1.t - k0.t);
  const f = sampleEase(k1.ease, (uk - k0.t) / span);

  // 朝向在关键帧之间平滑插值（向量 nlerp + 腕扭 lerp），避免腕扭跳变
  const o0 = { ...word.orientation, ...(k0.orient ?? {}) };
  const o1 = { ...word.orientation, ...(k1.orient ?? {}) };
  let pn = V.norm(V.lerp(V.norm(o0.palmNormal), V.norm(o1.palmNormal), f));
  let fd = V.norm(V.lerp(V.norm(o0.fingerDir), V.norm(o1.fingerDir), f));
  const twist = lerp(o0.twist ?? 0, o1.twist ?? 0, f);
  if (Math.abs(twist) > 1e-6) {
    pn = V.norm(Q.rotate(Q.fromAxisAngle(fd, twist), pn));
  }

  const shape: HandShape = k1.shape ?? k0.shape ?? word.shape;

  const sideSnapshot = (side: 'left' | 'right'): HandTargetSnapshot => {
    const base = side === 'left' ? word.position.left : word.position.right;
    const p0 = k0.pos?.[side] ?? base;
    const p1 = k1.pos?.[side] ?? base;
    const wrist = V.lerp(p0, p1, f);
    return { wrist, palmNormal: pn, fingerDir: fd, shape };
  };

  const snaps = { L: sideSnapshot('left'), R: sideSnapshot('right') };
  // 单主动词：非活动手回到中性放松位（词库的左右坐标仅用于 both 词/镜像参考）
  if (word.position.active === 'right') snaps.L = neutralSnapshot('L');
  else if (word.position.active === 'left') snaps.R = neutralSnapshot('R');
  return snaps;
}

/** 中性手快照（与 rig.neutralHandTarget 同源） */
export function neutralSnapshot(side: 'L' | 'R'): HandTargetSnapshot {
  const h = neutralHandTarget(side);
  return { wrist: V.clone(h.wrist), palmNormal: h.palmNormal, fingerDir: h.fingerDir, shape: h.shape };
}

/** 词条在 u 时刻的完整端点快照（含表情） */
export function wordEndpointsAt(word: import('./types').SignWord, u: number, face: FaceBinding): FrameEndpoints {
  const hands = wordHandsAt(word, u);
  return { hands, face };
}

export function neutralEndpoints(): FrameEndpoints {
  const toSnap = (h: ReturnType<typeof neutralHandTarget>): HandTargetSnapshot => ({
    wrist: V.clone(h.wrist),
    palmNormal: h.palmNormal,
    fingerDir: h.fingerDir,
    shape: h.shape,
  });
  return {
    hands: { L: toSnap(neutralHandTarget('L')), R: toSnap(neutralHandTarget('R')) },
    face: NEUTRAL_FACE,
  };
}

/* ---------------- 手型 / 快照插值（过渡） ---------------- */

function blendShape(a: HandShape, b: HandShape, e: number): HandShape {
  const curl: Record<string, number> = {};
  const keys = new Set([...Object.keys(a.curl), ...Object.keys(b.curl)]);
  for (const k of keys) curl[k] = lerp(a.curl[k] ?? 0, b.curl[k] ?? 0, e);
  return {
    curl,
    thumbSpread: lerp(a.thumbSpread, b.thumbSpread, e),
    fingerClose: lerp(a.fingerClose, b.fingerClose, e),
  };
}

function blendSnapshot(a: HandTargetSnapshot, b: HandTargetSnapshot, e: number, arc: boolean): HandTargetSnapshot {
  const wrist = V.lerp(a.wrist, b.wrist, e);
  if (arc) {
    const d = V.dist(a.wrist, b.wrist);
    const h = clamp(d * 0.14, 0.015, 0.07);
    const lift = Math.sin(Math.PI * e) * h;
    wrist[1] += lift;
    wrist[2] += lift * 0.6;
  }
  // 朝向走四元数最短弧 slerp，保证过渡中基架始终正交、不出现向量近并行的扭曲姿态
  const q = Q.slerp(handBasisQuat(a.palmNormal, a.fingerDir), handBasisQuat(b.palmNormal, b.fingerDir), e);
  // 手型（手指卷曲）比位置更早完成过渡，避免大角度转腕时握拳手指扫过前臂
  const shapeE = easeOutCubic(e);
  return {
    wrist,
    palmNormal: Q.rotate(q, [0, 0, 1]),
    fingerDir: Q.rotate(q, [0, 1, 0]),
    shape: blendShape(a.shape, b.shape, shapeE),
  };
}

/* ---------------- 表情运行时 ---------------- */

const VISEME_OPEN: Record<Viseme, number> = {
  rest: 0.02, A: 0.95, I: 0.32, U: 0.45, E: 0.55, O: 0.7,
  M: 0.02, B: 0.02, P: 0.02, F: 0.18, S: 0.12, T: 0.15,
  N: 0.12, L: 0.15, K: 0.2, CH: 0.25, TH: 0.2,
};

/** 确定性眨眼脉冲（周期 3.7s） */
export function blinkAt(time: number): number {
  const period = 3.7;
  const phase = ((time % period) + period) % period;
  if (phase < 0.16) return Math.sin((phase / 0.16) * Math.PI);
  return 0;
}

/** 疑问眉部动作包络：抬 → 保持 → 落（在词条动作内产生可见运动） */
function questionEnvelope(u: number): number {
  const up = smoothstep(u / 0.18);
  const down = 1 - smoothstep((u - 0.62) / 0.38);
  return clamp(up * down, 0, 1);
}

function visemeMouth(visemes: Viseme[], u: number, biasOpen: number): { viseme: Viseme; open: number } {
  if (visemes.length === 0) return { viseme: 'rest', open: biasOpen };
  const slot = clamp(u, 0, 0.9999) * visemes.length;
  const i0 = Math.floor(slot);
  const f = smoothstep(slot - i0);
  const cur = visemes[Math.min(i0, visemes.length - 1)];
  const nxt = visemes[Math.min(i0 + 1, visemes.length - 1)];
  const open = lerp(VISEME_OPEN[cur], VISEME_OPEN[nxt], f);
  return { viseme: cur, open: clamp(open * 0.85 + biasOpen * 0.35, 0, 1) };
}

export function runtimeFromFace(face: FaceBinding, u: number, time: number, questionMotion: boolean): FaceRuntime {
  let browRaise = face.browRaise;
  if (questionMotion) {
    const env = questionEnvelope(u);
    if (face.expression === 'question') {
      browRaise = face.browRaise * (0.55 + 0.45 * env);
    } else {
      browRaise = Math.max(face.browRaise, 0.78 * env);
    }
  }
  const vm = visemeMouth(face.visemes, u, face.mouthOpen);
  const blink = blinkAt(time);
  return {
    expression: face.expression,
    browRaise: clamp(browRaise, -1, 1),
    browFurrow: face.browFurrow,
    mouthSmile: face.mouthSmile,
    mouthOpen: vm.open,
    eyeClose: clamp(face.eyeClose + blink * 0.92, 0, 1),
    blink,
    headPitch: face.headPitch,
    headYaw: face.headYaw,
    headRoll: face.headRoll,
    viseme: vm.viseme,
  };
}

function runtimeBlendedFace(a: FaceBinding, b: FaceBinding, e: number, time: number): FaceRuntime {
  const blink = blinkAt(time);
  return {
    expression: e < 0.5 ? a.expression : b.expression,
    browRaise: lerp(a.browRaise, b.browRaise, e),
    browFurrow: lerp(a.browFurrow, b.browFurrow, e),
    mouthSmile: lerp(a.mouthSmile, b.mouthSmile, e),
    mouthOpen: lerp(a.mouthOpen, b.mouthOpen, e) * 0.25,
    eyeClose: clamp(lerp(a.eyeClose, b.eyeClose, e) + blink * 0.92, 0, 1),
    blink,
    headPitch: lerp(a.headPitch, b.headPitch, e),
    headYaw: lerp(a.headYaw, b.headYaw, e),
    headRoll: lerp(a.headRoll, b.headRoll, e),
    viseme: 'rest',
  };
}

/* ---------------- 录制剪辑回放 ---------------- */

/** 采样录制的关键帧剪辑（clipTime 秒），四元数 slerp，确定性 */
export function sampleRecordedClip(clip: RecordedClip, clipTime: number): PoseFrame {
  const kfs = [...clip.keyframes].sort((a, b) => a.time - b.time);
  if (kfs.length === 0) return {};
  const t = clamp(clipTime, 0, clip.duration || kfs[kfs.length - 1].time);
  let i = 0;
  for (let k = 0; k < kfs.length - 1; k++) {
    if (t >= kfs[k].time && t <= kfs[k + 1].time) { i = k; break; }
    i = kfs.length - 2;
  }
  const k0 = kfs[i];
  const k1 = kfs[Math.min(i + 1, kfs.length - 1)];
  const span = Math.max(1e-6, k1.time - k0.time);
  const f = smoothstep((t - k0.time) / span);
  const out: PoseFrame = {};
  const ids = new Set([...Object.keys(k0.pose), ...Object.keys(k1.pose)]);
  for (const id of ids) {
    const q0 = k0.pose[id as BoneId];
    const q1 = k1.pose[id as BoneId];
    if (q0 && q1) out[id as BoneId] = Q.slerp(q0, q1, f);
    else out[id as BoneId] = (q0 ?? q1)!;
  }
  return out;
}

/* ---------------- 时间线采样主入口 ---------------- */

function buildHandInputs(hands: { L: HandTargetSnapshot; R: HandTargetSnapshot }): Record<'L' | 'R', HandSolveInput> {
  return {
    L: { side: 'L', wrist: hands.L.wrist, palmNormal: hands.L.palmNormal, fingerDir: hands.L.fingerDir, shape: hands.L.shape, safe: true },
    R: { side: 'R', wrist: hands.R.wrist, palmNormal: hands.R.palmNormal, fingerDir: hands.R.fingerDir, shape: hands.R.shape, safe: true },
  };
}

function sideOfCapId(id: string): 'L' | 'R' | null {
  const m = id.match(/([LR])\d*$/);
  return m ? (m[1] as 'L' | 'R') : null;
}

/**
 * 求解 + 确定性碰撞安全网：单手内部已由 solveHand 松弛；
 * 若仍存在跨手或手-身体穿透，按碰撞中点方向微调腕部目标后重解（最多 3 轮，纯确定性）。
 */
function scaleShapeCurls(shape: HandShape, factor: number): HandShape {
  const curl: Record<string, number> = {};
  for (const [k, v] of Object.entries(shape.curl)) curl[k] = v * factor;
  return { ...shape, curl };
}

function solveGuarded(input: FrameSolveInput): SolvedFrame {
  const ownArm = (side: 'L' | 'R', id: string) =>
    id === `forearm${side}` || id === `upperArm${side}` || id === `shoulder${side}`;
  // 累计腕部推挤偏移与手指展开系数（每轮从原始输入重建，保证确定性且不重复缩放）
  const wristOffset: Record<'L' | 'R', Vec3> = { L: [0, 0, 0], R: [0, 0, 0] };
  let curlScale = 1;
  let result = solveFrame(input);

  for (let iter = 0; iter < 6; iter++) {
    if (result.collisions.length === 0) break;
    const capsuleById = new Map(result.capsules.map((c) => [c.id, c]));
    const sphereById = new Map(result.spheres.map((s) => [s.id, s]));
    const push: Record<'L' | 'R', Vec3> = { L: [0, 0, 0], R: [0, 0, 0] };
    let touched = false;
    let ownArmHit = false;

    const pushHand = (side: 'L' | 'R', away: Vec3, depth: number) => {
      push[side] = V.add(push[side], V.scale(V.norm(away), Math.max(depth, 0.005) * 1.1));
      touched = true;
    };

    for (const h of result.collisions) {
      const ca = capsuleById.get(h.a);
      const cb = capsuleById.get(h.b);
      const sa = sideOfCapId(h.a);
      const sb = sideOfCapId(h.b);
      const aHand = h.groupA === 'finger' || h.groupA === 'palm';
      const bHand = h.groupB === 'finger' || h.groupB === 'palm';
      const handA = sa && aHand ? sa : null;
      const handB = sb && bHand ? sb : null;

      if ((h.groupB === 'arm' && handA && ownArm(handA, h.b)) ||
          (h.groupA === 'arm' && handB && ownArm(handB, h.a))) {
        ownArmHit = true;
      }

      if (ca && cb) {
        const { c1, c2 } = segmentSegmentDistance(ca.a, ca.b, cb.a, cb.b);
        if (handA && handB && handA !== handB) {
          // 跨手：双向推开
          pushHand(handA, V.sub(c1, c2), h.penetration);
          pushHand(handB, V.sub(c2, c1), h.penetration);
        } else if (handA && !handB) {
          // 手 vs 身体代理；自己同侧手臂交给 curl 展开处理
          if (!(h.groupB === 'arm' && ownArm(handA, h.b))) pushHand(handA, V.sub(c1, c2), h.penetration);
        } else if (handB && !handA) {
          if (!(h.groupA === 'arm' && ownArm(handB, h.a))) pushHand(handB, V.sub(c2, c1), h.penetration);
        }
      } else {
        // 胶囊 vs 身体球（头，锚定）
        const handCap = ca ?? cb;
        const sphere = sphereById.get(ca ? h.b : h.a);
        if (handCap && sphere) {
          const { closest } = pointSegmentDistance(sphere.c, handCap.a, handCap.b);
          if (ca && handA) pushHand(handA, V.sub(closest, sphere.c), h.penetration);
          else if (cb && handB) pushHand(handB, V.sub(closest, sphere.c), h.penetration);
        }
      }
    }

    if (ownArmHit && curlScale > 0.2) {
      curlScale *= 0.8;
      touched = true;
    }
    if (!touched) break;

    wristOffset.L = V.add(wristOffset.L, push.L);
    wristOffset.R = V.add(wristOffset.R, push.R);
    const cur: FrameSolveInput = {
      ...input,
      hands: {
        L: {
          ...input.hands.L,
          wrist: V.add(input.hands.L.wrist, wristOffset.L),
          shape: scaleShapeCurls(input.hands.L.shape, curlScale),
        },
        R: {
          ...input.hands.R,
          wrist: V.add(input.hands.R.wrist, wristOffset.R),
          shape: scaleShapeCurls(input.hands.R.shape, curlScale),
        },
      },
    };
    result = solveFrame(cur);
  }
  return result;
}

function maxPen(collisions: PairHit[]): number {
  return collisions.reduce((m, h) => Math.max(m, h.penetration), 0);
}

/** 采样时间线 t 秒处的完整帧（纯函数） */
export function sampleTimeline(tl: CompiledTimeline, time: number): FrameState {
  const t = clamp(time, 0, tl.duration);
  let block: TimelineBlock = tl.blocks[tl.blocks.length - 1];
  let local = 1;
  for (const b of tl.blocks) {
    if (t >= b.start && t <= b.end + 1e-9) { block = b; local = b.end > b.start ? clamp((t - b.start) / (b.end - b.start), 0, 1) : 0; break; }
  }

  const breath = Math.sin(t * 1.15);

  if (block.kind === 'action') {
    const u = local;
    if (block.word.recordedClip) {
      // 录入剪辑路径：直接回放骨骼关键帧
      const clip = block.word.recordedClip;
      const pose = sampleRecordedClip(clip, u * clip.duration);
      const evalR = evaluatePose(pose, true);
      const face = runtimeFromFace(block.face, u, t, block.question);
      return {
        time: t, phase: 'action', text: block.text, label: block.text,
        pose, ...evalR, face, maxPenetration: maxPen(evalR.collisions),
      };
    }
    const hands = wordHandsAt(block.word, u);
    const face = runtimeFromFace(block.face, u, t, block.question);
    const solved = solveGuarded({
      hands: buildHandInputs(hands),
      torso: { headPitch: face.headPitch, headYaw: face.headYaw, headRoll: face.headRoll, breath },
      checkCollision: true,
    });
    return {
      time: t, phase: 'action', text: block.text, label: block.text,
      pose: solved.pose, worldPos: solved.worldPos, worldQuat: solved.worldQuat,
      capsules: solved.capsules, collisions: solved.collisions,
      face, maxPenetration: maxPen(solved.collisions),
    };
  }

  // 过渡块：端点快照平滑插值（带弧线）
  const e = easeInOutCubic(local);
  const blended = {
    L: blendSnapshot(block.from.hands.L, block.to.hands.L, e, true),
    R: blendSnapshot(block.from.hands.R, block.to.hands.R, e, true),
  };
  const face = runtimeBlendedFace(block.from.face, block.to.face, e, t);
  const solved = solveFrame({
    hands: buildHandInputs(blended),
    torso: { headPitch: face.headPitch, headYaw: face.headYaw, headRoll: face.headRoll, breath },
    checkCollision: true,
  });
  return {
    time: t, phase: 'transition', label: block.label,
    pose: solved.pose, worldPos: solved.worldPos, worldQuat: solved.worldQuat,
    capsules: solved.capsules, collisions: solved.collisions,
    face, maxPenetration: maxPen(solved.collisions),
  };
}

/** 全时间轴碰撞校验（固定帧率采样），供预览页与导出前检查/Node 验证 */
export function validateTimeline(tl: CompiledTimeline, fps = 30): import('./types').CollisionReport {
  const frames = Math.max(1, Math.ceil(tl.duration * fps));
  const events: import('./types').CollisionEvent[] = [];
  let maxP = 0;
  let checked = 0;
  for (let i = 0; i <= frames; i++) {
    const t = Math.min(tl.duration, i / fps);
    const f = sampleTimeline(tl, t);
    checked++;
    maxP = Math.max(maxP, f.maxPenetration);
    for (const h of f.collisions) {
      let kind: import('./types').CollisionEvent['kind'];
      const groups = [h.groupA, h.groupB];
      if (groups.includes('body') || h.a === 'headSphere' || h.b === 'headSphere') {
        kind = groups.includes('finger') ? 'finger-body' : 'hand-body';
      } else if (h.groupA === 'finger' && h.groupB === 'finger') {
        kind = 'finger-finger';
      } else {
        kind = 'finger-palm';
      }
      events.push({ time: t, a: h.a, b: h.b, penetration: h.penetration, kind });
    }
  }
  return { framesChecked: checked, collisions: events, maxPenetration: maxP, ok: events.length === 0 };
}

/** 确定性自检：同一时间线两次采样的姿态指纹必须一致 */
export function poseStreamFingerprint(tl: CompiledTimeline, sampleCount = 64): string {
  const frames: unknown[] = [];
  for (let i = 0; i <= sampleCount; i++) {
    const t = (i / sampleCount) * tl.duration;
    const f = sampleTimeline(tl, t);
    frames.push({ t: Number(t.toFixed(4)), pose: f.pose });
  }
  return stableHash(frames);
}

// 保持 fkPose 引用（录制路径以外的工具复用）
export { fkPose };
