[English](../en/llm/delivery.md) | 中文

# 交付纪律：claim、证据与覆盖

> 长解释参考；短规则在 `skills/cad-toolbox/SKILL.md`。


## Deliverable state (blocked | ready, with warnings)

`computeDeliveryState` uses the same `auditExport` findings as present and
export: any finding with severity `blocked` (a `P:` / `M:` / `V:` / `C:` row that
is `unobserved` / `fail`, or a plan gap), or any warning with no live exception,
makes the state `blocked`; otherwise it is `ready`. `warnings` carry the soft
findings with their `exceptionId` when explained. **`difficult` is not a third
state** — it is only the label for "ready with warnings". There is no 0-100
score, no threshold and no `hold`.

A ready state is not a delivery: it only says there is no hard blocker. Warnings
travel with the delivery and are recorded in the receipt. **A warning is not free:
if one exists, delivery is blocked until it is explained.** The explanation is an
entry in `evidence-exceptions.json` whose `finding` is the warning code, with a
non-empty `reason` and a future `expiresAt`:

```json
{ "schemaVersion": 1, "exceptions": [
  { "id": "ex-1", "finding": "printability-thin-wall",
    "reason": "0.8 mm rib at the clamp; load is compressive and the printed test passed",
    "expiresAt": "2026-12-31" }
] }
```

The warning then carries `exceptionId` and is recorded in the receipt. A missing,
expired or malformed explanation is an **unexplained warning**: the state stays
blocked, `present`/export refuse, and the panel shows it. `difficult` is still
only the label for "ready with explained warnings", never a third state.

**Purchase approval is a separate policy gate.** A purchased BOM node with no current-project user approval is blocked `purchase-unapproved` / `purchase-rejected`; it is not a geometry obligation and cannot be waived by `evidence-exceptions.json`. A single printed-part export ignores unrelated pending purchases, while whole-project delivery does not. See [`purchasing.md`](purchasing.md).

**Receipt**: a successful delivery act — an export whose verdict is `pass` or
`difficult`, or `cad_deliver ({action:"present", args:{versionId, format}})` —
writes `cad-data/delivery-receipt.json` with the revision, the gate-generated
file `sha256` and the warnings. Changing the assembly, the claims or the
exceptions changes the revision and makes the old receipt stale. A bare `present`
of a CAD path does not write a receipt.

**Reminder ladder (agent first; the user only if the reminder is ineffective)**:

- Every completed **user** turn with design/verification tool calls and a delivery
  subject (a printed part or a claim) is evaluated. The user does **not** have to
  say "deliver": a four-bar linkage that was drawn and simulated is enough.
- A delegated **subagent** turn is evaluated too when its input is the parent's
  `agent-message` relay: a subproject may be bound to that subagent and would
  otherwise never be checked. A non-delegated agent-message relay, a goal
  continuation and injected context batches remain synthetic and are skipped.
- Still blocked, ordinary iteration: `inject` the gaps into the next context, once
  per revision. No extra turn wakes the agent.
- Still blocked, but the turn claims completion or attempts delivery: one
  `followup` reminder (one new turn), with the gap report.
- If that follow-up turn still ends without a receipt and without a defer, the
  panel shows `escalated` to the user. There is no second follow-up and no N.
- `cad_deliver({action:"defer", reason:"..."})` stops the ladder for the current
  revision; the next revision must defer again. **Deferring is NOT delivery and
  NOT a pass.** The defer result carries `delivered:false` / `verdict:"not-delivered"`
  and starts with `NOT DELIVERED`; the agent must say plainly in its reply that the
  design is not delivered and what remains. The panel labels a defer as
  `暂缓（未交付，不是通过）`.

**Present/export gate**: `cad_deliver` (`present`) takes `{versionId, format}`,
checks the state first, generates the bytes and `sha256` itself, dispatches core
`present` with a one-shot handoff, then writes the receipt. Core `present` of any
other CAD path is denied: it cannot prove the file is a gate-generated project
artifact. Extension/path and magic-byte detection (binary/ASCII STL, STEP,
3MF/ZIP, DXF, G-code) still run, so a renamed `.dat` STL gets the same useful
denial. Export uses the same `auditExport` verdict. A single-version export also
requires the version to be in the current assembly; a draft/old version is treated
as blocked (confirm is required and the file is marked unverified).

