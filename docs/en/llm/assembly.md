# Assembly contracts: what datums, fits and the manifest can prove

[中文](../../llm/assembly.md) | English
> Long-form reference; short rules live in `skills/cad-assembly/SKILL.md`.

A green assembly check means the declared interfaces were machine-checked against their operators. It is not a statement that the parts are manufacturable, printable or strong.

## Writing the contract: one entry, a reason, and a revision

`assembly/assembly.json` is a **sealed contract**, not a scratch JSON file. The only write
entry is `cad_assembly` (`action: "write"`); generic `write`/`edit`/`apply_patch` to it is
refused by the CAD filesystem policy, and a direct edit made through a shell is rejected by
`assembly/assembly.seal` on the next read.

Every write needs:

- `reason` — why the contract is changing (non-empty; recorded in `assembly/changes/`);
- `expectedRevision` — the current revision (0 for `create`), returned by the previous
  write/check; a stale revision is refused rather than silently overwriting;
- `mode` — `create` / `merge` / `replace`.

`cad_assembly` (`action: "check"`) also returns the current `contractRevision` / `contractHash`; use that revision for the next write.

It returns `changeId`, `contractRevision`, `contractHash` and a structured `diff`
(children/interfaces/root mutations). Use `dryRun: true` to preview the diff without
writing. If a direct edit is detected, run `dsh-cad-contract rebuild` to restore the last
recorded revision, then re-read and write with the current revision. `dsh-cad-contract
verify` checks the seal and the change chain.

## The document shape: do not guess it — the validator prints it

The manifest is a contract with a published schema (`schemas/assembly-manifest.schema.json`).
An invalid document is rejected with **path-addressed issues** (`/root/kind: expected "assembly",
got ...`) plus a **minimal valid example** and the endpoint syntax. When that happens, fix the
named path; do not try another shape.

The minimum that parses (same as the example in every validation error):

```json
{
  "schemaVersion": 1,
  "name": "example",
  "unit": "mm",
  "up": "z",
  "root": {
    "id": "machine",
    "kind": "assembly",
    "children": [
      { "id": "base", "name": "base", "kind": "part", "version": "v001" },
      { "id": "beam", "name": "beam", "kind": "part", "version": "v002",
        "transform": { "translate": [0, 0, 50] } }
    ],
    "interfaces": [
      { "id": "I1", "a": "base.V-axis", "b": "beam.knife-edge",
        "type": "revolute", "severity": "hard", "check": "coaxial",
        "tolerance": { "min": -0.05, "max": 0.05 } }
    ]
  }
}
```

Four facts the shape does not make obvious:

- the node discriminator is `kind` (`"assembly"` | `"part"`), **not** `type`;
- interfaces sit on the node whose **DIRECT** children they connect (`root.interfaces`), and an
  endpoint is `"<childId>.<datumName>"` — a dot, not `:` or `/`;
- `tolerance: {min,max}` is the pass/fail criterion — **no tolerance means skipped, never pass**;
- a part node names its version with `version` (e.g. `"v003"`). A purchased part is
  `source: "stock"`: with a `version` it has geometry and is checked like any other part; with no
  `version` it is BOM-only and cannot be an endpoint.
- `process` on a part (or on the assembly root as the default) is
  `{id, source: "user" | "policy" | "agent", rationale?, confirmedBy?, confirmedAt?}`. The usual
  path is `source: "policy"`: the project has a top-level
  `manufacturing: {allowed: [{id}], approvedBy, mixApprovedBy?, preference?, delegate?}` — **one
  user decision on the allowed process set**, after which the agent assigns each part from that
  set; `mixApprovedBy` records the second decision (the `M:mix` summary). That is the 0–3 key-node
  model (policy, mix, exceptions), not a per-part confirmation loop. `source: "user"`
  is an explicit per-part decision; `source: "agent"` is a recommendation that needs confirmation
  unless an approved `delegate` policy covers it. An unconfirmed policy/recommendation is
  `unobserved` in `cad_deliver` (`action: "plan"`); it never runs a printability verdict on it. This is the field that
  lets "the user only has an FDM printer" narrow the allowed set once, instead of being asked at
  every part. The id vocabulary and the **supported / partial / planned** status live in
  [`processes.md`](processes.md): `allowed` is the decision space, an evaluator is a separate fact,
  and a planned process is recorded but reported `unobserved`, never a pass.

**Part datums: the version store is the authority.** For a `kind: "part"` endpoint, `a`/`b` resolve
against the datums the version declared (points/axes/planes/cylinders). A node's inline `datums`
array is an optional human hint and is often shorter — do **not** conclude an endpoint is dangling
from the inline list alone. When an endpoint resolves only against the version, `verify` reports
`model.datum-list-drift` as `info`; the model row stays `pass`.

## Kickoff alignment: `brief` (2026-11-14, extended 2026-12-02)

