# 外观前置化：判定后置的代价、面级归属与施工批次（2026-12-01）

> **状态**：v2 方案。**P0 已按本文施工（2026-12-01）**；P1/P2 待签收。
> **前身**：[`APPEARANCE-PLAN.md`](APPEARANCE-PLAN.md)（v1，2026-10-30～11-02，已施工但整体后置，11-02 暂停）。
> **当前有效设计**：[`DESIGN.md` §34](../DESIGN.md)。**决策**：[`DECISION-LOG.md`](DECISION-LOG.md) 2026-12-01 两条。
> **证据等级**沿用 `AUDIT-2026-10-23.md` §0：`[实测]` / `[静态]` / `[推断]` / `[未测]`。

---

## 0. 为什么停（用户 2026-12-01 口述，两条）

1. **这套工具是后置的。** 判定在成套、修复在零件；外观一不过，就容易变成全量返工。
2. **外观件与内部结构件要求不同，但怎么区分没想清楚。**

第一条的原话在 v1 计划里就有伏笔（[`APPEARANCE-PLAN.md:21`](APPEARANCE-PLAN.md#L21)）：

> 否则等到成套才加圆角，就要重生成全部零件——**最贵的一条路**。

而 v1 的施工顺序把检测器（第 1–2 步）排在默认值层（第 3 步）之前，**便宜的杠杆最后才做**。
所以停摆不是跑偏，是计划自己把风险排在了后面。

---

## 1. 已有什么（不重复 v1 细节）

| 层 | 现状 | 位置 |
|---|---|---|
| 判定 | `check_appearance`：成套作用域、可见性采样、五条规则、包络预算、超预算三态 | `src/host/tools.ts`、`python/cad_worker/worker.py`、DESIGN §34 |
| 证据 | 3 台天平 + P1–P4 夹具；锐边 / 收口 / 剪影 / 对称 / 近共面各有校准对 | `experiments/20261030_appearance_probe.md`、`20261101_appearance_eval.md` |
| 记录 | run kind `appearance`；`delivery_audit` 认 appearance claim | `src/shared/types.ts`、`src/host/delivery-audit.ts` |
| 声明 | `role`（能不能改）、`group`（功能区）、`datums`（功能面）、`budget.json`（包络/对称/超预算） | manifest schema、budget.json |
| **缺** | **生成侧默认值、修复路径、归属判定、交付门** | 本文 P0/P1 |

---

## 2. 核心判断（本文的主结构）

**J1 归属按"面"判，不按零件二分。**
一个零件常常同时有外观面（外壳外表面）和结构面（内部加强筋）。按零件打标签，必然把大多数件分错。

**J2 声明意图，测量事实。**
人能给的只有意图（哪些功能区是用户可见的），机器能测的是事实（可见性、功能面、承力）。
两者不一致必须上报——**声明是假设，测量是检查**。

**J3 分类随装配版本重算，不贴在零件上。**
加一块盖板，支架就从外部变内部。标签一旦贴死，会静默过期；这与"排除是声明，不是遗忘"同一条纪律。

**J4 判定在成套、修复在零件、约束在生成前（当前生成侧只有 skill 指导）。**
按返工成本从前到后：`brief` 声明 → 生成默认值 → 成套判定 → 交付门。判定仍然只在成套，不动 v1 的作用域。

**J5 只有"人声明过的数"能阻断。**
包络、显式锐边上限可以判死；其余只进注意力层。P0 不新增任何阻断。

---

## 3. 归属判定：三条轴 → 四类面

| 轴 | 问题 | 现有能力 | 缺口 |
|---|---|---|---|
| 可见性 | 装好后从外面看得见吗？ | ✅ 12 视角射线；实测 29–39% 完全不可见；分 ≥0.5 / 0.25–0.5 / <0.25 / =0 四档 | 归属未接进规则 |
| 功能性 | 这块面允许被改吗？ | ✅ `datums.json` 功能面豁免 | 接口/接触面未系统接入 |
| 承力性 | 改了会不会坏？ | ✅ `simulate_stress`、壁厚筛 | 按需，未进归属 |

四类面（规则路由，不是新的评分）：

| 可见 | 功能/承力 | `owner` | 倒角目的 | 倒角尺度 | 判定粒度 |
|---|---|---|---|---|---|
| 是 | 否 | `appearance` | 消锐边、去切断感、统一质感 | 视觉尺度 R1–R3，全区一致 | 成套（关系型） |
| 是 | 是 | `appearance`（几何冻结） | 只在功能足迹**之外**做 | 同上，但不吃配合面 | 成套 + datum 豁免 |
| 否 | 否 | `printability` | 去毛刺即可 | 不要求一致 | 单件 |
| 否 | 是 | `strength` / `printability` | 消应力集中、装配导入 | 力学尺度，可更大 | 单件 |

**"外观件/结构件"从此是聚合结果**：有 cosmetic 面的零件叫外观件，其余叫结构件；它不是输入。

**P0 量的是锐边，不是面积。** 可见比例按可见凸锐边**长度**加权（沿用 v1 的度量），不是表面积：
一个又大又平的可见面，如果边都被挡住，读数会偏低。面积加权需要新的栅格化，列 P1；
在此之前，"组可见比例"只能当线索，不能当"这组没人看得见"的证明。

---

## 4. 待拍板问题（Q1–Q7）

| Q | 问题 | 推荐 | 现状（2026-12-01） | 验收 / 判据 |
|---|---|---|---|---|
| **Q1** | 归属声明到哪一级：零件 / 功能区 / 面？ | **功能区**（`budget.json` 的 `groups[].exposure`）。零件会拆会换，功能区稳定，且已有分组与预算机制 | **P0 已落**：`exterior` / `mixed` / `internal`，省略 = `mixed` | 声明后报告出现每组的"声明 vs 测得可见比例"；无声明时行为与 v1 完全一致 |
| **Q2** | 未声明时的默认？ | **`mixed`**：两者都判，不静默豁免 | **P0 已落** | 未声明语料的 judgement 数值与 v1 同；报告写"未声明 = mixed" |
| **Q3** | 声明与测量的冲突阈值？ | 沿用可见性四档：`exterior` 且可见比例 <0.25 → 冲突；`internal` 且 >0.50 → 冲突 | **P0 已落**（只报，不改判决） | P1 凳：腿组声明 `internal` → 1 条 `internal-visible`（实测 91% 可见）；座面组 `exterior` → 无冲突；默认 `mixed` 的语料不报 |
| **Q4** | `internal` 组是否从外观判决里剔除？ | **先不剔除**（P0 只报）。P1 再定"剔除多少、怎么报剔除量"，因为剔除即豁免，必须可审计 | 未做 | 若剔除：报告必须带剔除长度与比例，且 delivery audit 能看到 |
| **Q5** | 生成侧默认值放哪：`style.scad` / 每内核 helper / 仅 skill 指导？ | **仅 skill**（用户 2026-12-01 拍板）：不做 `style.scad`、不做内核默认值；modeling skill 保留两句——可见外露棱按需倒角/圆角，`datum` 声明的配合/基准/热床面不动 | 已按拍板收敛（同日删掉偏命令式的长文案） | 不做几何回归（没有默认几何可测）；效果只能靠真实会话观察 |
| **Q6** | 修复路径：注入 style 重生成 / 局部后处理 / 人工？ | **Phase 0：先让修复可度量**——`baselineRunId` → 逐件 delta + 最差坐标；Phase 1（style 注入）暂缓，等真实数据 | **Phase 0 已落（2026-12-02）**：`delta` + render 坐标 | P1 凳：方腿 v002 → 圆腿 v003，delta −1720 mm、`leg4` improved；只改注释 → delta 0 |
| **Q7** | 外观要不要 warn / block？ | **不做门禁**（用户 2026-12-01 拍板）：`brief.verify` 声明 `appearance` 只是范围说明，不产生 warning，也不 block；`check_appearance` 按需跑 | **已拍板并落地**：同日删掉 P0 的 `verify-appearance-unbacked` | derailleur-cq 不再出现任何 appearance 相关 finding；audit 的 findings 与未声明时一致 |

**明确不做**：美丑评分；按零件二分外观件/结构件；P0 改任何判决。

---

## 5. 施工批次

### P0（2026-12-01，本批已施工）

| 项 | 落点 | 验收 |
|---|---|---|
| 文档纠偏 | 本文件；`APPEARANCE-PLAN.md` 状态头；`DECISION-LOG` 两条；`TODO` L11；DESIGN §34.7 | 状态头不再写"草案，未施工"；TODO 不再把已落地项放在"不排期" |
| exposure 对账 | `budget.json` 的 `groups[].exposure`；`check_appearance` 输出 `exposure`（声明 vs 测得），冲突进报告 | `accept-appearance-exposure`（纯函数单测）+ 真实语料 smoke |
| verify 断链 | 不做（同日拍板：外观不产生 warning、也不 block）；删除 `verify-appearance-unbacked` | derailleur-cq 无 appearance finding；`grep` 不到该 finding 名 |
| 生成侧指导 | `skills/cad-toolbox`、`skills/cad-modeling-measure`、`presets/cad/workflow.md` | 三条硬规则在 agent 入口可见：可见棱默认倒角、功能面豁免、细长端收口 |
| 注释纠偏 | `delivery-audit.ts` 的 "appearance has its own gate" 假注释 | 注释与现实一致 |

### P1（待签收）

1. ~~生成侧默认值（Q5）~~：2026-12-01 拍板 **仅 skill**，不做 `style.scad` 与内核默认值。
2. ~~修复路径（Q6）~~：Phase 0 已落（`baselineRunId` → delta + 最差坐标）；Phase 1 style 注入暂缓。
3. 内部组路由（Q4）：`internal` 组从可见锐边判决里剔除，带剔除量。
4. ~~交付门（Q7）~~：2026-12-01 拍板外观**不 warn、不 block**。

### P2

阈值标定（5–10 对真实样本）；负空间/节奏规则；风格 profile 版本化。

---

## 6. 验收（可证伪）

```bash
cd dsh-cad-harness
npm run typecheck
node scripts/accept-appearance-exposure.mjs
node scripts/accept-tool-contracts.mjs
node scripts/accept-tool-output.mjs
npm run accept:delivery-gate
npm run accept:docs-consistency
# 真实语料（需要 pinned runtime）
node scripts/smoke-check-appearance.mjs <corpus> assembly/assembly.json /tmp/report.json assembly/budget.json
```

- **P0 不改变判决**：未声明 exposure 的语料，`verdict` 与 v1 相同。
- **冲突可复现**：把 P1 凳的腿组声明为 `internal`，实测报"声明内部但 91% 可见"（2026-12-01 跑出，1 条冲突；座面组 `exterior` 无冲突）；声明为 `exterior` 且全部被遮挡时应报"声明外部但几乎不可见"。
- **无告警可复现**：derailleur-cq 的 `brief.verify` 含 `appearance`、无 appearance run，audit 不得出现任何 appearance 相关 finding。
- **修复可度量**：P1 凳把 `leg4` 从方腿 v002 换成圆腿 v003，带 `baselineRunId` 重跑 → delta −1720 mm、improved = `["leg4"]`；只改注释时 delta = 0。

---

## 7. 与既有文档的关系

| 文档 | 关系 |
|---|---|
| `APPEARANCE-PLAN.md` | v1 设计与规则（保留，不再回改正文）；状态头指向本文 |
| 本文 | v2 前置化：归属模型、Q1–Q7、施工批次 |
| `DESIGN.md` §34 | 当前有效设计；§34.7 记录"后置的代价与前置化方向" |
| `DECISION-LOG.md` | 2026-12-01 两条：停摆原因/前置化方向；面级归属与 exposure |

---

## 8. 一句话

**v1 证明"外观可以判"，v2 要证明"外观可以在生成前就被约束、并且修得起"。**
在 Q5/Q6 落地之前，`check_appearance` 仍然只是"看得见问题"，不是"解决问题"。
