# 零件回退（revert）方案

> 状态：**已实现并合并到 main**（2026-12-03，merge `c8e71c5`）。验收：全量 `npm run accept` 通过；真实项目首次使用通过（v045→v046，契约 rev 51，重跑 r102–r105 后门禁 ready）。
> 范围：**单个零件**。不涉及整机回退、契约回退、版本退役。

## 1. 一句话

**回退 = 造一个「旧几何的新版本」，并让契约在同一操作里改用它。**
不是把指针拨回去，也不是复用旧证据。

## 2. 为什么必须是新版本

证据（run）按 `version id` 记账。同一不可变工件的测量结果物理上永远有效——这正是「契约直接指回 v012」能过门的原因，也是不允许的做法：旧 run 仍新鲜，等于回退可以豁免。

所以「回退必须重新验证」在实现上**等价于换一个 version id**：只有换 id，旧证据才失效、新证据才必须产生。新版本不是仪式，是那条原则的唯一实现方式。

## 3. 备选方案与否决理由

| 方案 | 说明 | 否决理由 |
|---|---|---|
| A. 契约直指旧版本 | 不造版本，`cad_assembly write` 把节点指回 v012 | 旧证据仍新鲜，交付门可直接通过 = 豁免；用户已否决 |
| B. 用旧源码重新 generate | agent 读旧源码再 `cad_part generate` | 重新编译可能漂移；datums 不在源码里会丢；靠 agent 自觉，不是机制 |
| C. 只做「薄封装」 | 仅把 revertVersion + writeAssembly 串起来 | 缺少前置检查（注销件、不在契约、merged 依赖、同零件多版本），会把「半旧半新」静默写进语料；用户已否决 |
| **本方案** | 新版本 + 原子改契约 + 前置检查 + dry-run + 日志 | — |

## 4. 语义与边界

- 回退只作用于**一个零件**；它的所有实例（同一 `partId` 的多个契约节点）一起改指。
- 目标版本必须是**同一零件**的、已存在的版本，且带 `model.stl`。
- 回退**不恢复**已注销的零件；注销是第三态，恢复要走 `unretire_part`（本方案不碰它）。
- 回退**不改**任何证据状态：不复制 run、不标记检查新鲜、不动 claims、不写交付状态。

## 5. 前置条件（硬拒绝，任一不满足则什么都不写）

1. **目标版本存在**且 `model.stl` 通过 generate 的同一道网格门（watertight、单实体）；
2. **零件未注销**（`retiredAt` 不存在）——注销件不能回退、也不能借回退恢复，应重新绘制；
3. **零件在契约中**至少有一个节点——不在契约里的件是 variant，用 `generate` 迭代，不叫回退；
4. **同一零件的所有节点当前同版本**（P1 不变量，见 §9）——若已分歧，先让 agent 修契约；
5. **没有 merged 体建立在被替换的版本上**（`source.kind === "merged"` 且 `source.from` 含被替换版本）——拒绝并列出这些 merged 版本，因为它们的几何会静默变旧；
6. **契约接口端点在新版本上可解析**：回退复制的是目标版本的 datums；若接口指着 v013 后来新增的 datum，预检直接报缺失（而不是写到一半失败）。

## 6. 操作与失败语义

```
cad_part revert { versionId, reason?, dryRun? }
```

1. **预检**（§5 全部）；`dryRun:true` 只返回将要发生的事，不写任何东西；
2. `revertVersion(target)`：新版本，`parentVersion` = 当前 head，STL/STEP/源码/datums 字节复制，`source.kind = "revert"`，`userIntent = "回退到 vNNN"`；
3. `writeAssembly`：把该零件的**所有**节点改指新版本，`expectedHash` 取自 `cad_assembly check`，封一条新 revision；
4. 追加一行日志（§7）；
5. 返回 `{ fromVersion, newVersion, contractRevision, repointed[], stale[], next[] }`。

**失败语义**：

- 预检失败 → 零写入；
- 造版本后契约写失败（I/O 等）→ 留下一个无人引用的新 head：交付门会 `newest-version-unvalidated` **blocked**，可见、可重试，不静默；日志记下这次尝试。

**不允许**用回退绕过门禁：回退后的一切按任何新版本处理（§8）。

## 7. 日志（仅日志，不参与判定）

`<project>/cad-data/journal.jsonl`，一行一条，append-only：

```json
{"at":"2026-12-03T…","kind":"revert","partId":"p001","from":"v013","to":"v015","reason":"…","by":"…","sessionId":"…"}
```

- 理由**可选**（创建新版本本就不需要理由），写了才有；
- **不读**它做判定：gate、claim、plan、audit 都不看；
- 与版本的 `source.kind="revert"` / `fromVersionId` 互为冗余，日志是面向人的时间线。

## 8. 不豁免：回退后必须重跑

- 新版本没有任何 run 引用 → `newest-version-unvalidated` **blocked**；
- 契约 hash 变了 → `cad_assembly check` 必须重跑（新 revision）；
- 该零件的打印性、视觉审核，以及装配间隙、运动、claims 全部要重新引用新版本集；
- `cad_deliver affected` 列出哪些证据已过期。

## 9. 前置依赖：P1「一零件一版本」硬校验

回退依赖这条不变量，先于/随回退一起落地：

- **写路径**（`prepareAssemblyWrite`）：按 `partId` 分组 part 节点，同一零件出现两个 version id → 硬错误，消息含零件名、节点名、两个版本、修法；
- **审计**（`delivery audit`）：新增 **blocked** `mixed-part-versions`，手改文件也过不了；
- 零件身份经 `version.partId` 反查（契约节点目前只有 `version`，没有 part 字段）；
- 兼容性：18 个有本地语料的项目 0 违反，不需要迁移；
- 可选的 `part: "pNNN"` 字段**本期不做**，等 P1 稳定后另议。

## 10. 测试与合并门

**单元/接受测试**（新 `accept-revert.mjs` 或扩展现有）：

- 写路径：同零件两版本被拒；同版本多实例通过；不同零件各自版本通过；
- 回退拒绝：注销件、不在契约、契约内同零件已分歧、merged 依赖、端点 datum 缺失；
- 回退成功：新版本与目标字节一致、parent=head、`source.kind="revert"`、所有节点改指、revision 递增、日志一行、旧 run 不引用新版本、`newest-version-unvalidated` 在跑检查前为 blocked；
- `dryRun:true` 零写入。

**合并门**（全部满足才合并）：

1. `npm run accept` 全绿（含新增用例）；
2. 18 个真实语料 dry-run：回退预检不误伤；
3. 万向节**副本**上完整回退一次：假叉头 v013 → v012，确认新版本、改指、门禁从 blocked 到 ready（跑完检查）；
4. `git diff` 只含预期文件（write-assembly、tools、版本/审计、测试、文档）。

## 11. 明确不做

- 整机/多零件一次性回退；
- 契约 revision 回退（`assembly/changes` 手工写回仍可用，不是本方案）；
- 版本退役（“放弃某个版本”）；
- 回退时自动退役旧 run；
- 示例移动、发版（各自单独排期）。
