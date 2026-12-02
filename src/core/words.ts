/**
 * 内置测试词库：100 个常用新闻/生活词。
 * 每个词条完整保存四类核心数据：手型(shape)、位置(position)、运动(motion)、朝向(orientation)，
 * 以及表情口型绑定(face)。运动由确定性生成器从“位置基准 + 运动 id”展开为关键帧。
 */
import type {
  ExpressionKind, FaceBinding, HandOrientation, HandPosition, MotionKey,
  SignWord, Viseme,
} from './types';
import { getShape, type ShapeId } from './handShapes';
import type { HandSide } from './rig';
import { V, type Vec3 } from './math';

export const WORD_LIB_VERSION = 'seed-100-v1';
const SEED_EPOCH = 1700000000000;

/* ---------------- 位置预设（腕部目标，身体坐标系，米） ---------------- */
export type LocId =
  | 'neutral' | 'chest' | 'chestNear' | 'chestBoth' | 'face' | 'faceBoth' | 'forehead'
  | 'chin' | 'mouth' | 'cheek' | 'ear' | 'side' | 'waist' | 'headTop'
  | 'frontFar' | 'frontMid' | 'center' | 'shoulder' | 'lowFront';

const LOC_PRESETS: Record<LocId, { left: Vec3; right: Vec3; active: HandPosition['active'] }> = {
  neutral:   { left: [0.17, 1.02, 0.27], right: [-0.17, 1.02, 0.27], active: 'both' },
  chest:     { left: [0.14, 1.21, 0.30], right: [-0.14, 1.21, 0.30], active: 'right' },
  chestNear: { left: [0.13, 1.25, 0.20], right: [-0.13, 1.25, 0.20], active: 'right' },
  chestBoth: { left: [0.13, 1.21, 0.31], right: [-0.13, 1.21, 0.31], active: 'both' },
  face:      { left: [0.11, 1.50, 0.23], right: [-0.11, 1.50, 0.23], active: 'right' },
  faceBoth:  { left: [0.12, 1.50, 0.24], right: [-0.12, 1.50, 0.24], active: 'both' },
  forehead:  { left: [0.10, 1.66, 0.19], right: [-0.10, 1.66, 0.19], active: 'right' },
  chin:      { left: [0.11, 1.46, 0.25], right: [-0.11, 1.46, 0.25], active: 'right' },
  mouth:     { left: [0.09, 1.56, 0.23], right: [-0.09, 1.56, 0.23], active: 'right' },
  cheek:     { left: [0.13, 1.55, 0.20], right: [-0.13, 1.55, 0.20], active: 'right' },
  ear:       { left: [0.20, 1.58, 0.10], right: [-0.20, 1.58, 0.10], active: 'right' },
  side:      { left: [0.35, 1.12, 0.12], right: [-0.35, 1.12, 0.12], active: 'right' },
  waist:     { left: [0.15, 0.98, 0.28], right: [-0.15, 0.98, 0.28], active: 'right' },
  headTop:   { left: [0.10, 1.80, 0.13], right: [-0.10, 1.80, 0.13], active: 'right' },
  frontFar:  { left: [0.13, 1.30, 0.46], right: [-0.13, 1.30, 0.46], active: 'right' },
  frontMid:  { left: [0.12, 1.28, 0.38], right: [-0.12, 1.28, 0.38], active: 'right' },
  center:    { left: [0.07, 1.20, 0.33], right: [-0.07, 1.20, 0.33], active: 'both' },
  shoulder:  { left: [0.24, 1.40, 0.12], right: [-0.24, 1.40, 0.12], active: 'right' },
  lowFront:  { left: [0.12, 0.90, 0.30], right: [-0.12, 0.90, 0.30], active: 'right' },
};

/* ---------------- 朝向预设（掌心法线 + 手指指向 + 可选腕扭） ---------------- */
export type OrientId =
  | 'palmFront' | 'palmBack' | 'palmDown' | 'palmUp'
  | 'palmLeft' | 'palmRight' | 'pointForward' | 'pointSelf'
  | 'pointSideL' | 'pointSideR' | 'thumbChin';

