/**
 * 规范手型库：每种手型给出 5 指 × 3 关节的弯曲量 (0=伸直, 1=极限屈曲)。
 * 合成时经 rig.solveHand 的关节限位 + 确定性防穿模松弛，保证手指不穿模。
 */
import type { HandShape } from './types';
import { FINGERS } from './rig';

export type ShapeId =
  | 'open' | 'flat' | 'fist' | 'point' | 'victory' | 'three' | 'four'
  | 'thumbUp' | 'ok' | 'pinch' | 'claw' | 'gun' | 'six' | 'seven'
  | 'nine' | 'ten' | 'relaxed';

/** 由局部弯曲表补全 15 个关节 */
function mk(
  curl: Record<string, number>,
  thumbSpread = 0.5,
  fingerClose = 0.6,
): HandShape {
  const full: Record<string, number> = {};
  for (const f of FINGERS) {
    for (let j = 0; j < 3; j++) {
      const key = `${f}${j}`;
      full[key] = curl[key] ?? 0;
    }
  }
  return { curl: full, thumbSpread, fingerClose };
}

const FIST = mk({
  thumb0: 0.55, thumb1: 0.62, thumb2: 0.5,
  index0: 0.92, index1: 0.95, index2: 0.9,
  middle0: 0.94, middle1: 0.96, middle2: 0.92,
  ring0: 0.94, ring1: 0.96, ring2: 0.92,
  pinky0: 0.92, pinky1: 0.95, pinky2: 0.9,
}, 0.25, 1);

const CURLED_OTHERS = {
  thumb0: 0.7, thumb1: 0.72, thumb2: 0.6,
  middle0: 0.95, middle1: 0.96, middle2: 0.92,
  ring0: 0.95, ring1: 0.96, ring2: 0.92,
  pinky0: 0.93, pinky1: 0.95, pinky2: 0.9,
};

