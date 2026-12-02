# 外观线：已实现与缺口报告（2026-12-02）

> **范围**：只关于**外观子线**。项目主目标仍是机械设计 CAD harness；本报告不改变项目定位，也不包含长期项 L15。
> **前身**：[`APPEARANCE-PLAN.md`](APPEARANCE-PLAN.md)（v1 设计与规则）、[`APPEARANCE-FRONTLOAD-PLAN.md`](APPEARANCE-FRONTLOAD-PLAN.md)（v2 前置化方案与 Q1–Q7）。
> **决策**：[`DECISION-LOG.md`](DECISION-LOG.md) 2026-10-30/31、2026-12-01（两条）、2026-12-02（Q6）。
> **证据等级**沿用 `AUDIT-2026-10-23.md` §0：`[实测]` / `[静态]` / `[推断]` / `[未测]`。

---

## 0. 一句话结论

**判定能力够了，默认前置没达到。**
现在的外观是“可选的只读检查 + 一句建模提醒”：愿意用就能完成“声明 → 建模 → 检查 → 带基线复验”；但**没有触发、没有模板、group 可选**，所以默认工作流不会前置。下一步只补“触发与默认值”，**不加 warning/block**（2026-12-01 已拍板）。

> **施工状态（2026-12-02 晚）**：G2（预算骨架）与 G8（缺 group 的 printed 件给 info）已落，`check_appearance` 默认读 manifest 旁的 `budget.json`。复核新增的 G12–G18 **全部收口**：G12/G13（假通过）与 G15/G16（尺寸语义、逐轴可选）已修，G14 随之消解，G17（外购件不进包络）与 G18（limits 未被判定消费）也补上了。`brief.limits` 定型为**外廓尺寸**（`maxX/maxY/maxZ`，mm，逐轴可选），不再换算成位置盒子。

---

## 1. 已实现

### 1.1 判定面（`check_appearance`）

| 项 | 现状 | 位置 |
|---|---|---|
| 作用域 | **成套**（assembly manifest）；单件直接拒答（`a single part has no appearance to judge`） | `src/host/tools.ts` |
| 可见性 | 默认 12 视角射线，阈值 0.25；低于阈值只计数，=0 排除但报数 | `python/cad_worker/worker.py` |
| 锐边 | 可见凸锐边**长度**（不是条数：圆角让条数上升、长度下降） | 同上 |
| 收口 | 细长构件端部的 90° 平端面 | 同上 |
| 剪影 | 宽度剖面、腰、max/base、对称描述子；**只进注意力层** | 同上 |
| 对称 | 扫 15° 方位，报失配面积最大的视角；需 `budget.json` 的 `"symmetry"` 声明 | 同上 |
| 近共面 | 跨零件、法向相对、1–20 mm、投影重叠 >50% | 同上 |
| 包络预算 | `assembly/budget.json` 的 `groups[]` + `envelope`；超界三态 `unjustified / pending / accepted`，`acceptedBy` 必须人填 | `src/host/tools.ts` |
| 归属对账 | `groups[].exposure`（`exterior` / `mixed` / `internal`，省略 = mixed）vs 测得可见比例；冲突只报告 | `src/host/appearance-exposure.ts` |
| 修复度量 | `baselineRunId` → 总/逐件 delta、`improved/regressed/added/removed`、±0.5 mm 死区；render 露最差簇坐标 | `src/host/appearance-delta.ts` |

**判决语义**：只有声明过的数能判——包络超界、或显式 `maxVisibleSharpMm`；否则 `verdict: "check"`（缺阈值 ≠ 通过）。

### 1.2 交付与流程行为（已拍板）

- `brief.verify` 写 `appearance` **不产生任何 finding**（不 warn、不 info、不 block）——2026-12-01 决定。
- 显式声明的 `appearance` **claim** 仍按 claim 机制要证据（`claim-without-evidence` 会 block）；这是 claim 规则，不是外观门禁。
- 每版本 top+iso 的 `review_visual` 是**独立门**（缺复核会 blocked），但它是模型自审，不是规则判定。
- 生成侧：modeling skill 只有一句（可见外露棱按需倒角/圆角；`datum` 声明的配合/基准/热床面不动）；**无 `style.scad`、无内核默认值**（Q5 决定）。