Settle the following with the user BEFORE the first part and write them into the root's `brief`;
the verification set is YOURS to derive, not a menu handed to the user. Then model:

- **buyVsMake** — gears, bearings, springs, motors, fasteners: bought or made. The default is to
  ASK, never to assume "make";
- **processes** — the SET of processes the user allows (multi-select: FDM / sheet metal / CNC /
  moulding). The user allows the set; YOU pick per part and record who chose it in that part's
  `process` (`process.source` already carries that provenance);
- **verify — you derive the set; it is not the user's checklist.** The contract and the object's
  function decide what applies: assembly (≥2 parts), manufacturability (every fabricated part) and
  review (every printed part) always apply; a revolute / prismatic / spring interface adds `motion`
  and `retention` (retention applies to EVERY assembly); a load path that ends in fracture or large
  bending adds `strength`; moving fluid adds `flow`; appearance only when asked. Retention fails
  when a part can translate out along one of its interface axes / normals, or when a 1 g run lets a
  part leave its place; `travel` is the engagement length + 0.5 (3.0 with no engagement) and must be
  echoed. **Silence is not a pass**: an applicable dimension that is neither verified nor exempted
  is `verify-unexplained`; an exemption states the holding / load mechanism + load + force budget
  (or "no load path") and the audit prints it. The user may ADD a must-run item; nobody removes one.
- **The budget (`budget.json`) is a criterion, not a contract**: it is not on `assembly.seal`'s hash chain, so editing it creates no revision. So that a verdict can still answer "which criterion was this judged against", `check_appearance` archives the budget WITH the run (`budget-snapshot.json`: path / sha256 / mtime / content) and returns `budget.hash` and `modifiedAt`; the run summary and the `[budget]` line carry the 8-hex prefix. This makes the criterion reproducible even in a workspace that is not a git repository. What is still missing is the budget file's own change history (who changed it, and why) — that needs a separate seal. A group's `exposure` (`exterior` / `mixed` / `internal`) is ATTRIBUTION only (declared vs measured), NOT an exemption switch: declaring `internal` removes the group from no criterion (Q4, settled 2026-12-02) — an exemption you can write yourself is not a check.
- **limits** (2026-12-02) — how big the design may get: `maxX` / `maxY` / `maxZ` in mm, as an
  OUTER EXTENT (hi − lo), not coordinates. A user can answer "it must fit a 600 mm drawer"; a
  `[lo,hi]` range would also fix an assembly origin the user never chose. Axes are OPTIONAL:
  "height ≤ 400" is a real answer, and an omitted axis is simply unconstrained. `source`
  (`space` / `mating` / `user-spec`) is optional too — only `none` is load-bearing: it separates
  "no limit" from "forgot". With no external
  limit at all, write `{source:"none", by, note:"why"}` — a blank is not a decision. It is a
  PREMISE, not a criterion, and it is NOT converted into the budget's `envelope`: an envelope is a
  POSITIONED box a human declares; size and position are different questions, and converting one
  needs exactly the origin assumption this avoids. Once declared, `check_appearance` compares the
  measured whole-scene extent (purchased parts included) against it and reports `sizeLimit`; an
  overrun reuses the budget's three states (group `整机`, direction `above`, `acceptedBy` required).
  Being WITHIN the box never turns `check` into a pass — only the box was measured.

**This is now a hard prerequisite** (2026-11-28; `limits` added 2026-12-02): session-bound
`cad_part`, `cad_check`, `cad_simulate` and `cad_assembly` (except `write`/`info`) refuse with
`BOM gate` when the `brief` lacks `processes` / `verify` / `buyVsMake` / `limits`.
`cad_assembly write` (which creates the brief), read-only `cad_inspect`/`cad_see`, `cad_session`
and `cad_python` are allowed; the emergency switch is `DSH_CAD_BRIEF_GATE=off`.

A `brief` is written WHOLE: `merge` replaces the whole object, not field by field, so a partial
brief is refused at the write (`write_assembly: a brief is written whole`), and a declared `limits`
cannot be silently dropped — remove it by writing `source:"none"` + `note`.

Every entry carries `by: "user"` or `by: "assumed"`. `cad_deliver` (`action: "audit"`) lists the assumed ones
(`info`) — an unasked assumption is how a delivery drifts from the brief.

**Part colour**: any child may carry `color` (`#rrggbb`). It is a COMMUNICATION label — not a
material, finish or spec: the panel's assembly view and playback render with it, so you and the
human are naming the same part. A part without `color` keeps the old palette (no invented colour);
reports, tables and contracts never use it. Worth setting when a machine has coaxial compound
gears or mating pairs, which are exactly the parts people misname by colour.

