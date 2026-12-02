/**
 * 页面 2：动作录入 —— 关键帧调骨骼，手指每个关节（5 指 × 3 节 × 双手）都可动。
 * 工作流：载入词条 → 默认烘焙程序化合成动作为初始关键帧 → 点选关节/滑块微调 →
 * 写入关键帧 → 实时碰撞检查 → 保存为 word.recordedClip（句子编译优先使用）。
 */
import { h, button, toast } from '../dom';
import { store } from '../store';
import { parseHash, navigate } from '../router';
import { Stage } from '../../three/Stage';
import { getRig, ALL_BONE_IDS, evaluatePose, solveFrame, type FingerName } from '../../core/rig';
import { sampleRecordedClip, runtimeFromFace, wordHandsAt } from '../../core/synth';
import { actionBaseDuration } from '../../core/compiler';
import { Q, clamp, type Quat } from '../../core/math';
import { HAND_SHAPES, SHAPE_LABELS, type ShapeId } from '../../core/handShapes';
import type { RecordedKeyframe, RecordedClip, PoseFrame, SignWord, BoneId } from '../../core/types';

const FINGER_CN: Record<FingerName, string> = { thumb: '拇指', index: '食指', middle: '中指', ring: '无名指', pinky: '小指' };
const JOINT_CN = ['根节', '中节', '末节'];

function boneLabel(id: BoneId): string {
  const map: Record<string, string> = {
    spine: '脊柱', chest: '胸腔', neck: '颈部', head: '头部',
    shoulderL: '左肩', upperArmL: '左上臂', forearmL: '左前臂', handL: '左腕/掌',
    shoulderR: '右肩', upperArmR: '右上臂', forearmR: '右前臂', handR: '右腕/掌',
  };
  if (map[id]) return map[id];
  const m = id.match(/^(thumb|index|middle|ring|pinky)([LR])([012])$/);
  if (m) return `${m[2] === 'L' ? '左' : '右'}手${FINGER_CN[m[1] as FingerName]}${JOINT_CN[Number(m[3])]}`;
  return id;
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** 把程序化合成动作烘焙为 25 个骨骼关键帧，作为录入起点 */
function bakeProcedural(word: SignWord): { keyframes: RecordedKeyframe[]; duration: number } {
  const duration = actionBaseDuration(word);
  const N = 24;
  const keyframes: RecordedKeyframe[] = [];
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const t = u * duration;
    const hands = wordHandsAt(word, u);
    const solved = solveFrame({
      hands: {
        L: { side: 'L', ...hands.L, safe: true },
        R: { side: 'R', ...hands.R, safe: true },
      },
      torso: { breath: Math.sin(t * 1.15) },
      checkCollision: false,
    });
    keyframes.push({ time: Number(t.toFixed(4)), pose: clone(solved.pose) });
  }
  return { keyframes, duration };
}