### 1.3 提交与证据

| 提交 | 内容 |
|---|---|
| `2da4b29`（2026-11-02） | v1：成套判定 + 包络预算 + 对称/近共面 |
| `7c77cb9` | 面级归属 + `exposure` 对账（只报告）+ verify 告警（已回退） |
| `9b4f71d` | 回退告警：外观不 warn、不 block；skill 收敛到两句 |
| `b13497b` | Q6 Phase 0：`baselineRunId` → delta + 最差坐标；`topVisible` 只列可见簇 |

**实测证据**：

- 三台天平可见锐边 7160 / 4882 / 8764 mm，隐藏 29–39% `[实测]`。
- P1 凳两跑：方腿 v002 → 圆腿 v003，**9360 → 7640 mm（−1720）**，`improved=["leg4"]`（1720 → 0），无 regressed `[实测]`。
- 只改注释 → delta 0（单测）`[实测]`。
- `accept-appearance-delta` 20 项、`accept-appearance-exposure` 24 项，均在 `npm run accept` 链上 `[实测]`。

### 1.4 采用率（这是关键事实）

| 指标 | 数值 |
|---|---|
| `examples/*/assembly/assembly.json` | **25** |
| `examples/*/assembly/budget.json` | **5**（4 个 eval 夹具 + roberval） |
| 声明 `groups[].exposure` 的语料 | **0** |
| 声明 `maxVisibleSharpMm` 的语料 | **0** |
| 真实 `appearance` run | 2（球阀 r013、后拨 r038），均为 `check` |

结论：**几乎没有项目在“按外观规则判”**；绝大多数只拿读数。

---

## 2. 决策状态（Q1–Q7）

| Q | 问题 | 状态 |
|---|---|---|
| Q1 | 归属声明到哪一级 | 已落：功能区 `budget.json` 的 `groups[].exposure` |
| Q2 | 未声明默认 | 已落：`mixed`（两者都判，不豁免） |
| Q3 | 冲突阈值 | 已落：`exterior` <0.25、`internal` >0.50（沿用可见性四档，未标定） |
| Q4 | `internal` 是否从判决剔除 | **待拍板**；当前只报告，不剔除 |
| Q5 | 生成侧默认值 | **已拍板：仅 skill**（不做 `style.scad`/内核默认值） |
| Q6 | 修复路径 | **Phase 0 已落**（delta）；Phase 1（style 注入）暂缓 |
| Q7 | 是否 warn/block | **已拍板：都不做**（纯只读，按需跑） |

---

## 3. 缺口

> 优先级口径：**P0 = 挡住“默认前置”**；P1 = 影响读数/契约可信度；P2 = 待真实数据。

