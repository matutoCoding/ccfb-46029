/**
 * 程序化数字人 Avatar（three.js）。
 * - 骨骼层级与核心 rig（src/core/rig.ts）一一对应；
 * - 身体/手为自定义合并几何体，逐顶点写入 skinIndex/skinWeight（每块段刚体权重 1 到对应骨），
 *   经 THREE.SkinnedMesh + Skeleton 完成蒙皮 —— 骨骼与手指蒙皮均为自己实现；
 * - 面部（眼/眨眼/眉/口型视素/发型）挂在 head 骨下，由 FaceRuntime 驱动；
 * - 关节拾取标记（录入页点选每个手指关节）与碰撞调试胶囊（穿模高亮）。
 */
import * as THREE from 'three';
import { getRig, ALL_BONE_IDS, type RigDef } from '../core/rig';
import type { BoneId, PoseFrame } from '../core/types';
import type { FaceRuntime } from '../core/synth';
import type { Capsule, PairHit } from '../core/collision';
import type { Vec3 } from '../core/math';

const SKIN_COLOR = 0xe7b48c;
const SUIT_COLOR = 0x2c3e63;
const SUIT_DARK = 0x22304d;
const HAIR_COLOR = 0x241a13;
const LIP_COLOR = 0xb06a5a;
const MOUTH_DARK = 0x4a1f1f;

/* ---------- 几何累加器：合并分块并写蒙皮属性 ---------- */
class GeometryAccum {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  idx: number[] = [];
  skinIdx: number[] = [];
  skinW: number[] = [];

  add(geo: THREE.BufferGeometry, matrix: THREE.Matrix4, boneIndex: number) {
    const p = geo.getAttribute('position') as THREE.BufferAttribute;
    const n = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
    const u = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
    const index = geo.getIndex();
    const nm = new THREE.Matrix3().getNormalMatrix(matrix);
    const base = this.pos.length / 3;
    const v = new THREE.Vector3();
    const nv = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(matrix);
      this.pos.push(v.x, v.y, v.z);
      if (n) {
        nv.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
        this.nor.push(nv.x, nv.y, nv.z);
      } else this.nor.push(0, 1, 0);
      if (u) this.uv.push(u.getX(i), u.getY(i));
      else this.uv.push(0, 0);
      this.skinIdx.push(boneIndex, 0, 0, 0);
      this.skinW.push(1, 0, 0, 0);
    }
    if (index) {
      for (let i = 0; i < index.count; i++) this.idx.push(base + index.getX(i));
    } else {
      for (let i = 0; i < p.count; i++) this.idx.push(base + i);
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.skinIdx, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.skinW, 4));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** 沿骨段生成胶囊分块（本地 +Y 为段方向；ellipseX/Z 做椭圆截面，如手掌/躯干） */
function capsuleChunk(length: number, radius: number, radial = 12, ellipseX = 1, ellipseZ = 1): THREE.BufferGeometry {
  const geo = new THREE.CapsuleGeometry(Math.max(0.002, radius), Math.max(0.001, length), 5, radial);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, pos.getX(i) * ellipseX);
    pos.setZ(i, pos.getZ(i) * ellipseZ);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/* ---------- 面部 rig ---------- */
class FaceRig {
  group = new THREE.Group();
  private eyeL: THREE.Group;
  private eyeR: THREE.Group;
  private browL: THREE.Mesh;
  private browR: THREE.Mesh;
  private mouth: THREE.Group;
  private cavity: THREE.Mesh;
  private lip: THREE.Mesh;
  private cornerL: THREE.Mesh;
  private cornerR: THREE.Mesh;