export function mountRecord(host: HTMLElement): () => void {
  const { params } = parseHash();
  const wordId = params.get('word') ?? store.words[0]?.id;
  const word = store.byId.get(wordId ?? '');
  const rig = getRig();

  if (!word) {
    host.append(h('div', { class: 'page' }, h('div', { class: 'card empty-hint' },
      '未找到要录入的词条。', h('div', { style: 'margin-top:12px' }, button('去词库选择', () => navigate('library'), 'primary')))));
    return () => undefined;
  }

  // —— 编辑状态 ——
  let keyframes: RecordedKeyframe[] = word.recordedClip ? clone(word.recordedClip.keyframes) : bakeProcedural(word).keyframes;
  let duration = word.recordedClip?.duration ?? bakeProcedural(word).duration;
  let time = 0;
  let playing = false;
  let autoKey = false;
  let selectedBone: BoneId | null = null;
  let pose: PoseFrame = sampleRecordedClip({ keyframes, duration, fps: 30 } as RecordedClip, 0);
  let markersOn = true;
  let debugOn = false;

  // —— DOM 骨架 ——
  const statusEl = h('div', { class: 'stage-status ok' }, h('span', { class: 'dot' }), '初始化…');
  const stageWrap = h('div', { class: 'stage-wrap', style: 'flex:1;min-height:380px;height:auto' });
  const viewBar = h('div', { class: 'stage-overlay top-left' },
    ...(['front', 'side', 'threeQuarter'] as const).map((v, i) =>
      h('button', { class: 'view-btn' + (i === 0 ? ' active' : ''), onClick: () => {
        stage.setView(v);
        viewBar.querySelectorAll('.view-btn').forEach((b, j) => b.classList.toggle('active', j === i));
      } }, { front: '正面', side: '侧面', threeQuarter: '斜侧' }[v])));
  const topBar = h('div', { class: 'stage-overlay top-right' },
    h('div', { class: 'row-flex' },
      button('关节点', () => { markersOn = !markersOn; stage.avatar.setMarkersVisible(markersOn); }, markersOn ? 'primary' : 'ghost', 'btn-sm'),
      button('碰撞体', () => { debugOn = !debugOn; stage.avatar.setDebugVisible(debugOn); }, debugOn ? 'primary' : 'ghost', 'btn-sm'),
    ),
  );
  const hint = h('div', { class: 'stage-hint' }, '拖动旋转 · 滚轮缩放 · 点击青色关节点选中');

  const playBtn = button('▶ 播放', () => {
    playing = !playing;
    if (playing && time >= duration - 0.01) time = 0;
    playBtn.textContent = playing ? '⏸ 暂停' : '▶ 播放';
  }, 'primary', 'btn-sm');
  const scrub = h('input', {
    type: 'range', class: 'slider', min: '0', max: String(duration), step: '0.01', value: '0',
    style: 'flex:1',
    onInput: (e: Event) => { pause(); setTime(Number((e.target as HTMLInputElement).value)); },
  }) as HTMLInputElement;
  const timeCode = h('span', { class: 'mono', style: 'min-width:96px;text-align:center;color:var(--accent)' }, '0.0s / 0.0s');

  const strip = h('div', { class: 'keyframe-strip' });
  const kfCount = h('span', { class: 'muted mono' }, `${keyframes.length} 帧`);

  const jointPanel = h('div', {});
  const shapeSelect = h('select', { class: 'select' },
    ...(Object.keys(HAND_SHAPES) as ShapeId[]).map((id) => h('option', { value: id }, SHAPE_LABELS[id])));

  const root = h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', {},
        h('h2', {}, `动作录入 · ${word.text}`, h('span', { class: 'badge-hash', style: 'margin-left:10px' }, word.pinyin ?? '')),
        h('p', {}, `分类：${word.category} · 每个手指 3 个关节均可独立旋转 · 保存后该词条在句子中优先使用录入动画`),
      ),
      h('div', { class: 'page-actions' },
        button('返回句子编排', () => navigate('sentence'), 'ghost'),
        button('清除录入·恢复合成', async () => {
          word.recordedClip = undefined;
          await store.saveWord(word);
          const baked = bakeProcedural(word);
          keyframes = baked.keyframes; duration = baked.duration;
          scrub.max = String(duration);
          time = 0; setTime(0); renderStrip();
          toast('已清除录入，恢复程序化合成动作', 'ok');
        }, 'danger'),
        button('💾 保存到词库', async () => {
          word.recordedClip = { duration, fps: 30, keyframes: clone(keyframes) };
          await store.saveWord(word);
          toast(`「${word.text}」录入已保存（${keyframes.length} 关键帧）`, 'ok');
        }, 'primary'),
        button('保存并去编排', async () => {
          word.recordedClip = { duration, fps: 30, keyframes: clone(keyframes) };
          await store.saveWord(word);
          toast('已保存，前往句子编排', 'ok');
          navigate('sentence');
        }, 'ok'),
      ),
    ),
    h('div', { class: 'record-layout' },
      h('div', { class: 'card', style: 'display:flex;flex-direction:column;padding:10px;min-height:0' },
        stageWrap,
      ),
      h('div', { class: 'record-side' },
        h('div', { class: 'card' },
          h('h3', {}, '播放 / 时间'),
          h('div', { class: 'row-flex', style: 'margin-bottom:8px' }, playBtn, timeCode),
          scrub,
        ),
        h('div', { class: 'card' },
          h('h3', {}, '关键帧 ', kfCount),
          strip,
          h('div', { class: 'row-flex', style: 'margin-top:10px' },
            button('◆ 写入当前帧', () => writeKey(), 'primary', 'btn-sm'),
            button('删除近帧', () => deleteNearKey(), 'danger', 'btn-sm'),
            h('label', { class: 'switch' },
              h('input', { type: 'checkbox', onChange: (e: Event) => { autoKey = (e.target as HTMLInputElement).checked; } }),
              h('span', { class: 'track' }), '自动关键帧'),
          ),
        ),
        h('div', { class: 'card' },
          h('h3', {}, '关节调节'),
          h('div', { class: 'joint-tree', id: 'joint-tree' },
            ...ALL_BONE_IDS.map((id) => h('span', {
              class: 'joint-dot' + (id === selectedBone ? ' active' : ''),
              'data-bone': id,
              title: boneLabel(id),
              onClick: () => selectBone(id),
            }, boneLabel(id))),
          ),
          jointPanel,
        ),
        h('div', { class: 'card' },
          h('h3', {}, '安全手型（防穿模）'),
          h('p', { class: 'card-sub' }, '把当前双手位置/朝向替换为规范手型，并经碰撞松弛求解，保证手指不穿模。'),
          h('div', { class: 'row-flex' }, shapeSelect,
            button('应用到当前帧', () => applySafeShape(shapeSelect.value as ShapeId), 'ok', 'btn-sm')),
        ),
      ),
    ),
  );
  host.append(root);

  // —— 创建 Stage（DOM 已挂载，尺寸可用） ——
  const stage = new Stage(stageWrap, {
    view: 'front', autoLoop: false, interactive: true,
    onPickJoint: (id) => { if (id) { pause(); selectBone(id); } },
  });
  stage.avatar.setMarkersVisible(markersOn);
  stageWrap.append(viewBar, topBar, statusEl, hint);

  // —— 关节面板滑块 ——
  let axisInputs: Array<{ axis: 0 | 1 | 2; input: HTMLInputElement; label: HTMLElement }> = [];
  function buildJointPanel() {
    jointPanel.innerHTML = '';
    axisInputs = [];
    if (!selectedBone) {
      jointPanel.append(h('div', { class: 'empty-hint', style: 'padding:14px' }, '点击 3D 视口中的青色关节点，或上方关节名称，选择要调节的骨骼。'));
      return;
    }
    const name = h('div', { style: 'font-weight:700;margin:6px 0 10px;color:var(--accent)' }, boneLabel(selectedBone));
    jointPanel.append(name);
    const axes: Array<[0 | 1 | 2, string]> = [[0, 'X 轴（手指≈屈伸）'], [1, 'Y 轴（摆动/扭转）'], [2, 'Z 轴（侧摆）']];
    for (const [axis, label] of axes) {
      const valLabel = h('span', { class: 'slider-val' }, '0°');
      const input = h('input', {
        type: 'range', class: 'slider', min: '-180', max: '180', step: '1', value: '0',
        onInput: (e: Event) => {
          const deg = Number((e.target as HTMLInputElement).value);
          valLabel.textContent = `${deg}°`;
          applyAxis(axis, deg);
        },
      }) as HTMLInputElement;
      axisInputs.push({ axis, input, label: valLabel });
      jointPanel.append(h('label', { class: 'slider-row' }, h('span', { class: 'slider-label' }, label), input, valLabel));
    }
    const resetBtn = button('重置该关节为绑定姿态', () => {
      if (!selectedBone) return;
      pose[selectedBone] = [...rig.bones[selectedBone].restLocalQuat] as Quat;
      syncJointSliders();
      if (autoKey) writeKey();
    }, 'ghost', 'btn-sm');
    jointPanel.append(h('div', { style: 'margin-top:6px' }, resetBtn));
    syncJointSliders();
  }

  function currentEuler(): [number, number, number] {
    const q = (selectedBone && pose[selectedBone]) || (selectedBone ? rig.bones[selectedBone].restLocalQuat : Q.identity());
    return Q.toEulerXYZ(q);
  }
  function syncJointSliders() {
    if (!selectedBone) return;
    const e = currentEuler();
    axisInputs.forEach(({ axis, input, label }) => {
      const deg = Math.round((e[axis] * 180) / Math.PI);
      if (document.activeElement !== input) input.value = String(clamp(deg, -180, 180));
      label.textContent = `${deg}°`;
    });
  }
  function applyAxis(axis: 0 | 1 | 2, deg: number) {
    if (!selectedBone) return;
    const e = currentEuler();
    e[axis] = (deg * Math.PI) / 180;
    pose[selectedBone] = Q.fromEulerXYZ(e[0], e[1], e[2]);
    if (autoKey) writeKey();
  }

  function selectBone(id: BoneId) {
    selectedBone = id;
    root.querySelectorAll('.joint-dot').forEach((d) => d.classList.toggle('active', (d as HTMLElement).dataset.bone === id));
    buildJointPanel();
  }

  // —— 关键帧 ——
  function writeKey() {
    if (time < 0) return;
    const existing = keyframes.findIndex((k) => Math.abs(k.time - time) < 0.03);
    const kf: RecordedKeyframe = { time: Number(time.toFixed(3)), pose: clone(pose) };
    if (existing >= 0) keyframes[existing] = kf;
    else keyframes.push(kf);
    keyframes.sort((a, b) => a.time - b.time);
    kfCount.textContent = `${keyframes.length} 帧`;
    renderStrip();
  }
  function deleteNearKey() {
    const i = keyframes.findIndex((k) => Math.abs(k.time - time) < 0.05);
    if (i >= 0) { keyframes.splice(i, 1); kfCount.textContent = `${keyframes.length} 帧`; renderStrip(); toast('已删除该时间附近关键帧'); }
    else toast('当前时间附近没有关键帧', 'error');
  }
  function renderStrip() {
    strip.innerHTML = '';
    keyframes.forEach((k, i) => {
      const d = h('div', {
        class: 'kf-diamond', title: `关键帧 ${i + 1} · ${k.time.toFixed(2)}s`,
        style: `margin-left:${i === 0 ? 2 : 6}px`,
        onClick: () => { pause(); setTime(k.time); },
      });
      d.dataset.idx = String(i);
      strip.append(d);
    });
    strip.append(h('span', { class: 'muted', style: 'margin-left:10px;font-size:11px' }, '点击菱形跳转关键帧'));
  }

  function pause() {
    playing = false;
    playBtn.textContent = '▶ 播放';
  }
  function setTime(t: number) {
    time = clamp(t, 0, duration);
    pose = sampleRecordedClip({ keyframes, duration, fps: 30 } as RecordedClip, time);
    scrub.value = String(time);
    timeCode.textContent = `${time.toFixed(1)}s / ${duration.toFixed(1)}s`;
    syncJointSliders();
    updateStripActive();
  }
  function updateStripActive() {
    let nearest = -1; let best = 0.06;
    keyframes.forEach((k, i) => { const d = Math.abs(k.time - time); if (d < best) { best = d; nearest = i; } });
    strip.querySelectorAll('.kf-diamond').forEach((d, i) => d.classList.toggle('active', i === nearest));
  }

  /** 从当前姿态提取某手的求解输入（位姿/朝向来自 FK），可替换手型 */
  function currentHandInput(side: 'L' | 'R', shapeId: ShapeId) {
    const ev0 = evaluatePose(pose, false);
    const handId = `hand${side}` as BoneId;
    const qh = ev0.worldQuat[handId];
    return {
      side,
      wrist: [...ev0.worldPos[handId]] as [number, number, number],
      palmNormal: Q.rotate(qh, [0, 0, 1] as [number, number, number]),
      fingerDir: Q.rotate(qh, [0, 1, 0] as [number, number, number]),
      shape: HAND_SHAPES[shapeId],
      safe: true,
    };
  }

  /** 套用安全手型：保留当前双手位置/朝向，替换为规范手型并经碰撞松弛求解整帧 */
  function applySafeShape(shapeId: ShapeId) {
    const solved = solveFrame({
      hands: { L: currentHandInput('L', shapeId), R: currentHandInput('R', shapeId) },
      checkCollision: true,
    });
    pose = solved.pose;
    syncJointSliders();
    toast(`已套用安全手型「${SHAPE_LABELS[shapeId]}」并完成防穿模求解`, 'ok');
  }

  // —— 主循环 ——
  let raf = 0;
  let last = performance.now();
  const tick = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (playing) {
      time += dt;
      if (time >= duration) { time = duration; pause(); }
      pose = sampleRecordedClip({ keyframes, duration, fps: 30 } as RecordedClip, time);
      updateStripActive();
      syncJointSliders();
    }
    timeCode.textContent = `${time.toFixed(1)}s / ${duration.toFixed(1)}s`;
    scrub.value = String(time);
    const ev = evaluatePose(pose, true);
    const u = clamp(time / Math.max(duration, 0.01), 0, 1);
    const face = runtimeFromFace(word.face, u, time, false);
    stage.avatar.sync({ pose, face, worldPos: ev.worldPos, capsules: ev.capsules, collisions: ev.collisions });
    stage.renderNow();
    const maxMm = Math.round(ev.collisions.reduce((m, c) => Math.max(m, c.penetration), 0) * 1000);
    if (ev.collisions.length === 0) {
      statusEl.className = 'stage-status ok';
      statusEl.innerHTML = '<span class="dot"></span>无穿模 · 手指/身体间隙正常';
    } else {
      statusEl.className = 'stage-status bad';
      statusEl.innerHTML = `<span class="dot"></span>穿模 ${ev.collisions.length} 处 · 最深 ${maxMm}mm（可用“安全手型”修正）`;
    }
    raf = requestAnimationFrame(tick);
  };

  buildJointPanel();
  renderStrip();
  updateStripActive();
  raf = requestAnimationFrame(tick);

  return () => {
    cancelAnimationFrame(raf);
    stage.dispose();
  };
}
