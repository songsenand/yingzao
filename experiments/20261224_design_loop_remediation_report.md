# 实施报告：工具契约发现、证据生命周期、几何语义自检

日期：2026-12-24

> 本报告接续 `experiments/20261224_design_repetition_audit_report.md` 中“除视觉聚焦外的三类反复”。本轮做三件事：
> 1) 降低工具契约/文档/源码查找成本；
> 2) 减少交付门 stale run / retire 的反复；
> 3) 增加几何语义自检，避免 0.01mm 齿厚被当成纯打印性问题。
> 同时把“跨 check 增量模式”的成本/收益和暂缓决定写入 `docs/dev/TODO.md`。

## 1. 背景与结论摘要

审计报告中，三个会话的主要非视觉成本是：

- 涡扇/手摇/行星合计 **1,405 步、1,578 次工具调用、479.8M 总 token**；每步约 34 万总 token。
- 约 **25% 的 bash 调用**在查 `dsh-cad-harness` 的 docs/schema/源码。
- 交付门反复出现 stale-contract、claim-without-evidence、versions-never-cited、retire 循环（turbofan/hand-crank 分别 retire 19/38 个 run）。
- 0.01mm 齿厚：用户发现，旧 motion 仍把“齿不存在”判成 0 干涉；修复 + 证据重跑约 142 步、46.0M 总 token。

本轮已落地的三项：

1. **`cad_session help` 无 `op` 返回全工具紧凑索引**（含 9 个 surface、必需字段、可运行 example、process catalog、shipped profile、常见陷阱）；`cad-toolbox` skill 增加“先查工具、不读源码”的规则。
2. **交付门批量 retire**：`cad_deliver retire` 支持 `runIds[]` 一次退休多个；`delivery_audit` 直接给出 `runs.retireCandidates` 和一条可复制的批量调用。
3. **几何语义自检**：`check_printability` / `check_parts` 增加 `geometrySanity`（0.1mm 粗检下限，低于此值提示“更像单位/参数/生成逻辑错误”，而不是工艺阈值），`cad_part generate` 的首版壁厚屏也会给出同样的 warning。

跨 check 增量模式（只重算受影响零件）没有实现；原因见 §5。

## 2. 工具契约发现（A）

### 改了什么

- `cad_session({ action: "help" })` 不带 `op` 时，不再报 unknown op，而是返回：
  - 9 个 surface 的全部 op；
  - 每个 op 的必需字段和一个可运行 example；
  - `processes[]`（process catalog id / family / support / evaluator）；
  - `profiles[]`（shipped profile 文件名）；
  - `commonTraps[]`（assembly root/插入/接口、check judgement、delivery affected/retire、process/profile、geometry sanity）。
- 其他 surface 的 `help` 带 `op` 行为不变；不带 `op` 时返回本 surface 的 op 索引。
- `cad-toolbox` skill 新增规则 0：先 `cad_session help`，再 `help op`，不要读插件源码来学调用形状。
- `spawned` 的 process catalog id 与 shipped profile id 现在在一个调用里可见，避免再去 `process-catalog.ts` / `schemas/examples` 找 id。

### 为什么这样改

原会话里 agent 为了确认嵌套 schema、process id、profile id、`attachedTo`/`assemblyLevels` 语义，读了大量 docs/schema/source。`cad_* catalog` 只给本 surface 的摘要，`help` 只给单个 op；没有一个“全局最短索引”。本改动把发现成本变成一次 `help`，深度细节仍在 `help op`/文档里。

### 证据

- 新增 `scripts/accept-tool-guide.mjs`：索引覆盖 9 个 surface、关键 action、process id、profile id、常见陷阱；单 op help 仍返回完整参数。
- `accept-cad-all-surfaces`、`accept-skill-tools`、`accept-error-copy` 仍通过。

## 3. 交付门证据生命周期（B）

### 改了什么

- `cad_deliver retire` 新增 `runIds[]`：
  - 一次调用退休/恢复多个 run；
  - 保留单 `runId` 兼容；
  - 先校验所有 id 存在，再逐条写入，返回 `runIds` 和逐条 `results`。
