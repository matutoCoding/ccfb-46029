/**
 * 3D 舞台：WebGLRenderer（透明 alpha）、灯光、透视相机、轻量自定义轨道控制、
 * 正面/侧面/斜侧/俯视预设、ResizeObserver 自适应、点击关节拾取。
 * 预览页、录入页、表情页共用；导出页用脱离 DOM 的固定尺寸实例逐帧渲染。
 */
import * as THREE from 'three';
import { Avatar } from './Avatar';
import type { FrameState } from '../core/synth';
import type { BoneId } from '../core/types';
import type { ViewAngle } from '../core/types';

export interface StageOptions {
  view?: ViewAngle;
  transparent?: boolean;
  fixedWidth?: number;
  fixedHeight?: number;
  autoLoop?: boolean;
  interactive?: boolean;
  onPickJoint?: (id: BoneId | null) => void;
}

const VIEW_SPHERICAL: Record<ViewAngle, { theta: number; phi: number; radius: number; targetY: number }> = {
  front: { theta: 0, phi: 1.5, radius: 2.75, targetY: 1.3 },
  side: { theta: Math.PI / 2, phi: 1.48, radius: 2.7, targetY: 1.3 },
  threeQuarter: { theta: Math.PI / 4.2, phi: 1.46, radius: 2.85, targetY: 1.3 },
  top: { theta: 0, phi: 0.22, radius: 3.2, targetY: 1.25 },
};

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly avatar: Avatar;
  private container: HTMLElement;
  private opts: StageOptions;
  private resizeObs: ResizeObserver | null = null;
  private raf = 0;
  private disposed = false;

  // 轨道相机球坐标
  private target = new THREE.Vector3(0, 1.32, 0.05);
  private theta = 0;
  private phi = 1.5;
  private radius = 3.15;
  private goalTheta = 0;
  private goalPhi = 1.5;
  private goalRadius = 3.15;
  private goalTargetY = 1.32;
  private tweening = false;

  // 指针交互
  private pointerDown = false;
  private downX = 0;
  private downY = 0;
  private lastX = 0;
  private lastY = 0;
  private moved = 0;
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();

  constructor(container: HTMLElement, opts: StageOptions = {}) {
    this.container = container;
    this.opts = opts;
    const view = opts.view ?? 'front';
    const vp = VIEW_SPHERICAL[view];
    this.theta = this.goalTheta = vp.theta;
    this.phi = this.goalPhi = vp.phi;
    this.radius = this.goalRadius = vp.radius;
    this.target.y = this.goalTargetY = vp.targetY;

    const w = opts.fixedWidth ?? container.clientWidth ?? 800;
    const h = opts.fixedHeight ?? container.clientHeight ?? 600;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(opts.fixedWidth ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    const canvas = this.renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    container.appendChild(canvas);

    this.camera = new THREE.PerspectiveCamera(36, w / h, 0.05, 60);
    this.updateCamera();

    // 灯光（透明背景下也保证材质可读）
    const hemi = new THREE.HemisphereLight(0xe4edff, 0x2a3350, 1.15);
    const key = new THREE.DirectionalLight(0xffffff, 2.6);
    key.position.set(2.4, 3.4, 3.2);
    const fill = new THREE.DirectionalLight(0x9fb8ff, 0.85);
    fill.position.set(-3.2, 1.9, 2.4);
    const rim = new THREE.DirectionalLight(0xffffff, 1.3);
    rim.position.set(-1.6, 2.8, -3.2);
    this.scene.add(hemi, key, fill, rim);

    this.avatar = new Avatar();
    this.scene.add(this.avatar.group);

    if (opts.interactive !== false) this.bindPointer();

    if (!opts.fixedWidth) {
      this.resizeObs = new ResizeObserver(() => this.resize());
      this.resizeObs.observe(container);
    }
    if (opts.autoLoop !== false) {
      const loop = () => {
        if (this.disposed) return;
        this.updateTween();
        this.updateCamera();
        this.renderer.render(this.scene, this.camera);
        this.raf = requestAnimationFrame(loop);
      };
      this.raf = requestAnimationFrame(loop);
    }
  }

  /* ---------- 相机 ---------- */
  private updateCamera() {
    const sp = Math.sin(this.phi);
    this.camera.position.set(
      this.target.x + this.radius * sp * Math.sin(this.theta),
      this.target.y + this.radius * Math.cos(this.phi),
      this.target.z + this.radius * sp * Math.cos(this.theta),
    );
    this.camera.lookAt(this.target);
  }

  private updateTween() {
    if (!this.tweening) return;
    const k = 0.12;
    this.theta += (this.goalTheta - this.theta) * k;
    this.phi += (this.goalPhi - this.phi) * k;
    this.radius += (this.goalRadius - this.radius) * k;
    this.target.y += (this.goalTargetY - this.target.y) * k;
    if (Math.abs(this.goalTheta - this.theta) < 1e-4 && Math.abs(this.goalPhi - this.phi) < 1e-4) {
      this.theta = this.goalTheta; this.phi = this.goalPhi; this.radius = this.goalRadius;
      this.target.y = this.goalTargetY; this.tweening = false;
    }
  }

  setView(v: ViewAngle) {
    const vp = VIEW_SPHERICAL[v];
    // 取最短角度路径
    let gt = vp.theta;
    while (gt - this.theta > Math.PI) gt -= Math.PI * 2;
    while (gt - this.theta < -Math.PI) gt += Math.PI * 2;
    this.goalTheta = gt;
    this.goalPhi = vp.phi;
    this.goalRadius = vp.radius;
    this.goalTargetY = vp.targetY;
    this.tweening = true;
  }

  /** 表情页脸部特写 */
  focusFace() {
    this.goalTheta = 0;
    this.goalPhi = 1.52;
    this.goalRadius = 1.18;
    this.goalTargetY = 1.58;
    this.tweening = true;
  }

  resetCamera() {
    this.setView(this.opts.view ?? 'front');
  }

  resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w === 0 || h === 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  /* ---------- 帧 ---------- */
  /** 应用一帧并立即渲染（导出逐帧用；交互页由 RAF 持续渲染，调用此方法同步姿态即可） */
  renderFrame(f: FrameState) {
    this.avatar.sync({
      pose: f.pose, face: f.face,
      worldPos: f.worldPos, capsules: f.capsules, collisions: f.collisions,
    });
    this.updateTween();
    this.updateCamera();
    this.renderer.render(this.scene, this.camera);
  }

  renderNow() {
    this.updateTween();
    this.updateCamera();
    this.renderer.render(this.scene, this.camera);
  }

  /* ---------- 指针轨道 + 拾取 ---------- */
  private bindPointer() {
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => {
      this.pointerDown = true;
      this.moved = 0;
      this.downX = this.lastX = e.clientX;
      this.downY = this.lastY = e.clientY;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.pointerDown) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.moved += Math.abs(e.clientX - this.downX) + Math.abs(e.clientY - this.downY);
      this.tweening = false;
      this.goalTheta = this.theta;
      this.goalPhi = this.phi;
      this.theta += dx * 0.006;
      this.phi = THREE.MathUtils.clamp(this.phi - dy * 0.005, 0.22, 1.72);
    });
    const end = (e: PointerEvent) => {
      if (!this.pointerDown) return;
      this.pointerDown = false;
      try { el.releasePointerCapture(e.pointerId); } catch { /* noop */ }
      if (this.moved < 6 && this.opts.onPickJoint) {
        const rect = el.getBoundingClientRect();
        this.ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        this.ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        this.raycaster.setFromCamera(this.ndc, this.camera);
        const id = this.avatar.pickJoint(this.raycaster);
        this.opts.onPickJoint(id);
      }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.tweening = false;
      this.goalRadius = this.radius = THREE.MathUtils.clamp(this.radius * Math.exp(e.deltaY * 0.0011), 1.0, 7);
    }, { passive: false });
  }

  /** 导出用：设置固定尺寸并更新相机宽高比 */
  setExportSize(w: number, h: number) {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObs?.disconnect();
    this.avatar.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
