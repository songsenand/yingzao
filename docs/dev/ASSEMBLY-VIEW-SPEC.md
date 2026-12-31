# 装配视图与装配顺序（设计方案）

状态：已落地（2026-12-16 晚）。本文件是落地依据；实现后的当前设计见 `DESIGN.md` §20.6，证据见 `DECISION-LOG.md` 同日晚条。

> 2026-12-17 下午修订：机器栏入口后合并为 `整机 / 契约 / 功能仿真`；页内的 概览 / 爆炸 / 装配 页签随后收掉，三个 3D 视图只由视口左侧工具列（爆炸 / 装配）切换，装配视图左上 `↩ 整机` 返回；零件列表收起为实心 chip、展开才半透明。下面第 1、5 节里旧的 5 入口/展开态描述以 `DESIGN.md` §20.6 为准。

> 2026-12-18 修订：装配仍从「契约和装配」页进入；零件台保留名称，零件排布区为原 1000×capD 占地，正方形装配台按“占整个场地面积的 1/7（可调 1/6–1/8）”倒推加入：场地 = 零件排布区 + 方台（`A_site=A_parts/(1-f)`、`A_table=A_parts×f/(1-f)`，等比例放大；1000×640 → ≈1080×691，方台 ≈327mm），零件用 MaxRects 排进方台外 L 形区域，极端拥挤时场地与方台按同比例逐级扩大，没有“占地外方台”回退。地面/网格按场地 bounds 外加 `max(24mm, 4%×max(siteW,siteD))` 的 padding 画成矩形，不再用 6r / 1.35×span。装配目标按 `t = 方台边长 / (1.14 × 装配体真实占地)` 显示（不再截到 ≤1；成品最长边约占方台 87.7%，方形包围盒面积约 77%，小装配放大、大装配缩小）；零件先飞到远端起点 F 并渐变到 `flightScale = max(1, t)`，再在接近段渐变到 t（`t < 1` 时经过 1:1，`t ≥ 1` 时 F 起即 t），最后按 t 播放验证过的插入路径。地面/台面固定为基准，低于台面的路径在显示上贴台面并标注裁切。

> 2026-12-21 修订（ASM-01）：装配报告保留逐层结构 `assemblyLevels[]` 和行级 `levelId`；装配视图支持
> 连续总装（组件内在各自局部装配台先装，再搬到主装配台做组件间装配）、整机（组件间）和单组件
> 内部范围；步骤树可展开组件的真实内部步骤。契约零件台按装配步骤组显示（可展开到组内零件），标
> `N 组 / M 件`。旧报告没有逐层信息时继续按平面 root 回退，并显示旧报告回退提示。下面第 1、3、4
> 节中“v1 整机动画以平面装配为主 / 只有 root assemblySequence”的描述以本条和 `DESIGN.md` §44 为准。

> 2026-12-30 修订（用户反馈）：装配控制条移到画布外（画布下方），零件台底部预留同高提示条；零件台铭牌带入装配场景、跟随零件并在飞行远端 F 隐藏；`attachedTo` 成组由同时移动改为按清单顺序逐件移动，成组条目列入装配步下拉并明确标注“展示顺序=清单顺序，非检查路径”（`attachedTo` 成员在契约里没有逐件路径）。下面第 1、4 节相应更新，当前实现见 `DESIGN.md` §44。

## 1. 已对齐的决定

1. **机器栏固定 5 项**：`整机预览` / `爆炸视图` / `装配视图` / `契约` / `功能仿真`。
   - `装配清单` 不再做主导航，也不再做成 BOM 表格；物料表只保留「导出 BOM」动作。
   - `装配体` 不再单列机器栏；`validate_assembly` 运行留在导航「运行」的装配体筛选和机器「证据」。
2. **装配视图** = 基于现有装配路径的装配步骤动画，界面与仿真回放同语言：
   视口 + 播放/暂停 + 上一步/下一步 + 时间轴 + 速度 + 当前步骤说明。
3. **路径两个消费者**：爆炸视图与装配视图消费同一份装配路径数据、同一套路径解析。
4. **装配顺序要显式补上**：契约 `assembly.json` 每层可声明 `assemblySequence`；
   报告 `assembly-check` 必带 `assemblySequence`（未声明时由检查器按已验证的拆卸顺序反推，标明 `source:"check"`）。
