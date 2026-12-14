# 装配路径 / BOM-ICD 契约 完整报告（2026-12-11）

> 面向后续接手：背景 → 做了什么 → 实测证据 → 没做/没验 → 还要做什么 → 分支/文件/复现命令。
> 设计细节以 [`INSERT-PATH-SPEC.md`](INSERT-PATH-SPEC.md) 为准；决策理由以
> [`DECISION-LOG.md`](../DECISION-LOG.md) 为准；agent 规划流程见
> [`AGENT-PATH-PLANNING.md`](AGENT-PATH-PLANNING.md)。
>
> **2026-12-14 状态注记：** 本文件是 12-11 的快照；其中的“25 个提交”、
> D5/D8 待拍板、成组/子装配未做均已过期。当前状态与剩余工作见
> [`INSERT-PATH-CLOSEOUT-2026-12-14.md`](INSERT-PATH-CLOSEOUT-2026-12-14.md)。

## 0. 一句话结论

BOM/ICD 契约现在**记录装配路径**：`insertions` 三态（free / blocked-until / blocked / skipped）+
压装、让路位姿、打印成形、旋锁、预行程、弹性卡扣、锁止预载；`plan_paths` 批量搜索把“agent 提候选、
引擎扫参数”接上；移除顺序**使用已声明路径**；爆炸图消费检查报告。分支 `feat/insert-path` 共 **25 个提交**，
**未合并到 main**（main 仍是 `8b06a23`）。

**当前最大的真实障碍不在工具，在风扇的叶片 D 孔/电机轴配合**：guard 与 mdoor 已可解，blade 与 motor
互相卡住（0.5mm），所以 motor 还到不了 `blocked-until`。

---

## 1. 背景与问题

### 1.1 原始问题

BOM/ICD 只回答“装好之后是什么样”：零件、版本、接口、距离/同轴/运动间隙。它不回答：

- 这个件**怎么装进去**、**怎么拆出来**；
- 两个件“贴着”是设计意图（压装/卡扣）还是错误；
- 爆炸图该沿哪个方向、走多远；
- 装配顺序是否成立。

用户判断：**“不能装配应该也是契约的一部分”**，把装配排除在契约之外等于“在大动脉上动手术”。
后续又明确：**判据不着急，着急的是怎么保证路径是准确的**；工艺（压装/卡扣/点胶）必须**预先声明**；
**声明数值给错只警告，不阻断**；未声明则阻断。

### 1.2 已批准的路线

1. 先探针（真实语料 universal-joint、风扇），再 spec；
2. 在分支上实现，**不急着合并**（用户控制合并）；
3. 爆炸图必须引用装配路径，不能自己猜方向；
4. agent 负责语义与选路，引擎负责连续参数搜索与验证；
5. `free` **只是必要条件**，永远不是“能装”。

### 1.3 不承诺（写进 scope 的边界）

- 应变/力/热（几何算不了）；
- 装配顺序最优（只用**已声明**路径推顺序）；
- 公差、柔性、重力、工装；
- 压装力、热装 ΔT 的具体数值。

---

## 2. 做了什么

### 2.1 契约与判据

| 项 | 内容 |
|---|---|
| 字段 | 每个 part 节点 `insertions[]`：`along`（part-local datum）、`travelMm`、`from?`、`twistDeg?`、`unseatMm?`、`snapFit?`、`pressFit?`、`openedBy?`、`note?`；根级 `printInPlace[]` |
| 三态 | `free`（装配位姿就清空）/ `blocked-until`（按声明顺序先拆别的件才清空）/ `blocked`（要改设计）/ `skipped`（不可评：无版本、位姿、缺 datum、travel 太短） |
| “清空” | 由**装配包络盒**判定，`margin 0`（几何分离，不是工艺间隙）；接触容差 `0.5mm³` |
| 距离 | `blockedAt` / `clearedAt` 是 **0.5mm 采样步**；`plan_paths` 另给 `stepMm`、`contactAt`、`clearAt`（末步二分，~0.01mm） |
| 证据 | `assembly.seal` 封印 + revision；`check_assembly` 产出 `assembly-check-report.json`；交付审计独立读取最新报告 |

