import { buildSeedWords } from '../src/core/words';
import { compileSentence } from '../src/core/compiler';
import { validateTimeline } from '../src/core/synth';

const words = buildSeedWords();
const byId = new Map(words.map((w) => [w.id, w]));
const rows: Array<[string, number, number, string]> = [];
for (const w of words) {
  const sentence: any = {
    id: 's', name: 's', sourceText: w.text,
    items: [{ uid: 's0', wordId: w.id, durationScale: 1 }],
    speed: 1, transitionDuration: 0.42, questionBrow: true, updatedAt: 0,
  };
  const tl = compileSentence(sentence, byId);
  const r = validateTimeline(tl, 20);
  if (!r.ok) {
    const sorted = [...r.collisions].sort((a, b) => b.penetration - a.penetration);
    const top = sorted.slice(0, 3).map((e) => `${e.kind.replace('finger-', '').replace('hand-', '')}:${e.a}↔${e.b}@${e.time.toFixed(1)}[${(e.penetration * 1000).toFixed(0)}mm]`).join(' | ');
    rows.push([w.text, r.collisions.length, r.maxPenetration * 1000, top]);
  }
}
rows.sort((a, b) => b[2] - a[2]);
console.log(`失败词 ${rows.length}/100`);
for (const [t, n, max, top] of rows) console.log(`「${t}」事件${n} 最深${max.toFixed(1)}mm :: ${top}`);