5. **动画边界**：
   - 只按报告已有字段驱动：主直插 + 有 `unseatMm` / `twist` / `retract` 时按逆序演对应阶段；
   - `snap` / 压装只在步骤说明里提示，不编造形变；
   - `blocked` / `skipped` 的件不进动画，在步骤/状态栏标原因；
   - `printInPlace`、`insertionWaived`、`attachedTo` 成员不单独成为验证步骤；`attachedTo` 成员跟随宿主移动；
   - 第一步之前有一个不进入 `steps` 的原地成组前奏：host 自己有叶步骤的 `attachedTo` 组成员，按 host 叶步骤顺序、组内清单顺序**逐件**从各自零件台 cell 飞到 host cell 处组成装配体，再随宿主飞向装配台（只影响展示，不新造验证路径）；成组条目也列入装配步下拉并标“成组 n/N · 零件 → 宿主 / 展示顺序，非检查路径”；组件整体步骤或宿主不可播的组保持静止预装姿态；
   - 嵌套子装配作为父层一步（其内部顺序由该子装配层自己的 `assemblySequence` 校验）；装配视图另可独立播放其内部步骤，或在连续总装里先播放组件内部步骤再搬到总装位。
6. 静态整机预览不再把唯一动作「存图」藏进「更多（导出 / 显示 / 分析）」；直接放传输条。

## 2. 数据：装配顺序（contract + report）

### 2.1 契约 `assembly.json`（每层可选）

在 `kind:"assembly"` 节点（含 root）上新增：

```json
"assemblySequence": ["housing", "bearing_bottom", "output_shaft"]
```

- 语义：**该层**参与装配的直接子节点 id，按安装先后排列（先装的在前）。
- 只列装配步骤：有 `insertions` 路径且检查结果为 `free` / `blocked-until` 的零件或子装配单元。
- 不列：`attachedTo` 成员、`printInPlace` 件、`insertionWaived` 件、以及 `blocked` / `skipped` 的件。
- 子装配单元在父层占一项；它内部的直接子节点在它自己的 `assemblySequence` 上排。
- 结构校验（`manifest.ts` 的 `validateManifest` + JSON Schema）：
  - 只允许 assembly 节点；必须是非空字符串数组、无重复、每个 id 必须是该节点的直接子节点。
- 语义校验（`insertions.ts` 的 assembly-check）：
  - 必须恰好覆盖本层所有可安装步骤（`free`/`blocked-until`）一次，不多不少；
  - 必须满足 `blocked-until` 的 `order.removedBefore` 约束：若 B 的 `removedBefore` 含 R，则安装顺序必须 B 在 R 之前（装配是拆卸的逆序）。

### 2.2 报告 `assembly-check`（必带）

```ts
assemblySequence: {
  source: 'declared' | 'check';
  steps: { step: number; part: string }[]; // step 从 1 起，part = 节点 id，按安装先后
  issues?: string[];                        // 声明顺序被拒的原因；非空则 check 判 fail
}
```

- 契约有 `assemblySequence` 且通过校验：`source:"declared"`，`steps` 按声明展开。
- 契约未声明：`source:"check"`，`steps` 由检查器内部已验证的拆卸 `sequence` 反推：
  拆卸序列按 `step` 升序（同层按原顺序）反转，过滤到可安装步骤，去重后补齐未出现的可安装步骤（按结果顺序）。
- 契约声明非法：`source:"check"` + `issues`（例如缺项/多项/违反 `removedBefore`），
  `overallStatus` 判 `fail`，`check_assembly` 的 `judgement` 为 `excluded`。
- 嵌套子装配层同样校验；其 `issues` 合并到报告的 `assemblySequence.issues`（导致 fail）。
- 通过：`AssemblyCheckReport.assemblySequence`；`check_assembly` 输出 schema 与返回值同步。
- `runAssemblyCheckJob` 调 `applyInsertionResults(..., assemblySequence)`；`applyInsertionResults` 写报告并让 issues 参与状态。

## 3. 共享装配路径解析（client）

新增 `src/client/assembly-path.ts`：

- `motionFromInsertion(insertion, box)`：从报告行算世界出向 `dir`、`span`、
  `twist`、`unseatMm`、`retract`、`order`、`verdict`、`reason`。
  - 方向：`removalDirection` 优先；否则 `axisWorld` 按 `entrySides[0]` 取号（与 explode 现规则一致）。
  - 行程：`max(clearedAt, 零件沿 dir 的自身投影长度)`（与 explode 现规则一致）。