- `delivery_audit` 输出新增 `runs.retireCandidates`：
  - `runIds`：所有 stale run；
  - `call`：已填好 runIds 的批量 retire 调用；
  - `note`：stale 是历史证据，批量退休即可；仍在描述当前设计的 run 应重跑而不是退休。
- `retire` 的 help notes 明确“批处理，一次 reason，不要每条调用一次”。

### 为什么这样改

原会话 hand-crank 一次 turn 退休 20 个 run、下一轮又退休 18 个；turbofan 退休 19 个。每个 retire 都占一步和一份上下文，且 agent 需要自己从 audit 里挑 id。把 id 列表和可复制调用直接放进 audit，并把 N 次调用压成 1 次。

### 证据

- 新增 `scripts/accept-evidence-batch.mjs`：两个 stale run 被 audit 列为 candidates；一次 `retire_run({runIds})` 退休两个；retiredCount/activeCount 正确；退休后 stale 列表为空。
- `accept-retired-runs`、`accept-delivery-audit` 通过。
- `accept-tool-contracts` 重新生成 `docs/TOOL-CONTRACTS.md` 后通过。

## 4. 几何语义自检（C）

### 改了什么

- `check_printability` / `check_parts` 的报告和输出 schema 增加 `geometrySanity`：
  - 当实测 `minWallMm < 0.1mm`，返回 `{verdict:"suspicious", rule:"gross-feature-floor", measuredMm, floorMm:0.1, message}`；
  - message 明说“这通常不是工艺阈值问题，而是单位/参数/生成逻辑错误（例如把弧度当度用、齿厚算错）”。

- 该 message 同时写入 `findings`，避免只作为隐藏字段被忽略。
- `cad_part generate` 的首版 additve wall screen 在 minWall < 0.1mm 时追加同样语义的 warning；`import` 的 opt-in FDM screen 同样追加。
- 现有 `minWallMm`、profile verdict、edge-only 分类不变；0.1mm 只是**粗检下限**，不是工艺阈值，不改变排除/困难结论。

### 为什么这样改

0.01mm 齿厚那次，工具其实已经给出 `minWall 0.027mm`，但它被归类成“打印性 excluded”，agent 没有把它当作“生成逻辑可能错了”的信号；用户替 agent 发现了。这次不新增一个昂贵检查，而是把已测到的量级信号单独标出来，并明确指向单位/参数。

### 证据

- 新增 `scripts/accept-gross-feature-sanity.mjs`：0.05mm 板得到 `geometrySanity` + finding；2mm 板不标记。
- `accept-check-parts` 在 `DSH_CAD_AGREEMENT_GATE=off` 下通过（该测试夹具本来就需要关闭 agreement gate；否则生成第二类零件会被 agreement 门挡住，属既有环境条件）。

## 5. 大装配 check 与跨 check 增量

### 当前性能（本轮修复后）

| 示例 | 修前 check | 修后 check | 修后 insertions |
|---|---:|---:|---:|
| 涡扇 | 14.4s | 7.3s | 1.6s |
| 行星减速器 | 538.2s | 24.9s | 20.2s |
| 手摇发电机 | >605s | 41.5s | 36.4s |

修复是“同一 check 内部的去重 + 子扫掠只算目标行 + 有界缓存”，不是“只重算变更零件”的跨 check 增量。

### 什么是跨 check 增量

上一次 check 算过全部零件；改了某个零件后，下一次 check 复用上次未受影响的旧行，只重算受影响的零件，并产出当前版本集的新报告。和当前缓存的区别：

- 当前缓存只在**请求签名完全相同**时命中；改一个版本、位置或 `insertions` 声明，签名变了，所有扫掠重算。
- 跨 check 增量即使签名变了，也要证明“旧行仍成立”（扫掠走廊/AABB 不相交、移除顺序未变等）。

### 成本/收益结论