### 2.2 动作词表（每个都有“未声明→阻断 / 声明→按声明判 / 超限→警告”的口径）

| 声明 | 语义 | 关键判定 | 真实案例 |
|---|---|---|---|
| `pressFit {kind, bandMm, maxVolumeMm3}` | 压装/热装座：装配位姿附近的**有意干涉** | band 内且体积 ≤ 上限 → 通过；band 外接触 → 阻断；未声明 → 阻断；超上限 → 警告；**home 干涉不得增长**（防盲孔穿底） | p5 盲孔 |
| `openedBy [{joint, part, angleDeg}]` | 让路位姿：先把关节端转开，再验路径 | **先验位姿**（位姿自身干涉 → 阻断）、再验路径；结果带 `needsPose`；交付审计 `insertion-warning`（warn） | 风扇 mdoor 转 -42° 让开 |
| `printInPlace [{a,b,gapMinMm}]` | 打印成形：一个打印件，**永不作为拆卸步骤** | 不进移除顺序；间隙用 `validate_assembly` 的最小距离验；相交/间隙不足 → 失败 | 风扇 mdoor 压住电机 |
| `twistDeg` | 旋锁：绕同一 datum 轴转，再沿轴拔 | 8 个角度采样，**转动本身也验**；锁止位姿仍干涉 → 阻断 | mdoor 旋开 |
| `unseatMm` | 预行程：先沿轴推/拉，再转/拔 | 预行程位姿也验；负值 = 先压进去 | 卡扣先压再转 |
| `snapFit {maxVolumeMm3}` | 弹性卡扣：**转动或直插途中**的瞬态干涉 | 起点/终点必须清空；峰值 ≤ 上限 → 通过；超上限 → 警告；应变不验 | guard 直拔 6.365mm³ |
| `pressFit` + `twistDeg` | **锁止位姿的预载**（静态，不是瞬态） | 锁止位姿体积 ≤ 上限 → 通过；未声明 → 阻断；超上限 → 警告 | mdoor 压紧电机 1.499mm³ |
| `plan_paths` | 批量搜索（agent 工具） | 候选可带 `twistDeg`/`unseatMm`/`snapMaxMm3`/`poses`；返回 free/blocked、`blockedAt/clearedAt`、`contactAt/clearAt`、`stepMm`、`blockers`、`snapMeasuredMm3`、`poses`、`unobserved` 原因 | 风扇 34 候选 |
| 声明路径感知的移除顺序 | 顺序对**有声明**的件用 `unseat→twist→press→sweep`，没声明的保留裸直线 | 旋开门能被顺序取出，门后的件才可能 `blocked-until`；裸直线自由的件仍是步骤 | pin/lid 合成 fixture |
| 爆炸 hint | 检查报告 → 爆炸方向/距离/位姿/套打 | `hintsFromCheck` 纯函数；`free` 与 `blocked-until` 都给；span 下限为件沿方向的自尺寸 | 0.5mm 的 cover 不会“看不见” |

### 2.3 工具面

- `cad_assembly` 新增 action `plan_paths`（只读、不写契约）；工具组 `instrument`；
- 冻结工具面从 54 → **55 op**（`docs/TOOL-SURFACE-V1.json`、`TOOL-CONTRACTS.md`、docs/llm、DESIGN 计数同步）；
- 9 个 surface / 55 op；`cad_assembly` 的 write/info 免 brief 门，其余（含 check/plan_paths）需要 kickoff brief；
- `check_assembly` 的描述与 scope 更新：twist/unseat/snap/press 已支持，`free` 是必要条件，距离是 0.5mm 采样。

### 2.4 文档与验收

| 文档 | 内容 |
|---|---|
| `docs/dev/INSERT-PATH-SPEC.md` | 施工图：字段、三态、判据、每个动作的规则、探针证据 |
| `docs/dev/AGENT-PATH-PLANNING.md` | 分工、5 步流程、候选规则、风扇 benchmark、下一步 |
| `docs/DECISION-LOG.md` | 每个动作/每次修正的决策、理由、依据 |
| `docs/llm/assembly.md`（+en） | 面向模型的简版说明 |
| `DESIGN.md` | 当前设计（§26.4 工具面 55 op） |
| `docs/dev/TODO.md` | 剩余项 |