  constructor(skinMat: THREE.Material) {
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf6f2ea, roughness: 0.35 });
    const irisMat = new THREE.MeshStandardMaterial({ color: 0x3a2a1c, roughness: 0.3 });
    const hairMat = new THREE.MeshStandardMaterial({ color: HAIR_COLOR, roughness: 0.85 });
    const browMat = new THREE.MeshStandardMaterial({ color: 0x2c1f15, roughness: 0.9 });
    const lipMat = new THREE.MeshStandardMaterial({ color: LIP_COLOR, roughness: 0.5 });
    const cavityMat = new THREE.MeshStandardMaterial({ color: MOUTH_DARK, roughness: 1 });

    const makeEye = (x: number) => {
      const g = new THREE.Group();
      g.position.set(x, 0.118, 0.099);
      const white = new THREE.Mesh(new THREE.SphereGeometry(0.017, 18, 14), whiteMat);
      white.scale.set(1, 0.85, 0.6);
      const iris = new THREE.Mesh(new THREE.SphereGeometry(0.0088, 14, 10), irisMat);
      iris.position.set(0, 0, 0.011);
      const glint = new THREE.Mesh(new THREE.SphereGeometry(0.0026, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      glint.position.set(0.003, 0.003, 0.018);
      g.add(white, iris, glint);
      this.group.add(g);
      return g;
    };
    this.eyeL = makeEye(-0.043);
    this.eyeR = makeEye(0.043);

    const makeBrow = (x: number, side: 1 | -1) => {
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.0072, 0.034, 4, 10), browMat);
      m.rotation.z = Math.PI / 2; // 沿 X 横放
      m.position.set(x, 0.153, 0.101);
      m.userData.side = side;
      this.group.add(m);
      return m;
    };
    this.browL = makeBrow(-0.043, -1);
    this.browR = makeBrow(0.043, 1);

    // 嘴：暗色口腔 + 唇环（Torus 默认在 XY 平面，孔朝 Z）
    this.mouth = new THREE.Group();
    this.mouth.position.set(0, 0.052, 0.104);
    this.cavity = new THREE.Mesh(new THREE.SphereGeometry(0.026, 18, 12), cavityMat);
    this.cavity.scale.set(1.05, 0.5, 0.5);
    this.lip = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.0062, 8, 28), lipMat);
    this.lip.scale.set(1.05, 0.55, 1);
    this.mouth.add(this.cavity, this.lip);
    this.group.add(this.mouth);

    const cornerGeo = new THREE.SphereGeometry(0.006, 10, 8);
    this.cornerL = new THREE.Mesh(cornerGeo, lipMat);
    this.cornerR = new THREE.Mesh(cornerGeo, lipMat);
    this.cornerL.position.set(-0.026, 0.052, 0.106);
    this.cornerR.position.set(0.026, 0.052, 0.106);
    this.group.add(this.cornerL, this.cornerR);

    // 鼻子
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.013, 12, 10), skinMat);
    nose.scale.set(0.8, 1.15, 1.2);
    nose.position.set(0, 0.088, 0.108);
    this.group.add(nose);

    // 头发帽
    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.118, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.62),
      hairMat,
    );
    hair.scale.set(0.96, 1.06, 1.02);
    hair.position.set(0, 0.168, -0.008);
    this.group.add(hair);
    // 两侧鬓发
    const sideHairL = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 10), hairMat);
    sideHairL.scale.set(0.55, 1.1, 0.8);
    sideHairL.position.set(-0.104, 0.12, 0.0);
    const sideHairR = sideHairL.clone();
    sideHairR.position.x = 0.104;
    this.group.add(sideHairL, sideHairR);
  }

  update(f: FaceRuntime) {
    const eyeScaleY = Math.max(0.06, 1 - f.eyeClose * 0.96);
    this.eyeL.scale.y = eyeScaleY;
    this.eyeR.scale.y = eyeScaleY;

    // 眉毛：高度 = 抬眉；聚拢 = 内端下沉 + 旋转
    const raiseY = f.browRaise * 0.02;
    const furrow = f.browFurrow;
    for (const [brow, x] of [[this.browL, -0.043], [this.browR, 0.043]] as const) {
      const side = x < 0 ? -1 : 1;
      brow.position.y = 0.153 + raiseY - furrow * 0.007;
      brow.position.x = x - side * furrow * 0.006;
      brow.rotation.z = Math.PI / 2 + (-side) * furrow * 0.42 + f.browRaise * 0.05 * side;
    }

    // 口型视素 → 宽/圆/张
    let width = 1;
    let round = 1;
    switch (f.viseme) {
      case 'I': case 'E': width = 1.28; round = 0.8; break;
      case 'A': width = 1.12; round = 0.95; break;
      case 'O': case 'U': round = 0.62; width = 0.78; break;
      case 'M': case 'B': case 'P': width = 0.9; round = 0.9; break;
      case 'F': width = 1.05; break;
      default: break;
    }
    const smileW = 1 + f.mouthSmile * 0.18;
    const openY = 0.45 + f.mouthOpen * 1.15;
    this.lip.scale.set(1.05 * width * smileW, openY, 1);
    this.cavity.scale.set(1.05 * width * smileW, 0.35 + f.mouthOpen * 1.25, 0.5);
    this.mouth.position.y = 0.052 + f.mouthSmile * 0.004;
    this.cornerL.position.set(-0.026 * width * smileW, 0.052 + f.mouthSmile * 0.008, 0.106);
    this.cornerR.position.set(0.026 * width * smileW, 0.052 + f.mouthSmile * 0.008, 0.106);
  }
}