**`verify` is enforced; everything else is a record.** Declaring `motion` / `strength` / `retention` requires a
FRESH run of that kind citing the newest version, or `cad_deliver` (`action: "audit"`) is `blocked`
(`verify-required-motion` / `verify-required-strength`). **With no `brief` at all**, any
`转动副` / `滑动副` / `弹簧` interface makes `motion` required by derivation (`verify-derived` says
so) — the patch for the wind-up frog shipping with “未测 live simulation” in its README. Narrowing
the scope means YOU record an exemption with a reason (mechanism + load + budget); the audit then
prints `verify-waived`: that is a DECISION, never a pass. A must-run item added by the user cannot
be waived.

**Functional and whole-machine simulation delivery gate for multi-part projects (2026-12-22; both
required since 2026-12-24).** A manifest with two or more geometry part nodes carrying a `version`
requires BOTH a fresh PASS whole-machine simulation (`motion` / `physics` / `fluid`) covering every
geometry node and a fresh PASS functional simulation (same run kinds) covering a strict subset of the
geometry node versions, even when `brief.verify` does not name `motion`; missing them emits blocked
`whole-machine-simulation-missing` and/or `functional-simulation-missing`. If `motion` is already
required (or derived from kinematic interfaces), the stricter whole-machine motion/physics obligation
wins for the whole-machine side and the generic whole-machine finding is not duplicated; the
functional obligation still stands separately. A manifest whose geometry nodes all share one version
cannot express the split by version, so the functional obligation does not apply there. The machine
page's **Functional simulation** / **Whole-machine simulation** rows appear only when that category
has a run.

**State (2026-12-04; aligned 2027-01-01):** `skills/cad-assembly/SKILL.md` now states the current
implementation — declared verify kinds are enforced, kinematic interfaces derive `motion`, and
omitting `motion`/`retention` prints `verify-waived`; `verify-unexplained` and structured
exemptions (`verifyExcluded` / `verifyMust`) are not implemented yet.

## Insertion paths: `insertions` (2026-12-10)

An assembly check proves "the assembled pose does not interfere", not "the part goes in".
In v029 a bracket sat right above the shaft bore and blocked the shaft's downward path while
45 interface pairs were green; the universal joint's closed ear hole plus separate pin had only
ever been judged in its assembled state. `insertions` writes "how this part goes in" into the
contract, and the same `cad_assembly` (`action: "check"`) sweeps it.

**Shape.** Put it on the **part node** that moves; the direction only references that part's own datum:

```json
{ "id": "pin_py", "kind": "part", "version": "v012",
  "insertions": [{ "along": "销轴", "travelMm": 13 }] }
```