export const HAND_SHAPES: Record<ShapeId, HandShape> = {
  /** 五指张开 */
  open: mk({
    thumb0: 0.05, thumb1: 0.05, thumb2: 0.05,
    index0: 0.02, index1: 0.02, index2: 0.02,
    middle0: 0.02, middle1: 0.02, middle2: 0.02,
    ring0: 0.02, ring1: 0.02, ring2: 0.02,
    pinky0: 0.03, pinky1: 0.03, pinky2: 0.03,
  }, 0.95, 0.05),

  /** 五指并拢伸直（掌） */
  flat: mk({
    thumb0: 0.1, thumb1: 0.08, thumb2: 0.06,
    index0: 0.0, index1: 0.0, index2: 0.0,
    middle0: 0.0, middle1: 0.0, middle2: 0.0,
    ring0: 0.0, ring1: 0.0, ring2: 0.0,
    pinky0: 0.0, pinky1: 0.0, pinky2: 0.0,
  }, 0.55, 1),

  /** 握拳 */
  fist: FIST,

  /** 食指指物（数字 1 / 你 / 我） */
  point: mk({
    ...CURLED_OTHERS,
    index0: 0.0, index1: 0.0, index2: 0.0,
  }, 0.3, 1),

  /** V 字（数字 2 / 看） */
  victory: mk({
    ...CURLED_OTHERS,
    index0: 0.0, index1: 0.0, index2: 0.0,
    middle0: 0.0, middle1: 0.0, middle2: 0.0,
  }, 0.3, 0.85),

  /** 三指（数字 3） */
  three: mk({
    ...CURLED_OTHERS,
    index0: 0.0, index1: 0.0, index2: 0.0,
    middle0: 0.0, middle1: 0.0, middle2: 0.0,
    ring0: 0.0, ring1: 0.0, ring2: 0.0,
  }, 0.4, 0.9),

  /** 四指（数字 4） */
  four: mk({
    thumb0: 0.8, thumb1: 0.8, thumb2: 0.7,
    index0: 0, index1: 0, index2: 0,
    middle0: 0, middle1: 0, middle2: 0,
    ring0: 0, ring1: 0, ring2: 0,
    pinky0: 0, pinky1: 0, pinky2: 0,
  }, 0.3, 1),

  /** 竖拇指（赞 / 谢谢 / 男人） */
  thumbUp: mk({
    ...FIST.curl,
    thumb0: 0.05, thumb1: 0.05, thumb2: 0.05,
  }, 1.0, 1),

  /** OK 圈 */
  ok: mk({
    thumb0: 0.55, thumb1: 0.5, thumb2: 0.42,
    index0: 0.5, index1: 0.62, index2: 0.5,
    middle0: 0.12, middle1: 0.18, middle2: 0.2,
    ring0: 0.14, ring1: 0.2, ring2: 0.22,
    pinky0: 0.16, pinky1: 0.22, pinky2: 0.24,
  }, 0.45, 0.7),

  /** 捏（拇指食指相捏，其余微屈） */
  pinch: mk({
    thumb0: 0.62, thumb1: 0.55, thumb2: 0.45,
    index0: 0.6, index1: 0.72, index2: 0.58,
    middle0: 0.45, middle1: 0.55, middle2: 0.5,
    ring0: 0.5, ring1: 0.6, ring2: 0.55,
    pinky0: 0.55, pinky1: 0.62, pinky2: 0.58,
  }, 0.5, 0.7),

  /** 爪形（弯曲张开） */
  claw: mk({
    thumb0: 0.5, thumb1: 0.55, thumb2: 0.45,
    index0: 0.55, index1: 0.72, index2: 0.68,
    middle0: 0.58, middle1: 0.76, middle2: 0.72,
    ring0: 0.58, ring1: 0.76, ring2: 0.72,
    pinky0: 0.55, pinky1: 0.72, pinky2: 0.68,
  }, 0.7, 0.25),

  /** 枪形 / 八（拇指食指伸直，其余握拳） */
  gun: mk({
    ...CURLED_OTHERS,
    thumb0: 0.05, thumb1: 0.05, thumb2: 0.05,
    index0: 0.0, index1: 0.0, index2: 0.0,
  }, 1.0, 1),

  /** 六（拇指 + 小指伸出） */
  six: mk({
    thumb0: 0.05, thumb1: 0.05, thumb2: 0.05,
    index0: 0.95, index1: 0.96, index2: 0.92,
    middle0: 0.95, middle1: 0.96, middle2: 0.92,
    ring0: 0.95, ring1: 0.96, ring2: 0.92,
    pinky0: 0.0, pinky1: 0.0, pinky2: 0.0,
  }, 1.0, 0.9),

  /** 七（拇食中三尖相捏） */
  seven: mk({
    thumb0: 0.7, thumb1: 0.62, thumb2: 0.5,
    index0: 0.72, index1: 0.82, index2: 0.7,
    middle0: 0.62, middle1: 0.74, middle2: 0.66,
    ring0: 0.95, ring1: 0.96, ring2: 0.92,
    pinky0: 0.93, pinky1: 0.95, pinky2: 0.9,
  }, 0.5, 0.8),

  /** 九（食指钩状） */
  nine: mk({
    ...CURLED_OTHERS,
    index0: 0.45, index1: 0.85, index2: 0.8,
  }, 0.35, 1),

  /** 十（紧握拳） */
  ten: { ...FIST, curl: { ...FIST.curl } },

  /** 放松半开 */
  relaxed: mk({
    thumb0: 0.25, thumb1: 0.28, thumb2: 0.3,
    index0: 0.12, index1: 0.2, index2: 0.26,
    middle0: 0.12, middle1: 0.2, middle2: 0.28,
    ring0: 0.14, ring1: 0.22, ring2: 0.28,
    pinky0: 0.16, pinky1: 0.24, pinky2: 0.3,
  }, 0.5, 0.35),
};

export function getShape(id: string | ShapeId): HandShape {
  return HAND_SHAPES[id as ShapeId] ?? HAND_SHAPES.open;
}

export const SHAPE_LABELS: Record<ShapeId, string> = {
  open: '张开掌', flat: '并拢掌', fist: '握拳', point: '食指指',
  victory: 'V 字', three: '三指', four: '四指', thumbUp: '竖拇指',
  ok: 'OK', pinch: '捏合', claw: '爪形', gun: '枪形/八', six: '六',
  seven: '七', nine: '九钩', ten: '十字拳', relaxed: '放松',
};
