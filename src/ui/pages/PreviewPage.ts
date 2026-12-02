/**
 * 页面 5：播报预览 —— 3D 数字人正面/侧面/斜侧观察，播放/ scrub / 语速，
 * 实时穿模状态 + 全时间轴碰撞校验 + 同句两次生成确定性自检。
 */
import { h, button, toast, formatTime } from '../dom';
import { store } from '../store';
import { Stage } from '../../three/Stage';
import { Player } from '../player';
import { navigate } from '../router';
import { validateTimeline, poseStreamFingerprint, type FrameState } from '../../core/synth';
import { compileSentence } from '../../core/compiler';
import { clamp } from '../../core/math';

export function mountPreview(host: HTMLElement): () => void {
  const tl0 = store.getTimeline();

  const statusEl = h('div', { class: 'stage-status ok' }, h('span', { class: 'dot' }), '准备播放');
  const stageWrap = h('div', { class: 'stage-wrap', style: 'flex:1;min-height:360px;height:auto' });

  const viewBar = h('div', { class: 'stage-overlay top-left' },
    ...(['front', 'side', 'threeQuarter'] as const).map((v, i) =>
      h('button', { class: 'view-btn' + (i === 0 ? ' active' : ''), onClick: () => {
        stage.setView(v);
        viewBar.querySelectorAll('.view-btn').forEach((b, j) => b.classList.toggle('active', j === i));
      } }, { front: '正面', side: '侧面', threeQuarter: '斜侧' }[v])));
  const debugBtn = button('碰撞胶囊：关', () => {
    debugOn = !debugOn;
    stage.avatar.setDebugVisible(debugOn);
    debugBtn.textContent = `碰撞胶囊：${debugOn ? '开' : '关'}`;
    debugBtn.classList.toggle('btn-primary', debugOn);
  }, 'ghost', 'btn-sm');
  let debugOn = false;
  const hint = h('div', { class: 'stage-hint' }, '拖拽旋转视角 · 滚轮缩放 · 检查手与身体是否穿模');

  // 传输控制
  const playBtn = button('⏸ 暂停', () => player.toggle(), 'primary', 'btn-sm');
  const restartBtn = button('⏮ 从头', () => { player.seek(0); player.play(); syncPlayBtn(); }, 'ghost', 'btn-sm');
  const loopBtn = button('循环：开', () => { player.loop = !player.loop; loopBtn.textContent = `循环：${player.loop ? '开' : '关'}`; }, 'ghost', 'btn-sm');
  const timeCode = h('span', { class: 'time-code' }, `0.0s / ${formatTime(tl0.duration)}`);

  const trackBlocks = h('div', { class: 'timeline-blocks' });
  const fill = h('div', { class: 'timeline-fill' });
  const playhead = h('div', { class: 'tl-playhead', style: 'left:0%' });
  const rail = h('div', { class: 'timeline-rail' }, fill);
  const track = h('div', { class: 'timeline-track' }, trackBlocks, rail, playhead);

  const speedVal = h('span', { class: 'slider-val' }, `${store.sentence.speed.toFixed(1)}×`);
  const speedInput = h('input', {
    type: 'range', class: 'slider', min: '0.5', max: '2', step: '0.1', value: String(store.sentence.speed),
    onInput: (e: Event) => {
      const v = Number((e.target as HTMLInputElement).value);
      store.sentence.speed = v;
      speedVal.textContent = `${v.toFixed(1)}×`;
      store.scheduleSaveSentence();
      store.recomputeTimeline();
      buildTrack();
      timeCode.textContent = `${formatTime(player.time)} / ${formatTime(store.getTimeline().duration)}`;
    },
  }) as HTMLInputElement;

  const nowText = h('div', { style: 'font-size:13px' }, h('span', { class: 'muted' }, '当前：'), h('b', { id: 'now-label' }, '开场就位'));
  const hashEl = h('div', { class: 'badge-hash', style: 'display:inline-block;margin-top:6px' }, `指纹 ${tl0.fingerprint.slice(0, 12)}`);
  const detResult = h('div', { style: 'margin-top:8px;font-size:12.5px' });
  const reportBox = h('div', { class: 'export-log', style: 'height:190px' }, '点击“全时间轴穿模校验”对整句逐帧（30fps）检查手指-手指、手指-手掌、手-身体穿透。');

  const root = h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', {}, h('h2', {}, '播报预览'), h('p', {}, '正面/侧面均可观察；所有姿态由确定性时间线采样驱动，导出与预览同源。')),
      h('div', { class: 'page-actions' },
        button('去句子编排', () => navigate('sentence'), 'ghost'),
        button('去导出帧序列', () => navigate('export'), 'primary'),
      ),
    ),
    h('div', { class: 'grid grid-stage-side', style: 'flex:1;min-height:0;align-items:stretch' },
      h('div', { class: 'card', style: 'display:flex;flex-direction:column;padding:10px;min-height:0' },
        stageWrap,
        h('div', { class: 'transport card', style: 'margin:10px 0 0;padding:10px 12px' },
          playBtn, restartBtn, loopBtn, timeCode, track,
        ),
        h('div', { class: 'row-flex', style: 'margin-top:10px;padding:0 4px' },
          h('span', { class: 'slider-label' }, '语速'),
          speedInput, speedVal,
          h('span', { class: 'spacer' }),
          nowText,
        ),
      ),
      h('div', { style: 'overflow-y:auto;display:flex;flex-direction:column;gap:14px;padding-right:4px;min-height:0' },
        h('div', { class: 'card' },
          h('h3', {}, '生成确定性'),
          h('div', { class: 'muted', style: 'font-size:12.5px;margin-bottom:8px' }, '同一编排编译两次，指纹与 64 点姿态采样流必须完全一致。'),
          hashEl,
          h('div', { style: 'margin-top:10px' }, button('🔁 两次生成一致性自检', runDeterminism, 'primary', 'btn-sm')),
          detResult,
        ),
        h('div', { class: 'card' },
          h('h3', {}, '手指防穿模校验'),
          h('div', { class: 'row-flex', style: 'margin-bottom:10px' },
            button('🛡 全时间轴校验 (30fps)', runValidation, 'ok', 'btn-sm'),
          ),
          reportBox,
        ),
        h('div', { class: 'card' },
          h('h3', {}, '视图与显示'),
          h('div', { class: 'row-flex' },
            ...(['front', 'side', 'threeQuarter'] as const).map((v, i) =>
              button({ front: '正面', side: '侧面', threeQuarter: '斜侧' }[v], () => {
                stage.setView(v);
                viewBar.querySelectorAll('.view-btn').forEach((b, j) => b.classList.toggle('active', j === i));
              }, i === 0 ? 'primary' : 'ghost', 'btn-sm')),
            debugBtn,
          ),
          h('p', { class: 'card-sub', style: 'margin-top:10px' }, '红色胶囊表示该段参与穿透；绿色/蓝色为正常指节/肢体代理。'),
        ),
      ),
    ),
  );
  host.append(root);
  stageWrap.append(viewBar, statusEl, hint);

  const stage = new Stage(stageWrap, { view: 'front', autoLoop: false, interactive: true });
  const player = new Player(stage, () => store.getTimeline());

  function syncPlayBtn() { playBtn.textContent = player.playing ? '⏸ 暂停' : '▶ 播放'; }
  player.onEnded = () => syncPlayBtn();
  player.onTick = (t: number, f: FrameState) => {
    const tl = store.getTimeline();
    const pct = clamp((t / tl.duration) * 100, 0, 100);
    fill.style.width = `${pct}%`;
    playhead.style.left = `${pct}%`;
    timeCode.textContent = `${t.toFixed(1)}s / ${formatTime(tl.duration)}`;
    const label = f.phase === 'action' ? `词条「${f.text}」` : f.label ?? '过渡';
    const labelEl = root.querySelector('#now-label');
    if (labelEl) labelEl.textContent = label;
    if (f.collisions.length === 0) {
      statusEl.className = 'stage-status ok';
      statusEl.innerHTML = '<span class="dot"></span>无穿模';
    } else {
      const maxMm = Math.round(f.maxPenetration * 1000);
      statusEl.className = 'stage-status bad';
      statusEl.innerHTML = `<span class="dot"></span>穿模 ${f.collisions.length} · ${maxMm}mm`;
    }
    syncPlayBtn();
  };

  function buildTrack() {
    const tl = store.getTimeline();
    trackBlocks.innerHTML = '';
    for (const seg of tl.segments) {
      const left = (seg.actionStart / tl.duration) * 100;
      const width = ((seg.actionEnd - seg.actionStart) / tl.duration) * 100;
      trackBlocks.append(h('div', {
        class: 'tl-seg' + (seg.question ? ' q' : ''),
        style: `left:${left}%;width:${Math.max(0.4, width)}%`,
        title: `${seg.text} ${seg.actionStart.toFixed(1)}-${seg.actionEnd.toFixed(1)}s`,
      }));
    }
    for (const b of tl.blocks) {
      if (b.kind !== 'transition') continue;
      const left = (b.start / tl.duration) * 100;
      const width = ((b.end - b.start) / tl.duration) * 100;
      trackBlocks.append(h('div', { class: 'tl-trans', style: `left:${left}%;width:${Math.max(0.3, width)}%`, title: b.label }));
    }
  }
  buildTrack();

  // 轨道点击 scrub
  track.addEventListener('pointerdown', (e) => {
    const rect = track.getBoundingClientRect();
    const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    player.seek(ratio * store.getTimeline().duration);
  });

  function runDeterminism() {
    detResult.innerHTML = '<span class="muted">计算中…</span>';
    setTimeout(() => {
      const a = compileSentence(store.sentence, store.byId);
      const b = compileSentence(store.sentence, store.byId);
      const h1 = poseStreamFingerprint(a, 32);
      const h2 = poseStreamFingerprint(b, 32);
      const fpOk = a.fingerprint === b.fingerprint;
      const poseOk = h1 === h2;
      detResult.innerHTML = '';
      detResult.append(
        h('div', { class: poseOk && fpOk ? 'report-ok' : 'report-bad' },
          fpOk && poseOk ? '✓ 两次生成完全一致' : '✗ 检测到不一致'),
        h('div', { class: 'mono muted', style: 'margin-top:4px;word-break:break-all' }, `编译指纹 ${a.fingerprint} / ${b.fingerprint}`),
        h('div', { class: 'mono muted', style: 'word-break:break-all' }, `33 点姿态流 ${h1} / ${h2}`),
      );
      toast(poseOk && fpOk ? '确定性自检通过：两次生成完全一致' : '确定性自检失败', poseOk && fpOk ? 'ok' : 'error');
    }, 60);
  }

  function runValidation() {
    reportBox.textContent = '校验中…（逐帧 FK + 胶囊碰撞）';
    setTimeout(() => {
      const report = validateTimeline(store.getTimeline(), 30);
      reportBox.innerHTML = '';
      const head = h('div', {});
      head.append(
        h('div', { class: 'report-line' }, h('span', {}, '采样帧数'), h('span', { class: 'mono' }, String(report.framesChecked))),
        h('div', { class: 'report-line' }, h('span', {}, '穿模事件'), h('span', { class: report.ok ? 'report-ok' : 'report-bad' }, String(report.collisions.length))),
        h('div', { class: 'report-line' }, h('span', {}, '最大穿透'), h('span', { class: 'mono' }, `${(report.maxPenetration * 1000).toFixed(1)} mm`)),
      );
      reportBox.append(head);
      if (report.collisions.length === 0) {
        reportBox.append(h('div', { class: 'report-ok', style: 'margin-top:8px' }, '✓ 整句未检测到手指/手掌/身体穿透'));
      } else {
        reportBox.append(h('div', { class: 'report-bad', style: 'margin:8px 0 6px' }, '前 12 处：'));
        for (const ev of report.collisions.slice(0, 12)) {
          reportBox.append(h('div', { class: 'mono', style: 'font-size:11px;padding:2px 0' },
            `t=${ev.time.toFixed(2)}s ${ev.kind} ${ev.a}↔${ev.b} ${(ev.penetration * 1000).toFixed(1)}mm`));
        }
      }
      toast(report.ok ? '穿模校验通过' : `发现 ${report.collisions.length} 处穿模`, report.ok ? 'ok' : 'error', 4000);
    }, 80);
  }

  // 自动播放
  player.play();
  syncPlayBtn();

  return () => {
    player.destroy();
    stage.dispose();
  };
}