- 收益上限：当前全量 7–41s；增量最多省 insertions 的一部分，乐观估算每次 10–25s；token 收益接近 0（agent 仍要发一次 check、读同一份报告）。大型装配每次 check 超过 2–3 分钟、且小改动重查频繁时才可能有明显价值。
- 成本：dirty-set 规则、扫掠走廊/顺序依赖、grouped/子装配/twist/unseat/snap/pose/print-in-place 覆盖、报告 provenance、持久化缓存、交付门 freshness 语义、验收；保守估计“预览版”数天到 1–2 周，“权威增量”数周级。误用旧行会把 blocked 误判为 free。
- 决定：**暂缓实现**，记录到 `docs/dev/TODO.md` 的 P2-17，触发条件：
  1. 单次全量 check 超过 2–3 分钟；
  2. 装配规模到几百件；
  3. 小改动后重查非常频繁；
  4. UI 需要“改一个零件后实时插入性预览”。

如果未来要做，建议先做“只复用完全相同请求的持久缓存”或“明确标为非交付证据的增量预览”，不要直接做会污染证据的权威增量。

## 6. 验证与剩余

已跑：

- `npx tsc --noEmit` — 通过。
- `accept-tool-guide` — ALL PASS。
- `accept-evidence-batch` — ALL PASS。
- `accept-gross-feature-sanity` — ALL PASS。
- `accept-insert-path` — ALL PASS（含非有限轴的回归）。
- `accept-retired-runs`、`accept-delivery-audit` — 通过。
- `accept-error-copy` — 240/240。
- `accept-cad-all-surfaces`、`accept-skill-tools` — 通过。
- `accept-tool-contracts` — 通过（`docs/TOOL-CONTRACTS.md` 已重新生成）。
- `accept-check-parts` — 在 `DSH_CAD_AGREEMENT_GATE=off` 下通过。
- `accept-docs-consistency` — 通过（见下；若后续改 docs 需重跑）。

已知未收口/既有问题：

- 跨 check 增量未实现（本轮只记录 TODO/触发条件）。
- `accept-tool-timeouts` 有一个与本次无关的失败：`pearl_run` 不在 tool group（属于当前分支已有状态，本轮未动）。
- `accept-check-parts` 默认 agreement gate 会挡住其第二类零件生成；这是既有测试环境条件，不是本轮改动。
- 尚未提交 commit。

## 7. 产物

- `src/host/surface.ts`：`help` 无 op 索引；跨 surface 紧凑指南。
- `src/host/surface-session.ts`：会话 surface 描述提及全局索引。
- `src/host/process-profiles.ts`：`listShippedProfiles()`。
- `src/host/tools.ts`：`retire_run` 批处理；`check_printability` / `check_parts` 的 `geometrySanity`；首版/opt-in 壁厚 warning。
- `src/host/deliver-audit-value.ts`：`runs.retireCandidates`。
- `src/host/inspect.ts`：`GROSS_FEATURE_FLOOR_MM`、`GeometrySanity`、findings。
- `skills/cad-toolbox/SKILL.md`：规则 0（先查工具契约，不读源码）。
- `scripts/accept-tool-guide.mjs`、`scripts/accept-evidence-batch.mjs`、`scripts/accept-gross-feature-sanity.mjs`：新增验收。
- `scripts/accept-insert-path.mjs`：非有限轴回归。
- `docs/TOOL-CONTRACTS.md`：重新生成。
- `docs/dev/TODO.md`：P2-17 跨 check 增量（暂缓，带触发条件）。
- `docs/DECISION-LOG.md`：本轮决定记录（如已追加）。

复现命令：

```bash
cd /home/songsenand/Project/ToyMarker/dsh-cad-harness
npx tsc --noEmit
node --experimental-strip-types scripts/accept-tool-guide.mjs
node --experimental-strip-types scripts/accept-evidence-batch.mjs
node --experimental-strip-types scripts/accept-gross-feature-sanity.mjs
node --experimental-strip-types scripts/accept-insert-path.mjs
node scripts/accept-retired-runs.mjs
node scripts/accept-delivery-audit.mjs
node scripts/accept-tool-contracts.mjs
node scripts/accept-error-copy.mjs
node scripts/accept-cad-all-surfaces.mjs
node scripts/accept-skill-tools.mjs
```
