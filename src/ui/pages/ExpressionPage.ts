/**
 * 页面 4：表情与口型 —— 表情/口型跟词条绑定；疑问句眉毛包络自动运动；
 * 右侧编辑选中词条的表情参数与视素序列，左侧脸部特写 3D 预览同步。
 */
import { h, button, toast, sliderRow } from '../dom';
import { store } from '../store';
import { Stage } from '../../three/Stage';
import { Player } from '../player';
import { EXPR_FACE } from '../../core/words';
import { detectQuestion } from '../../core/tokenize';
import type { ExpressionKind, Viseme } from '../../core/types';

const EXPR_OPTIONS: Array<{ value: ExpressionKind; label: string }> = [
  { value: 'neutral', label: '中性' },
  { value: 'happy', label: '高兴' },
  { value: 'sad', label: '难过' },
  { value: 'angry', label: '生气' },
  { value: 'surprised', label: '惊讶' },
  { value: 'question', label: '疑问（挑眉）' },
  { value: 'serious', label: '严肃' },
  { value: 'thoughtful', label: '沉思' },
];
const VISEME_CYCLE: Viseme[] = ['rest', 'A', 'I', 'U', 'E', 'O', 'M', 'F', 'S', 'T', 'N', 'K', 'CH', 'TH'];

export function mountExpression(host: HTMLElement): () => void {
  const s = store.sentence;
  let selectedUid = s.items[0]?.uid ?? null;

  const stageWrap = h('div', { class: 'stage-wrap', style: 'flex:1;min-height:360px;height:auto' });
  const playBtn = button('⏸ 暂停', () => player.toggle(), 'primary', 'btn-sm');
  const qDetected = detectQuestion(s.sourceText ?? '');
  const qBanner = h('div', {
    class: 'stage-status ' + (qDetected ? 'bad' : 'ok'),
    style: 'position:static;margin-top:10px',
  }, h('span', { class: 'dot' }),
    qDetected ? '检测到疑问句：播放时眉毛会按“抬起→保持→落下”运动' : '当前文稿未检测到疑问句式');

  const root = h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', {}, h('h2', {}, '表情与口型'), h('p', {}, '表情参数与视素口型按词条绑定；疑问词与疑问句式自动驱动眉毛运动，口型随拼音音节调度。')),
    ),
    h('div', { class: 'grid grid-stage-side', style: 'flex:1;min-height:0;align-items:stretch' },
      h('div', { class: 'card', style: 'display:flex;flex-direction:column;padding:10px;min-height:0' },
        stageWrap,
        h('div', { class: 'row-flex', style: 'margin-top:10px' }, playBtn, qBanner),
      ),
      h('div', { style: 'overflow-y:auto;display:flex;flex-direction:column;gap:14px;padding-right:4px;min-height:0' },
        h('div', { class: 'card' },
          h('h3', {}, '句子词条'),
          h('div', { class: 'sentence-list', style: 'max-height:180px' },
            ...s.items.map((it, i) => {
              const w = store.byId.get(it.wordId);
              return h('div', {
                class: 's-item' + (it.uid === selectedUid ? ' q' : ''),
                style: 'cursor:pointer' + (it.uid === selectedUid ? ';border-color:var(--accent)' : ''),
                onClick: () => { selectedUid = it.uid; mountEditor(); refreshItemList(); },
              },
                h('span', { class: 's-idx' }, String(i + 1)),
                h('div', {}, h('div', { class: 's-text', style: 'font-size:14px' }, w?.text ?? '?'),
                  h('div', { class: 's-meta' }, w?.face.expression ?? '')),
                h('span', { class: 'chip' }, it.faceOverride ? '已改' : '默认'),
              );
            }),
          ),
          h('div', { style: 'margin-top:12px' },
            h('label', { class: 'switch' },
              h('input', {
                type: 'checkbox', checked: s.questionBrow ? 'checked' : undefined,
                onChange: (e: Event) => { s.questionBrow = (e.target as HTMLInputElement).checked; store.scheduleSaveSentence(); },
              }),
              h('span', { class: 'track' }), '全局疑问眉部增强'),
          ),
        ),
        h('div', { class: 'card' }, h('h3', {}, '词条表情绑定'), editorHost()),
      ),
    ),
  );
  host.append(root);

  const stage = new Stage(stageWrap, { view: 'front', autoLoop: false, interactive: true });
  stage.focusFace();
  stage.avatar.setMarkersVisible(false);
  const player = new Player(stage, () => store.getTimeline());
  player.onEnded = () => { playBtn.textContent = '▶ 播放'; };
  player.onTick = () => { playBtn.textContent = player.playing ? '⏸ 暂停' : '▶ 播放'; };
  player.play();
  stageWrap.append(h('div', { class: 'stage-hint' }, '脸部特写 · 眉/眼/口型实时驱动 · 可拖拽旋转'));

  const editorSlot = root.querySelector('.editor-slot') as HTMLElement;

  function editorHost(): HTMLElement {
    return h('div', { class: 'editor-slot' });
  }

  function refreshItemList() {
    // 轻量刷新选中态：重新挂载整页右侧列表成本高，这里只更新边框
    root.querySelectorAll('.sentence-list .s-item').forEach((el, i) => {
      const it = s.items[i];
      (el as HTMLElement).style.borderColor = it?.uid === selectedUid ? 'var(--accent)' : '';
    });
    mountEditor();
  }

  function currentItem() {
    return s.items.find((i) => i.uid === selectedUid) ?? null;
  }

  function mountEditor() {
    if (!editorSlot) return;
    editorSlot.innerHTML = '';
    const it = currentItem();
    if (!it) { editorSlot.append(h('div', { class: 'empty-hint' }, '句子中没有词条。')); return; }
    const word = store.byId.get(it.wordId);
    if (!word) { editorSlot.append(h('div', { class: 'empty-hint' }, '词条缺失。')); return; }
    const ov = it.faceOverride ?? {};
    const eff = { ...word.face, ...ov };
    const commit = (patch: Partial<typeof eff>) => {
      it.faceOverride = { ...(it.faceOverride ?? {}), ...patch };
      store.scheduleSaveSentence();
    };

    const exprSel = h('select', {
      class: 'select',
      onChange: (e: Event) => {
        const kind = (e.target as HTMLSelectElement).value as ExpressionKind;
        const params = EXPR_FACE[kind];
        commit({ expression: kind, ...params });
        mountEditor();
      },
    }, ...EXPR_OPTIONS.map((o) => h('option', { value: o.value, selected: eff.expression === o.value }, o.label)));

    const sliders = h('div', {});
    const deg = (rad: number) => `${Math.round((rad * 180) / Math.PI)}°`;
    sliders.append(
      sliderRow('眉毛抬升', eff.browRaise, -1, 1, 0.01, (v) => commit({ browRaise: v }), (v) => v.toFixed(2)),
      sliderRow('眉毛聚拢', eff.browFurrow, 0, 1, 0.01, (v) => commit({ browFurrow: v }), (v) => v.toFixed(2)),
      sliderRow('嘴角微笑', eff.mouthSmile, -1, 1, 0.01, (v) => commit({ mouthSmile: v }), (v) => v.toFixed(2)),
      sliderRow('张口偏置', eff.mouthOpen, 0, 1, 0.01, (v) => commit({ mouthOpen: v }), (v) => v.toFixed(2)),
      sliderRow('头部俯仰', eff.headPitch, -0.5, 0.5, 0.01, (v) => commit({ headPitch: v }), deg),
      sliderRow('头部转向', eff.headYaw, -0.5, 0.5, 0.01, (v) => commit({ headYaw: v }), deg),
      sliderRow('头部侧倾', eff.headRoll, -0.5, 0.5, 0.01, (v) => commit({ headRoll: v }), deg),
    );

    // 视素序列编辑
    const visemeWrap = h('div', { class: 'viseme-strip' });
    const visemes = eff.visemes;
    const renderVisemes = () => {
      visemeWrap.innerHTML = '';
      visemes.forEach((v, idx) => {
        const chip = h('span', {
          class: 'viseme-chip', title: '点击切换视素',
          onClick: () => {
            const next = VISEME_CYCLE[(VISEME_CYCLE.indexOf(v) + 1) % VISEME_CYCLE.length];
            const arr = [...visemes];
            arr[idx] = next;
            commit({ visemes: arr });
            renderVisemes();
          },
        }, v);
        visemeWrap.append(chip);
      });
    };
    renderVisemes();

    const browCurve = buildBrowCurve(eff.expression === 'question');

    editorSlot.append(
      h('label', { class: 'select-row' }, h('span', { class: 'slider-label' }, '表情类型'), exprSel),
      sliders,
      h('div', { style: 'margin:14px 0 6px' }, h('span', { class: 'slider-label' }, '口型视素序列（点击循环切换，随音节调度）')),
      visemeWrap,
      h('div', { style: 'margin:14px 0 6px' }, h('span', { class: 'slider-label' }, '疑问眉部运动包络（词条动作内）')),
      browCurve,
      h('div', { class: 'row-flex', style: 'margin-top:14px' },
        button('恢复该词条默认表情', () => {
          delete it.faceOverride;
          store.scheduleSaveSentence();
          mountEditor();
          toast(`已恢复「${word.text}」默认表情`, 'ok');
        }, 'ghost', 'btn-sm'),
        h('span', { class: 'spacer' }),
        button('去预览看效果', () => { void store.saveSentenceNow().then(() => { store.recomputeTimeline(); location.hash = '#/preview'; }); }, 'primary', 'btn-sm'),
      ),
    );
  }

  mountEditor();

  return () => { player.destroy(); stage.dispose(); };
}

