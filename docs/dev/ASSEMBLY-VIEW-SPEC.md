# 装配视图与装配顺序（设计方案）

状态：已落地（2026-12-16 晚）。本文件是落地依据；实现后的当前设计见 `DESIGN.md` §20.6，证据见 `DECISION-LOG.md` 同日晚条。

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
   - `printInPlace`、`insertionWaived`、`attachedTo` 成员不单独成步；`attachedTo` 成员跟随宿主移动；
   - 嵌套子装配作为父层一步（其内部顺序由该子装配层自己的 `assemblySequence` 校验；v1 整机动画以平面装配为主）。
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
- `resolveAssemblyPlan(report, nodeIds)`：
  - 步骤顺序用报告的 `assemblySequence.steps`；旧报告缺该字段时才回退推导并标 `legacy`（UI 注明）；
  - 把每个步骤映射到 `motionFromInsertion`；只保留报告里 `free`/`blocked-until` 且有几何的节点；
  - `blocked`/`skipped`、无路径行进入 `unavailable` 列表供说明。
- 爆炸视图（`explode.ts`）复用 `motionFromInsertion`；`PartsPreview` 修一个已存在的错配：
  报告 `insertions[].part` 是节点 `id`，而 `PartSpec.name` 是显示名——`PartSpec` 增加 `nodeId`，
  匹配用 `nodeId`（`printInPlace`、`openedBy` 同理）。

## 4. 装配视图 UI（`AssemblyPlaybackView`）

放在 `src/client/playback.ts`（与仿真回放共用 `PlaybackFrame`、`createScene`、`useGround`）。

- 输入：`parts`（含 `nodeId` / 世界位姿 / 颜色 / `attachedTo`）、`runId`（最新 assembly-check 运行 id）、背景选择。
  - 组件通过 `/api/cad/run/report?id=<runId>` 取报告（host + sandbox 都有的路由）。
- 载入各件 STL，记录 base position / base quaternion / world box；场景包围盒取“座装位 + 各件外移起点”的并集，固定取景不随播放跳动。
- 时间轴：`pos ∈ [0, N]` 连续，第 i 步（0 起）占 `[i, i+1]`；播放 = 每步约 0.8s，受速度倍率影响；支持暂停、上一步、下一步、拖动时间轴、跳步下拉、速度 0.5/1/2/4×。
- 单步姿态（进度 p∈[0,1]，按逆序装配）：
  1. 起点：`座位 + retractOffset + axis*unseatMm + dir*span`，若有 `twist` 则初始姿态绕转轴转 `+angleDeg`；
  2. 主行程（约前 60–100% 时间，带缓动）：沿 `-dir` 平移 `span` 到预落位；
  3. 逆 `twist`：绕 `axisPoint/axisDir` 转回 `angleDeg`；
  4. 逆 `unseat`：沿 `-axis` 平移 `unseatMm`；
  5. 逆 `retract`：沿 `-retract.axis` 平移 `distanceMm`。
  无对应字段则跳过该阶段；无预行程时整步就是主行程。
- 每步的 `attachedTo` 成员：跟随宿主刚体变换（`T_host_cur ∘ T_host_base^-1 ∘ memberBase`），不单独成步。
- 不在步骤里的件（无路径、waived、printInPlace、blocked/skipped）停在座装位；`blocked/skipped` 在状态条标数量/原因。
- 顶栏 `data`：当前步骤/总步数、零件显示名、动作说明（沿轴插入/旋入/缩回等）、顺序来源（声明 / 检查推导 / 旧报告回退）、issues。
- 视口右下/右上沿用 `PlaybackFrame` 的视图/背景 rail 与 view cube。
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
  - 契约：宽视图 3D 零件台（保留）；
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
  - 沙箱实拍 863×957 与 380×900：整机预览、爆炸视图、装配视图、契约台、运行/证据；确认无旧的 BOM 表格。