| # | 缺口 | 现状与证据 | 对前置的影响 | 建议 | 验收（可证伪） |
|---|---|---|---|---|---|
| **G1** | **立项不问外观** | preset kickoff 只问 buy/make、processes、working（assembly/motion/strength）；`appearance` 不在问题里 | **挡住**（没有声明起点） | preset 加一问：“哪些功能区是用户可见的？”（**skill/preset 文本，需用户确认**） | 新会话 kickoff 出现该问题；回答后 `budget.json` 出现对应 `exposure` |
| **G2** | **无预算模板** ✅ | **已施工（2026-12-02）**：`write_assembly` 首次写入时在 manifest 旁建 `budget.json`——`groups` 取自 manifest 的 `group`、`exposure: mixed`、`envelope` **从 `brief.limits` 派生**（前提→判据；拿实测 bbox 回填才是同义反复）、`overruns: []`；`wx` 打开，幂等、不覆盖手写。`check_appearance` 默认读这个文件，不再要求传 `budgetPath`（否则骨架是死的） | 已解除 | — | `accept-appearance-budget-bootstrap.mjs` 28 项全过：生成 / 二次调用字节不变 / 手写不被覆盖 / 组一致 / exposure=mixed / 派生 envelope / 省略 `budgetPath` 仍读到 |
| **G3** | **生成侧只有一句 skill** | modeling skill 一句；v1 基线 24 个 `model.scad` 圆角 **0 处** | 挡住“生成时落实” | **不改**（Q5 决定）；除非 Phase 0 数据显示“改”仍是瓶颈 | — |
| **G4** | **单件不可判** | `<2` 件直接拒答 | 边界（单件产品无外观检查） | 先不做；若做，需新决策（单件无参照系，只报可见锐边/比例描述子） | 若做：单件 manifest 返回 `visibleSharpMm` + “无参照系”note，不判美丑 |
| **G5** | **可见性按锐边长度加权** | `visibleShare = 可见锐边长度 / 总长度`，不是表面积 | 读数偏差（大平面可能偏低） | 面积加权（栅格化）；需新算法与成本评估 | “边隐藏但面可见”夹具：面积加权读数高于长度加权，且不误判 |
| **G6** | **阈值未标定** | 0.25 / 0.50 / 1.5 mm / 10 mm 都是声明值 | 判决可信度 | 5–10 对真实“丑/修好”样本；报余量 | 阈值表 + 每对样本可分性；不能只说“方向对” |
| **G7** | **预算未封版** ◑ | **部分收口（2026-12-02）**：`check_appearance` 把判据随 run 存档——`budget-snapshot.json` = `{path, sha256, modifiedAt, content}`，verdict 在**没有 git 的工作区**也能复现；summary 与 `[budget]` 行带 hash 前缀。**仍缺**：预算文件自身的变更史（谁/何时/为什么改），那要独立 seal（B） | 从“不可复现”降为“可复现、不可追责” | 需要追责时再做 B | 同一 revision 下改预算：两次 run 的 hash 不同；run 里能读出旧内容与旧 `acceptedBy` |
| **G8** | **group 可选** ✅ | **已施工（2026-12-02）**：`write_assembly` 对缺 `group` 的 **printed** 件返回一行 `info`（不是 finding、不进 `delivery_audit`、不改 verdict）；purchased / reference 件不提醒（“不能给买来的螺钉分组”） | 已解除 | — | 同一脚本：缺 group 的 printed 件有 info、无 warning；purchased 件不出现 |
| **G9** | **内部组豁免未定（Q4）** ✅ | **已定（2026-12-02）**：`exposure` 是归属声明，**永不豁免**。理由：p1 夹具里腿组占可见锐边 67%，一个可自写的豁免能一句话抹掉三分之二判据；且真正的内部件可见锐边≈0，豁免的收益只有几个百分点，却要把未标定的 0.25/0.50 固化进“不判”。语义已写进工具文本、预算骨架 note、exposure 报告 note 与渲染行 | 已解除（不再有“声明了却无效”的误导） | 若将来要给真豁免，按 Q4 三态重开（需 `exposureBy`、灰区不豁免、同时报原始/剔除后两个数） | 渲染与 note 明确“不豁免”；`exposure` 报告 note 含该句；`accept-appearance-exposure` 24 项仍绿 |
| **G10** | **修复未自动化（Q6 Phase 1）** | delta 只度量；改还是改代码 | 不影响前置 | 暂缓；等真实数据 | 外观触发的重生成次数 / 修复轮数下降 |
| **G11** | **无真实使用证据** | 没有“agent 会不会主动用”的统计 | 效果未知 | 在真实项目中统计：appearance 运行次数、delta、修复轮数 | ≥3 个真实任务的统计表 |
| **G12** | **新增 group 后预算失覆盖，且报“全在包络内”** | `budget.groups` 只在首次生成；之后新增 group 的零件**既不进任何组、也不进 `unassigned`**（后者只收没有 group 的零件，`tools.ts:10424`），`verdict` 仍是 `not-excluded` + “所有组都在声明包络内”（`tools.ts:10481`） | **假通过**：新组一点没量，报告说全在界内 | 预算与 manifest 对账：manifest 有、budget 没有的 group 记 `unbudgeted`，其成员计为“未测”，verdict 保持 `check` | 加一个组后跑 `check_appearance`：`unbudgeted` 列出该组、verdict 不是 `not-excluded` |
| **G13** | **空预算 = 假通过** | 零件都没有 group 且 `limits.source:"none"` 时，骨架是 `{groups: [], overruns: []}`；`check_appearance` 仍把 verdict 设成 `not-excluded` + “所有组都在声明包络内” | **假通过**：什么都没比 | 没有任何组被比较、也没有整机包络时，verdict 保持 `check`，note 写“没有可判的包络” | 空预算项目的 verdict 是 `check`，note 说明未比较 |
| **G14** | **limits 改了，派生 envelope 不跟随** | 骨架只在文件缺失时创建（幂等/不覆盖是有意的），所以改 `brief.limits` 后 `budget.envelope` 仍是旧值，且分不出它是派生还是手写 | 静默用旧判据：改了尺寸前提，检查还按老盒子判 | 派生预算写入时打标记（`derivedFrom: "brief.limits"`）；`write_assembly` 见到标记且 limits 变就重算 envelope（手写的不动）；不一致时 `check_appearance` 报 `budget-stale`（info） | 改 limits 后再写一次：envelope 跟随；手写预算不被改；不一致时有 `budget-stale` |
| **G15** | **limits 是绝对坐标，用户只知道尺寸** | `brief.limits` 是装配坐标下的 `[lo,hi]`，但用户说的是“能放进 600mm 抽屉”；装配原点由模型自选，`conventions.md` 只规定 mm、z-up，没规定原点 | 前提可能写错（整体偏移），错了=整机重做，且要到成套才量得出来 | 二选一：① `limits` 改存尺寸 `{maxX,maxY,maxZ}`（用户能答），由工具按选定原点换算成 envelope；② 保留坐标但强制同时声明原点/朝向 | 只给尺寸、不给坐标的用户输入也能得到正确 envelope |
| **G18** | **limits 还没被判定消费** ✅ | **已修（2026-12-02）**：worker 返回整场景 bbox，`check_appearance` 用「实测外廓（hi−lo） vs maxX/maxY/maxZ」判定，超界走同一套三态（group `整机`、axis、`above`，`acceptedBy` 必填）。**界内不会把 `check` 变成通过**——只有盒子被量过 | 已解除 | — | 真机：maxZ 300 → `excluded`；maxZ 500 → `not-excluded`（有预算）／`check`（无预算）；超界带 `acceptedBy` → `not-excluded` |
| **G17** | **包络的“实际值”漏掉外购/参考件** ✅ | **已修（2026-12-02）**：worker 增加 `sceneBBoxMm`（整场景，含 purchased/reference），整机包络与尺寸判定都用它；组级 actual 仍是 judged 成员的并集（`measured:false` 时会说明 purchased/reference 不被量） | 已解除 | — | 真机：在 x=1000 处放一个 `source:"stock"` 的外购件 → 整机“包络超 1 项（未批准）”且“外廓超 1 项”，`reference:1` |
| **G16** | **limits 强制三轴，单轴约束只能编数** | `briefLimitProblems` 要求 x/y/z 齐全否则拒；但用户常常只知道“高度 ≤ 400” | 用户被逼填假数（如 ±10000），派生 envelope 随之失效（永远不超界） | 允许逐轴可选，缺轴 = 该轴不判（`budget.box` 已用 ±Infinity 表示未声明轴） | 只声明 z 的 limits 能写入；envelope 只判 z；x/y 不产生 overrun |

