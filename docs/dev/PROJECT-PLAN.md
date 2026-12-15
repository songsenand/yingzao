# 项目执行计划（讨论稿，2026-12-01）

> **2026-12-15 更新：本文方向已由 [`DECISION-LOG`](../DECISION-LOG.md) 2026-12-15「设计约定（agreement）」取代。** 实现是 `src/host/agreement.ts` + `cad_session` (`agreement`) + 第二个生成件类型前的门；本文的 phases/workItems/parallelGroups 只保留为历史讨论，不再作为 G1 的实现方案。
>
> **状态：讨论稿，未实现。** 不是决策记录；入口与排期见
> [`TODO.md`](TODO.md) 的 G1/G3。目标是把“确认方案 → 拆工作 → 分步实施 →
> 并行 subagent → 压缩墙钟”变成一份从磁盘状态推导的活计划，而不是又一份会腐烂的
> Markdown。

## 0. 一句话

**执行计划不是交付证据清单。** 它回答“这个项目分几步、每步做什么、谁做、依赖谁、
怎么算过”；`cad_deliver.plan` 回答“交付前还缺哪条证据、下一步跑哪个工具”。

## 1. 它不是什么

- **不是现在的 `cad_deliver.plan`。** 后者的 rows 是 `target / check / witness / next`，
  是交付门的证据清单；把 project work items 混进同一个数组，schema 和读者都会含糊。
- **不是静态 Markdown 计划。** 手写的“第 1 步、第 2 步”会立刻过期，而且和
  `assembly.json`/versions/runs 对不上。
- **不是自动编排器。** 插件没有派生 agent 的 API；它只产出 work item、brief、
  `parallelGroups`，由模型/人调用 `subagent` / `workflow`。
- **不是第二个真相。** 人只批准阶段、取舍和 freeze；work item 的 status 必须从
  contract revision、versions、runs 推导，不能手改。

## 2. 四层，不要混

```text
brief（为什么 / 验收）            assembly.json / PROMPT.md
  ↓
plan（怎么分 / 谁做 / 依赖）       cad-data/plan.json（讨论中）
  ↓
brief per work item（这一件怎么做） base: vNNN + 1–4 条改动 + gates
  ↓
versions / runs（证据）            cad-data/versions / runs
  ↓
deliver.plan / audit（够不够交付） 证据清单 / 语料审计
```

## 3. 计划工件长什么样

建议 `cad-data/plan.json`（或 `assembly.json` 的 `plan` 段）：

- `goal` / `acceptance`：来自 `brief`，不重复解释；
- `phases`：`align → contract-freeze → per-unit → integrate → audit`；
- `workItems`：`id / target / kind / baseVersion / interfaceRefs / gates /
  dependsOn / owner / parallelGroup / status`；
  - `kind`: `part` / `interface` / `assembly`；
  - `owner`: `main` / `subagent`；
  - `status`: 从磁盘推导（`unobserved / in-progress / version-ready / verified / blocked`），
    不手写 `done`；
- `freeze`：`contractRevision`、`interfaceFreeze`、`formFreeze`；
- `decisions`：用户拍板项，带 `approvedBy` / `approvedAt`。

## 4. 拆分规则（这是能否并行的关键）

1. **单位 = 可独立验收的契约单元**，不是“第一步/第二步”这种时间顺序。
2. **叶子件才拆**：接口 ≤3、不在运动链上、不是 datum 承载件；这是 C4 的准入。
3. **一件一 agent**；契约只由主会话写；版本库 append-only；子 agent 只产版本，
   不改 `assembly.json`。
4. **不拆耦合机构**：主轴、曲柄、蜗轮、共享基准链的变更留在一个上下文。
5. **不拆需要用户现场审美的件**；形态冻结后“过 gate”那一段才适合外包。
6. `parallelGroup` 由依赖图算：共享接口、共享契约写、共享基准链的 work item
   不能放在同一组。

## 5. 入口：`cad_session plan`（2026-12-01 已定）

用户拍板：**项目执行计划放 `cad_session plan`，不放 `cad_deliver.plan`。**

- `cad_deliver.plan` 保持**交付证据清单**：rows = `target / check / witness / next`；
  不混入 project work item。
- `cad_session plan` 是**项目/会话级**：phases / workItems / dependsOn / parallelGroups /
  decisions；先做只读 projection，不自动写回。
- 默认只回**未完成/阻塞的 work item + summary**；全量用 `includeDetails: true`。
- 计划不替 `brief`，也不替 `cad_deliver.audit`；status 从 contract/versions/runs 推导。

## 6. subagent 怎么接

- 计划输出 `parallelGroups`，每个 work item 复用 C4 的 `cad_part brief`（`base: vNNN`）；
- 子 agent 的 step 0 仍然是 `cad_session bind`；
- 模型/人决定用 `subagent` 还是 `workflow`；插件不派 agent；
- 主会话保留：契约编辑、跨件一致性、最终 review、`cad_deliver.audit`；
- **不适合并行**：耦合机构、用户审美决策、1–2 轮就能完成的件（固定成本
  工具表 + brief + review 会吃掉收益）。

## 7. 如何证明“压缩了墙钟”

同一大项目回放，记录：

- 墙钟（分阶段）；
- 主会话单步峰值（p90）；
- 返工轮数、触及零件数；
- 契约漂移/子 agent 误改次数；
- `cad_deliver.audit` 是否仍绿。

目标：**墙钟 −30%，返工不增，audit 仍绿**；token 总量不是唯一目标（并行会增加
总 token，但减少人等待的时间）。

## 8. 风险

- **计划变成第二真相** → 状态从 contract/versions/runs 推导，人只批准阶段/取舍。
- **并行冲突** → 一件一 agent、契约主会话、版本库 append-only。
- **计划过重** → 只对大项目启用；小项目现有的 `brief` + `assembly.json` 足够。
- **时间压缩非线性** → 先 pilot，用上面的五个数决定是否推广。
