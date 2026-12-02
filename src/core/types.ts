/**
 * 手语工坊领域类型定义。
 * 数据模型围绕：词库词条（手型/位置/运动/朝向）→ 关键帧动作 → 句子时间线 → 表情口型 → 渲染/导出。
 */
import type { Quat, Vec3 } from './math';

/* ---------------- 骨骼与姿态 ---------------- */

/** 骨骼 id：脊柱 + 头 + 双臂（肩/上臂/前臂/腕）+ 双手各 5 指 × 3 关节 */
export type BoneId =
  | 'spine' | 'chest' | 'neck' | 'head'
  | 'shoulderL' | 'upperArmL' | 'forearmL' | 'handL'
  | 'shoulderR' | 'upperArmR' | 'forearmR' | 'handR'
  // 左手：拇指 3 节 + 食/中/无/小 各 3 节
  | 'thumbL0' | 'thumbL1' | 'thumbL2'
  | 'indexL0' | 'indexL1' | 'indexL2'
  | 'middleL0' | 'middleL1' | 'middleL2'
  | 'ringL0' | 'ringL1' | 'ringL2'
  | 'pinkyL0' | 'pinkyL1' | 'pinkyL2'
  // 右手
  | 'thumbR0' | 'thumbR1' | 'thumbR2'
  | 'indexR0' | 'indexR1' | 'indexR2'
  | 'middleR0' | 'middleR1' | 'middleR2'
  | 'ringR0' | 'ringR1' | 'ringR2'
  | 'pinkyR0' | 'pinkyR1' | 'pinkyR2';

/** 一根骨骼在某一时刻的局部旋转（相对父骨骼） */
export type BonePose = Quat;

/** 一整帧姿态：boneId -> 局部四元数 */
export type PoseFrame = Partial<Record<BoneId, BonePose>>;

/* ---------------- 词库词条 ---------------- */

/** 手型（手指构型）：每根手指 3 个关节的弯曲量 0..1（0 伸直，1 完全握拳）+ 拇指展开 */
export interface HandShape {
  /** key 为手指名 + 关节序号，如 index0/index1/index2；值为弯曲程度 0..1 */
  curl: Record<string, number>;
  /** 拇指外展/对掌 0..1 */
  thumbSpread: number;
  /** 手指并拢程度 0..1（影响根关节侧向） */
  fingerClose: number;
}

/** 手部空间位置（相对身体根节点的目标位置，米） */
export interface HandPosition {
  /** 左手目标位置 */
  left: Vec3;
  /** 右手目标位置 */
  right: Vec3;
  /** 哪只手为主手：left/right/both */
  active: 'left' | 'right' | 'both';
}

/** 手部朝向：手掌法线方向（世界/身体局部坐标）与手指指向 */
export interface HandOrientation {
  /** 掌心朝向（单位向量），如 [0,0,1] 朝观众 */
  palmNormal: Vec3;
  /** 手指指向（单位向量） */
  fingerDir: Vec3;
  /** 可选：手腕扭转角（弧度，绕 fingerDir） */
  twist?: number;
}

/** 运动轨迹关键帧（词条内的运动段） */
export interface MotionKey {
  /** 词条内归一化时间 0..1 */
  t: number;
  /** 该时刻手部位置（覆盖 HandPosition 的对应手）；省略则用词条静态位置 */
  pos?: Partial<Record<'left' | 'right', Vec3>>;
  /** 该时刻朝向覆盖 */
  orient?: Partial<HandOrientation>;
  /** 该时刻手型覆盖（用于运动中换手型） */
  shape?: HandShape;
  /** 运动缓动 */
  ease?: 'linear' | 'smooth' | 'easeInOut' | 'easeOut';
}

/** 表情类型 */
export type ExpressionKind =
  | 'neutral'
  | 'happy'
  | 'sad'
  | 'angry'
  | 'surprised'
  | 'question'   // 疑问：眉毛上扬 + 头微前倾
  | 'serious'
  | 'thoughtful';

/** 口型/视素（viseme） */
export type Viseme =
  | 'rest' | 'A' | 'I' | 'U' | 'E' | 'O'
  | 'M' | 'B' | 'P' | 'F' | 'S' | 'T' | 'N' | 'L' | 'K' | 'CH' | 'TH';

/** 表情与口型绑定 */
export interface FaceBinding {
  expression: ExpressionKind;
  /** 眉毛高度偏移 -1..1（正上抬），疑问自动 + */
  browRaise: number;
  /** 眉毛聚拢 -1..1（正皱眉） */
  browFurrow: number;
  /** 嘴角 -1..1（正微笑） */
  mouthSmile: number;
  /** 张口度 0..1 */
  mouthOpen: number;
  /** 眨眼相位/频率由时间驱动；这里给眼睑闭合偏置 0..1 */
  eyeClose: number;
  /** 头部姿态偏移（弧度）：pitch/yaw/roll */
  headPitch: number;
  headYaw: number;
  headRoll: number;
  /** 口型序列（按音节），时间在合成时按语速排布 */
  visemes: Viseme[];
  /** 该词条对应的文本发音提示（拼音/音节，用于口型时长） */
  syllables: string[];
}

/** 词库词条（IndexedDB 主记录） */
export interface SignWord {
  id: string;            // 稳定 id，如 'w_nihao'
  text: string;          // 中文词条，如 '你好'
  pinyin?: string;       // 拼音
  category: string;      // 分类：问候/代词/名词/动词/形容词/时间/数字/疑问...
  /** 手型（静态基准） */
  shape: HandShape;
  /** 位置 */
  position: HandPosition;
  /** 朝向 */
  orientation: HandOrientation;
  /** 运动关键帧（1 个表示静态手势，多个表示运动） */
  motion: MotionKey[];
  /** 表情口型绑定 */
  face: FaceBinding;
  /** 是否为内置测试词库 */
  builtin?: boolean;
  /** 录入的自定义关键帧动画（动作录入页保存）；存在时优先于程序化合成 */
  recordedClip?: RecordedClip;
  createdAt: number;
  updatedAt: number;
}