---

**复核修复状态（2026-12-02 晚）：** G12/G13 已修——判决收敛到纯函数 `budgetVerdict`：没比较过、或 manifest 的组不在预算里，verdict 一律 `check` 并说明原因（7 项单测在 `accept-appearance-budget-bootstrap.mjs`）。修 G13 时又抓到一个**只有骨架项目会触发**的崩溃：未声明的 envelope 轴过去用 `±Infinity` 表示，而 `Infinity` 不是无损 JSON，工具输出契约会拒绝整个返回值——骨架的组本来就没有 envelope，所以任何拿到骨架的项目跑 `check_appearance` 都会失败。现在未声明的轴是 `null`、组的 verdict 是 `undeclared`，输出校验通过。

**尺寸判定与 G17 也是真机**（同一夹具）：`maxZ 300` → `excluded`；`maxZ 500` → `not-excluded`（有预算）／`check`（无预算，界内不是通过）；超界那条在 `budget.json` 写了 `{group:"整机",axis:"z",direction:"above",status:"accepted",acceptedBy:"user"}` → `not-excluded`；在 x=1000 放一个外购件 → 整机包络与外廓**同时**报超。

**这四条走的是真机冒烟**（`smoke-check-appearance.mjs` + p1 夹具，需 pinned runtime）：基线 `not-excluded`／“包络合规”；加一个不在预算里的组 → `check`／“1 组未在预算内”；清掉组与包络 → `check`／“无可判包络”；用骨架形状（有组、无 envelope）→ `check`／“无可判包络”，且不再报错。G15/G16 已修——`limits` 改为 `maxX/maxY/maxZ` 外廓尺寸、逐轴可选、`source:"none"` 必须带 `note`。G14 随 G15 消解——不再从 limits 派生 `envelope`（位置盒子由人声明），前提与判据之间也就没有“过期副本”可漂移。