`along` must be an `axis` / `cylinder` in that version's `datums.json` (a name of THIS part, not
`part.datum`); a version with no datum uses `axis` (world direction; add `point` with a `twistDeg`)
and a `note` saying why there is no datum — a real path, not a waiver. `travelMm` is the distance from outside to the assembled pose, but
it is a MINIMUM: the checker sweeps along the axis until the part leaves the envelope of every other
part and reports that clear distance as `clearedAt`; a shorter declaration is refused (skipped), never
reported as free. `from` is optional (`+` / `-` relative to the datum's dir); when absent both sides
are tested and at least one must be clear.

**Required (2026-12-11).** Every part must have exactly one `insertions` entry or one
`insertionWaived`; `insertions: []` and more than one path are structural errors (search alternatives
with `plan_paths`, then write the chosen one). A missing path makes the check `fail` and the delivery
audit emits `insertion-missing`. Each path carries `by` (`user` / `agent` / `assumed`; absent = assumed)
and the audit lists assumed/agent
paths — a machine guess never reads as a user decision. Only four waiver kinds are legal: `no-geometry`
(no version/model.stl), `printed-in-place` (in a `printInPlace` pair; covered automatically),
`subassembly` (under a child assembly), `no-solid` (mesh cannot be swept; the check reads the mesh,
so a watertight solid claiming no-solid is rejected — it cannot hide a blocker). `by` must be `user`;
a part with geometry cannot be waived because the agent did not find a path. A one-part assembly is
short-circuited to `free` (`clearedAt: 0`) and still needs a path.

**Subassembly units (recursive).** Every non-root assembly is a unit at its parent level: it needs one
`insertions` path (world `axis` only — an assembly has no datum), and its DIRECT children (parts or
deeper assemblies) each need their own path/waiver at that unit's level. The unit is merged with
`merge_solids` under its nested `transform` into one rigid body and swept like a part at the parent
level. The check recurses: the root level checks how the whole subassembly enters; the unit level checks
how its leaves go into it. `plan_paths` plans per level too (a leaf spec is routed to its own level).
There is no separate `assemblyStage` field — the levels ARE the stages. A missing unit or internal path
is a coverage `missing`.

**Groups (`attachedTo`).** A part can say `attachedTo: "host"`: it is assembled onto the host BEFORE
the group enters and travels with it. It needs no top-level path; coverage counts it as `grouped`.
Membership is transitive (only the root host moves); a member cannot also declare
`insertions`/`insertionWaived`, attach in a cycle, or double up with `printInPlace`. The check unions
host+members into one world-space rigid body (`merge_solids`) before sweeping; `plan_paths` offers
candidates only for the host, never for a member.

"Clear" is relative to the assembly envelope, not to pairs: a part sitting in a cavity with clearance
touches nothing yet is still inside the box — so "no contact" is not "outside"; only leaving the
envelope is.

**Four verdicts.**

| Verdict | Meaning | Effect |
|---|---|---|
| `free` | the declared side is clear all the way at the assembled pose | pass |
| `blocked-until` | not clear at the pose, but a later removal step clears the SAME axis | reports the **minimal** witness order; **not a defect** |
| `blocked` | no step clears that axis | hard failure: the run goes red and delivery is blocked by `latest-assembly-check-failing` |
| `skipped` | no mesh / unplaceable pose / missing datum / travel too short | not coverage; audit `insertion-skipped` |

`blocked-until` matters: with the bracket as a separate part the pose is still blocked, yet
`order.removedBefore` is minimized to a 1-minimal set (every listed part is necessary; `minimized` /
`checks` say so), so a base that does not have to move is not listed as a witness.
"shaft first, bracket last" is a valid order; reporting it as a failure would reject a correct
design. **Only `blocked` demands a redesign**, and it reports the closest blocker and distance on
each blocked side.

**What it promises.** Only "a straight segment along that axis, at the pose recorded in the
manifest". Twist, multi-segment paths, order optimality, tolerances, flex, gravity and press-fit
mechanics are not tested; `free` is not "it assembles", only "this path has no geometric obstacle".
The report carries that sentence as `insertionScope`.

**Seats that are meant to interfere (`pressFit`).** Declare
`pressFit: { kind: "press" | "thermal", bandMm, maxVolumeMm3 }`: interference is allowed only within
`bandMm` of the assembled pose and only up to `maxVolumeMm3`.

| Case | Verdict |
|---|---|
| every overlap <= 0.5mm3 | pass (contact noise) |
| inside the band, declared, <= cap | pass, and the measured volume is echoed |
| inside the band, declared, > cap | **warning, never a block** ("declared 5, measured 24.1") |
| inside the band, NOT declared | **blocked** (with a declare-pressFit hint) |
| beyond the band (mid-path) | **blocked** (the declared scope does not hold — not a number mismatch) |
| inside the band but growing beyond the home overlap (pressing into material) | **blocked** (that is a collision, not a seat) |

With `twistDeg`, `pressFit` also covers the LOCKED pose (a press face held against a neighbour): a static
preload is not transient, and `snapFit` cannot cover it. `bandMm` and `maxVolumeMm3` are USER decisions; the engine invents no product threshold. 0.5mm3 is a
measurement-noise tolerance only. An over-cap warning surfaces as an `insertion-warning` (warn) in
`cad_deliver audit` and does not block delivery.

**Configuration moves (`openedBy`).** Some paths need a joint turned first (a screw behind a fan
blade): the blade is not removed, only rotated. Declare
`openedBy: [{ joint: "J_blade", part: "blade", angleDeg: -90 }]`; `joint` is a `转动副`/`滑动副`
interface id in the manifest and `part` one of its endpoints. Two checks:

1. **the pose itself**: it must not interfere with anything (a "clearance pose" that hits the housing
   is not a solution);
2. **the path**: sweep the target's axis with that part in place.

| Case | Verdict |
|---|---|
| pose valid, path clear | pass, and `openedBy` is echoed |
| wrong angle, path still blocked | not free |
| the pose itself interferes | **blocked** ("the pose itself interferes") |
| joint/endpoint/datum missing | `skipped`, never guessed |
| blocked by a part that has a joint, no declaration | blocked (or `blocked-until` when that part is removable), with a declare-openedBy hint |

`needsPose: true` in the result means the pose is REQUIRED (the removal order/explosion must pose
first). v1 supports one pose per part and rotation only; unscrewing while turning is not modelled.

**Assembly order `assemblySequence` (2026-12-16).** Each assembly node (root / subassembly unit) may
declare `assemblySequence: ["housing", "bearing_bottom", ...]`: direct-child ids for that level in
**installation order**. List only installable steps (`free` / `blocked-until` parts or subassembly units);
do not list `attachedTo` members, `printInPlace` parts, `insertionWaived` parts, or `blocked` / `skipped`
parts. A unit is one step at its parent level; its internals are ordered by that unit's own
`assemblySequence`. Contract writes validate the structure (assembly node, array, unique, direct
children); `check_assembly` validates that it covers every installable step exactly once and agrees with
each `blocked-until` row's `order.removedBefore` constraint (if B's `removedBefore` contains R, assembly
must install B before R); an invalid declaration fails the check. The report always carries
`assemblySequence: { source: "declared" | "check", steps: [{step, part}], issues? }`: a valid declaration
is `declared`; when omitted the check reverses the validated removal sequence and marks it `check`; a
rejected declaration keeps its `issues` and fails. Only older reports without the field fall back in the
panel, labelled as legacy.
The report also preserves the hierarchy as `assemblyLevels: [{ id, parent?, children, assemblySequence? }]`
(root first, subassemblies in tree order; each level carries its own order and direct children), and
every `insertions[]` row carries `levelId` (the level id whose direct child it installs; the root id for
top-level rows). Reports without these fields still fall back to a flat root plan and are labelled
legacy in the panel. The assembly view can play one component independently or the continuous
component-inside-then-component-to-component sequence; the contract bench lists assembly step groups
that expand to their parts. These are presentation layers and do not change check or delivery-gate
evidence rules.