/* ---------------- 动作录入（关键帧剪辑） ---------------- */

/** 录入的一段骨骼关键帧剪辑（可只含部分骨骼/部分时间） */
export interface RecordedKeyframe {
  /** 剪辑内时间（秒） */
  time: number;
  /** 该帧完整/局部姿态 */
  pose: PoseFrame;
  /** 该帧表情（可选） */
  face?: Partial<FaceBinding>;
}

export interface RecordedClip {
  duration: number;
  fps: number;
  keyframes: RecordedKeyframe[];
  /** 录入时的手型快照，便于回放与碰撞检查 */
  handShapes?: { left?: HandShape; right?: HandShape };
}

/* ---------------- 句子编排 ---------------- */

/** 句子中的一个词条实例（引用词库 + 实例级覆盖） */
export interface SentenceItem {
  uid: string;            // 实例唯一 id
  wordId: string;
  /** 实例时长倍率（1 = 标准） */
  durationScale: number;
  /** 过渡时长（秒），0 用全局默认 */
  transition?: number;
  /** 实例表情覆盖 */
  faceOverride?: Partial<FaceBinding>;
}

export interface Sentence {
  id: string;
  name: string;
  /** 原始新闻稿文本 */
  sourceText: string;
  items: SentenceItem[];
  /** 全局语速倍率 0.5..2 */
  speed: number;
  /** 词间过渡基础时长（秒） */
  transitionDuration: number;
  /** 是否启用疑问眉部动作自动增强 */
  questionBrow: boolean;
  updatedAt: number;
}

/* ---------------- 编译后的时间线 ---------------- */

/** 时间线上的一个采样段：某个词条的发音/动作区间 + 与下一词的过渡 */
export interface TimelineSegment {
  uid: string;
  wordId: string;
  text: string;
  /** 在时间线中的起止（秒，已按语速缩放） */
  start: number;
  end: number;
  /** 词条本体动作区间（不含过渡） */
  actionStart: number;
  actionEnd: number;
  /** 进入过渡区间 [transitionInStart, actionStart] */
  transitionIn: { start: number; end: number } | null;
  /** 离开过渡区间 [actionEnd, transitionOutEnd] */
  transitionOut: { start: number; end: number } | null;
  /** 编译时解析出的词条数据快照（含合成参数） */
  word: SignWord;
  /** 该段使用的有效表情 */
  face: FaceBinding;
  /** 是否疑问句触发 */
  question: boolean;
}

export interface CompiledTimeline {
  sentenceId: string;
  /** 总时长（秒，已按语速缩放） */
  duration: number;
  segments: TimelineSegment[];
  /** 扁平采样块（动作段 + 过渡段），sampleTimeline 直接消费 */
  blocks: TimelineBlock[];
  /** 编译时引用但词库缺失的 wordId */
  missingWordIds: string[];
  /** 编译输入指纹：相同句子+词库相关版本 => 相同指纹 => 两次生成完全一致 */
  fingerprint: string;
  /** 编译参数（参与指纹） */
  params: { speed: number; transitionDuration: number; questionBrow: boolean; wordLibVersion: string };
}

/** 手部目标快照（运动关键帧/twist 已烘焙为世界向量 + 手型） */
export interface HandTargetSnapshot {
  wrist: Vec3;
  palmNormal: Vec3;
  fingerDir: Vec3;
  shape: HandShape;
}

/** 一端（两个手）的完整快照 + 有效表情 */
export interface FrameEndpoints {
  hands: { L: HandTargetSnapshot; R: HandTargetSnapshot };
  face: FaceBinding;
}

export type TimelineBlock =
  | {
      kind: 'action';
      start: number;
      end: number;
      uid: string;
      wordId: string;
      text: string;
      word: SignWord;
      face: FaceBinding;
      question: boolean;
    }
  | {
      kind: 'transition';
      start: number;
      end: number;
      label: string;
      from: FrameEndpoints;
      to: FrameEndpoints;
    };

/* ---------------- 预览 / 导出 ---------------- */

export type ViewAngle = 'front' | 'side' | 'threeQuarter' | 'top';

export interface ExportOptions {
  /** 输出帧序列目录名/zip 名 */
  name: string;
  fps: number;
  /** 每帧宽度（透明背景） */
  width: number;
  height: number;
  view: ViewAngle;
  /** 导出帧率是否跟随时间线（固定 fps 采样） */
  transparent: boolean;
  /** 导出范围 */
  range: 'full' | 'current';
  /** 当前时间（range=current 时） */
  currentTime?: number;
}

/* ---------------- 匹配 / 校验 ---------------- */

export interface MatchResult {
  /** 原文切分后的 token：命中或缺失 */
  tokens: MatchedToken[];
  /** 缺失词（去重） */
  missing: string[];
  /** 命中词条数 */
  matchedCount: number;
}

export interface MatchedToken {
  text: string;
  start: number;
  end: number;
  wordId?: string;
  matched: boolean;
  /** 标点/空白 */
  punctuation?: boolean;
}

export interface CollisionReport {
  /** 采样检查的帧数 */
  framesChecked: number;
  /** 发生穿模的帧时间点 */
  collisions: CollisionEvent[];
  /** 最严重穿透深度（米） */
  maxPenetration: number;
  ok: boolean;
}

export interface CollisionEvent {
  time: number;
  a: string;
  b: string;
  penetration: number;
  kind: 'finger-finger' | 'finger-palm' | 'hand-body' | 'finger-body';
}