**Evidence closure gate**: before `present`, the plugin recomputes the evidence closure over claims and manifest interfaces. If any required obligation is still open (missing, stale, failed, inconclusive, or unverifiable), `present` refuses and lists those obligations. The closure gate accepts an attributed `evidence-exceptions.json` waiver whose `finding` is the obligation id or its resolution code (visible as `waived` with `waiverId`), and an empty closure. The surrounding delivery state still requires the audit/verify warning's **code** to be explained separately, so an id-only waiver can close the obligation but not by itself clear an unexplained warning. `cad_deliver({action:"evidence"})` is the read-only query for the current closure, obligations and selected witnesses; it runs no check and writes nothing.

**Invite (attention, not evidence)**: `cad_deliver` (`invite`) takes `{versionId, note}`
(`note` ≤ 200 chars) and pins **one version** into this conversation's 待关注 list. A fresh
invitation opens/points the CAD panel at that version only when the panel is closed or on
another record; it **never overwrites a view the human chose by hand**. Duplicates collapse,
and the entry stops being relevant once that version is no longer the newest, the part is
retired, delivery is accepted, or the human acknowledges it. It is **not** review or delivery
evidence, and it never means the human has looked.

**Panel**: `/api/cad/deliver/state` returns the live state, warnings, and the
revision-scoped receipt / defer / reminder; the delivery overlay shows delivered
(with warning count), ready-not-delivered, blocked, deferred (labelled **NOT delivered,
not a pass**) or escalated. There
is no N setting and no polling.

## Delivery discipline (non-negotiable, learned the hard way)

1. **Never deliver on green numbers alone.** Before you tell the user a design
   is done, LOOK at the final state: the assembly renders (`cad_assembly` (`action: "validate"`)
   attaches them), the panel screenshots, or a fresh `cad_see` (`action: "render"`) of the risky
   part. microscope 系列两次"指标全绿、图上一眼假"的交付都是跳过了这一步.
2. **Run the evaluator the part's process declares on every fabricated part before
   declaring the design done**, and again after any edit that changes a wall, a boss
   or an angle: `cad_check` (`action: "printability"`) for FDM/additive, `cnc` for
   milled parts, `turning` for turned parts, `sheet2d` for sheet/laser/waterjet,
   `edm` for sinker EDM. A part can be geometrically valid, watertight,
   interference-free — and still 0.5mm thin in a place no number you checked looked
   at. `verdict: check` means the findings get answered (fixed or argued), not ignored.
3. "It compiles / it assembles / the report passes" are three different claims.
   Delivery requires all three PLUS eyes on the shape and a printability pass.
4. **A part version update invalidates every whole-machine result that names the
   old version.** 整机刚体（`cad_part` (`action: "merge"`)）、`cad_simulate` (`action: "physics"`) / `cad_simulate` (`action: "motion"`)
   / `cad_assembly` (`action: "validate"`) 的运行、以及 `cad_assembly` (`action: "check"`) 的报告，全部**钉在具体
   版本号上**（run 的 `sourceVersionIds`、manifest 节点里的 `version`、接口引用的
   `params.runId`）。零件更新出 `vNNN+1` 之后，旧结果不会自动跟着变——它们仍
   显示"存在、绿色、通过"，但描述的是**已经不存在的几何**。交付前必须：
   - 重跑所有整机级产物（合并刚体、物理/运动仿真、装配验证），或在结果里
     显式声明它基于哪个版本、并说明为什么仍然有效；
   - 把 manifest 里指向旧版本的节点/接口更新到新版本，再重跑 `cad_assembly` (`action: "check"`)
     （引用已被取代的运行，检查会报 `SUPERSEDED`）；
   - 绝不把"某次旧的绿色运行"当作当前版本的证据——**证据的有效期等于它引用的
     那个版本的有效期**。判据：说"已通过"之前，先问一句"它验证的是哪个版本？"