**Operator accessibility `operatorAccess` (MOT-01, 2026-12-21).** An optional top-level array,
independent of `simulate_motion`: zero part interference does not prove that a hand can grip a
control or reach it from outside. Each manual control declares a grip cylinder, hand clearance,
forearm corridor and operating sweep; `check_assembly` checks it geometrically per sampled pose
and reports `operatorAccess[]` plus `summary.operatorAccess` in the assembly-check report. Failure
makes the assembly check fail; skipped keeps it `check`; no new claim kind is added.

```json
"operatorAccess": [{
  "id": "crank",
  "part": "crank",
  "grip": { "datum": "握柄中心", "axis": [0, 1, 0], "radiusMm": 6.5, "lengthMm": 20, "offsetMm": 7 },
  "hand": { "radialClearanceMm": 25, "lengthMm": 40 },
  "forearm": { "direction": [0, -1, 0], "radiusMm": 35 },
  "sweep": { "type": "revolute", "anchorMm": [56, 56, 56], "axis": [0, 1, 0], "from": 0, "to": 360 },
  "samples": 36
}]
```

- `grip.datum` is a datum in that part version's `datums.json` (point / axis / plane / cylinder).
  A point datum requires a WORLD `grip.axis`; an axis/cylinder datum supplies its own direction;
  a plane uses its normal. `offsetMm` shifts the grip centre along its axis.
- `hand` is the coaxial annular clearance around the grip: outer radius
  `grip.radiusMm + radialClearanceMm`, axial length `hand.lengthMm`. `forearm` is a cylinder of
  radius `radiusMm` from the grip centre along the WORLD `direction`, extended beyond the assembled
  AABB. Both subtract the grip cylinder. `part` and its `attachedTo` members move with `sweep`;
  every other part stays at its manifest pose. The first intersection is reported as
  `firstCollision: { at, part, volumeMm3 }`.
  `samples` is 24–240 (default 36); fewer are rejected by validation.
- Passing means the declared rigid gauge was not blocked anywhere in the declared travel. It does
  not model finger joints, grip force, comfort, other parts moving simultaneously, or operator-size
  variation. It does **not** require the handle to protrude outside the enclosure (a recessed
  handle with a clear path can pass), and it does not change `brief.limits`. Electrical output
  (LED/USB/power generation) remains a bench-test item, never proved by this check or motion
  evidence. Existing examples are not retroactively given a verdict: declare `operatorAccess` and
  re-run the check.

**Which path does the exploded view use?** The machine demo reads the latest assembly-check report:
a declared `insertions` entry that is `free` / `blocked-until` flies out along its outward direction
(`removalDirection`, else `axisWorld` signed by `entrySides`) by `max(clearedAt, its own extent along
that direction)`; `openedBy` service poses turn with the explode slider from 0 to the declared angle;
`printInPlace` parts stay put. The exploded view and the assembly view (machine-bar entries **Exploded
view** and **Assembly view**) share one path extraction (`assembly-path.ts`); the assembly view plays the
paths in reverse as a step animation according to `assemblySequence` (including reverse `retract` /
`unseat` / `twist` phases). Without a report the view falls back to the geometric (bounding-box) guess.

**Printed already assembled (`printInPlace`).** Some parts come off the printer already assembled (a
pin in a sleeve, a hinge) and are not assembly steps. Declare it at the manifest root:

```json
"printInPlace": [{ "a": "pin", "b": "sleeve", "gapMinMm": 0.2 }]
```

- they are ONE printed object: never in the removal sequence, never removed to clear another part;
- `gapMinMm` is the process minimum (from the process profile, written into the contract by a human);
  the check measures the pair's minimum distance — smaller → **fail** (the printer fuses it), an
  intersection → fail (one lump);
- this is how "not separable" is expressed: a part blocked only by a printed pair is `blocked`, not
  `blocked-until`.

**Bayonet / twist-lock (`twistDeg`).** A guard or motor door that must be turned before it pulls:
`{ along, travelMm, twistDeg }`. The check samples the rotation about the same datum axis (8 steps) to
prove the turn itself does not collide, then sweeps the twisted part along the axis; the wrong way or no
twist does not pass, and a twist that sweeps through a rib is blocked. The exploded view turns first and
then pulls, proportional to the slider.

