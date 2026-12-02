/** 全局应用状态：词库缓存、当前句子、时间线编译缓存、IndexedDB 持久化 */
import {
  getAllWords, putWord, putSentence, getSentence,
  seedWordsIfNeeded, resetSeedWords as dbResetSeed,
} from '../db/db';
import { compileSentence, createDefaultSentence } from '../core/compiler';
import type { CompiledTimeline, Sentence, SignWord } from '../core/types';

class AppStore {
  words: SignWord[] = [];
  byId = new Map<string, SignWord>();
  sentence!: Sentence;
  timeline: CompiledTimeline | null = null;
  ready = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  async init() {
    this.words = await seedWordsIfNeeded();
    this.reindex();
    const saved = await getSentence('default');
    if (saved && saved.items.length > 0) {
      this.sentence = saved;
    } else {
      this.sentence = createDefaultSentence(this.byId);
      await putSentence(this.sentence);
    }
    this.ready = true;
  }

  private reindex() {
    this.byId = new Map(this.words.map((w) => [w.id, w]));
  }

  invalidateTimeline() {
    this.timeline = null;
  }

  getTimeline(): CompiledTimeline {
    if (!this.timeline) {
      this.timeline = compileSentence(this.sentence, this.byId);
    }
    return this.timeline;
  }

  recomputeTimeline(): CompiledTimeline {
    this.timeline = compileSentence(this.sentence, this.byId);
    return this.timeline;
  }

  async saveWord(word: SignWord) {
    word.updatedAt = Date.now();
    await putWord(word);
    const i = this.words.findIndex((w) => w.id === word.id);
    if (i >= 0) this.words[i] = word;
    else this.words.push(word);
    this.reindex();
    this.invalidateTimeline();
  }

  async resetLibrary() {
    this.words = await dbResetSeed();
    this.reindex();
    this.invalidateTimeline();
  }

  /** 句子变更后防抖持久化 */
  scheduleSaveSentence() {
    this.invalidateTimeline();
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.sentence.updatedAt = Date.now();
      void putSentence(this.sentence);
    }, 250);
  }

  async saveSentenceNow() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.sentence.updatedAt = Date.now();
    await putSentence(this.sentence);
  }

  addItem(wordId: string) {
    this.sentence.items.push({
      uid: `u_${Date.now()}_${Math.floor(Math.random() * 1e6).toString(36)}`,
      wordId,
      durationScale: 1,
    });
    this.scheduleSaveSentence();
  }

  addItems(wordIds: string[]) {
    for (const id of wordIds) {
      this.sentence.items.push({
        uid: `u_${Date.now()}_${Math.floor(Math.random() * 1e6).toString(36)}_${this.sentence.items.length}`,
        wordId: id,
        durationScale: 1,
      });
    }
    this.scheduleSaveSentence();
  }

  removeItem(uid: string) {
    this.sentence.items = this.sentence.items.filter((i) => i.uid !== uid);
    this.scheduleSaveSentence();
  }

  moveItem(uid: string, dir: -1 | 1) {
    const i = this.sentence.items.findIndex((x) => x.uid === uid);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= this.sentence.items.length) return;
    const [it] = this.sentence.items.splice(i, 1);
    this.sentence.items.splice(j, 0, it);
    this.scheduleSaveSentence();
  }
}

export const store = new AppStore();