/* ---------- Avatar 主类 ---------- */
export interface AvatarSyncOptions {
  pose: PoseFrame;
  face: FaceRuntime;
  worldPos?: Record<BoneId, Vec3>;
  capsules?: Capsule[];
  collisions?: PairHit[];
}

export class Avatar {
  readonly group = new THREE.Group();
  readonly rig: RigDef = getRig();
  readonly bones: Record<BoneId, THREE.Bone> = {} as Record<BoneId, THREE.Bone>;
  readonly boneList: THREE.Bone[] = [];
  readonly skeleton: THREE.Skeleton;
  readonly faceRig: FaceRig;
  readonly markerGroup = new THREE.Group();
  readonly debugGroup = new THREE.Group();
  private markers = new Map<BoneId, THREE.Mesh>();
  private debugMeshes = new Map<string, THREE.Mesh>();
  private suitMat: THREE.MeshStandardMaterial;
  private skinMat: THREE.MeshStandardMaterial;
  private markerMat: THREE.MeshBasicMaterial;
  private unitCyl = new THREE.CylinderGeometry(1, 1, 1, 8);
  private debugMatCache = new Map<string, THREE.MeshBasicMaterial>();

  constructor() {
    this.group.name = 'sign-avatar';
    this.suitMat = new THREE.MeshStandardMaterial({ color: SUIT_COLOR, roughness: 0.82, metalness: 0.04 });
    this.skinMat = new THREE.MeshStandardMaterial({ color: SKIN_COLOR, roughness: 0.58, metalness: 0.02 });
    this.markerMat = new THREE.MeshBasicMaterial({ color: 0x35e0c8, depthTest: true });

    // 1) 骨骼层级（与核心 RigDef 的本地变换一致）
    for (const id of this.rig.order) {
      const def = this.rig.bones[id];
      const bone = new THREE.Bone();
      bone.name = id;
      bone.position.fromArray(def.localPos);
      bone.quaternion.fromArray(def.restLocalQuat);
      this.bones[id] = bone;
      this.boneList.push(bone);
      if (def.parent) this.bones[def.parent].add(bone);
      else this.group.add(bone);
    }
    this.group.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(this.boneList);

    // 2) 蒙皮几何
    const suitAcc = new GeometryAccum();
    const skinAcc = new GeometryAccum();
    const boneIndex = new Map<BoneId, number>(ALL_BONE_IDS.map((id, i) => [id, i]));
    const bindMatrix = (id: BoneId): THREE.Matrix4 =>
      new THREE.Matrix4().compose(
        new THREE.Vector3().fromArray(this.rig.restWorldPos[id]),
        new THREE.Quaternion().fromArray(this.rig.restWorldQuat[id]),
        new THREE.Vector3(1, 1, 1),
      );
    const addChunk = (acc: GeometryAccum, id: BoneId, geo: THREE.BufferGeometry, matrix?: THREE.Matrix4) =>
      acc.add(geo, matrix ?? bindMatrix(id), boneIndex.get(id)!);

    // —— 西装/上衣（suit）——
    addChunk(suitAcc, 'spine', capsuleChunk(this.rig.bones.spine.length, 0.152, 18, 1.2, 0.8));
    addChunk(suitAcc, 'chest', capsuleChunk(this.rig.bones.chest.length, 0.168, 18, 1.28, 0.72));
    for (const side of ['L', 'R'] as const) {
      const sh = `shoulder${side}` as BoneId;
      const ua = `upperArm${side}` as BoneId;
      addChunk(suitAcc, sh, capsuleChunk(this.rig.bones[sh].length, 0.062, 12, 1.05, 0.92));
      // 三角肌/肩球
      const deltoid = new THREE.SphereGeometry(0.064, 16, 12);
      addChunk(suitAcc, ua, deltoid, new THREE.Matrix4().makeTranslation(...this.rig.restWorldPos[ua]));
      addChunk(suitAcc, ua, capsuleChunk(this.rig.bones[ua].length, 0.058, 14, 1, 0.95));
      const fa = `forearm${side}` as BoneId;
      addChunk(suitAcc, fa, capsuleChunk(this.rig.bones[fa].length, 0.049, 14, 1, 0.92));
    }

    // 领带（挂在 chest 骨下的普通网格，随躯干动）：简洁盒形结 +  blade
    const tieGroup = new THREE.Group();
    const tieMat = new THREE.MeshStandardMaterial({ color: 0x9c3340, roughness: 0.55 });
    const knot = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.03, 0.018), tieMat);
    knot.position.set(0, 0.112, 0.126);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.17, 0.014), tieMat);
    blade.position.set(0, 0.02, 0.126);
    const bladeTip = new THREE.Mesh(new THREE.ConeGeometry(0.037, 0.05, 4), tieMat);
    bladeTip.rotation.set(Math.PI, 0, Math.PI / 4);
    bladeTip.position.set(0, -0.085, 0.126);
    tieGroup.add(knot, blade, bladeTip);
    this.bones.chest.add(tieGroup);

    // —— 皮肤（skin）：颈/头/耳/掌/手指 ——
    addChunk(skinAcc, 'neck', capsuleChunk(this.rig.bones.neck.length, 0.047, 14, 0.95, 0.95));
    const headCenter = new THREE.Vector3().fromArray(this.rig.restWorldPos.head)
      .add(new THREE.Vector3(0, 0.1, 0).applyQuaternion(new THREE.Quaternion().fromArray(this.rig.restWorldQuat.head)));
    const headGeo = new THREE.SphereGeometry(0.112, 28, 20);
    headGeo.scale(0.92, 1.08, 0.98);
    headGeo.computeVertexNormals();
    addChunk(skinAcc, 'head', headGeo,
      new THREE.Matrix4().compose(headCenter, new THREE.Quaternion().fromArray(this.rig.restWorldQuat.head), new THREE.Vector3(1, 1, 1)));
    for (const sx of [-1, 1]) {
      const ear = new THREE.SphereGeometry(0.022, 12, 10);
      ear.scale(0.6, 1.1, 0.8);
      addChunk(skinAcc, 'head', ear, new THREE.Matrix4().makeTranslation(0.104 * sx, 1.60, 0.0));
    }
    for (const side of ['L', 'R'] as const) {
      const hand = `hand${side}` as BoneId;
      addChunk(skinAcc, hand, capsuleChunk(this.rig.bones[hand].length, this.rig.bones[hand].radius, 16, 1.45, 0.55));
      for (const id of ALL_BONE_IDS) {
        const def = this.rig.bones[id];
        if (def.finger?.side === side) {
          addChunk(skinAcc, id, capsuleChunk(def.length, (def.radius + def.radiusEnd) / 2, 10, 1, 1));
        }
      }
    }

    const suitMesh = new THREE.SkinnedMesh(suitAcc.build(), this.suitMat);
    const skinMesh = new THREE.SkinnedMesh(skinAcc.build(), this.skinMat);
    suitMesh.bind(this.skeleton);
    skinMesh.bind(this.skeleton);
    for (const m of [suitMesh, skinMesh]) {
      m.frustumCulled = false;
      m.castShadow = true;
      m.receiveShadow = false;
      this.group.add(m);
    }

    // 3) 面部 rig 挂到 head 骨
    this.faceRig = new FaceRig(this.skinMat);
    this.bones.head.add(this.faceRig.group);

    // 4) 关节拾取标记（录入页）
    for (const id of ALL_BONE_IDS) {
      const def = this.rig.bones[id];
      const isFinger = !!def.finger;
      const r = isFinger ? 0.021 : 0.028;
      const marker = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), this.markerMat);
      marker.userData.boneId = id;
      this.markers.set(id, marker);
      this.markerGroup.add(marker);
    }
    this.markerGroup.visible = false;
    this.group.add(this.markerGroup);

    // 5) 碰撞调试胶囊
    this.debugGroup.visible = false;
    this.group.add(this.debugGroup);
  }

  setMarkersVisible(v: boolean) {
    this.markerGroup.visible = v;
  }

  setDebugVisible(v: boolean) {
    this.debugGroup.visible = v;
  }

  /** 把核心采样帧应用到 three 骨骼/面部/标记/调试体 */
  sync(opts: AvatarSyncOptions) {
    const { pose, face } = opts;
    for (const id of ALL_BONE_IDS) {
      const q = pose[id] ?? this.rig.bones[id].restLocalQuat;
      this.bones[id].quaternion.set(q[0], q[1], q[2], q[3]);
    }
    this.group.updateMatrixWorld(true);
    this.skeleton.update();
    this.faceRig.update(face);

    if (opts.worldPos) {
      for (const [id, marker] of this.markers) {
        const p = opts.worldPos[id];
        if (p) marker.position.set(p[0], p[1], p[2]);
      }
    }
    if (opts.capsules) this.updateDebugCapsules(opts.capsules, opts.collisions ?? []);
  }

  private updateDebugCapsules(capsules: Capsule[], collisions: PairHit[]) {
    const hot = new Set<string>();
    for (const h of collisions) { hot.add(h.a); hot.add(h.b); }
    const dir = new THREE.Vector3();
    const mid = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    for (const c of capsules) {
      let mesh = this.debugMeshes.get(c.id);
      if (!mesh) {
        const mat = new THREE.MeshBasicMaterial({ color: 0x35e0c8, transparent: true, opacity: 0.22, depthWrite: false });
        mesh = new THREE.Mesh(this.unitCyl, mat);
        mesh.renderOrder = 5;
        this.debugMeshes.set(c.id, mesh);
        this.debugGroup.add(mesh);
      }
      mid.set((c.a[0] + c.b[0]) / 2, (c.a[1] + c.b[1]) / 2, (c.a[2] + c.b[2]) / 2);
      dir.set(c.b[0] - c.a[0], c.b[1] - c.a[1], c.b[2] - c.a[2]);
      const len = Math.max(1e-4, dir.length());
      mesh.position.copy(mid);
      mesh.quaternion.setFromUnitVectors(up, dir.normalize());
      mesh.scale.set(c.r, len, c.r);
      const mat = mesh.material as THREE.MeshBasicMaterial;
      const isHot = hot.has(c.id);
      mat.color.setHex(isHot ? 0xff4d4d : c.group === 'finger' ? 0x35e0c8 : 0x6aa6ff);
      mat.opacity = isHot ? 0.55 : 0.18;
    }
  }

  /** 射线拾取关节标记，返回 BoneId */
  pickJoint(raycaster: THREE.Raycaster): BoneId | null {
    if (!this.markerGroup.visible) return null;
    const hits = raycaster.intersectObjects(this.markerGroup.children, false);
    if (hits.length > 0) return (hits[0].object.userData.boneId as BoneId) ?? null;
    return null;
  }

  dispose() {
    this.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
    });
    this.unitCyl.dispose();
    this.skeleton.dispose();
  }
}