const ORIENT_PRESETS: Record<OrientId, HandOrientation> = {
  palmFront:  { palmNormal: [0, 0, 1], fingerDir: [0, 1, 0] },
  palmBack:   { palmNormal: [0, 0, -1], fingerDir: [0, 1, 0] },
  palmDown:   { palmNormal: [0, -1, 0], fingerDir: [0, 0, 1] },
  palmUp:     { palmNormal: [0, 1, 0], fingerDir: [0, 0, 1] },
  palmLeft:   { palmNormal: [1, 0, 0], fingerDir: [0, 1, 0] },
  palmRight:  { palmNormal: [-1, 0, 0], fingerDir: [0, 1, 0] },
  pointForward: { palmNormal: [0, 1, 0], fingerDir: [0, 0, 1] },
  pointSelf:    { palmNormal: [0, 0.92, 0.2], fingerDir: [0, -0.18, -0.98] },
  pointSideL:   { palmNormal: [0, 0, 1], fingerDir: [1, 0, 0] },
  pointSideR:   { palmNormal: [0, 0, 1], fingerDir: [-1, 0, 0] },
  thumbChin:    { palmNormal: [0, 0, 1], fingerDir: [0, 1, 0], twist: 1.15 },
};

/* ---------------- 运动生成器 ---------------- */
export type MotionId =
  | 'static' | 'tap' | 'pat' | 'nod' | 'upDown' | 'raise' | 'lower'
  | 'leftRight' | 'drawLine' | 'circle' | 'circleH' | 'arc' | 'push'
  | 'pull' | 'moveForward' | 'wave' | 'shake' | 'rotate' | 'cross';

type Offset = [number, number, number];

/** 返回归一化时间 -> 偏移（身体坐标，米）与可选朝向覆盖 */
function motionTracks(id: MotionId, side: HandSide): Array<{ t: number; off?: Offset; orient?: Partial<HandOrientation>; ease?: MotionKey['ease'] }> {
  const sx = side === 'L' ? 1 : -1;
  switch (id) {
    case 'static':
      return [{ t: 0 }];
    case 'tap':
      return [
        { t: 0 },
        { t: 0.3, off: [0, -0.035, 0.02], ease: 'smooth' },
        { t: 0.55 },
        { t: 0.8, off: [0, -0.035, 0.02], ease: 'smooth' },
        { t: 1 },
      ];
    case 'pat':
      return [
        { t: 0 },
        { t: 0.35, off: [0, -0.05, 0.03], ease: 'smooth' },
        { t: 0.6 },
        { t: 0.8, off: [0, -0.05, 0.03], ease: 'smooth' },
        { t: 1 },
      ];
    case 'nod':
      return [
        { t: 0 }, { t: 0.25, off: [0, -0.025, 0] }, { t: 0.5 },
        { t: 0.75, off: [0, -0.025, 0] }, { t: 1 },
      ];
    case 'upDown':
      return [
        { t: 0 }, { t: 0.25, off: [0, 0.07, 0] }, { t: 0.5 },
        { t: 0.75, off: [0, -0.05, 0] }, { t: 1 },
      ];
    case 'raise':
      return [{ t: 0 }, { t: 1, off: [0, 0.15, 0.02], ease: 'easeInOut' }];
    case 'lower':
      return [{ t: 0, off: [0, 0.12, 0] }, { t: 1, off: [0, 0, 0] }];
    case 'leftRight':
      return [
        { t: 0 }, { t: 0.25, off: [0.07, 0, 0] }, { t: 0.5 },
        { t: 0.75, off: [-0.07, 0, 0] }, { t: 1 },
      ];
    case 'drawLine':
      return [
        { t: 0, off: [-0.11, 0, 0] }, { t: 0.5, off: [0, 0, 0] },
        { t: 1, off: [0.11, 0, 0], ease: 'easeInOut' },
      ];
    case 'circle':
      return [
        { t: 0 }, { t: 0.25, off: [0, 0.05, 0] }, { t: 0.5, off: [-0.05, 0, 0] },
        { t: 0.75, off: [0, -0.05, 0] }, { t: 1 },
      ];
    case 'circleH':
      return [
        { t: 0 }, { t: 0.25, off: [0.05, 0, 0] }, { t: 0.5, off: [0, 0, 0.05] },
        { t: 0.75, off: [-0.05, 0, 0] }, { t: 1 },
      ];
    case 'arc':
      return [
        { t: 0 }, { t: 0.5, off: [0, 0.06, 0.07], ease: 'smooth' },
        { t: 1, off: [0, 0, 0.13], ease: 'easeInOut' },
      ];
    case 'push':
      return [
        { t: 0 }, { t: 0.85, off: [0, 0, 0.15], ease: 'easeOut' }, { t: 1, off: [0, 0, 0.15] },
      ];
    case 'pull':
      return [{ t: 0, off: [0, 0, 0.12] }, { t: 1, off: [0, 0, 0], ease: 'easeInOut' }];
    case 'moveForward':
      return [{ t: 0 }, { t: 1, off: [0, 0.02, 0.17], ease: 'easeInOut' }];
    case 'wave':
      return [
        { t: 0, orient: { twist: 0 } },
        { t: 0.25, off: [0.05, 0, 0], orient: { twist: 0.5 } },
        { t: 0.5, off: [0, 0, 0], orient: { twist: 0 } },
        { t: 0.75, off: [-0.05, 0, 0], orient: { twist: -0.5 } },
        { t: 1, orient: { twist: 0 } },
      ];
    case 'shake':
      return [
        { t: 0 }, { t: 0.17, off: [0.03, 0, 0.01] }, { t: 0.33, off: [-0.03, 0, -0.01] },
        { t: 0.5, off: [0.03, 0, 0.01] }, { t: 0.67, off: [-0.03, 0, -0.01] },
        { t: 0.83, off: [0.02, 0, 0] }, { t: 1 },
      ];
    case 'rotate':
      return [{ t: 0, orient: { twist: 0 } }, { t: 0.5, orient: { twist: Math.PI } }, { t: 1, orient: { twist: Math.PI * 2 } }];
    case 'cross':
      // 双手向中线交叉，同时给左右手可感知的前后深度差，避免胶囊穿模
      return [
        { t: 0 },
        { t: 0.5, off: [-0.1 * sx, 0, 0.06 * sx], ease: 'smooth' },
        { t: 1, off: [-0.1 * sx, 0, 0.06 * sx] },
      ];
    default:
      return [{ t: 0 }];
  }
}