5. **A whole-machine claim must be backed by a whole-machine run.** A physics or
   assembly conclusion covers the parts that were IN that run and no more:
   microscope5's delivered "整体" evidence included seven single-part physics
   runs, while the 16-part assembly never once passed. Before saying "整机 /
   the machine", check the run's part list — if it is not the full delivered
   set, the claim is about a fragment, and you say so or you re-run it over
   everything.
   **整机运动证据**的分母是清单里带 `version` 的几何 part 节点（节点计数，不是任意挑选的“运动件”或库里的版本数）；只有覆盖全部这些节点的 motion/physics run 才算整机运动证据。部分覆盖的 run（例如手摇发电机的 4/26）是功能/子机构仿真，在机器页标为功能仿真并显示 `n/N`，不能消除 `brief.verify: motion`（或由运动接口派生的 motion）的 `verify-required-motion` 缺口。`claims.json` 的 motion claim 仍可显式写 `versionIds` 限定子机构范围，按 exact 范围检查；它证明的是该范围，不是整机。
   另外，清单有 **2 个及以上带 `version` 的几何 part 节点**时，交付门无条件要求**同时**具备两类新鲜 PASS 的 `motion` / `physics` / `fluid` 仿真：① **整机仿真**——覆盖全部几何节点版本（缺失为 blocked `whole-machine-simulation-missing`；若 `brief.verify` 已声明 motion，更严格的整机 motion/physics 要求优先，不重复报整机 finding）；② **功能仿真**——覆盖几何节点版本的真子集（至少一个、但非全部；缺失为 blocked `functional-simulation-missing`）。整机 run 不能顶替功能 run，功能 run 也不能顶替整机 run；清单几何节点只有一个不同版本时无法按版本区分，功能义务从两个不同几何版本起生效。机器页的 `功能仿真` / `整机仿真` 行按证据出现：对应类别没有 run 就没有该行，不能用空态入口或整机预览冒充。
   `verify` 与 `delivery-audit` 对该显式 `claim.versionIds` 使用同一口径（exact；只有未写 `versionIds` 时 audit 才回退到最新版本 + any）。
6. **A mechanism must be able to fail the contract.** If parts move relative to
   each other (gear/rack, slide, hinge, cam), the manifest declares `转动副` /
   `滑动副` interfaces with `check: "motion-clearance"` citing a motion run.
   **Procedure before you call a contract green:** list every interface, take the
   ones whose `type` is a joint, and for each ask (a) which operator its `check`
   uses, (b) whether that operator consumes a run, and (c) whether the run it
   cites covers the versions you are delivering. Any joint whose answers are not
   (motion-clearance, yes, yes) is unverified no matter what the report says —
   "N interfaces, 0 hard violations" cannot speak about a mechanism the contract
   cannot fail on.

   A motion run now stores its **input** beside the result: `runs/<id>/motion-spec.json`
   holds parts (version or inline code), placement, joints, drive and cycles. Replay it on
   newer versions with `node scripts/replay-motion.mjs <project> <runId> --set part=vNNN`;
   that is a normal `cad_simulate` (`action: "motion"`) call and writes a new run. Runs older than this have
   no spec and `verify` reports them as `motion-not-replayable` — for those, re-running
   still means rebuilding the mechanism by hand.
7. **Run `cad_deliver` (`action: "audit"`) before any delivery claim, and answer its findings.**
   It reads the corpus (not your memory) and returns: failing runs that are
   still newest of their kind, **current-premise** staleness (`premise-stale`,
   `profile-premise-stale`; runs citing replaced/retired geometry are history in
   `runs.stale`, not a delivery warning), versions nobody
   checked (`versions-never-cited`, `newest-version-unvalidated`), contract gaps
   (`insertion-missing`, `insertion-check-missing`, `latest-assembly-check-failing`,
   `contract-without-motion`, `contract-stale-nodes`), missing whole-machine simulation
   over a 2+ part manifest (`whole-machine-simulation-missing`) or missing functional
   simulation (`functional-simulation-missing`), **merged bodies built from
   versions a part has since replaced** (`merged-stale`), repeated runs
   (`duplicate-runs`), and mesh files no version accounts for
   (`unregistered-geometry`). A
   verdict of `excluded` (or any `blocked`-severity finding) means the corpus
   contradicts the claim — fix it, or state the exception explicitly to the user. Citing a green number that the audit
   flags as stale is exactly the failure this step exists to prevent.
