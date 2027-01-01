[中文](../../llm/delivery.md) | English

# Delivery discipline: claims, evidence and coverage

> Long-form reference; short rules live in `skills/cad-toolbox/SKILL.md`.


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
  `Deferred (NOT delivered, not a pass)`.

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
(`note` ≤ 200 chars) and pins **one version** into this conversation's attention list. A fresh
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
   part. Two microscope deliveries were “all green, obviously fake in the image” because they skipped this step.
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
   old version.** Merged rigid bodies (`cad_part` (`action: "merge"`)), `cad_simulate` (`action: "physics"`) /
   `cad_simulate` (`action: "motion"`) / `cad_assembly` (`action: "validate"`) runs, and `cad_assembly` (`action: "check"`) reports are
   all **pinned to a specific version** (run `sourceVersionIds`, manifest node
   `version`, interface `params.runId`). After a part becomes `vNNN+1`, old
   results do not follow — they still say “exists, green, passed”, but describe
   **geometry that no longer exists**. Before delivery:
   - rerun every whole-machine artifact (merged body, physics/motion simulation,
     assembly validation), or state explicitly which version it is based on and
     why it is still valid;
   - update manifest nodes/interfaces that point at the old version, then rerun
     `cad_assembly` (`action: "check"`) (a run citing a superseded run reports `SUPERSEDED`);
   - never cite an old green run as evidence for the current version — **evidence
     expires with the version it cites**. Test: before saying “passed”, ask
     “which version did it verify?”

5. **A whole-machine claim must be backed by a whole-machine run.** A physics or
   assembly conclusion covers the parts that were IN that run and no more:
   microscope5's delivered “whole machine” evidence included seven single-part physics
   runs, while the 16-part assembly never once passed. Before saying “the whole machine”, check the run's part list — if it is not the full delivered
   set, the claim is about a fragment, and you say so or you re-run it over
   everything.
   **Whole-machine motion evidence** uses the manifest's geometry part NODES (nodes carrying a `version`) as its denominator (node count, not a hand-picked “moving parts” list or the number of versions in the store); only a motion/physics run covering every one of those nodes counts as whole-machine motion evidence. A partially covering run (e.g. the hand-crank generator's 4/26) is functional/subassembly simulation: the machine page lists it under Functional simulation with `n/N` and it cannot clear the `verify-required-motion` gap from `brief.verify: motion` (or motion derived from kinematic interfaces). A motion claim in `claims.json` may still scope itself with explicit `versionIds` (checked as exact); it proves that scope, not the whole machine.
   In addition, a manifest with **two or more geometry part nodes carrying a `version`** makes BOTH simulation categories unconditional delivery-gate requirements, each needing a fresh PASS `motion` / `physics` / `fluid` run: (1) **whole-machine simulation** covering every geometry node version (blocked `whole-machine-simulation-missing`; if `brief.verify` already requires motion, the stricter whole-machine motion/physics obligation wins and this generic finding is not duplicated), and (2) **functional simulation** covering a strict subset of the geometry versions (at least one, not all; blocked `functional-simulation-missing`). A whole-machine run does not replace a functional run, and vice versa. When all geometry nodes share one version the split cannot be expressed by version, so the functional obligation starts at two distinct geometry versions. The machine page's **Functional simulation** / **Whole-machine simulation** rows follow the evidence: a category with no run has no row, and an empty entry or the machine preview must not impersonate it.
   `verify` and `delivery-audit` use the same rule for explicit `claim.versionIds` (exact; audit falls back to newest versions + any only when `versionIds` is absent).
6. **A mechanism must be able to fail the contract.** If parts move relative to
   each other (gear/rack, slide, hinge, cam), the manifest declares revolute /
   prismatic interfaces with `check: "motion-clearance"` citing a motion run.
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
**The default reply is trimmed (2026-12-01).** `cad_deliver` (`action: "audit"`) keeps **every `blocked` finding**, caps `warn` / `info` at 10 combined, and caps the `runs.failing` / `runs.stale` / version / contract / visual / unregistered evidence lists at 10 each, with `*Omitted` and `findingCounts`. `includeDetails: true` returns everything, `maxItems` changes the cap (1–100); a corpus under the cap is returned unchanged.

8. **Start the delivery round with the read-only plan, not with a tool hunt.**
   `cad_deliver` (`action: "plan"`) derives a plan from the BOM/ICD, parts roles, claims and the run
   graph. Each row names the target, the check, the witness (run/check), where to
   look and the atomic tool call that would fill a gap. It runs no CAD and writes
   no run. `planVerdict` is scoped to the process you pass (or the per-part
   `process`); `corpusVerdict` is the audit. When they differ, the plan says so —
   usually the audit is counting a run under a process the plan does not claim.The two are compared by STATE, not spelling: `pass` = `not-excluded`, `warn` = `difficult`, `unobserved`/`blocked` = `blocked`, `fail` = `excluded`; `corpus-vs-plan` fires only on a real disagreement.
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

**The default reply is trimmed (2026-12-01).** `cad_deliver` (`action: "plan"`) keeps **every `fail` / `blocked` row**; `unobserved` / `warn` are grouped by `(status, check)`, each group carrying `count`, `exampleIds` and (when the `next` values agree) `nextTemplate`, with 2 examples per group. `pass` / `exempt` are dropped. `rowGroups` covers every check category, `rowCounts` / `rowsOmitted` keep the totals. `includeDetails: true` returns the full board, `maxExamples` changes the examples per group (1–10); a hard-only plan is returned unchanged.

## Incremental: which checks did this change invalidate? (`cad_deliver` action `affected`, 2026-11-25)

`affected` is the incremental half of `audit`: per changed/newest version it lists the part-level checks that already cite it (fresh) and those that only cite an older version (stale), plus the atomic calls that would refresh them. Manifest-level checks (assembly / motion) stay in `plan` — their freshness depends on the contract, not on one version.

- Omit `changed` to use the newest version of every part.
- It answers “which evidence did this change actually invalidate”, not “is the corpus coherent” — the latter still belongs to `audit`.
- Run it after a part update to see which checks can be reused and which must be rerun; stale manifest-level checks still need a re-run.

## Retiring a run (`cad_deliver` action `retire`, 2026-11-25)

`retire` stops a run from counting as current evidence while keeping every artifact and its history; **it is not deletion**. Use it for a failure/screen whose geometry a later version replaced, or a declaration error that a re-run fixed.

- `reason` is required; `undo: true` clears the retirement.
- Batch form: `runIds: ["r006", "r007"]` retires several runs in one call; `audit` exposes `runs.retireCandidates` with the stale run ids and a ready-to-copy batch call.
- Retired runs are excluded from `audit`'s failing/latest/stale verdicts and still appear in `runs.retired`.
- When the geometry is still current, prefer a fresh run with the same subject; retire only when the run can never become current evidence again.