function buildMotionKeys(id: MotionId, pos: HandPosition): MotionKey[] {
  const sides: HandSide[] = pos.active === 'both' ? ['L', 'R'] : [pos.active === 'left' ? 'L' : 'R'];
  const ref = motionTracks(id, sides[0]);
  return ref.map((tk, i) => {
    const key: MotionKey = { t: tk.t, ease: tk.ease ?? 'smooth' };
    const p: NonNullable<MotionKey['pos']> = {};
    for (const side of sides) {
      const track = motionTracks(id, side)[i] ?? tk;
      const base = side === 'L' ? pos.left : pos.right;
      p[side === 'L' ? 'left' : 'right'] = track.off ? V.add(base, track.off) : V.clone(base);
    }
    key.pos = p;
    if (tk.orient) key.orient = tk.orient;
    return key;
  });
}

/* ---------------- 拼音 → 视素 ---------------- */
function vowelViseme(s: string): Viseme {
  if (/a/.test(s)) return 'A';
  if (/e/.test(s)) return 'E';
  if (/o/.test(s)) return 'O';
  if (/ü|v|yu/.test(s)) return 'U';
  if (/u/.test(s)) return 'U';
  if (/i/.test(s)) return 'I';
  return 'rest';
}

export function visemesForPinyin(pinyin: string): Viseme[] {
  const syllables = pinyin.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const out: Viseme[] = ['rest'];
  for (const s of syllables) {
    if (/^zh|^ch|^sh/.test(s)) out.push('CH');
    else if (/^[bpm]/.test(s)) out.push('M');
    else if (/^f/.test(s)) out.push('F');
    else if (/^[dt]/.test(s)) out.push('T');
    else if (/^[nl]/.test(s)) out.push('N');
    else if (/^[gkh]/.test(s)) out.push('K');
    else if (/^[zcs]/.test(s)) out.push('S');
    else if (/^r/.test(s)) out.push('TH');
    out.push(vowelViseme(s));
  }
  out.push('rest');
  return out;
}

