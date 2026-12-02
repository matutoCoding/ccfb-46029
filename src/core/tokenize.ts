/**
 * 新闻稿自动匹配：基于词库的前向最长匹配；
 * 命中词条 -> wordId；未命中的连续中文段 -> 缺失短语（标红，可一键收录为新词）。
 */
import type { MatchResult, MatchedToken, SignWord } from './types';

const PUNCT_RE = /[\s，。！？；：、“”‘’（）《》〈〉…—·\.,!\?;:\(\)\[\]{}"'<>/\\|`~@#$%^&*_=+0-9０-９a-zA-ZＡ-Ｚａ-ｚ]/;

/** 疑问句检测：问号或疑问词 */
export function detectQuestion(text: string): boolean {
  if (/[?？]/.test(text)) return true;
  return /(吗|呢|怎么|怎样|如何|什么|为什么|哪[里儿个]?|谁|几[点个]?|多少|是不是|能不能|可不可以|有没有|是否|为何)/.test(text);
}

export function matchNews(text: string, words: SignWord[]): MatchResult {
  const dict = new Map<string, SignWord>();
  for (const w of words) {
    if (!dict.has(w.text)) dict.set(w.text, w);
  }
  const maxLen = Math.max(1, ...words.map((w) => w.text.length));

  const tokens: MatchedToken[] = [];
  const missingSet = new Set<string>();
  let i = 0;
  let run = '';
  let runStart = -1;

  const flushRun = (end: number) => {
    if (run) {
      tokens.push({ text: run, start: runStart, end, matched: false });
      missingSet.add(run);
      run = '';
      runStart = -1;
    }
  };

  while (i < text.length) {
    const ch = text[i];
    if (PUNCT_RE.test(ch)) {
      flushRun(i);
      tokens.push({ text: ch, start: i, end: i + 1, matched: false, punctuation: true });
      i++;
      continue;
    }
    // 前向最长匹配
    let hit: SignWord | null = null;
    let hitLen = 0;
    const limit = Math.min(maxLen, text.length - i);
    for (let l = limit; l >= 1; l--) {
      const cand = text.slice(i, i + l);
      const w = dict.get(cand);
      if (w) { hit = w; hitLen = l; break; }
    }
    if (hit) {
      flushRun(i);
      tokens.push({ text: hit.text, start: i, end: i + hitLen, wordId: hit.id, matched: true });
      i += hitLen;
    } else {
      if (runStart < 0) runStart = i;
      run += ch;
      i++;
    }
  }
  flushRun(text.length);

  return {
    tokens,
    missing: [...missingSet],
    matchedCount: tokens.filter((t) => t.matched).length,
  };
}

/** 示例新闻稿：大部分词在 100 词库内，故意保留若干缺词用于演示标注 */
export const SAMPLE_NEWS =
  '各位观众晚上好，欢迎收看今天的新闻直播。\n' +
  '今天，北京举行政府会议，报道中国城市发展和交通情况。\n' +
  '警察提醒市民，车站、道路和医院周边要注意安全。\n' +
  '如果发生事故或遇到危险，请不要慌张，立即拨打急救电话，救援人员马上到达。\n' +
  '请问，明天的天气怎么样？';

/** 首次进入时的默认播报句（全部由内置词组成，开箱即可预览） */
export const DEFAULT_NEWS_TEXT =
  '你好！今天新闻直播。北京警察、医生和记者在车站、医院、道路上保障安全。' +
  '遇到危险和紧急事故，请救援。请问哪里有医院？谢谢！';

export const DEFAULT_SENTENCE_WORDS = [
  '你好', '今天', '新闻', '直播', '北京', '警察', '医生', '记者',
  '车站', '医院', '道路', '安全', '危险', '紧急', '事故', '救援',
  '哪里', '医院', '谢谢',
];