**Pre-travel (`unseatMm`).** A preloaded joint often needs a small release first: `unseatMm` moves
along the same axis (positive = pull out, negative = push in) before the twist/pull. The unseated pose
itself must be collision-free (else blocked); the exploded view moves it out, turns, then pulls.

**Two-phase retract (`retract`).** A radial detent pin must come out sideways before the axial pull:
`retract: { along|axis, distanceMm, note? }`. The check bakes the retract pose and requires it to be
collision-free (else blocked), then sweeps along the main axis from there; the result carries `retract`.
Mutually exclusive with `unseatMm` (both are pre-travel); `axis` needs a `note`. One retract segment
only — no polyline/obstacle path.

**Elastic snap (`snapFit`).** Some joints deform elastically while turning OR pulling straight past a
detent: declare `snapFit: { maxVolumeMm3, by: "user" | "assumed" }` to allow transient interference
during the twist or the pull up to that volume. `by` is required: this is a process decision, an agent
can only mark it `assumed`, and the audit lists it. The check reports the measured peak; the STRAIN is
not verified (geometry cannot). The start and the locked/cleared end must still be clear; over-cap is a
warning (not a block), and undeclared interference still blocks. The audit ALWAYS echoes `cap / measured`;
`assumed` or `cap > 10 × measured` each adds a warn — not a new pass/fail threshold, just making a
"declared 1000, measured 49" gap visible.