## 4. 下一步施工单（给新对话）

### P0（只动工具，不碰 skill，不加 warn/block）

1. **G2 预算骨架**：
   - 入口：`write_assembly`（`src/host/tools.ts`）在写入 manifest 后，若 `assembly/budget.json` 不存在则创建；
   - 内容：`{ schemaVersion: 1, product, groups: [{id, exposure: "mixed"}], overruns: [], note }`；
   - **`envelope` 不自动填**（要人声明意图）；不覆盖已有文件；二次调用结果不变；
   - 不改变任何判决。
2. **G8 group 覆盖提示**：
   - 同一入口，对缺 `group` 的 **printed** 件给一行 `info`（不是 finding，不进 `delivery_audit`）；
   - 明确写“小件可以没有组”，不制造噪音。

**验收**：新增 `accept-appearance-budget-bootstrap.mjs`（纯 Node，不需 Python），覆盖“生成 / 幂等 / 不覆盖 / exposure=mixed / envelope 空 / 缺 group info”六项；`typecheck` + `accept-tool-output` + `accept-docs-consistency` + 现有外观两项全绿。

### P1（需要用户确认后再动）

3. **G1 立项一问**：preset kickoff 增加“哪些功能区是用户可见的？”——**这是 skill/preset 文本，按 2026-12-01 约定，写入前必须先给用户确认文案**。

### P2（等真实数据）

4. G5 面积加权可见性；G6 阈值标定；G7 预算封版；G9（Q4）；G10（Q6 Phase 1）；G11 使用统计。

### 明确不做（不要在新对话里“顺手”做）

- 不加 appearance 的 warning / block（Q7）；
- 不做 `style.scad` / 内核默认值（Q5）；
- 不做 SaaS / 账号 / 权限 / 画布 / 评论 UI（场地原则 + L15 边界）；
- 不新增 delegate agent（subagent 归 DSH）；
- 不改机械主线（装配/运动/强度/工艺）。

---

## 5. 验收命令

```bash
cd dsh-cad-harness
npm run typecheck
node scripts/accept-appearance-delta.mjs
node scripts/accept-appearance-exposure.mjs
node scripts/accept-tool-contracts.mjs
node scripts/accept-tool-output.mjs
npm run accept:delivery-gate
npm run accept:docs-consistency
# 真实语料（需 pinned runtime）
node scripts/smoke-check-appearance.mjs <corpus> assembly/assembly.json /tmp/report.json assembly/budget.json
```

**前置的判据（新对话结束时用）**：对一个**没有** `budget.json` 的既有 manifest 调 `write_assembly`，得到骨架；对骨架声明 `exposure` 后，`check_appearance` 报告“声明 N 组”，且未声明 `maxVisibleSharpMm` 时 `verdict` 仍为 `check`；全程无新增 warning/block。