- `resolveAssemblyPlan(report, nodeIds)` / `resolveAssemblyTree(report, nodeIds, boxes)`：
  - 步骤顺序优先用每层自己的 `assemblySequence.steps`；旧报告缺该字段时才回退推导并标 `legacy`（UI 注明）；
  - `resolveAssemblyTree` 按 `assemblyLevels[]` 返回每层计划（root 或子装配节点），每条 `insertions[]` 由 `levelId` 归属；
  - 组件步骤的 motion 用全部叶子的联合包围盒；每层只保留报告里 `free`/`blocked-until` 且有几何的节点；
  - `blocked`/`skipped`、无路径行进入该层的 `unavailable` 列表供说明。
- `buildAssemblyGroups(report, nodes, opts)` 用同一棵树为契约零件台生成步骤组（组件组=全部后代零件，host 组=attachedTo 成员，剩余节点归“其他”）。
- 爆炸视图（`explode.ts`）复用 `motionFromInsertion`；`PartsPreview` 修一个已存在的错配：
  报告 `insertions[].part` 是节点 `id`，而 `PartSpec.name` 是显示名——`PartSpec` 增加 `nodeId`，
  匹配用 `nodeId`（`printInPlace`、`openedBy` 同理）。

## 4. 装配视图 UI（`AssemblyPlaybackView`）

放在 `src/client/playback.ts`（与仿真回放共用 `PlaybackFrame`、`createScene`、`useGround`）。

- 输入：`parts`（含 `nodeId` / 世界位姿 / 颜色 / `attachedTo`）、`runId`（最新 assembly-check 运行 id）、背景选择。
  - 组件通过 `/api/cad/run/report?id=<runId>` 取报告（host + sandbox 都有的路由）。
- 载入各件 STL，记录 base position / base quaternion / world box；场景包围盒取“座装位 + 每步 8 个采样姿态（含起飞、F、P、验证路径与携行成员）”的并集，固定取景不随播放跳动。
- 地面/网格：与零件台共用 `props.ground.bounds`（场地），外扩 `groundPadding`（4% 长边，最小 24mm），用 `buildGroundGridRect` 画矩形网格；地面平面与网格尺寸一致，`createScene.setBounds` 的 `ground` 选项显式指定，不再按取景半径 `6r` 或 `1.35×span`。
- 时间轴：`pos` 以显示 mm 为单位连续推进；每步长度 = 飞行中心距离 + 接近段距离 + 验证插入的平移距离与旋转换算弧长。基准播放速度固定（500 显示 mm/s），速度倍率 0.5/1/2/4× 只乘倍率；支持暂停、上一步、下一步、拖动时间轴、跳步下拉、速度。跳步下拉同时展开成组条目（value `g:n`）和整机验证步骤（数值），数据条在成组期间显示“成组 n/N · 零件 → 宿主”和“成组顺序=清单展示顺序，非检查路径”；逐件时长 clamp 在 0.18–0.40 s。
- 分层播放：范围选择 `data-assembly-scope` 提供连续总装 / 整机（组件间）/ 每个组件独立范围；`data-assembly-steps-toggle` 打开步骤树，组件分支 `data-assembly-tree-toggle` 展开/收起内部步骤。连续总装先在组件各自局部装配台完成内部步骤，再搬到主装配台执行父层步骤；旧报告无层级时仍按上面的平面回退播放，并显示 `data-assembly-legacy` 提示。
- 单步姿态（按逆序装配）：
  0. 基准缩放：零件台显示比例 `s`；目标显示比例 `t = 方台边长 / (1.14 × 装配体真实占地)`（不再截到 ≤1；无方台时 `t = 1`）；`flightScale = max(1, t)`；
  1. 起飞+放大：从零件台 cell（比例 `s`）到远端起点 F（比例 `flightScale`），几何中心线性插值、姿态 slerp 到验证前姿态；F 距座装位至少 `max(t×span, 1.5×flightScale×零件出向尺寸, 0.25×装配体对角线×t)` 沿 `dir` 方向（多出的距离是显示接近段）；
  2. 接近+适配：F（`flightScale`）到验证预落位 P（`座位 + retractOffset + axis*unseatMm + dir*t*span` 并带 twist 初始姿态），比例 `flightScale → t`，`flightScale=t` 时只有平移；
  3. 验证插入（比例 t）：`P` 沿 `-dir` 平移 `t*span` → 逆 `twist` → 逆 `unseat` → 逆 `retract`；各阶段按平移长度与旋转换算弧长等速推进，无对应字段则跳过。