验收（本轮全绿）：

| 脚本 | 断言数 |
|---|---|
| `accept-insert-path` | **75** |
| `accept-plan-paths` | 10 |
| `accept-retention` | 27 |
| `accept-explode` | 30 |
| `accept-check-assembly-branches` / `assembly-contract` / `write-assembly` / `manifest-errors` | 全绿 |
| `accept-tool-contracts` / `tool-groups` / `tool-scope` / `tool-output` / `skill-tools` | 全绿 |
| `accept-cad-all-surfaces` / `surface-cutover` / `surface-real` | 全绿 |
| `accept-docs-consistency` | 93/93；`docs-parity`、`token-budget` 绿 |
| curated 冒烟 | **36/36** |
| `npm run build` | 通过 |

---

## 3. 实测证据

### 3.1 风扇（13 件，只读）

| 轮次 | 候选 | free | blocked | 耗时 |
|---|---|---|---|---|
| agent 式 17 spec | 34 | **0** | 34 | 3.5s（冷） |
| guard/mdoor 全角度窗口（±15° 步进） | 92 | **0** | 184（两侧） | 15.4s |

诊断：

- **guard**：直拔 -0.5mm → 3.015mm³、峰值 **6.365mm³**、3mm 后清空；转 180° 再拉仍 3.015 →
  环形卡扣，刚体 `blocked` 正确。补 **直插 `snapFit`** 后声明 7 → **free**（cleared 3，峰值 6.365，无警告）。
- **mdoor**：锁止位姿压紧电机 **1.499mm³**；`twist -42 + snapFit 2 + pressFit{band 2, cap 2}` → **free**
  （cleared 3，fit 1.499，无警告）。
- **blade**：让开 guard 后仍被 **motor** 挡 0.5mm；**motor** 被 **blade** 挡 0.5mm → **循环**；
  指向叶片 D 孔/电机轴配合（真实干涉），不是顺序问题。
- **motor + guard/blade/mdoor 让开**：`plan_paths` **free**（cleared 30.5）——顺序假设成立。
- **batL/batR/bdoor**：触片是独立件，需成组；**sw** 需子装配。

### 3.2 端到端冒烟（子代理，全新临时项目）

| 步骤 | 实际 |
|---|---|
| brief 前 `cad_part role` | BOM gate 拒绝，给出缺失字段 + 确切 write 调用 |
| `cad_assembly write` 建 brief | rev 1 / `sha256:8120…` |
| `cad_part create` + `generate`（真 OpenSCAD，无 fallback） | base/pin/cover 三件 watertight |
| `cad_assembly datums` | v002/v004/v006，轴 +Z |
| `cad_assembly write` 契约 | rev 2，3 children |
| `cad_assembly check` | 通孔变体：pin free（-Z）、cover free；`overallStatus: check`（1 对未声明近邻 0.2mm） |
| 盲孔变体（floor z5.5） | pin **blocked-until**（step 1，removedBefore 含 cover）、cover free |
| `plan_paths` | pin + 被 cover 挡 2.5、− free 16.5、posed + `unobserved`（travel 30 未离开抬高的包络）、cover + free 0.5 |
| 直插 snap 对照 | cap 1000 → free、无警告；cap 1 → free + 警告 |
| 爆炸规划（纯函数） | pin −16.5、cover +0.5 |
| `cad_deliver audit` | `excluded`：visual-review-missing（三件）、no-claims、versions-uncited |

冒烟发现 8 点（D1–D8），处理见 §4.3。

### 3.3 性能

- 批量 `plan_paths`：18 候选 **104ms**（热）；34 候选 3.5s（冷）；92 候选 15.4s。
- 逐个声明（旧路径）9 条 **8.7s**；批量约 **84×**。
- 13 件不需要并行；43 件预计仍 <1 分钟；>100 件或密集 twist 窗口再考虑并行。

---

## 4. 没做 / 没验

### 4.1 功能缺口

1. **叶片 D 孔/电机轴**（风扇设计侧）：blade↔motor 循环；修 D 孔/轴间隙后，blade 可拆，motor 才能
   `blocked-until`。这是现在唯一的真实装配障碍。
