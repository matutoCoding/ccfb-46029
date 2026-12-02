# 手语工坊 · Sign Studio

浏览器里的**手语动作合成与播报编辑系统**。面向电视台新闻配手语场景：手语老师少、突发新闻来不及逐词录制，
系统用「词库结构化数据 + 程序化骨骼/手指蒙皮动画 + 确定性句子编译」生成可编辑、可预览、可导出透明帧序列的手语播报。

技术栈：**TypeScript + Vite + three.js（0.187）**，词库与句子持久化在 **IndexedDB**，导出用 **JSZip** 打包 PNG 帧序列。
无后端、无外部模型资源——数字人是代码生成的程序化骨骼 + 自定义蒙皮，100 个测试词的动作由确定性合成器生成，
并可在「动作录入」页用关键帧逐关节替换。

---

## 快速开始

```bash
npm install
npm run dev        # 开发服务器 http://127.0.0.1:5173
npm run verify     # 核心管线验证（Node + tsx，无需浏览器）：确定性 / 碰撞 / 匹配 / 语速
npm run typecheck # tsc --noEmit
npm run build     # 产出 dist/
npm run preview   # 预览生产构建
```

首次打开会自动向 IndexedDB 播种 **100 个常用词**和一个 19 词的默认播报句。
建议用 Chrome/Edge 打开（需要 WebGL；无头验证使用 SwiftShader 软件渲染也可运行）。

---

## 六个页面（顶部导航 / hash 路由）

| 路由 | 页面 | 能力 |
|---|---|---|
| `#/library` | **词库** | 100 词卡片/分类/拼音搜索；每词保存**手型、位置、运动、朝向、表情口型**；详情、录入跳转、加入句子、导出 JSON、恢复内置词库（保留已录入剪辑） |
| `#/record?word=w001` | **动作录入** | 3D 数字人 + 42 根骨骼（双手各 5 指 × 3 关节全部可选）；点击青色关节点或右侧关节名，X/Y/Z 三轴滑块调旋转；关键帧菱形轨道、写入/删除、自动关键帧、播放 scrub；实时碰撞状态；17 种规范安全手型一键套用；保存为 `word.recordedClip`，句子编译优先使用 |
| `#/sentence` | **句子编排** | 粘贴新闻稿 → 前向最长匹配词库：命中绿色、缺失红色并带「＋」一键收录为新词；词条序列增删/上下移/单条时长；语速 0.5–2×、词间过渡时长、疑问眉开关；编译并跳转预览 |
| `#/expression` | **表情口型** | 按词条绑定 8 种表情与 7 维面部参数；拼音→视素序列（可点击循环切换）；疑问句眉部「抬→持→落」包络曲线；脸部特写 3D 预览 |
| `#/preview` | **播报预览** | 正面/侧面/斜侧视角 + 拖拽轨道/滚轮缩放；播放/暂停/从头/循环、时间轴（动作段+过渡段+播放头）、语速；实时穿模状态；**两次生成一致性自检**；**全时间轴 30fps 穿模校验报告**；碰撞胶囊高亮开关 |
| `#/export` | **导出帧序列** | 24/30/60 fps、540p/720p/1080p、视角、透明背景开关；逐帧渲染与预览同源的 `sampleTimeline`，PNG（带 alpha）+ `manifest.json` + README 打成 ZIP；进度条/日志/取消 |

自动化 QA 脚本（可选，需本机 Chrome）：`node scripts/shot.mjs`（六页截图+控制台错误）、
`node scripts/interact-test.mjs`（匹配标注+侧面截图）、`node scripts/export-test.mjs`（缩短句子的导出全链路）。
截图输出在 `scripts/shots/`（已 gitignore）。

---

## 核心设计：三个最在意的问题如何保证

### 1. 手指不穿模（多层防线）

- **解剖学 Rig**（`src/core/rig.ts`）：每只手 5 指 × 3 关节，指节长度/半径按人手比例；
  手指本地框架约定 `+Y=指向、+Z=掌心法向、+X=弯曲轴`，弯曲正角把手指转向掌心；每关节有屈曲上限。