- 每步的 `attachedTo` 成员：跟随宿主刚体变换（`T_host_cur ∘ T_host_base^-1 ∘ memberBase`），不单独成为验证步骤。
- 铭牌标签：`part-placard.ts` 共享纹理；装配场景按 `bench.views` 与 `ground.cells` 的 `plateX/plateY/plateW/plateH` 重建同样铭牌，初始位置与零件台一致；每帧按“当前视觉中心 + 固定 bench 偏移”在 XY 跟随，到该零件 F（平面取宿主步骤 F，层级取最后一段 F）前 0.12s 淡出，F 隐藏；无步骤的件保留原位标签。
- 不在步骤里的件（无路径、waived、printInPlace、blocked/skipped）停在座装位；`blocked/skipped` 在状态条标数量/原因。
- 顶栏 `data`：当前步骤/总步数、零件显示名、动作说明（沿轴插入/旋入/缩回等）、顺序来源（声明 / 检查推导 / 旧报告回退）、issues。
- 视口右上沿用 `PlaybackFrame` 的背景 rail 与 view cube，但**固定顶视**：去掉 `视图` chip（只剩 `背景` + 可选 `零件`）；相机方向恒 +Z、up +Y，左右键都只做顶视平面平移、不可旋转（`noRotate` + 两键 PAN），滚轮缩放保留；view cube 只作朝向指示；零件台铭牌与装配台标签文字按 +Y 向上正向。
- 进入装配**原地起播**：零件台点击 `装配` 把当前相机 `{position,target}` 交给 `AssemblyPlaybackView.initialView`，装配第一次建场景时沿用该相机和同一画布尺寸（零件台也计入 `playbackRun` 的视口地板；装配控制条用固定高度 `barFixedHeight` 放在画布下方，零件台底部预留同高提示条，所以两边画布等高）；第一帧与零件台完全一致；相机先保持 0.4s，再在最多 2.2s 内缓动到完整装配取景（逐件成组不再把相机拖几十秒）。用户一旦拖动相机就不再覆盖。验收里直接比较点击前后的画布宽高与相机位置/目标。
- 失败/空状态：无 run / 报告无路径时显示说明卡；WebGL 不可用显示降级说明（与其它回放一致）。

## 5. 机器栏与页面

- 机器栏顺序固定：整机预览 / 爆炸视图 / 装配视图 / 契约 / 功能仿真；有数据才显示：
  - 整机预览、爆炸视图：有 `machine`；
  - 装配视图：有 `machine` 且存在装配检查 run；
  - 契约：`machine` 或契约检查 run；
  - 功能仿真：有 `simRuns`。
- 机器页签：概览 / 爆炸 / 装配 / 契约 / 证据 / 回放 / 导出 / 用法（去掉清单）。
- 各页签舞台：
  - 概览：整机预览 3D（初始不爆炸）；爆炸：同一个 `PartsPreview`，初始爆炸；两者切换条可调；
  - 装配：`AssemblyPlaybackView`；
  - 契约：3D 零件台（保留，不按栏宽回退到整机预览）；
  - 回放：现有仿真播放器（保留）；
  - 证据：全高列表（不渲染舞台）；
  - 导出 / 用法：沿用。
- `machineStageActive` 仍只在 `kind==='machine'`（有 machine）或从零件页打开的 `machineStage && kind==='part'` 生效；导航到 run/零件时清掉。
- 整机概览里的 `看清单 N 个节点` 按钮随清单页签移除；`导出 BOM` 保留。

## 6. i18n / 文档 / 验收

- i18n zh+en 同步新增：机器栏/页签新文案、装配视图控件与来源说明；移除上一轮 `ui.bom.*` 表格文案。
- 文档：`DESIGN.md` §20.6、`README.md` / `README.en.md`、`DECISION-LOG.md`（含验证）。
- 验收：
  - `tsc --noEmit`；`node esbuild.mjs` / sandbox build；
  - 新脚本/断言覆盖 `buildAssemblySequence`（声明合法/缺项/多项/违反顺序/未声明推导）与 `manifest` 序列结构校验；
  - `accept-ui` 的 `machine` 场景改成 5 项、不含装配清单/装配体；新增装配视图沙箱场景（来源/步骤/播放控件/无可播件/380 宽不溢出）；
  - `machine-contract`（863/380，快艇语料）断言：成组逐件不重叠、下拉含成组条目、标签初始位置与零件台一致、标签跟随并到 F 隐藏；`assembly-hierarchy` 断言下拉含成组条目且计划选项仍为 8/2/4；
  - 沙箱实拍 863×957 与 380×900：整机预览、爆炸视图、装配视图、契约台、运行/证据；确认无旧的 BOM 表格。
