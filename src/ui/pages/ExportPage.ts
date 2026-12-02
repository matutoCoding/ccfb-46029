/**
 * 页面 6：导出 —— 用与预览完全相同的 sampleTimeline 逐帧渲染透明背景 PNG，
 * 打包为 ZIP 帧序列（frames/frame_00001.png …），附 manifest（含时间线指纹，可复现）。
 */
import JSZip from 'jszip';
import { h, button, toast, downloadBlob } from '../dom';
import { store } from '../store';
import { Stage } from '../../three/Stage';
import { sampleTimeline, poseStreamFingerprint } from '../../core/synth';
import type { ViewAngle } from '../../core/types';

const RESOLUTIONS = [
  { value: '540', label: '960 × 540（流畅）', w: 960, h: 540 },
  { value: '720', label: '1280 × 720（推荐）', w: 1280, h: 720 },
  { value: '1080', label: '1920 × 1080（高清）', w: 1920, h: 1080 },
];
const FPS_OPTIONS = [24, 30, 60];
const VIEWS: Array<{ value: ViewAngle; label: string }> = [
  { value: 'front', label: '正面' },
  { value: 'side', label: '侧面' },
  { value: 'threeQuarter', label: '斜侧 3/4' },
];

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG 编码失败'))), 'image/png');
  });
}