- **规范手型库**（`src/core/handShapes.ts`）：17 种手型（张开/并拢掌/握拳/食指/V/三指/四指/竖拇指/OK/捏/爪/枪形/六/七/九/十字拳/放松），
  每种给出 15 个关节的 0–1 弯曲量。
- **合成期确定性松弛**：`solveHand` 在手本地坐标系做胶囊碰撞检测，最多 16 轮按穿透对削减相关手指弯曲、增加展开，
  直到无穿透或收敛；根节与手掌的天然嵌入、同指相邻节按关节连接跳过。
- **整帧安全网** `solveGuarded`（`src/core/synth.ts`）：跨手/手-头/手-躯干穿透按最近点方向确定性微调腕部目标并重解；
  同臂残留则按比例展开手指重解（最多 6 轮）。
- **校验与可见反馈**：`evaluatePose` 输出全身胶囊/球体碰撞；预览页实时状态 + 红色碰撞胶囊；
  `validateTimeline` 对整条时间线固定帧率采样出报告（预览页按钮 / `npm run verify`）。
  实测：**开箱默认 19 词播报句 40.0s / 1200 帧（30fps）碰撞事件 0、最大穿透 0mm**；
  15 词验证句 950 帧同样 0 碰撞；100 词单独成句无 >60mm 严重穿透。

### 2. 词间过渡平滑

- 编译器（`src/core/compiler.ts`）把句子排成「动作块 + 过渡块」：每个词条动作区间由运动关键帧采样；
  相邻词条之间插入过渡块，端点是两词在 u=0/u=1 的完整手部快照（腕位、掌心法向、指向、手型）。
- 过渡采样（`blendSnapshot`）：腕部位置用 easeInOutCubic + 正弦弧线抬升（自然的换手轨迹）；
  **朝向用四元数最短弧 slerp**（基架始终正交，避免向量插值近并行导致的扭曲）；
  手型卷曲用更快的 easeOut 过渡（转腕时手指先放松/成形，避免握拳扫过前臂）。
- 非活动手始终回到中性放松位；单主动词不会让另一只手错误地复制手语。
- 运动关键帧（上下/左右/画圆/波浪/推拉/交叉/转腕等 19 种生成器）在关键帧间对位置、朝向、腕扭做连续插值。

### 3. 同一句子两次生成完全一样

- 整条合成管线是**纯函数**：`compileSentence(sentence, wordsById)` → `CompiledTimeline`；
  `sampleTimeline(tl, t)` → `FrameState`（骨骼本地四元数 + 表情 + 碰撞）。
  不读时钟、不读随机、不碰 DOM/IDB（眨眼相位由时间的确定性周期函数驱动）。
- 编译指纹 `stableHash` 覆盖句子结构、语速/过渡/疑问参数、以及每个词条的完整数据哈希；
  采样流指纹 `poseStreamFingerprint` 对 33–64 个时刻的姿态做稳定哈希。
- `npm run verify` 实测：两次编译指纹相同、49 点姿态流哈希相同、121 个采样时刻姿态深度一致；
  预览页「两次生成一致性自检」按钮在浏览器内复现该检查。

### 语速与手型清晰度

语速在编译期缩放所有时长（`duration / speed`，0.5–2×），帧采样仍逐帧精确命中关键姿态；
手指弯曲是离散关键姿态通道，不存在时域模糊/运动模糊渲染；导出固定 fps 逐帧采样，高速下关键手型依旧精确。
验证：2× 时长≈1× 的一半、0.5×≈两倍。

---

## 架构与目录