/** 绘制疑问眉包络曲线 SVG（抬→持→落） */
function buildBrowCurve(question: boolean): HTMLElement {
  const W = 300; const H = 70;
  const env = (u: number) => {
    const up = smooth(u / 0.18);
    const down = 1 - smooth((u - 0.62) / 0.38);
    return Math.max(0, Math.min(1, up * down));
  };
  function smooth(t: number) { const x = Math.max(0, Math.min(1, t)); return x * x * (3 - 2 * x); }
  let path = '';
  for (let i = 0; i <= 60; i++) {
    const u = i / 60;
    const y = H - 8 - (question ? env(u) : 0.15 * Math.sin(u * Math.PI)) * (H - 16);
    path += `${i === 0 ? 'M' : 'L'}${(u * W).toFixed(1)},${y.toFixed(1)} `;
  }
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'brow-curve');
  svg.setAttribute('preserveAspectRatio', 'none');
  const grid = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  grid.setAttribute('x1', '0'); grid.setAttribute('x2', String(W)); grid.setAttribute('y1', String(H - 8)); grid.setAttribute('y2', String(H - 8));
  grid.setAttribute('stroke', '#2a3a6b');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', path);
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', question ? '#ffb454' : '#4d8dff');
  p.setAttribute('stroke-width', '2.5');
  svg.append(grid, p);
  return svg as unknown as HTMLElement;
}