---

## 6. 文件索引

| 文件 | 作用 |
|---|---|
| `src/host/tools.ts` | `check_appearance` 的注册、参数、判决、render |
| `src/host/appearance-exposure.ts` | 声明 vs 测量对账（纯函数） |
| `src/host/appearance-delta.ts` | 修复基线 delta（纯函数） |
| `python/cad_worker/worker.py` | 锐边/可见性/收口/剪影/对称/近共面 |
| `scripts/accept-appearance-exposure.mjs` | 对账单测（24 项） |
| `scripts/accept-appearance-delta.mjs` | delta 单测（20 项） |
| `examples/appearance-eval/` | P1–P4 夹具（各有 budget） |
| `docs/APPEARANCE-FRONTLOAD-PLAN.md` | Q1–Q7 与批次 |
| `docs/DECISION-LOG.md` | 决策历史（append-only） |

---

## 7. 开工须知（给下一次对话）

1. **先读**：本报告 → `APPEARANCE-FRONTLOAD-PLAN.md` → `HARNESS.md` §6.1 / §11.17 / §11.19。
2. **场地原则**：不做产品、不做 SaaS、不追竞品功能表；新增能力的判据是“场地是否更可用”；缺口是否补由真实任务与 ROI 裁决。
3. **外观的边界**：只读、按需、不 warn/block；判定在成套、修复在零件；生成侧只有 skill（Q5）。
4. **写入前确认**：任何 skill/preset 文本改动，先给用户看文案，确认后再写。
5. **提交纪律**：`git commit -s`；信息带 `Why / Verified / Risk / Decision`；文档改动跑 `accept-docs-consistency`。
6. **不要碰**：机械主线（装配/运动/强度/工艺/交付门）；长期项 L15（独立、不排期）。

---

## 8. 首次真实使用：万向节（2026-12-02）

来源：`examples/universal-joint/`（会话「万向节3D打印设计」）。26 个 run：装配检查 6、装配间隙 2、运动 5、打印性 9、刚体物理 3、**外观 1**。

**外观那一次（r015）**：`verdict: check`，可见锐边 **862.7 mm**、密度 92.04 mm/1000mm²，没有 `budget.json`、没有 `maxVisibleSharpMm`、没有 baseline。也就是说——真实任务里外观仍然是“跑一次读数”，不是判据。真实 run 计数从 2 变 3，结论与 §1.4 一致。

**`brief.limits` 真的被写进去了**：契约里是 `{maxX:100, maxY:100, maxZ:100, by:"user", note:"总体外廓 ≤100×100×100 mm"}`。这是 G1 想要的“立项时问出来”，而且是在**没有闸门强制**的情况下做到的——说明 skill/preset 那一句起了作用。

**但形状缺 `source`**。当时的运行构建是旧的（见下），所以没有校验；用当前代码读这个项目会直接拒（`/root/brief/limits/source`）。据此把 `source` 改为**可选**（只有 `none` 是承重的），并给 skill 补了完整示例 `{maxX:100, maxY:100, maxZ:100, by:"user"}`。改完该示例校验通过（0 issues）。

**这次跑的不是新代码**：`lib/index.js` 构建于 13:58，会话在 19:00 之后；项目里没有 `budget.json`（骨架没跑），构建产物里也没有 `sizeLimit` / `sceneBBoxMm`。所以 **闸门、预算骨架、尺寸判定这次都没有被真实会话检验**——要重新构建 + 重启宿主后才算数。

**顺带修掉两个真实会话撞到的 bug**：
1. `write_assembly` 返回值撞自己的输出 schema（`value.diff must be a lossless JSON object`，写入却成功）：新增字段时 diff 里出现 `before: undefined`，JSON 序列化把它丢掉。现在 diff 会剪掉 undefined，回归在 `accept-assembly-contract`。
2. `deliver_plan` 只读 legacy 的 `params.runId`，而检查器早已改用 `evidence.runId`：按文档写的清单会被判 `unobserved`。现在统一走 `citedRunId`，回归在 `accept-delivery-audit`。