**默认回复被裁过（2026-12-01）。** `cad_deliver` (`action: "audit"`) 默认保留**全部 `blocked` findings**，`warn` / `info` 合计最多 10 条；`runs.failing` / `runs.stale` / 版本/契约/视觉/未登记等证据列表各 10 条，并给出 `*Omitted` 与 `findingCounts`。`includeDetails: true` 回全量，`maxItems` 可调（1–100）；小语料不超过上限时原样返回。

8. **Start the delivery round with the read-only plan, not with a tool hunt.**
   `cad_deliver` (`action: "plan"`) derives a plan from the BOM/ICD, parts roles, claims and the run
   graph. Each row names the target, the check, the witness (run/check), where to
   look and the atomic tool call that would fill a gap. It runs no CAD and writes
   no run. `planVerdict` is scoped to the process you pass (or the per-part
   `process`); `corpusVerdict` is the audit. When they differ, the plan says so —
   usually the audit is counting a run under a process the plan does not claim.两者按**状态**比较、不按拼写：`pass`=`not-excluded`、`warn`=`difficult`、`unobserved`/`blocked`=`blocked`、`fail`=`excluded`；只有状态真的不一致才报 `corpus-vs-plan`。
   Missing process/profile/run is `unobserved` with the declaration or call that
   fills it, never a pass. **Process is decided in at most three key-node choices,
   not per part:** (1) the BOM `manufacturing` policy — a user-approved allowed
   set (`allowed` + `approvedBy`), (2) the `M:mix` summary of the printed parts
   (confirm the mix once, then record `mixApprovedBy`), (3) exceptions for parts
   outside the set. The agent
   assigns each part from the allowed set (`source: "policy"`); only an outside
   choice needs one user decision. A per-part confirmation loop is a design
   failure, not a rigorous workflow. An unconfirmed policy/recommendation is
   `unobserved`, and the plan asks **once**. **A plan pass is not a claim:** run
   the named tools, then `verify` / `cad_deliver` (`action: "audit"`).

   The plan's `A:assembly` row is the `validate_assembly` interference row. In a
   declared single-part scope (one direct part, no interfaces, no
   assembly/motion/retention in the declared scope) it becomes the `check_assembly`
   insertion row instead; the fit obligations are N/A and no second part is invented.

**默认回复被裁过（2026-12-01）。** `cad_deliver` (`action: "plan"`) 默认保留**全部 `fail` / `blocked` 行**；`unobserved` / `warn` 按 `(status, check)` 分组，每组给 `count`、`exampleIds` 和（当组内 `next` 一致时）`nextTemplate`，每组 2 个例子；`pass` / `exempt` 不占位置。`rowGroups` 覆盖所有 check 类别，`rowCounts` / `rowsOmitted` 给总数。`includeDetails: true` 回全量，`maxExamples` 可调（1–10）；只有 hard 行的小计划原样返回。


## 增量：改了版本后该重跑哪些检查？（`cad_deliver` action `affected`，2026-11-25）

`affected` 是 `audit` 的增量半边：按 changed/newest 版本列出已经引用它的 part-level 检查（fresh），以及只引用旧版本的检查（stale），并给出刷新它们的原子调用。manifest 级检查（assembly / motion）留在 `plan`，它们的新鲜度取决于契约，不是单个版本。

- `changed` 省略时取每个零件的最新版本。
- 它回答“这次改动实际让哪些证据失效”，不是“语料是否自洽”——后者仍归 `audit`。
- 改完零件先跑它，看哪些检查可以复用、哪些必须重跑；但 stale 的 manifest 级检查仍要重跑。

## 退役一次运行（`cad_deliver` action `retire`，2026-11-25）

`retire` 让一次运行不再算当前证据，但保留全部产物与历史；**不是删除**。用于：几何已被后续版本取代的失败 / 筛查运行，或声明错误已被重跑修正的运行。

- `reason` 必填；`undo: true` 撤销退役。
- 批量：用 `runIds: ["r006", "r007"]` 一次退役多个；`audit` 的 `runs.retireCandidates` 直接给出 stale run 列表和一条可复制的批量调用。
- 退役运行从 `audit` 的 failing / latest / stale 判定中排除，仍出现在 `runs.retired`。
- 几何仍是最新时，优先重跑同 subject 的 fresh run；只有这次运行永远不可能再成为当前证据时才退役。
