/**
 * 句子编译器：Sentence（词条实例序列 + 语速/过渡设置）→ CompiledTimeline（动作块 + 词间过渡块）。
 *
 * 确定性保证：
 * - 纯函数，不读取时钟/随机/IDB；
 * - 所有时长、插值、快照都由输入数据决定；
 * - fingerprint 对句子结构与每个词条数据做稳定哈希，同一句子编译两次指纹与采样流完全一致。
 */
import { clamp, stableHash } from './math';
import { WORD_LIB_VERSION } from './words';
import { detectQuestion, DEFAULT_NEWS_TEXT, DEFAULT_SENTENCE_WORDS } from './tokenize';
import {
  neutralEndpoints, wordEndpointsAt,
} from './synth';
import type {
  CompiledTimeline, FaceBinding, FrameEndpoints, Sentence, SentenceItem,
  SignWord, TimelineSegment,
} from './types';

export interface CompileOptions {
  speed?: number;
  transitionDuration?: number;
  questionBrow?: boolean;
  libVersion?: string;
}

/** 词条本体动作基准时长（秒，未缩放语速） */
export function actionBaseDuration(word: SignWord): number {
  if (word.recordedClip && word.recordedClip.duration > 0) {
    return clamp(word.recordedClip.duration, 0.4, 12);
  }
  const syllables = Math.max(1, word.face.syllables.length);
  const motionBonus = word.motion.length >= 4 ? 0.18 : 0;
  return clamp(0.72 + syllables * 0.24 + motionBonus, 0.85, 2.6);
}

/** 合并词条表情绑定与实例覆盖 */
export function resolveFace(word: FaceBinding, override?: SentenceItem['faceOverride'], question = false): FaceBinding {
  if (!override && !question) return word;
  const merged: FaceBinding = {
    ...word,
    ...(override ?? {}),
    visemes: override?.visemes ?? word.visemes,
    syllables: override?.syllables ?? word.syllables,
  };
  if (question) {
    merged.expression = 'question';
    merged.browRaise = Math.max(merged.browRaise, 0.85);
    merged.headPitch = Math.min(merged.headPitch, -0.08);
  }
  return merged;
}

interface ResolvedItem {
  item: SentenceItem;
  word: SignWord;
  face: FaceBinding;
  question: boolean;
  actionDur: number;
  tinDur: number;
  toutDur: number;
  startEP: FrameEndpoints;
  endEP: FrameEndpoints;
}