export const EXPR_FACE: Record<ExpressionKind, Omit<FaceBinding, 'expression' | 'visemes' | 'syllables'>> = {
  neutral:    { browRaise: 0, browFurrow: 0, mouthSmile: 0.05, mouthOpen: 0, eyeClose: 0, headPitch: 0, headYaw: 0, headRoll: 0 },
  happy:      { browRaise: 0.18, browFurrow: 0, mouthSmile: 0.75, mouthOpen: 0.28, eyeClose: 0.08, headPitch: -0.04, headYaw: 0, headRoll: 0.03 },
  sad:        { browRaise: 0.35, browFurrow: 0.55, mouthSmile: -0.55, mouthOpen: 0.05, eyeClose: 0.1, headPitch: 0.16, headYaw: 0.05, headRoll: -0.05 },
  angry:      { browRaise: -0.35, browFurrow: 0.95, mouthSmile: -0.35, mouthOpen: 0.2, eyeClose: 0.05, headPitch: 0.1, headYaw: 0, headRoll: 0 },
  surprised:   { browRaise: 0.95, browFurrow: 0, mouthSmile: 0.1, mouthOpen: 0.75, eyeClose: 0, headPitch: -0.12, headYaw: 0, headRoll: 0 },
  question:   { browRaise: 0.9, browFurrow: 0.1, mouthSmile: 0.12, mouthOpen: 0.22, eyeClose: 0, headPitch: -0.1, headYaw: 0, headRoll: 0.04 },
  serious:    { browRaise: -0.1, browFurrow: 0.25, mouthSmile: -0.12, mouthOpen: 0.05, eyeClose: 0, headPitch: 0.06, headYaw: 0, headRoll: 0 },
  thoughtful: { browRaise: 0.1, browFurrow: 0.35, mouthSmile: -0.05, mouthOpen: 0.05, eyeClose: 0.05, headPitch: 0.02, headYaw: 0.18, headRoll: 0.06 },
};

export function faceFor(expr: ExpressionKind, pinyin: string, question = false): FaceBinding {
  const base = EXPR_FACE[expr] ?? EXPR_FACE.neutral;
  const kind: ExpressionKind = question || expr === 'question' ? 'question' : expr;
  const syllables = pinyin.trim().split(/\s+/).filter(Boolean);
  return {
    expression: kind,
    ...base,
    // 疑问句强制眉毛明显上抬（即使词条本身是中性）
    browRaise: question ? Math.max(base.browRaise, 0.85) : base.browRaise,
    headPitch: question ? Math.min(base.headPitch, -0.08) : base.headPitch,
    visemes: visemesForPinyin(pinyin),
    syllables,
  };
}

/* ---------------- 100 词表 ---------------- */
type Row = [
  text: string, pinyin: string, category: string,
  shape: ShapeId, loc: LocId, orient: OrientId, motion: MotionId,
  expr?: ExpressionKind, active?: HandSide | 'both', question?: boolean,
];