2. **成组/子装配**：触片随 bdoor、开关先装入手柄；契约还没有 `attachedTo`/group 或 `assemblyStage`。
3. **顺序最优性**：只用已声明路径；`removedBefore` 是顺序状态（可能含 frame），不是最小见证（D4）。
4. **D5**：`snapMaxMm3: 1000` 可把实心盖“洗”成 free（实测 49.2，未超 cap，无警告）。按“cap 是人给的
   声明”口径保留；是否加“cap 远大于实测”的提示，待用户拍板。
5. **D8**：`cad_part.generate` 把显式 `views: []` 覆盖成 top+iso（“没人看过的形状”策略）；是否尊重显式空数组，待拍板。

### 4.2 没验

- **浏览器**：three 场景、爆炸播放条、服务位姿/旋锁动画（hint 映射已纯函数化并测，DOM 层未跑）；
- **交付证据**：视觉复核、claims；`cad_deliver audit` 仍是 `excluded`；
- **打印性/强度**：未算；
- **压装力/热装 ΔT**：未算；
- **43 件 benchmark**：未跑；
- **GUI 安装/升级**：本地插件未安装到 GUI 验证；
- **合并**：用户控制，未合 main。

### 4.3 冒烟 8 点的最终归类

| # | 判定 | 处理 |
|---|---|---|
| D1 通孔 vs 盲孔 spec 矛盾 | 测试 spec 错 | 盲孔变体覆盖；不改码 |
| D2 `blockedAt` 0.5mm 采样 | 真问题（精度语义） | **已修**：`stepMm` + `contactAt/clearAt` |
| D3 posed `unobserved` 无原因 | 不是 bug（travel 未离开包络） | **已修**：`unobserved` 带 reason |
| D4 `removedBefore` 含 base | 旧行为，判定对，见证偏弱 | 记录；可选修 |
| D5 snap cap 洗白实心件 | 政策口径 | 待用户决定 |
| D6 hint 只覆盖 free / 0.5mm 不可见 | 真问题 | **已修**：`hintsFromCheck`，free+blocked-until，span 下限 |
| D7 `overallStatus: check` 而非 pass | 设计如此（未声明近邻） | 文档说明 |
| D8 `views: []` 被覆盖 | 有意策略 | 待用户决定 |

---

## 5. 还要做（按顺序，带出口）

1. **修风扇叶片 D 孔/电机轴**（设计侧）
   - 出口：`check` 里 blade **free**；motor 变 **blocked-until**（order 含 blade/mdoor），
     `plan_paths` 的 motor + 无 pose 也能 free；blade/motor 不再循环。
2. **成组 / 子装配**
   - 契约字段（`attachedTo` 或 group / `assemblyStage`），触片随 bdoor、开关先装入手柄；
   - 出口：风扇 batL/batR/bdoor/sw 的 blocker 不再指向“贴着的独立件”；新增验收 fixture。
3. **顺序见证最小化（D4，可选）**
   - `removedBefore` 只列真正 blocker；或把 frame 声明 `ground`；
   - 出口：pin/lid 的 `removedBefore` 只含 lid；既有验收仍绿。
4. **D5 / D8 口径**（用户决定）
   - D5：cap 远大于实测时给 info/warn；
   - D8：显式 `views: []` 尊重为空（或只对未传默认）。
5. **43 件 benchmark**
   - 用 43 件项目跑 `plan_paths` + `check`，记录耗时与 free 比例；
   - 出口：<1 分钟计算；>100 件再谈并行。
6. **浏览器端到端**
   - 打开 GUI，用带 `insertions` 的契约看爆炸播放：轴向、距离、服务位姿、旋锁、套打保持；
   - 出口：截图/录屏；与 `hintsFromCheck` 的期望一致。
7. **交付证据**
   - 视觉复核、claims、printability；让 `cad_deliver audit` 从 `excluded` 变 `not-excluded`；
   - 出口：风扇/新项目的审计通过。
8. **压装力/热装 ΔT**（明确未做）
   - 若需要，按材料/过盈量另立模型；不要混进几何 `free`。
9. **合并 main**（用户控制）
   - 前置：上述 1/2 至少完成，全套验收绿，浏览器走查完成。

---

## 6. 分支 / 提交 / 文件索引

