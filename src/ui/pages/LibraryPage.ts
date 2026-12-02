/** 页面 1：词库 —— 100 词条的手型/位置/运动/朝向浏览、检索、详情、维护 */
import { h, button, toast, modal, downloadBlob } from '../dom';
import { store } from '../store';
import { navigate } from '../router';
import { SHAPE_LABELS } from '../../core/handShapes';
import { SEED_SHAPE_ID_BY_TEXT } from '../../core/words';
import type { SignWord } from '../../core/types';

export function mountLibrary(host: HTMLElement): () => void {
  let category = '全部';
  let query = '';

  const categories = ['全部', ...Array.from(new Set(store.words.map((w) => w.category)))];

  const search = h('input', {
    class: 'input', placeholder: '搜索词条 / 拼音，如“你好” / ni hao',
    value: query,
    onInput: (e: Event) => { query = (e.target as HTMLInputElement).value.trim().toLowerCase(); gridWrap.innerHTML = ''; renderGrid(); },
  }) as HTMLInputElement;

  const gridWrap = h('div', { class: 'word-grid' });

  function attrTags(w: SignWord) {
    return h('div', { class: 'wc-attrs' },
      h('span', { class: 'attr-tag shape' }, `手型·${SHAPE_LABELS[w.shape ? shapeIdOf(w) : 'open'] ?? '自定义'}`),
      h('span', { class: 'attr-tag' }, `位置·${locLabel(w)}`),
      h('span', { class: 'attr-tag' }, `朝向·${orientLabel(w)}`),
      h('span', { class: 'attr-tag' }, `运动·${w.motion.length > 1 ? w.motion.length + '关键帧' : '静态'}`),
    );
  }

  function shapeIdOf(w: SignWord): keyof typeof SHAPE_LABELS {
    return SEED_SHAPE_ID_BY_TEXT.get(w.text) ?? 'open';
  }

  function locLabel(w: SignWord): string {
    const p = w.position;
    const active = p.active === 'both' ? '双手' : p.active === 'left' ? '左手' : '右手';
    const v = p.active === 'left' ? p.left : p.right;
    return `${active}(${v[0].toFixed(2)},${v[1].toFixed(2)},${v[2].toFixed(2)})`;
  }
  function orientLabel(w: SignWord): string {
    const o = w.orientation;
    const n = o.palmNormal;
    const names: Record<string, string> = {
      '0,0,1': '掌心朝前', '0,0,-1': '掌心朝己', '0,-1,0': '掌心向下',
      '0,1,0': '掌心向上', '1,0,0': '掌心朝左', '-1,0,0': '掌心朝右',
    };
    return names[n.map((x) => (Math.abs(x) < 0.01 ? 0 : x).toFixed(0)).join(',')] ?? `法向(${n.map((x) => x.toFixed(1)).join(',')})`;
  }

  function openDetail(w: SignWord) {
    const content = h('div', {},
      h('dl', { class: 'detail-grid' },
        h('dt', {}, '词条'), h('dd', { style: 'font-size:18px;font-weight:800' }, w.text),
        h('dt', {}, '拼音'), h('dd', { class: 'mono' }, w.pinyin ?? '—'),
        h('dt', {}, '分类'), h('dd', {}, w.category),
        h('dt', {}, '手型'), h('dd', {}, SHAPE_LABELS[shapeIdOf(w)] ?? '自定义'),
        h('dt', {}, '位置'), h('dd', { class: 'mono' }, `左 ${w.position.left.map((x) => x.toFixed(3)).join(', ')}　右 ${w.position.right.map((x) => x.toFixed(3)).join(', ')}　活动手：${w.position.active}`),
        h('dt', {}, '朝向'), h('dd', { class: 'mono' }, `掌心法向 ${w.orientation.palmNormal.map((x) => x.toFixed(2)).join(', ')}；指向 ${w.orientation.fingerDir.map((x) => x.toFixed(2)).join(', ')}${w.orientation.twist ? `；腕扭 ${w.orientation.twist.toFixed(2)}` : ''}`),
        h('dt', {}, '运动'), h('dd', {}, `${w.motion.length} 个关键帧（${w.motion.map((m) => m.t.toFixed(2)).join(' / ')}）`),
        h('dt', {}, '表情'), h('dd', {}, `${w.face.expression}；眉 ${w.face.browRaise.toFixed(2)} / 聚 ${w.face.browFurrow.toFixed(2)} / 笑 ${w.face.mouthSmile.toFixed(2)}`),
        h('dt', {}, '口型序列'), h('dd', { class: 'mono' }, w.face.visemes.join(' → ')),
        h('dt', {}, '录入剪辑'), h('dd', {}, w.recordedClip ? `已录制 ${w.recordedClip.keyframes.length} 关键帧 / ${w.recordedClip.duration.toFixed(2)}s` : '使用程序化合成动作'),
      ),
    );
    modal(`词条详情 · ${w.text}`, content, [
      { label: '加入句子', variant: 'ok', onClick: (close) => { store.addItem(w.id); toast(`已把「${w.text}」加入句子编排`, 'ok'); close(); } },
      { label: '动作录入', variant: 'primary', onClick: (close) => { close(); navigate(`record?word=${w.id}`); } },
      { label: '关闭', onClick: (close) => close() },
    ]);
  }

  function card(w: SignWord): HTMLElement {
    const rec = !!w.recordedClip;
    const c = h('div', { class: 'word-card', onClick: () => openDetail(w) },
      h('div', { class: 'wc-top' },
        h('span', { class: 'wc-text' }, w.text),
        h('span', { class: 'wc-py' }, w.pinyin ?? ''),
      ),
      h('span', { class: 'wc-cat' }, w.category),
      attrTags(w),
      h('div', { class: 'wc-foot' },
        rec ? h('span', { class: 'wc-badge rec' }, '● 已录入') : h('span', { class: 'wc-badge' }, '内置合成'),
        h('span', { class: 'spacer' }),
        button('录入', (e?: Event) => { e?.stopPropagation?.(); navigate(`record?word=${w.id}`); }, 'ghost', 'btn-sm'),
        button('＋句子', (e?: Event) => { e?.stopPropagation?.(); store.addItem(w.id); toast(`已加入「${w.text}」`, 'ok'); }, 'primary', 'btn-sm'),
      ),
    );
    // 卡片内按钮点击不触发详情
    c.querySelectorAll('button').forEach((b) => b.addEventListener('click', (e) => e.stopPropagation()));
    return c;
  }

  function renderGrid() {
    const q = query;
    const list = store.words.filter((w) => {
      if (category !== '全部' && w.category !== category) return false;
      if (q && !(w.text.includes(q) || (w.pinyin ?? '').toLowerCase().includes(q))) return false;
      return true;
    });
    gridWrap.append(...list.map(card));
    if (list.length === 0) gridWrap.append(h('div', { class: 'empty-hint' }, '没有匹配词条，可在“句子编排”里把新闻中的缺词收录进词库。'));
  }

  function buildCatBar() {
    const bar = h('div', { class: 'filter-chips lib-cat-slot' },
      ...categories.map((c) => h('span', {
        class: 'chip' + (c === category ? ' active' : ''),
        onClick: () => {
          category = c;
          host.querySelector('.lib-cat-slot')?.replaceWith(buildCatBar());
          gridWrap.innerHTML = '';
          renderGrid();
        },
      }, `${c} ${c === '全部' ? store.words.length : store.words.filter((w) => w.category === c).length}`)),
    );
    return bar;
  }

  const root = h('div', { class: 'page-scroll' },
    h('div', { class: 'page-head' },
      h('div', {},
        h('h2', {}, '词库管理'),
        h('p', {}, `IndexedDB 持久化 · 共 ${store.words.length} 个常用词条 · 每条保存手型 / 位置 / 运动 / 朝向 / 表情口型`),
      ),
      h('div', { class: 'page-actions' },
        button('导出词库 JSON', () => {
          downloadBlob(new Blob([JSON.stringify(store.words, null, 2)], { type: 'application/json' }), 'sign-word-library.json');
          toast('词库 JSON 已导出', 'ok');
        }, 'ghost'),
        button('恢复内置 100 词', async () => {
          await store.resetLibrary();
          toast('已恢复内置词库（保留你的录入剪辑）', 'ok');
          host.innerHTML = '';
          mountLibrary(host);
        }, 'danger'),
      ),
    ),
    h('div', { class: 'lib-toolbar' },
      search,
      buildCatBar(),
    ),
    h('div', { class: 'card', style: 'padding:14px' }, gridWrap),
  );
  host.append(root);
  renderGrid();

  return () => { /* 无持续资源 */ };
}