export function mountExport(host: HTMLElement): () => void {
  const tl = store.getTimeline();
  let fps = 24;
  let res = RESOLUTIONS[1];
  let view: ViewAngle = 'front';
  let transparent = true;
  let exporting = false;
  let cancelled = false;

  const nameInput = h('input', { class: 'input', value: store.sentence.name || 'sign-broadcast' }) as HTMLInputElement;
  const fpsSel = h('select', { class: 'select', onChange: (e: Event) => { fps = Number((e.target as HTMLSelectElement).value); updateEstimate(); } },
    ...FPS_OPTIONS.map((f) => h('option', { value: String(f), selected: f === fps }, `${f} fps`)));
  const resSel = h('select', { class: 'select', onChange: (e: Event) => { res = RESOLUTIONS.find((r) => r.value === (e.target as HTMLSelectElement).value) ?? RESOLUTIONS[1]; updateEstimate(); } },
    ...RESOLUTIONS.map((r, i) => h('option', { value: r.value, selected: i === 1 }, r.label)));
  const viewSel = h('select', { class: 'select', onChange: (e: Event) => { view = (e.target as HTMLSelectElement).value as ViewAngle; } },
    ...VIEWS.map((v) => h('option', { value: v.value }, v.label)));
  const transSwitch = h('label', { class: 'switch' },
    h('input', { type: 'checkbox', checked: 'checked', onChange: (e: Event) => { transparent = (e.target as HTMLInputElement).checked; } }),
    h('span', { class: 'track' }), '透明背景（PNG alpha）');

  const frameEstEl = h('span', { class: 'mono' }, '');
  const estimate = h('div', { class: 'kv', style: 'margin-top:10px' },
    h('span', { class: 'k' }, '时间线时长'), h('span', { class: 'mono' }, `${tl.duration.toFixed(2)}s（语速 ${tl.params.speed.toFixed(1)}× 已计入）`),
    h('span', { class: 'k' }, '预计帧数'), frameEstEl,
    h('span', { class: 'k' }, '时间线指纹'), h('span', { class: 'mono' }, tl.fingerprint),
  );
  const progressBar = h('div', { class: 'export-progress' }, h('div', { id: 'prog-fill' }));
  const progressText = h('div', { class: 'muted', style: 'font-size:12.5px' }, '就绪');
  const logBox = h('div', { class: 'export-log', id: 'export-log' });
  const cancelBtn = button('取消导出', () => { cancelled = true; }, 'danger');
  cancelBtn.style.display = 'none';
  const exportBtn = button('🎞 开始导出 PNG 帧序列 (ZIP)', () => void doExport(), 'primary');

  function logLine(msg: string) {
    const line = document.createElement('div');
    line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
    logBox.append(line);
    logBox.scrollTop = logBox.scrollHeight;
  }
  function setProgress(p: number, text: string) {
    (progressBar.firstElementChild as HTMLElement).style.width = `${Math.round(p * 100)}%`;
    progressText.textContent = text;
  }
  function updateEstimate() {
    const total = Math.ceil(tl.duration * fps) + 1;
    frameEstEl.textContent = `${total} 帧 · ${res.w}×${res.h} · ${view}`;
  }
  updateEstimate();

  async function doExport() {
    if (exporting) return;
    exporting = true;
    cancelled = false;
    exportBtn.disabled = true;
    cancelBtn.style.display = '';
    logBox.innerHTML = '';
    setProgress(0, '初始化离屏渲染器…');
    logLine(`编译时间线指纹 ${tl.fingerprint}；${fps}fps；${res.w}×${res.h}；视角 ${view}；透明=${transparent}`);

    const off = document.createElement('div');
    off.style.cssText = 'position:fixed;left:-10000px;top:0;pointer-events:none;';
    off.style.width = `${res.w}px`;
    off.style.height = `${res.h}px`;
    document.body.append(off);

    let stage: Stage | null = null;
    try {
      stage = new Stage(off, {
        view, fixedWidth: res.w, fixedHeight: res.h,
        autoLoop: false, interactive: false, transparent,
      });
      stage.avatar.setDebugVisible(false);

      const total = Math.ceil(tl.duration * fps) + 1;
      const zip = new JSZip();
      const framesFolder = zip.folder('frames')!;
      const poseHash = poseStreamFingerprint(tl, 24);
      logLine(`确定性采样流指纹 ${poseHash}`);

      for (let i = 0; i < total; i++) {
        if (cancelled) throw new Error('cancelled');
        const t = Math.min(tl.duration, i / fps);
        const f = sampleTimeline(tl, t);
        stage.renderFrame(f);
        const blob = await canvasToBlob(stage.renderer.domElement);
        const name = `frame_${String(i + 1).padStart(5, '0')}.png`;
        framesFolder.file(name, blob);
        if (i % 5 === 0 || i === total - 1) {
          setProgress(0.82 * ((i + 1) / total), `渲染帧 ${i + 1}/${total}`);
          logLine(`帧 ${i + 1}/${total} (t=${t.toFixed(2)}s) 碰撞 ${f.collisions.length} 处`);
          // 让出主线程，保持进度 UI 响应
          await new Promise((r) => setTimeout(r, 0));
        }
      }

      const manifest = {
        product: 'SignStudio 手语工坊',
        name: nameInput.value || 'sign-broadcast',
        sentenceId: tl.sentenceId,
        sentenceText: store.sentence.items.map((it) => store.byId.get(it.wordId)?.text ?? '?').join(''),
        fingerprint: tl.fingerprint,
        poseStreamFingerprint: poseHash,
        deterministic: true,
        fps,
        frameCount: total,
        duration: tl.duration,
        width: res.w,
        height: res.h,
        view,
        transparentBackground: transparent,
        params: tl.params,
        frames: 'frames/frame_00001.png … frames/frame_' + String(total).padStart(5, '0') + '.png',
      };
      zip.file('manifest.json', JSON.stringify(manifest, null, 2));
      zip.file('README.txt',
        '手语工坊导出的透明背景 PNG 帧序列。\n' +
        `帧率 ${fps} fps，共 ${total} 帧，时长 ${tl.duration.toFixed(2)}s。\n` +
        'PNG 含 alpha 透明通道，可直接导入剪辑/播出系统叠加到新闻画面。\n' +
        'manifest.json 记录时间线指纹；同一句子重复导出的逐帧姿态完全一致。\n');

      setProgress(0.88, '正在压缩打包 ZIP…');
      const zipBlob = await zip.generateAsync({
        type: 'blob',
        compression: 'STORE', // PNG 已压缩，存储即可，速度快
      }, (meta) => setProgress(0.88 + 0.12 * meta.percent / 100, `打包 ${meta.percent.toFixed(0)}%`));

      const fname = `${(nameInput.value || 'sign-broadcast').replace(/[\\/:*?"<>|\s]+/g, '_')}_${fps}fps_${res.h}p_frames.zip`;
      downloadBlob(zipBlob, fname);
      setProgress(1, `完成：${total} 帧已打包下载`);
      logLine(`完成 → ${fname}（${(zipBlob.size / 1048576).toFixed(1)} MB）`);
      toast(`已导出 ${total} 帧透明 PNG 序列（ZIP）`, 'ok', 4000);
    } catch (err) {
      if (err instanceof Error && err.message === 'cancelled') {
        setProgress(0, '已取消导出');
        logLine('用户取消导出。');
        toast('已取消导出', 'info');
      } else {
        console.error(err);
        logLine(`导出失败：${(err as Error).message}`);
        toast('导出失败，详见日志', 'error', 5000);
      }
    } finally {
      stage?.dispose();
      off.remove();
      exporting = false;
      exportBtn.disabled = false;
      cancelBtn.style.display = 'none';
    }
  }

  const root = h('div', { class: 'page-scroll' },
    h('div', { class: 'page-head' },
      h('div', {}, h('h2', {}, '导出视频帧序列'), h('p', {}, '逐帧渲染与预览同源的确定性姿态；输出带 alpha 通道的 PNG，打包为 ZIP，可直接进播出/剪辑系统。')),
    ),
    h('div', { class: 'grid grid-main-side', style: 'align-items:start' },
      h('div', { class: 'card' },
        h('h3', {}, '导出参数'),
        h('label', { class: 'field' }, h('span', {}, '工程名'), nameInput),
        h('div', { class: 'option-grid' },
          h('label', { class: 'select-row', style: 'grid-template-columns:70px 1fr' }, h('span', { class: 'slider-label' }, '帧率'), fpsSel),
          h('label', { class: 'select-row', style: 'grid-template-columns:70px 1fr' }, h('span', { class: 'slider-label' }, '分辨率'), resSel),
          h('label', { class: 'select-row', style: 'grid-template-columns:70px 1fr' }, h('span', { class: 'slider-label' }, '视角'), viewSel),
          h('div', { style: 'display:flex;align-items:center' }, transSwitch),
        ),
        estimate,
        h('div', { class: 'row-flex', style: 'margin-top:18px' }, exportBtn, cancelBtn),
        progressBar,
        progressText,
        logBox,
      ),
      h('div', { class: 'card' },
        h('h3', {}, '导出说明'),
        h('div', { class: 'muted', style: 'font-size:13px;line-height:1.9' },
          h('p', {}, '· 背景透明：渲染器清空 alpha=0，PNG 保留透明通道，可叠加任意新闻背景。'),
          h('p', {}, '· 帧采样与播报预览使用同一个纯函数 sampleTimeline，因此“所见即所导出”。'),
          h('p', {}, '· 语速在“句子编排/预览”中调整后会重新编译时间线，导出帧数与节奏随之变化；高速下手指关键姿态仍逐帧精确命中，不会插值糊化。'),
          h('p', {}, '· ZIP 内 manifest.json 记录编译指纹与姿态流指纹，同一编排两次导出结果一致。'),
          h('p', {}, '· 1080p/60fps 帧数较多，建议先用 720p/24fps 试导出。'),
        ),
      ),
    ),
  );
  host.append(root);

  return () => { /* 若导出中离开页面，标记取消并由 finally 清理 */ cancelled = true; };
}