### 6.1 分支

- `feat/insert-path` tip：`9e587a3`；main：`8b06a23`；共 **25 个提交**（含另一个会话的 `30c2267` 交付门）。
- 工作区：仅用户自己的 3 个未跟踪文件（`.tmp-sec2.png`、`docs/dev/FLUID-ROADMAP-2026-12-08.md`、
  `docs/dev/XLB-PLUGIN-ASSESSMENT.md`），未被触碰。

### 6.2 关键提交（新→旧）

| 提交 | 内容 |
|---|---|
| `9e587a3` | 路径距离 `stepMm/contactAt/clearAt`；`unobserved` 原因；爆炸 hint 覆盖 blocked-until |
| `4db41d0` | 冻结工具面补 `plan_paths`（55 op） |
| `93155d1` | 移除顺序认识已声明路径 |
| `82a6ada` | `plan_paths` pose 候选 + 批量直插 snap |
| `8558cbf` | `pressFit` 覆盖旋锁锁止位姿 |
| `c30bd2f` | `snapFit` 支持直插 |
| `213dc4b` | agent 规划流程 + 风扇 benchmark |
| `31f6c52` | `cad_assembly plan_paths` 工具 |
| `692240d` | `plan_paths` 批量算子 |
| `71139bd` | `snapFit` 弹性卡扣（转动） |
| `55c903f` | `unseatMm` 预行程 |
| `598789c` | `twistDeg` 旋锁 |
| `d06d09b` | 爆炸图消费检查报告 |
| `02563fe` | `printInPlace` |
| `7786a56` | `needsPose` + 压装警告进交付审计 |
| `c50e428` | `openedBy` 让路位姿 |
| `4d33145` | `pressFit` 压装座 |
| `4645346` | 包络盒判定 + 粗筛 |
| `388814e`/`3d0f81e`/`65a58fd` | 结构校验、承诺文本、v1 |
| `1e1c1b8`/`06e794f` | 决策记录、施工图 |

### 6.3 文件

| 文件 | 作用 |
|---|---|
| `dsh-cad-harness/src/host/insertions.ts` | 插入路径检查、三态、twist/unseat/snap/press、顺序、scope |
| `dsh-cad-harness/src/host/plan-paths.ts` | 批量候选、pose 解析、`PlanPathSpec` |
| `dsh-cad-harness/src/host/print-in-place.ts` | 打印成形检查 |
| `dsh-cad-harness/src/host/assembly-check.ts` | 报告集成（insertions/printInPlace/summary） |
| `dsh-cad-harness/src/host/tools.ts` | `check_assembly`、`plan_paths`、输出 schema |
| `dsh-cad-harness/python/cad_worker/worker.py` | `op_retention`：扫掠、band、snap、candidates、声明顺序、contactAt/clearAt |
| `dsh-cad-harness/schemas/assembly-manifest.schema.json` | 契约字段与描述 |
| `dsh-cad-harness/src/client/explode.ts` / `playback.ts` | 爆炸规划、`hintsFromCheck`、播放 |
| `dsh-cad-harness/src/host/delivery-audit.ts` | 交付审计（insertion-warning） |
| `dsh-cad-harness/src/host/tool-groups.ts`、`docs/TOOL-SURFACE-V1.json`、`docs/TOOL-CONTRACTS.md` | 工具面（55 op） |
| `dsh-cad-harness/skills/cad-assembly/SKILL.md` | 技能（token 预算 10,097/10,110） |

---

## 7. 复现命令

```bash
cd dsh-cad-harness
# 核心
node --experimental-strip-types scripts/accept-insert-path.mjs      # 75
node --experimental-strip-types scripts/accept-plan-paths.mjs       # 10
node --experimental-strip-types scripts/accept-retention.mjs        # 27
node --experimental-strip-types scripts/accept-explode.mjs          # 30
node --experimental-strip-types scripts/accept-check-assembly-branches.mjs
# 工具面/文档
node --experimental-strip-types scripts/accept-tool-contracts.mjs
node --experimental-strip-types scripts/accept-tool-groups.mjs
node --experimental-strip-types scripts/accept-cad-all-surfaces.mjs
node --experimental-strip-types scripts/accept-docs-consistency.mjs
node --experimental-strip-types scripts/accept-token-budget.mjs
# 构建
npm run build
```