**Static contact (`validate_assembly`'s `contacts`).** A seat, a sliding face or a clamped joint is closer
than the process clearance by design: `contacts: [{a, b}]` declares those pairs as INTENTIONAL CONTACT, so
`too_tight` becomes `ok` (`contact:true`) while interference still fails; `clearanceThreshold` stays the
caller's choice. Do not express contact by lowering the threshold to 0 — that switches the criterion off.

**How to search a path.** `cad_assembly` action `plan_paths`: the agent gives candidates (datum/axis,
side, twist/unseat/snap) and the engine answers in ONE call with free/blocked, clearedAt/blockedAt,
blockers and the twist peak. The continuous parameters belong to the engine; the agent picks and
explains. `free` is still necessary only — write the chosen path into the contract and re-check.

**When to declare.** EVERY part must (see "Required" above): one `insertions`, one `insertionWaived`,
or `attachedTo` to travel with a host. There is no "no declaration = no check" path. Fixture semantics
such as "the base is held" belong to `cad_check` (`action: "retention"`)'s `ground`, not to the contract.

## Where this sits in the delivery discipline (updated 2026-10-20)

`cad_assembly` (`action: "check"`) is a **delivery tool**: `cad_assembly` (`action: "validate"`) measures, this one judges against
the contract. Read its **`judgement`**, not `overallStatus`:

| what happened | judgement |
|---|---|
| any `hardViolation` | **excluded** — a witness contradicts the contract |
| any `skipped` or `intentFlag` | **difficult** — an interface nobody evaluated, or a soft signal. A skipped check is exactly "unevaluable" and never a pass |
| none of the above | **not-excluded** — no counter-example; never "ok", never "safe" |

`judgedBy` breaks those counts down so the reader does not have to re-count the arrays.

**The default reply is trimmed (2026-12-01).** `cad_assembly` (`action: "check"`) keeps at most 20 rows per list: `hardViolations` / `intentFlags` / `skipped` / `features` in manifest order, and `undeclared` nearest-gap first; each capped list reports `*Omitted`. `includeDetails: true` returns every row, and `maxItems` changes the cap (1–100). `summary` / `judgement` / `judgedBy` are unchanged.

**The default reply is trimmed (2026-12-01).** With more than 8 pairs, `cad_assembly` (`action: "validate"`) returns only the worst 8 + `pairSummary` (pair count, interference/too-tight counts, worst clearance, max interference) + `pairsOmitted`; `includePairs: true` returns every pair, and `maxPairs` changes the cap (1–50). With 8 or fewer it returns the legacy value unchanged. The full `pairs` list is still in the run's `report.json`. The trim is facade-side; the legacy tool contract is unchanged.

**`cad_deliver` (`action: "preflight"`) runs the assembly job itself** — the same `runAssemblyCheckJob` as
`check_assembly`, reusing a fresh assembly-check witness when the versions and manifest/contract hashes
match the current contract. A missing manifest is not a pass. You can still run `cad_assembly` (`action: "check"`)
yourself and cite it as an `assembly` claim; a claim with no fresh check comes back as
`claim-without-evidence`, which is the gate working, not an error.

## Facts that are not obvious from the tool descriptions

- **`cad_assembly` (`action: "check"`) reports the operator it actually ran.** `check` is the
  declared `check`, else the type-derived operator: `紧固` runs `diameter-match` (not a blanket
  `distance`), while `间隙`/`贴合` run `distance`. If you cite a check, cite that field.
- **`cad_assembly` (`action: "check"`) machine-checks seven operators.** `distance` is datum-kind
  aware: **plane/plane → perpendicular plane distance** (lateral anchor offset is
  not a gap), **plane/point → point-to-plane**, anything else → point-to-point.
  `diameter-match` (`datum_cyl`) is pure geometry. `coaxial` measures the
  offset between two axis datums (line-to-line) and flags non-parallel axes —
  the operator for "these two bores line up". `motion-clearance`
  evaluates the static distance AND records whether motion was evidenced, so
  cite the run that proved it: `"evidence": {"runId": "r020"}` (legacy
  `"params": {"runId": "r020"}` is still accepted). A cited run that is missing,
  not a motion run, or not passing turns the interface into a hard-violation. `spring-preload` computes force = stiffness × (free length −
  measured installed length), so it needs `params.freeLengthMm` and
  `params.stiffnessNPerMm` and the spring's **own two ends** as `a` and `b`.
  `spring-behaviour` is the richer axial-spring check: it measures the installed
  length and reports deflection, force, direction, solid-height clash, travel,
  and the force at the travel endpoint (not just the installed preload), plus a
  slenderness attention. Its `elastic` object is the general envelope
  (`behavior`, `standardId`, `direction`, `freeLengthMm`, `stiffnessNPerMm`,
  `solidHeightMm`, `outerDiameterMm`, `guided`, `forceBudgetN`,
  `requiredTravelMm`, `stiffnessTolerancePct`, `source`). `standardId` fills only
  fields the manifest did not declare; explicit fields win. It always reports an
  order-of-magnitude band (`forceDecadeN`, e.g. 18.7 N → `[10, 100]`), plus a
  k-tolerance band when `stiffnessTolerancePct` is declared. It compares against
  the **user-declared** `forceBudgetN` / `tolerance` / `requiredTravelMm`; with none of those it comes
  back `skipped`, not passed. When `direction` + `requiredTravelMm` allow it, it
  reports `forceAtTravelN` and checks that endpoint force too — the installed
  preload is not the force at full press. It never invents child/adult or product
  thresholds.
  `standardId` is a **curated spring seed catalogue**, not the 99-item `library/`
  standard-parts catalogue (`docs/en/llm/library.md`): the seed is deliberately small (the
  pen spring is the first entry). An entry is added only for a purchased, reused part with a
  source/tolerance; self-designed flexures stay formula/family checks; a one-off stays
  `skipped` + agent.
  Explicit manifest fields win; an unknown id is a validation error, never a
  silent fallback.
  `snap-fit` is the **snap-fit** operator: `lobeCount`, `lobeWidthMm`,
  `lobeThicknessMm`, `leverArmMm`, `radialInterferenceMm`, `youngModulusMPa`,
  optional `leadAngleDeg` / `frictionCoeff` / `retentionAngleDeg`, and the
  user-declared `forceBudgetN` (insertion) / `maxStrainPct` / `retentionLoadN`.
  It reports a beam-model radial force, wedge-model insertion force, root strain
  and self-lock; its default output is one headline + worst + `nextLook`, with
  the L2 utilization rows behind `detail: "checks"`. The beam model is an
  upper-bound estimate, not a contact simulation; complex undercuts/self-contact
  are outside its domain. Anything else is reported as `skipped` — and the skip
  text says what would make it checkable. Do not read a green verdict as
  "everything in the manifest was verified"; read the `skipped` list.
- **A meshing angle is a `pose`, not a `transform`.** A part that must sit at a
  engagement/tooth phase (gear in its rack, cam on its lobe) gets
  `"transform": {"pose": {"datum": "<axis datum>", "angleDeg": -40.1}}` in the
  manifest node: the part rotates about its OWN datum axis and the datums follow.
  A whole-part `rotate` would also swing the D-flat, the keyway and every anchor
  with it — microscope3 rejected that route for exactly that reason.
  `cad_assembly` (`action: "validate"`) parts accept the same `pose` argument.
- **A threshold is a choice, so the report states it.** The `clearanceThreshold` of
  `cad_assembly` (`action: "validate"`) (default 0.75mm) decides what counts as "too tight", and
  `adjacencyThresholdMm` on `cad_assembly` (`action: "check"`) decides what counts as "near" in the
  undeclared-pair discovery. A 1.0mm deliberate gap is invisible at 0.75: raise
  the threshold when the design keeps clearance gaps you want listed, and say
  which threshold a verdict came from. Printed threads polygonise: a sub-µm³
  interference residual is discretisation, and `interferenceEpsilonMm3`
  (default 1e-3) tells `cad_assembly` (`action: "validate"`) where residual ends and clash begins.
- **An imported part has no datums until you declare them.** Generated parts get
  them from `datum()` / `datum_cyl()` in their SCAD; an STL carries none, so
  either the `datums` argument of `cad_part` (`action: "import"`) or `cad_assembly` (`action: "datums"`) afterwards makes the
  part an interface endpoint. `cad_assembly` (`action: "datums"`) in write mode creates a NEW version
  (the mesh is copied, not changed) — point the manifest at the returned id.
  Without either, the part is still fully measurable and assemblable, just not
  *addressable* by `cad_assembly` (`action: "check"`).
- **Stock (purchased) parts WITH a version are ordinary parts.** Give the node a
  version (import, library release, or a copied vendor model) and it is measured,
  checked for interference and usable as an interface endpoint — `source:
  "stock"` only marks it purchased (no printability/process expectations). A
  stock part **without** a version is BOM-only: no geometry, no endpoint, and
  its influence must be folded into the surrounding datums.
- **`features` are CHECK-ONLY declarations.** v1 supports `hole-pattern`:
  `{kind:"hole-pattern", axis:[x,y,z], centerMm:[x,y,z], pcdMm, count,
  diameterMm, toleranceMm?, through?}` on a part node. `cad_assembly` (`action: "check"`) compares
  the declaration with the version's mesh via `cad_inspect` (`action: "features"`) and reports
  missing/off-PCD/wrong-diameter/not-through holes; it **never generates
  geometry** from the declaration. A BOM-only stock part's feature is
  `skipped`, not passed, and a skipped feature makes the judgement `difficult`.
  v1 matches holes that `cad_inspect` (`action: "features"`) reports on **planar faces**; it checks
  count / PCD / diameter / axis / through, **not angular spacing**. A hole whose
  opening is on a curved surface is outside v1, and an even angular distribution
  still needs a datum/coaxial interface if orientation matters.
- **Undeclared adjacency is a feature, not noise.** A warning about a
  near-touching pair that is not in any interface means the manifest has a gap:
  either declare the interface or move the parts apart. It is the one check that
  catches what nobody thought to declare.

## One part, one version; rolling one part back (2026-12-03)

- **A contract may cite one version per part.** A node names a `version`, not a part; the part is one hop away (`version.partId`). Two nodes citing v012 and v013 make the design half old and half new. `cad_assembly write` **refuses** such a contract, and the delivery audit raises `mixed-part-versions` as **blocked** (hand edits included). Two different shapes are two parts: separate names, separate version chains.
- **Rolling one part back**: `cad_part revert {versionId}`. It does not move a pointer back — it **appends a new version carrying the old geometry** (byte copy, `source.kind="revert"`) and re-points **every** contract node of that part in the same call. The new version has no runs, so the checks must be re-run: a rollback is never an exemption, that is the point. Refused for a retired part (redraw it), a part outside the contract (a variant is not a rollback — use `generate`), a version a merged body was built from, and a version that would lose an interface datum. `dryRun:true` shows the plan before anything is written.

## Traps that have cost real iterations

- **A coaxial claim checked as two points is not checked.** Two well-chosen
  points pass while one bore is tilted. Interfaces about alignment use
  `"check": "coaxial"` with `datum_axis`/`datum_cyl` endpoints — it measures
  axis-to-axis offset AND flags non-parallel axes.

- **“Process X can only do Y” is a constraint to confirm, not a conclusion.** The
  reducer session never asked about purchased parts or which processes were allowed,
  and took “FDM, therefore a worm drive” as a premise — the design space was narrowed
  silently and only surfaced as rework. A constraint you inferred has to name what it
  eliminates and hand the options back to the user; `brief.processes` records the SET
  the user allows, not one process.

## Early sweep screen (2026-11-25)

- **`cad_check` (`action: "sweep"`) is the pre-motion screen.** Give one moving
  version, the static versions, and a declared joint range (`revolute` degrees or
  `prismatic` mm). It computes a continuous swept AABB envelope, then closest-point
  clearance samples, and refines only where clearance is below `2×minFeatureMm` until
  the arc step is `<= minFeatureMm/2` or `maxSamples` is exhausted.
- **It returns `collision` / `suspect` / `uncovered` / `clean`, not a delivery
  verdict.** `uncovered` means the budget ran out before the target arc step; never
  read it as clean. A positive clearance is not a pass.
- **The declared range is the assumption.** If the real linkage swings less, the
  screen can be conservative; if it swings more, the screen proves nothing. State the
  range, then run `cad_simulate` (`action: "motion"`) for the pass/fail timeline.

## Interface suggestions (`cad_assembly` action `suggest`, 2026-11-25)

The assembly check reports “52 undeclared” but not which datums to use, so every contact had to be hand-written. `suggest` runs the same adjacency pass, reads each part's datums, and proposes **ready-to-edit interface templates**: a distance interface with the measured gap and a symmetric tolerance.

- The template is a starting point: it uses the first point datum (or first axis/plane/cylinder) on each part, so review the chosen datums.
- It **never writes the contract**; write through `cad_assembly` action `write`.
- `skipped` names pairs it could not template (missing datums, etc.), not passes.
- Threshold defaults to 0.75 mm; `maxSuggestions` defaults to 20 (max 60).
