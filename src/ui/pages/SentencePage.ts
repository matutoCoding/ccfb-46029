/**
 * 页面 3：句子编排 + 新闻稿自动匹配。
 * - 粘贴新闻稿 → 前向最长匹配词库；命中绿色、缺失红色标出；缺词可一键收录为新词条；
 * - 词条序列支持增删/排序/单条时长；语速、词间过渡、疑问眉部开关；
 * - “编译并预览”生成确定性时间线并跳转预览页。
 */
import { h, button, toast, sliderRow } from '../dom';
import { store } from '../store';
import { navigate } from '../router';
import { matchNews, SAMPLE_NEWS } from '../../core/tokenize';
import { faceFor } from '../../core/words';
import { HAND_SHAPES } from '../../core/handShapes';
import { hashString } from '../../core/math';
import type { MatchResult, SignWord } from '../../core/types';

export function mountSentence(host: HTMLElement): () => void {
  const s = store.sentence;
  let draftText = s.sourceText ?? '';
  let match: MatchResult | null = null;
  let addQuery = '';

  // ---------- 新闻匹配区 ----------
  const newsArea = h('textarea', {
    class: 'textarea',
    placeholder: '把电视台新闻稿粘贴到这里，点击“自动匹配词条”…',
    style: 'min-height:130px',
    onInput: (e: Event) => { draftText = (e.target as HTMLTextAreaElement).value; s.sourceText = draftText; store.scheduleSaveSentence(); },
  }, draftText) as HTMLTextAreaElement;

  const matchBox = h('div', { class: 'match-result' });
  const matchSummary = h('div', { class: 'muted', style: 'font-size:12.5px' }, '尚未匹配。');

  function runMatch() {
    match = matchNews(draftText, store.words);
    renderMatch();
    s.sourceText = draftText;
    store.scheduleSaveSentence();
    toast(`匹配到 ${match.matchedCount} 处词条，缺失 ${match.missing.length} 个片段`, match.missing.length ? 'info' : 'ok');
  }

  function renderMatch() {
    matchBox.innerHTML = '';
    if (!match) { matchSummary.textContent = '尚未匹配。'; return; }
    matchSummary.innerHTML = '';
    matchSummary.append(
      document.createTextNode(`命中 ${match.matchedCount} 处 · 缺失 ${match.missing.length} 个：`),
    );
    for (const t of match.tokens) {
      if (t.punctuation) {
        matchBox.append(h('span', { class: 'chip punct' }, t.text));
      } else if (t.matched) {
        matchBox.append(h('span', {
          class: 'chip matched', title: `wordId=${t.wordId}`,
          onClick: () => { if (t.wordId) { store.addItem(t.wordId); renderList(); toast(`已加入「${t.text}」`, 'ok'); } },
        }, `✓ ${t.text}`));
      } else {
        const chip = h('span', { class: 'chip missing', title: '词库中没有，点击收录为新词' },
          `缺：${t.text}`,
          h('span', {
            class: 'x', title: '收录为新词并加入句子',
            onClick: (e: MouseEvent) => { e.stopPropagation(); void addMissingWord(t.text); },
          }, '＋'));
        matchBox.append(chip);
      }
    }
  }

  async function addMissingWord(text: string) {
    const id = `w_custom_${hashString(text + Date.now()).slice(0, 8)}`;
    const w: SignWord = {
      id,
      text,
      pinyin: '',
      category: '自定义',
      shape: { curl: {}, thumbSpread: 0.5, fingerClose: 0.6 },
      position: { left: [0.14, 1.21, 0.3], right: [-0.14, 1.21, 0.3], active: 'right' },
      orientation: { palmNormal: [0, 0, 1], fingerDir: [0, 1, 0] },
      motion: [{ t: 0 }],
      face: faceFor('neutral', ''),
      builtin: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    // 补全手型默认弯曲表
    w.shape = { ...HAND_SHAPES.open };
    await store.saveWord(w);
    store.addItem(id);
    runMatch();
    renderList();
    toast(`已收录缺词「${text}」（默认手型，可在词库/录入页细化）`, 'ok');
  }

  const matchCard = h('div', { class: 'card' },
    h('h3', {}, '① 新闻稿自动匹配'),
    newsArea,
    h('div', { class: 'row-flex', style: 'margin:10px 0' },
      button('🔍 自动匹配词条', runMatch, 'primary'),
      button('填入示例新闻', () => { newsArea.value = SAMPLE_NEWS; draftText = SAMPLE_NEWS; s.sourceText = SAMPLE_NEWS; store.scheduleSaveSentence(); runMatch(); }, 'ghost'),
      button('清空', () => { newsArea.value = ''; draftText = ''; s.sourceText = ''; match = null; renderMatch(); store.scheduleSaveSentence(); }, 'ghost'),
      h('span', { class: 'spacer' }),
      button('命中词全部加入句子', () => {
        if (!match) return;
        const ids: string[] = [];
        for (const t of match.tokens) if (t.matched && t.wordId && !ids.includes(t.wordId)) ids.push(t.wordId);
        store.addItems(ids);
        renderList();
        toast(`已按文稿顺序加入 ${ids.length} 个词条`, 'ok');
      }, 'ok'),
    ),
    matchSummary,
    matchBox,
  );

  // ---------- 句子序列 ----------
  const listEl = h('div', { class: 'sentence-list' });
  const countEl = h('span', { class: 'tag-num' }, '');

  function renderList() {
    listEl.innerHTML = '';
    countEl.textContent = `${s.items.length} 词`;
    if (s.items.length === 0) {
      listEl.append(h('div', { class: 'empty-hint' }, '句子还是空的：从下方词库点“加入”，或在上方匹配后一键加入。'));
      return;
    }
    s.items.map((it, i) => {
      const w = store.byId.get(it.wordId);
      const q = w?.face.expression === 'question';
      const scaleSel = h('select', {
        class: 'select', style: 'width:74px;padding:4px 6px;font-size:12px',
        onChange: (e: Event) => { it.durationScale = Number((e.target as HTMLSelectElement).value); store.scheduleSaveSentence(); },
      },
        ...[0.75, 1, 1.25, 1.5, 2].map((v) => h('option', { value: String(v), selected: Math.abs((it.durationScale ?? 1) - v) < 0.01 }, `${v}×`)),
      );
      const row = h('div', { class: 's-item' + (q ? ' q' : '') },
        h('span', { class: 's-idx' }, String(i + 1)),
        h('div', { style: 'min-width:0' },
          h('div', { class: 's-text' }, w?.text ?? `缺失词条 ${it.wordId}`, q ? h('span', { class: 'chip', style: 'margin-left:8px;font-size:11px' }, '疑问') : null),
          h('div', { class: 's-meta' }, w ? `${w.category} · ${w.pinyin ?? ''}${w.recordedClip ? ' · 已录入' : ''}` : '词库中不存在'),
        ),
        h('div', { class: 's-ops' },
          scaleSel,
          h('button', { class: 'icon-btn', title: '上移', onClick: () => { store.moveItem(it.uid, -1); renderList(); } }, '↑'),
          h('button', { class: 'icon-btn', title: '下移', onClick: () => { store.moveItem(it.uid, 1); renderList(); } }, '↓'),
          h('button', { class: 'icon-btn danger', title: '移除', onClick: () => { store.removeItem(it.uid); renderList(); } }, '×'),
        ),
      );
      listEl.append(row);
    });
  }

  // ---------- 加词搜索 ----------
  const addSearch = h('input', {
    class: 'input', placeholder: '搜索词库并添加…',
    onInput: (e: Event) => { addQuery = (e.target as HTMLInputElement).value.trim(); renderAddResults(); },
  }) as HTMLInputElement;
  const addResults = h('div', { style: 'max-height:220px;overflow-y:auto;display:flex;flex-direction:column;gap:6px;margin-top:8px' });
  function renderAddResults() {
    addResults.innerHTML = '';
    const q = addQuery.toLowerCase();
    const list = store.words.filter((w) => !q || w.text.includes(q) || (w.pinyin ?? '').toLowerCase().includes(q)).slice(0, 40);
    for (const w of list) {
      addResults.append(h('div', {
        class: 's-item', style: 'cursor:pointer',
        onClick: () => { store.addItem(w.id); renderList(); toast(`已添加「${w.text}」`, 'ok'); },
      },
        h('span', { class: 's-idx', style: 'background:rgba(53,224,200,.18);color:var(--accent)' }, '＋'),
        h('div', {}, h('div', { class: 's-text', style: 'font-size:14px' }, w.text), h('div', { class: 's-meta' }, `${w.category} · ${w.pinyin ?? ''}`)),
        h('span', { class: 'chip' }, '加入'),
      ));
    }
    if (list.length === 0) addResults.append(h('div', { class: 'empty-hint', style: 'padding:16px' }, '无匹配词'));
  }

  // ---------- 设置 ----------
  const nameInput = h('input', {
    class: 'input', value: s.name,
    onInput: (e: Event) => { s.name = (e.target as HTMLInputElement).value; store.scheduleSaveSentence(); },
  }) as HTMLInputElement;
  const speedRow = sliderRow('语速', s.speed, 0.5, 2, 0.1, (v) => { s.speed = v; speedVal.textContent = `${v.toFixed(1)}×`; store.scheduleSaveSentence(); }, (v) => `${v.toFixed(1)}×`);
  const speedVal = speedRow.querySelector('.slider-val') as HTMLElement;
  const transRow = sliderRow('词间过渡', s.transitionDuration, 0.15, 1.2, 0.01, (v) => { s.transitionDuration = v; store.scheduleSaveSentence(); }, (v) => `${v.toFixed(2)}s`);
  const qBrowSwitch = h('label', { class: 'switch' },
    h('input', { type: 'checkbox', checked: s.questionBrow ? 'checked' : undefined, onChange: (e: Event) => { s.questionBrow = (e.target as HTMLInputElement).checked; store.scheduleSaveSentence(); } }),
    h('span', { class: 'track' }), '疑问句自动抬眉');

  const builderCard = h('div', { class: 'card' },
    h('h3', {}, '② 句子编排 ', countEl),
    h('div', { style: 'margin-bottom:10px' }, nameInput),
    listEl,
    h('div', { class: 'row-flex', style: 'margin-top:14px' },
      button('💾 保存句子', async () => { await store.saveSentenceNow(); toast('句子已保存到 IndexedDB', 'ok'); }, 'ghost'),
      h('span', { class: 'spacer' }),
      button('🎭 调表情口型', () => { void store.saveSentenceNow().then(() => navigate('expression')); }, 'ghost'),
      button('编译并预览 →', () => {
        s.sourceText = draftText;
        void store.saveSentenceNow().then(() => {
          const tl = store.recomputeTimeline();
          toast(`时间线已编译：${tl.segments.length} 词段 · ${tl.duration.toFixed(1)}s · 指纹 ${tl.fingerprint.slice(0, 8)}`, 'ok', 3600);
          navigate('preview');
        });
      }, 'primary'),
    ),
  );

  const sideCard = h('div', { class: 'card' },
    h('h3', {}, '③ 节奏与过渡'),
    speedRow,
    transRow,
    h('div', { style: 'margin:6px 0 14px' }, qBrowSwitch),
    h('h3', { style: 'margin-top:18px' }, '词库加词'),
    addSearch,
    addResults,
  );

  const root = h('div', { class: 'page-scroll' },
    h('div', { class: 'page-head' },
      h('div', {}, h('h2', {}, '句子编排'), h('p', {}, '按词条拼接，编译器在词与词之间生成带弧线的四元数平滑过渡；相同句子两次编译结果完全一致。')),
    ),
    matchCard,
    h('div', { class: 'grid grid-main-side', style: 'margin-top:14px;align-items:start' }, builderCard, sideCard),
  );
  host.append(root);
  renderList();
  renderAddResults();

  return () => undefined;
}