export function compileSentence(
  sentence: Sentence,
  wordsById: Map<string, SignWord>,
  opts: CompileOptions = {},
): CompiledTimeline {
  const speed = clamp(opts.speed ?? sentence.speed ?? 1, 0.5, 2);
  const transBase = clamp(opts.transitionDuration ?? sentence.transitionDuration ?? 0.42, 0.12, 1.2);
  const questionBrow = opts.questionBrow ?? sentence.questionBrow ?? true;
  const libVersion = opts.libVersion ?? WORD_LIB_VERSION;
  const sentenceQuestion = detectQuestion(sentence.sourceText ?? '');

  const missingWordIds: string[] = [];
  const resolved: ResolvedItem[] = [];

  sentence.items.forEach((item, idx) => {
    const word = wordsById.get(item.wordId);
    if (!word) {
      if (!missingWordIds.includes(item.wordId)) missingWordIds.push(item.wordId);
      return;
    }
    const wordQuestion = word.face.expression === 'question';
    // 词本身是疑问词 -> 表情绑定强化；句子级疑问只通过 block.question 驱动眉部包络
    const sentenceQuestionBoost = sentenceQuestion && questionBrow;
    const question = wordQuestion || sentenceQuestionBoost;
    const face = resolveFace(word.face, item.faceOverride, wordQuestion);
    const scale = clamp(item.durationScale ?? 1, 0.5, 2);
    const actionDur = (actionBaseDuration(word) * scale) / speed;
    const gapPrev = (sentence.items[idx - 1]?.transition ?? transBase);
    const gapNext = (item.transition ?? transBase);
    const tinDur = (idx === 0 ? transBase * 1.15 : gapPrev) / speed;
    const toutDur = (idx === sentence.items.length - 1 ? transBase * 1.15 : gapNext) / speed;
    const startEP = wordEndpointsAt(word, 0, face);
    const endEP = wordEndpointsAt(word, 1, face);
    resolved.push({ item, word, face, question, actionDur, tinDur, toutDur, startEP, endEP });
  });

  const blocks: CompiledTimeline['blocks'] = [];
  const segments: TimelineSegment[] = [];
  const neutral = neutralEndpoints();
  let cursor = 0;

  resolved.forEach((r, i) => {
    const segStart = cursor;
    const a0 = segStart + r.tinDur;
    const a1 = a0 + r.actionDur;
    const segEnd = a1 + r.toutDur;

    // 进入过渡块：首段从中性姿态，其余从上一词动作末态
    const fromEP = i === 0 ? neutral : resolved[i - 1].endEP;
    blocks.push({
      kind: 'transition',
      start: segStart,
      end: a0,
      label: i === 0 ? '开场就位' : `过渡 → ${r.word.text}`,
      from: fromEP,
      to: r.startEP,
    });

    blocks.push({
      kind: 'action',
      start: a0,
      end: a1,
      uid: r.item.uid,
      wordId: r.word.id,
      text: r.word.text,
      word: r.word,
      face: r.face,
      question: r.question,
    });

    segments.push({
      uid: r.item.uid,
      wordId: r.word.id,
      text: r.word.text,
      start: segStart,
      end: segEnd,
      actionStart: a0,
      actionEnd: a1,
      transitionIn: { start: segStart, end: a0 },
      transitionOut: { start: a1, end: segEnd },
      word: r.word,
      face: r.face,
      question: r.question,
    });

    cursor = segEnd;

    // 末段追加收尾过渡到中性
    if (i === resolved.length - 1) {
      blocks.push({
        kind: 'transition',
        start: a1,
        end: segEnd,
        label: '收尾复位',
        from: r.endEP,
        to: neutral,
      });
    }
  });

  const duration = cursor;

  const fingerprint = stableHash({
    app: 'sign-studio-timeline',
    version: 1,
    params: { speed, transitionDuration: transBase, questionBrow, wordLibVersion: libVersion },
    sourceQuestion: sentenceQuestion,
    items: resolved.map((r) => [
      r.item.uid,
      r.word.id,
      r.item.durationScale,
      r.item.transition ?? null,
      r.item.faceOverride ?? null,
      stableHash(r.word),
    ]),
  });

  return {
    sentenceId: sentence.id,
    duration,
    segments,
    blocks,
    missingWordIds,
    fingerprint,
    params: { speed, transitionDuration: transBase, questionBrow, wordLibVersion: libVersion },
  };
}

/** 构造首次启动的默认句子（结构化词条序列 + 可读稿） */
export function createDefaultSentence(wordsById: Map<string, SignWord>): Sentence {
  const now = Date.now();
  const items: SentenceItem[] = [];
  DEFAULT_SENTENCE_WORDS.map((text, i) => {
    const w = wordsById.get(
      [...wordsById.values()].find((x) => x.text === text)?.id ?? '',
    );
    const word = w ?? [...wordsById.values()].find((x) => x.text === text);
    if (word) {
      items.push({ uid: `u_default_${i}`, wordId: word.id, durationScale: 1 });
    }
  });
  return {
    id: 'sentence_default',
    name: '示例播报 · 新闻开场',
    sourceText: DEFAULT_NEWS_TEXT,
    items,
    speed: 1,
    transitionDuration: 0.42,
    questionBrow: true,
    updatedAt: now,
  };
}

/** 从匹配结果快速构建句子条目（去重保持顺序） */
export function itemsFromMatchedTexts(texts: string[], wordsById: Map<string, SignWord>): SentenceItem[] {
  const items: SentenceItem[] = [];
  const seen = new Set<string>();
  let n = 0;
  for (const t of texts) {
    const w = [...wordsById.values()].find((x) => x.text === t);
    if (!w || seen.has(w.id + t)) continue;
    seen.add(w.id + t);
    items.push({ uid: `u_m_${Date.now()}_${n++}`, wordId: w.id, durationScale: 1 });
  }
  return items;
}