风扇只读探针（示例，路径按本机）：

```bash
# 在 /home/songsenand/Projects/手持小风扇 上直接跑 planPaths / checkManifestInsertions
# 注意：只读；不要改 sealed 的 assembly.json
```

端到端小项目：见本报告 §3.2 与 `scripts/accept-brief-gate.mjs`、`accept-insert-path.mjs` 的
临时项目构造方式（brief → `cad_part generate` → `cad_assembly datums` → `write` → `check` → `plan_paths`）。

---

## 8. 风险与坑

- **`free` 只是必要条件**：不要在任何报告/交付里写成“能装”。
- **声明是人的判断**：`pressFit`/`snapFit` 的 band/体积是人给的；超上限只警告；应变/力不验。
- **冻结工具面**：新增 op 必须同时更新 `docs/TOOL-SURFACE-V1.json`、`TOOL-CONTRACTS.md`、
  `docs/llm` 计数、`DESIGN.md`、`cad-toolbox` skill；否则 `accept-cad-all-surfaces`/`accept-docs-consistency` 红。
- **skill token 预算**：`cad-assembly` 10,097/10,110；再改技能需先删。
- **brief gate**：`cad_assembly` 除 write/info 外需要完整 kickoff brief；没有 brief 的旧项目（如风扇）
  走 surface check 会被 gate 拒绝——这是设计，不是 bug。
- **sealed manifest**：手工改 `assembly.json` 会使封印失效；用 `cad_assembly write`。
- **外部项目只读**：风扇是用户资产；修改只在其副本或用户明确同意下进行。
- **子代理/沙箱**：每个 bash 调用可能私有 `/tmp`；跨调用文件要放工作区或同一进程。
- **并发会话**：`30c2267`（交付门）是另一个会话在本分支上的提交；后续改动注意 `git status`/rebase。

---

## 9. 交接清单（下一位先看什么）

1. 本报告 §5 的 1（叶片 D 孔/轴）——这是风扇能否走通 `blocked-until` 的关键；
2. `docs/dev/AGENT-PATH-PLANNING.md` 的分工/流程；
3. `docs/dev/INSERT-PATH-SPEC.md` 的判据与 scope；
4. `docs/DECISION-LOG.md` 最近 8 条（2026-12-10 ~ 12-11）；
5. 复现 §7 的命令，先确认 75/10/27/30 全绿再改。

## 10. 2026-12-11 后续：装配路径改为必选

本报告 §4.1 的“未强制”已被推翻。当前口径见 `docs/DECISION-LOG.md` 2026-12-11 与
`INSERT-PATH-SPEC.md` §12：

- 每个 part 必须有且只能有一条 `insertions` 或 `insertionWaived`；`insertions: []` 和“一件多条”
  都是结构错误；缺路径 `fail`，交付审计 `insertion-missing`；整单 `legacy` 逃生口已删除；
- 无 datum 的版本用 world `axis`（`twistDeg` 时加 `point`）；豁免闭集为 `no-geometry` /
  `printed-in-place` / `subassembly` / `no-solid`，必须 `by:"user"`；
- 单零件装配短路为 `free`（`clearedAt: 0`）；`transform.pose` 烘焙后扫掠；
- `plan_paths` 新增 `part:"*"`，只对没有路径/豁免的件批量出候选；
- 2026-12-13：`attachedTo` 成组——成员先装到 host、随 host 进出，覆盖计 `grouped`；检查用
  `merge_solids` 合并成世界刚体，`plan_paths` 只对 host 出候选（`accept-insert-path` /
  `accept-plan-paths` 有新断言）；
- `accept-insert-path` 新增覆盖/豁免/world-axis/单件/pose 断言；`accept-plan-paths` 新增 `*` 展开。

**迁移代价**：28 份语料、508 个 part、0 条声明；其中 104 个无法声明 `along`（16 无 version、68 无
`datums.json`、20 无 axis/cylinder）。有 brief 的旧合同会在补路径前变红；临时保留旧行为要显式写
契约里只写选中那一条；测试 fixture 用真实路径或逐件豁免，不再有整单后门。