const ROWS: Row[] = [
  // —— 问候社交 10 ——
  ['你好', 'ni hao', '问候', 'open', 'frontMid', 'palmFront', 'wave', 'happy'],
  ['您好', 'nin hao', '问候', 'open', 'forehead', 'palmFront', 'wave', 'happy'],
  ['谢谢', 'xie xie', '礼貌', 'thumbUp', 'chin', 'thumbChin', 'tap', 'happy'],
  ['不客气', 'bu ke qi', '礼貌', 'open', 'chest', 'palmFront', 'wave', 'neutral'],
  ['再见', 'zai jian', '问候', 'open', 'frontMid', 'palmFront', 'wave', 'happy'],
  ['请', 'qing', '礼貌', 'flat', 'chest', 'palmUp', 'arc', 'happy'],
  ['对不起', 'dui bu qi', '礼貌', 'flat', 'chest', 'palmFront', 'static', 'sad'],
  ['没关系', 'mei guan xi', '礼貌', 'open', 'side', 'palmFront', 'leftRight', 'neutral'],
  ['欢迎', 'huan ying', '问候', 'open', 'frontMid', 'palmFront', 'arc', 'happy'],
  ['早上好', 'zao shang hao', '问候', 'open', 'forehead', 'palmFront', 'raise', 'happy'],
  // —— 人称代词 10 ——
  ['我', 'wo', '代词', 'point', 'chestNear', 'pointSelf', 'static', 'neutral'],
  ['你', 'ni', '代词', 'point', 'frontFar', 'pointForward', 'static', 'neutral'],
  ['他', 'ta', '代词', 'point', 'side', 'pointSideR', 'static', 'neutral'],
  ['她', 'ta', '代词', 'point', 'side', 'pointSideR', 'static', 'neutral'],
  ['我们', 'wo men', '代词', 'open', 'center', 'palmFront', 'circle', 'neutral', 'both'],
  ['你们', 'ni men', '代词', 'point', 'frontMid', 'pointForward', 'drawLine', 'neutral'],
  ['他们', 'ta men', '代词', 'point', 'side', 'pointSideR', 'drawLine', 'neutral'],
  ['谁', 'shui', '疑问', 'point', 'face', 'palmFront', 'shake', 'question', undefined, true],
  ['什么', 'shen me', '疑问', 'open', 'chestBoth', 'palmFront', 'rotate', 'question', 'both', true],
  ['哪里', 'na li', '疑问', 'point', 'side', 'pointSideR', 'drawLine', 'question', undefined, true],
  // —— 疑问/虚词 13 ——
  ['吗', 'ma', '疑问', 'flat', 'chest', 'palmFront', 'static', 'question', undefined, true],
  ['呢', 'ne', '疑问', 'flat', 'chest', 'palmFront', 'static', 'question', undefined, true],
  ['怎么', 'zen me', '疑问', 'claw', 'chest', 'palmFront', 'rotate', 'question', undefined, true],
  ['为什么', 'wei shen me', '疑问', 'open', 'chestBoth', 'palmFront', 'rotate', 'question', 'both', true],
  ['多少', 'duo shao', '疑问', 'open', 'frontMid', 'palmFront', 'upDown', 'question', undefined, true],
  ['几', 'ji', '疑问', 'three', 'chest', 'palmFront', 'static', 'question', undefined, true],
  ['不', 'bu', '否定', 'flat', 'frontMid', 'palmFront', 'leftRight', 'serious'],
  ['是', 'shi', '判断', 'flat', 'chest', 'palmFront', 'tap', 'serious'],
  ['不是', 'bu shi', '判断', 'flat', 'frontMid', 'palmFront', 'leftRight', 'serious'],
  ['也', 'ye', '副词', 'flat', 'chest', 'palmFront', 'arc', 'neutral'],
  ['都', 'dou', '副词', 'flat', 'chestBoth', 'palmDown', 'lower', 'neutral', 'both'],
  ['和', 'he', '连词', 'flat', 'center', 'palmFront', 'static', 'neutral', 'both'],
  ['的', 'de', '助词', 'flat', 'chest', 'palmFront', 'static', 'neutral'],
  // —— 数字 12 ——
  ['一', 'yi', '数字', 'point', 'chest', 'palmFront', 'static', 'neutral'],
  ['二', 'er', '数字', 'victory', 'chest', 'palmFront', 'static', 'neutral'],
  ['三', 'san', '数字', 'three', 'chest', 'palmFront', 'static', 'neutral'],
  ['四', 'si', '数字', 'four', 'chest', 'palmFront', 'static', 'neutral'],
  ['五', 'wu', '数字', 'open', 'chest', 'palmFront', 'static', 'neutral'],
  ['六', 'liu', '数字', 'six', 'chest', 'palmFront', 'static', 'neutral'],
  ['七', 'qi', '数字', 'seven', 'chest', 'palmFront', 'static', 'neutral'],
  ['八', 'ba', '数字', 'gun', 'chest', 'palmFront', 'static', 'neutral'],
  ['九', 'jiu', '数字', 'nine', 'chest', 'palmFront', 'static', 'neutral'],
  ['十', 'shi', '数字', 'ten', 'chest', 'palmFront', 'static', 'neutral'],
  ['百', 'bai', '数字', 'ten', 'chest', 'palmFront', 'tap', 'neutral'],
  ['千', 'qian', '数字', 'fist', 'chest', 'palmFront', 'tap', 'neutral'],
  // —— 时间 10 ——
  ['今天', 'jin tian', '时间', 'flat', 'chest', 'palmFront', 'static', 'neutral'],
  ['明天', 'ming tian', '时间', 'point', 'forehead', 'palmFront', 'arc', 'neutral'],
  ['昨天', 'zuo tian', '时间', 'point', 'ear', 'palmBack', 'pull', 'neutral'],
  ['现在', 'xian zai', '时间', 'open', 'chest', 'palmFront', 'tap', 'neutral'],
  ['时间', 'shi jian', '时间', 'flat', 'center', 'palmFront', 'circle', 'neutral', 'both'],
  ['早上', 'zao shang', '时间', 'open', 'forehead', 'palmFront', 'raise', 'happy'],
  ['晚上', 'wan shang', '时间', 'flat', 'headTop', 'palmDown', 'lower', 'neutral'],
  ['小时', 'xiao shi', '时间', 'flat', 'chest', 'palmFront', 'circle', 'neutral'],
  ['分钟', 'fen zhong', '时间', 'ok', 'chest', 'palmFront', 'circle', 'neutral'],
  ['年', 'nian', '时间', 'fist', 'center', 'palmFront', 'circle', 'neutral', 'both'],
  // —— 人物职业 15 ——
  ['人', 'ren', '人物', 'point', 'center', 'palmFront', 'static', 'neutral', 'both'],
  ['男人', 'nan ren', '人物', 'thumbUp', 'chest', 'palmFront', 'static', 'serious'],
  ['女人', 'nv ren', '人物', 'pinch', 'cheek', 'palmFront', 'static', 'neutral'],
  ['孩子', 'hai zi', '人物', 'flat', 'headTop', 'palmDown', 'pat', 'happy'],
  ['朋友', 'peng you', '人物', 'fist', 'center', 'palmFront', 'tap', 'happy', 'both'],
  ['老师', 'lao shi', '职业', 'flat', 'chest', 'palmFront', 'arc', 'serious'],
  ['学生', 'xue sheng', '职业', 'flat', 'chest', 'palmDown', 'static', 'neutral'],
  ['医生', 'yi sheng', '职业', 'flat', 'chest', 'palmFront', 'tap', 'serious'],
  ['警察', 'jing cha', '职业', 'flat', 'forehead', 'palmFront', 'static', 'serious'],
  ['记者', 'ji zhe', '职业', 'pinch', 'mouth', 'palmFront', 'static', 'neutral'],
  ['新闻', 'xin wen', '传媒', 'open', 'chestBoth', 'palmFront', 'drawLine', 'neutral', 'both'],
  ['电视', 'dian shi', '传媒', 'flat', 'faceBoth', 'palmFront', 'drawLine', 'neutral', 'both'],
  ['政府', 'zheng fu', '机构', 'flat', 'chest', 'palmFront', 'static', 'serious'],
  ['工作', 'gong zuo', '动作', 'fist', 'chest', 'palmFront', 'tap', 'serious', 'both'],
  ['公司', 'gong si', '机构', 'flat', 'chest', 'palmFront', 'static', 'neutral'],
  // —— 事物地点 15 ——
  ['中国', 'zhong guo', '国家', 'point', 'chest', 'palmFront', 'drawLine', 'serious'],
  ['北京', 'bei jing', '城市', 'point', 'chest', 'palmFront', 'arc', 'neutral'],
  ['城市', 'cheng shi', '地点', 'open', 'chestBoth', 'palmFront', 'raise', 'neutral', 'both'],
  ['学校', 'xue xiao', '地点', 'flat', 'chest', 'palmFront', 'static', 'neutral'],
  ['医院', 'yi yuan', '地点', 'flat', 'chestBoth', 'palmFront', 'cross', 'serious', 'both'],
  ['车站', 'che zhan', '地点', 'flat', 'side', 'palmFront', 'drawLine', 'neutral'],
  ['飞机', 'fei ji', '交通', 'gun', 'side', 'palmDown', 'arc', 'neutral'],
  ['火车', 'huo che', '交通', 'flat', 'frontMid', 'palmDown', 'moveForward', 'neutral'],
  ['汽车', 'qi che', '交通', 'fist', 'center', 'palmFront', 'rotate', 'neutral', 'both'],
  ['道路', 'dao lu', '交通', 'flat', 'frontMid', 'palmDown', 'drawLine', 'neutral'],
  ['交通', 'jiao tong', '交通', 'flat', 'chest', 'palmFront', 'leftRight', 'serious'],
  ['安全', 'an quan', '安全', 'flat', 'chest', 'palmFront', 'static', 'serious'],
  ['危险', 'wei xian', '安全', 'claw', 'chest', 'palmFront', 'shake', 'angry'],
  ['事故', 'shi gu', '事件', 'claw', 'chest', 'palmFront', 'shake', 'serious'],
  ['救援', 'jiu yuan', '救助', 'open', 'chestBoth', 'palmFront', 'push', 'serious', 'both'],
  // —— 动词形容情感 15 ——
  ['说', 'shuo', '言语', 'flat', 'mouth', 'palmFront', 'leftRight', 'neutral'],
  ['看', 'kan', '感知', 'victory', 'face', 'palmFront', 'static', 'neutral'],
  ['听', 'ting', '感知', 'flat', 'ear', 'palmFront', 'static', 'neutral'],
  ['吃', 'chi', '饮食', 'pinch', 'mouth', 'palmFront', 'tap', 'happy'],
  ['喝', 'he', '饮食', 'pinch', 'mouth', 'palmUp', 'arc', 'neutral'],
  ['走', 'zou', '动作', 'victory', 'frontMid', 'palmDown', 'upDown', 'neutral'],
  ['跑', 'pao', '动作', 'fist', 'side', 'palmFront', 'shake', 'neutral'],
  ['爱', 'ai', '情感', 'flat', 'chestBoth', 'palmFront', 'cross', 'happy', 'both'],
  ['喜欢', 'xi huan', '情感', 'thumbUp', 'chest', 'palmFront', 'tap', 'happy'],
  ['高兴', 'gao xing', '情感', 'open', 'chestBoth', 'palmFront', 'upDown', 'happy', 'both'],
  ['难过', 'nan guo', '情感', 'flat', 'face', 'palmBack', 'static', 'sad'],
  ['重要', 'zhong yao', '形容词', 'thumbUp', 'chest', 'palmFront', 'static', 'serious'],
  ['紧急', 'jin ji', '形容词', 'fist', 'chest', 'palmFront', 'shake', 'angry'],
  ['突发', 'tu fa', '事件', 'open', 'frontMid', 'palmFront', 'push', 'surprised'],
  ['直播', 'zhi bo', '传媒', 'flat', 'frontMid', 'palmFront', 'arc', 'neutral'],
];