```
src/
  core/                # 与 three/DOM 无关的纯逻辑（可在 Node 下验证）
    math.ts            # 向量/四元数/slerp/缓动/稳定哈希/确定性 RNG
    types.ts           # 全部领域类型（词库/关键帧/句子/时间线/帧/碰撞/导出）
    rig.ts             # 42 骨 Rig 定义、FK、两骨 IK、手部链求解、防穿模松弛、碰撞评估
    collision.ts       # 胶囊-胶囊/胶囊-球最近距离与穿透检测
    handShapes.ts      # 17 种规范手型（15 关节弯曲量）
    words.ts           # 100 内置词、位置/朝向预设、19 种运动生成器、拼音→视素、表情参数
    tokenize.ts        # 新闻稿前向最长匹配、缺词片段、疑问句检测、示例稿
    compiler.ts        # 句子 → 带过渡块的确定性时间线 + 指纹
    synth.ts           # 时间线采样、运动/表情/视素/眨眼、录制剪辑回放、安全网、全轴校验
  db/db.ts             # IndexedDB：words / sentences / meta 三个 store，首启播种
  three/
    Avatar.ts          # 程序化骨骼 + 手写 skinIndex/skinWeight 的 SkinnedMesh（西装/皮肤两套蒙皮）
                       # 面部 rig（眼/眨眼/眉/口型视素/发型）、关节拾取点、碰撞调试胶囊
    Stage.ts           # 渲染器(alpha)/灯光/相机/轨道控制/四视角/自适应/CDP 无关的渲染封装
  ui/
    dom.ts             # hyperscript、控件、模态、Toast、下载
    store.ts           # 全局状态 + IDB 持久化 + 时间线缓存
    player.ts          # RAF 播放控制器
    router.ts          # hash 路由
    pages/             # Library / Record / Sentence / Expression / Preview / Export 六页
  main.ts              # 启动与路由挂载
  styles.css
scripts/
  verify.ts            # 核心验证（npm run verify）
  sweep.ts             # 100 词碰撞应力扫描
  shot.mjs / interact-test.mjs / export-test.mjs  # 无头 Chrome CDP QA
```

**蒙皮说明**：数字人没有使用任何外部模型/动画资源。`Avatar` 按 `rig.ts` 的骨骼层级创建 `THREE.Bone`，
身体/手/头几何由胶囊/球体分块合并，逐顶点写入 `skinIndex/skinWeight`（段内刚体权重到对应骨，关节处重叠封缝），
经 `THREE.Skeleton + SkinnedMesh` GPU 蒙皮；面部特征挂在 head 骨下由表情运行时驱动。

---

## 数据模型（IndexedDB）

- `words`（keyPath `id`，索引 `category`/`text`）：`SignWord`
  - `shape: HandShape`（5 指 × 3 关节 curl 0..1 + 拇指展开 + 并拢度）
  - `position: { left, right, active }`（腕部目标，身体坐标系米，Y 上 / Z 朝观众）
  - `orientation: { palmNormal, fingerDir, twist? }`
  - `motion: MotionKey[]`（归一化时间 + 位置/朝向/手型覆盖 + 缓动）
  - `face: FaceBinding`（表情、眉/嘴角/头参、`visemes[]`、`syllables[]`）
  - `recordedClip?: RecordedClip`（录入页保存的关键帧骨骼姿态；存在时句子优先回放）
- `sentences`（keyPath `id`）：`Sentence`（名称、原稿、`SentenceItem[]`、speed、transitionDuration、questionBrow）
- `meta`（keyPath `key`）：词库版本等

## 导出产物

ZIP 内：`frames/frame_00001.png …`（RGBA 透明背景，命名 5 位序号）、`manifest.json`
（工程名、句子文本、编译指纹、姿态流指纹、fps/帧数/分辨率/视角/参数）、`README.txt`。
PNG 由离屏固定尺寸 `Stage` 逐帧 `sampleTimeline → renderFrame → canvas.toBlob('image/png')` 得到，
与预览同源同采样；实测 540p/24fps/30 帧打包约 2.1 MB。

## 边界与可演进点

- 100 词是**程序化测试词库**，动作是符合解剖约束的合成近似，用于跑通并验证系统；
  真实台词语料可在词库页扩充、在录入页由手语老师逐词录制关键帧替换（录入剪辑随句子确定性回放）。
- 口型是拼音音节→视素的确定性映射，用于播报可视化；如需精确唇形可接入音素/驱动方案。
- 碰撞检测使用保守胶囊代理（略大于视觉网格），因此校验报告可能在腕关节相邻区给出毫米级提示；
  预览页可开「碰撞胶囊」查看具体段落，录入页可用「安全手型」一键修正。
