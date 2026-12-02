/**
 * IndexedDB 持久层：词库 words（主键 id）、句子 sentences（主键 id）、元信息 meta（主键 key）。
 * 首次启动写入 100 个内置词；“恢复内置词库”会保留用户录入的 recordedClip。
 */
import { buildSeedWords, WORD_LIB_VERSION } from '../core/words';
import type { Sentence, SignWord } from '../core/types';

const DB_NAME = 'sign-studio-db';
const DB_VERSION = 1;
const STORE_WORDS = 'words';
const STORE_SENTENCES = 'sentences';
const STORE_META = 'meta';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_WORDS)) {
        const s = db.createObjectStore(STORE_WORDS, { keyPath: 'id' });
        s.createIndex('category', 'category');
        s.createIndex('text', 'text', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_SENTENCES)) {
        db.createObjectStore(STORE_SENTENCES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = run(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function getAllWords(): Promise<SignWord[]> {
  const all = await tx<SignWord[]>(STORE_WORDS, 'readonly', (s) => s.getAll() as IDBRequest<SignWord[]>);
  return all.sort((a, b) => a.id.localeCompare(b.id));
}

export async function putWord(word: SignWord): Promise<void> {
  await tx(STORE_WORDS, 'readwrite', (s) => s.put(word));
}

export async function putWords(words: SignWord[]): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(STORE_WORDS, 'readwrite');
    const s = t.objectStore(STORE_WORDS);
    for (const w of words) s.put(w);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

export async function deleteWord(id: string): Promise<void> {
  await tx(STORE_WORDS, 'readwrite', (s) => s.delete(id));
}

export async function getSentence(id: string): Promise<Sentence | undefined> {
  return tx<Sentence | undefined>(STORE_SENTENCES, 'readonly', (s) => s.get(id) as IDBRequest<Sentence | undefined>);
}

export async function putSentence(sentence: Sentence): Promise<void> {
  await tx(STORE_SENTENCES, 'readwrite', (s) => s.put(sentence));
}

export async function getMeta<T = unknown>(key: string): Promise<T | undefined> {
  const row = await tx<{ key: string; value: T } | undefined>(STORE_META, 'readonly', (s) =>
    s.get(key) as IDBRequest<{ key: string; value: T } | undefined>,
  );
  return row?.value;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await tx(STORE_META, 'readwrite', (s) => s.put({ key, value }));
}

/** 首次启动播种 100 词；返回词库 */
export async function seedWordsIfNeeded(): Promise<SignWord[]> {
  const existing = await getAllWords();
  const version = await getMeta<string>('wordLibVersion');
  if (existing.length >= 100 && version === WORD_LIB_VERSION) return existing;
  const seeds = buildSeedWords();
  // 保留用户对内置词的录入剪辑与修改
  const oldById = new Map(existing.map((w) => [w.id, w]));
  const merged = seeds.map((w) => {
    const old = oldById.get(w.id);
    return old?.recordedClip ? { ...w, recordedClip: old.recordedClip, updatedAt: old.updatedAt } : w;
  });
  await putWords(merged);
  await setMeta('wordLibVersion', WORD_LIB_VERSION);
  return merged;
}

/** 恢复内置词库（保留已录入的 recordedClip） */
export async function resetSeedWords(): Promise<SignWord[]> {
  const existing = await getAllWords();
  const oldById = new Map(existing.map((w) => [w.id, w]));
  const seeds = buildSeedWords().map((w) => {
    const old = oldById.get(w.id);
    return old?.recordedClip ? { ...w, recordedClip: old.recordedClip, updatedAt: old.updatedAt } : w;
  });
  await putWords(seeds);
  await setMeta('wordLibVersion', WORD_LIB_VERSION);
  return seeds;
}

/** 清空全部数据（调试用） */
export async function clearAll(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction([STORE_WORDS, STORE_SENTENCES, STORE_META], 'readwrite');
    t.objectStore(STORE_WORDS).clear();
    t.objectStore(STORE_SENTENCES).clear();
    t.objectStore(STORE_META).clear();
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}