export function buildSeedWords(): SignWord[] {
  return ROWS.map((row, i) => {
    const [text, pinyin, category, shapeId, locId, orientId, motionId, expr, activeArg, questionArg] = row;
    const loc = LOC_PRESETS[locId];
    const active: HandPosition['active'] =
      activeArg === 'L' ? 'left' : activeArg === 'R' ? 'right' : (activeArg ?? loc.active);
    const position: HandPosition = {
      left: V.clone(loc.left),
      right: V.clone(loc.right),
      active,
    };
    const orientation: HandOrientation = { ...ORIENT_PRESETS[orientId] };
    const question = questionArg ?? (expr === 'question');
    const face = faceFor(expr ?? 'neutral', pinyin, question);
    const motion = buildMotionKeys(motionId, position);
    return {
      id: `w${String(i + 1).padStart(3, '0')}`,
      text,
      pinyin,
      category,
      shape: getShape(shapeId),
      position,
      orientation,
      motion,
      face,
      builtin: true,
      createdAt: SEED_EPOCH + i,
      updatedAt: SEED_EPOCH + i,
    };
  });
}

export const SEED_WORD_COUNT = ROWS.length;
export { ROWS as SEED_ROWS, LOC_PRESETS, ORIENT_PRESETS };

/** 词条文本 -> 内置手型 id（详情页展示用；用户新建词默认 open） */
export const SEED_SHAPE_ID_BY_TEXT: Map<string, ShapeId> = new Map(ROWS.map((r) => [r[0], r[3]]));
