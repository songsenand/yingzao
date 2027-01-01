---
name: cad-toolbox
description: "CAD router: the three job groups, the 9-surface map (61 ops), conventions, and the delivery rule. Load first; depth lives in the four job skills and ../../docs/llm/."
whenToUse: "Any CAD work, before choosing a tool. Start here even when you think you know which tool you need."
---

# CAD toolbox: which tool, when, and how to spend a round

> The model sees 9 surfaces. Legacy names (`project_info`, `render_part`, …) are internal and not callable.
> Call shape: `cad_session` / `cad_part` / `cad_assembly` / `cad_check` / `cad_simulate` / `cad_inspect` / `cad_see` / `cad_python` / `cad_deliver` + `action` + `args`.

Nine job surfaces, three job groups. Pick the group first: the group determines what the output may mean. `instrument` is a tool class, not a fourth job.

| Group | Question | Tools | Output may be | Effect |
| --- | --- | --- | --- | --- |
| **Deliver** | Can this ship? | `cad_deliver` (`plan` / `preflight` / `audit`) · `cad_check` (`printability` / `sheet2d` / `turning` / `cnc` / `edm` / `parts`) · `cad_assembly` (`check`) | excluded / difficult / not-excluded + witness | can block delivery |
| **Detect** | Where should I look? | `cad_check` (`sweep` / `appearance`) · `cad_inspect` (`analyze` / `attention`) · every tool's `attention` field | coordinates + \|u\| + an actionable observation | never blocks, never silent |
| **Simulate** | What happens under this case? | `cad_simulate` (`stress` / `motion` / `physics` / `lbm` / `lbm-fluid` / `fluid`† / `hotspots`) | directional reading + reliability + evidence | produces evidence, does not decide delivery |

† `fluid` (MPM) is deprecated; use `lbm-fluid` for new fluid questions.

`instrument` groups the reading/coordinate/contract writers (`cad_inspect` (`measure` / `features`), `cad_part` (`generate`), `cad_see` (`render`), `cad_assembly` (`write`), …). It is not a delivery judgement; keep it separate from the three job groups when declaring `groups`.

## Rules

0. **Discover from the tool, not from source.** `cad_session({ action: "help" })` with no `op` returns the compact index of all nine surfaces, their ops, required fields, one runnable example, the process catalog ids, the shipped profile ids, and the recurring traps. Use `cad_*` `help` with an `op` for that op's full fields/notes; do not read `dsh-cad-harness/src` to learn a call shape.
1. **Start with the delivery checklist.** `cad_deliver` (`plan`) is read-only and derives one row per gap from the BOM/ICD, roles, claims and the run graph. Follow its `next`, then run `cad_deliver` (`audit`) with your claims. A plan pass is not a claim. The default reply keeps every hard row and groups attention by check (`rowGroups`); `includeDetails: true` returns the full board.
2. **Read `not-excluded` as "no counterexample found".** `difficult` means the margin is inside measurement noise: state what you saw and why you accept or reject it. Report findings in those terms rather than as "ok" or "safe".
3. **Make claims carry evidence.** Declare `strength` / `motion` / `retention` / `assembly` / `manufacturability` / `appearance` / `review` / `flow` through `cad_deliver` (`audit`). The newest version of every printed part gets a fresh top+iso `cad_see` (`review`) with a note. Mark geometry that is not made here with `cad_part` (`role`): `stock` / `purchased` / `research`. The default audit reply keeps **every `blocked` finding** and caps the rest (`includeDetails: true` for the full list).
4. **Use detection to aim attention.** A location in `attention` or `nextLook` is where to look next; record what you saw there and let the check decide the verdict.
5. **Declare the load case.** Stress needs material, supports and loads; motion needs joints and drive; fluid needs the medium and boundaries. Read directional trends and reliability, not a safety factor.
6. **Register geometry that a human or a tool must see.** `cad_part` (`generate`) and `cad_part` (`import`) create versions; the panel and every geometric tool read versions, not loose STL files. Batch experiments may stay on disk when you state the path and reason; `cad_deliver` (`audit`) lists unregistered geometry.
7. **Use the catalogue for standard parts.** `cad_part` (`library`) lists, gets and imports the 99 bundled specs (`op: "list" | "get" | "import"`). Display is forced to `visual` automatically (panels and renders always use it, regardless of the version's LOD). Simulation and the delivery gate let you choose: `import` defaults to `fit` (nominal) and accepts explicit `lod: "visual"`; write/check/measure/simulate use the LOD recorded in `libraryRef` (`specId` + `lod` + `catalogVersion`). `list`/`get` reject `lod` and return both LODs. Re-importing a spec iterates that part. This is not BOSL2 and not the spring `standardId`.
8. **Retire, don't delete.** When a part leaves the design, use `cad_part` (`retire`) with a reason. The default `contract:"cascade"` removes its assembly nodes in ONE sealed revision, versions/STLs/runs stay, the name stays reserved, and `undo:true` un-retires it. A retired part cannot receive a new version or a new contract node until it is un-retired; never rename it to fake a new identity.
9. **Name a part the way a person says it.** `part`/`name` is the identity the `@` menu and every report print: `底座`, `输出齿轮`, `M5×16 内六角螺钉`; spaces, not `_`; no `p003`/`v010`, no `测试/临时/最终/副本`, no file names; 1–24 chars. The write tools refuse a non-conforming name. Fix a legacy name with `cad_part` (`rename`) — it keeps the same part id and history.

## Before a second part: design agreement

`cad_session` (`agreement`) is the project's **design agreement** (设计约定) at `<project>/agreement.json` — **not** `cad_deliver` (`plan`), which is the delivery evidence checklist. It is the pre-geometry intent: space budget, assembly/service sequence, scope/acceptance, and decisions.

- The `cad_part` (`generate`) gate requires a `ready` agreement before a **second distinct generated part type**; a new version of an existing part does not trigger it, and `dryRun` / `preflight` never do. `DSH_CAD_AGREEMENT_GATE=off` disables it.
- Four tables: `space` (facts + evaluable inequality `checks`, or `noChecks` with a reason), `assembly` (`units` + `sequence`), `scope` (`inEvidence` / `notPromised` / `profiles`), `decisions` (`question/answer/by/at`).
- A failed `space.check` is a `conflict`, not a pass. Fix the design or have the user accept it explicitly and reference that decision with `waivedBy`; an `assumed` decision cannot waive it.
- `op: "show"` / `"check"` are read-only; `op: "write"` replaces the whole file with `expectedRevision` + `reason`. Revision and history are tool-written. Full schema and examples: `../../docs/llm/agreement.md`.


## Before delivery

Deliver only when every check has no `block`; **every `warning` must have an `evidence-exceptions.json` entry with `finding` = the warning code, a non-empty `reason` (what you saw and why it is acceptable), and a future `expiresAt`**; an unexplained/expired warning blocks delivery. The `difficult` label just means the ready corpus has explained warnings. For each exception, state why it is an exception, what evidence supports it, and when it stops holding. Otherwise, do not deliver.

Attention act: `cad_deliver` (`invite`) pins ONE version for the human's eyes with a one-sentence note; a fresh invite opens/points the CAD panel at that version (it never overwrites a selection the human made), and it is not review or delivery evidence.

Delivery acts: `cad_deliver` (`present`) takes `{versionId, format}`, generates the file through the gate and hands it to the user; `cad_deliver` (`defer`) says "not delivering yet" for the current revision and stops the reminder. Core `present` of a CAD path is rejected unless it is the plugin's one-shot handoff. A single-version export of a version outside the current assembly is unverified: it needs confirm and carries the unverified mark. The gate is on the artifact: a blocked design cannot be delivered; `warnings` travel with a ready delivery and are recorded, but `difficult` is not a separate state. The panel shows undelivered / deferred / escalated.

**Purchased parts need project approval.** `cad_deliver` (`purchase`) lists this project's purchased parts; the menu is only preference. After user confirmation, record `approve`/`reject`; never self-approve. Pending blocks final delivery, not design. See `../../docs/llm/purchasing.md`.

## Part and assembly mentions in the chat box

A user message may carry `@pNNN` (for example `@p003`) or `@rNNN` (for example `@r012`). The `@` menu exists only in
营造模式 (`cad` preset), lists only the objects of the session's CURRENT WORKING DIRECTORY corpus (never a bound
sub-project or another project browsed in the panel), and shows readable labels for humans; the token sent to the model
is still the stable id.

`@pNNN` is a **part reference**, not a file path and not a version. Resolve it in the current working directory's
`cad-data/manifest.json` — the version whose `partId` is `pNNN` with the newest `timestamp` — then read
`cad-data/versions/<versionId>/model.scad` if you need the geometry. The menu always points at the head version, so a
message that names a version explicitly means the human picked history on purpose.

`@rNNN` is an **assembly run reference** (`kind: "assembly"`, e.g. a `cad_assembly check` run): resolve it in that
same corpus's run store (`cad-data/runs/rNNN/run.json` or the run listing), not as a part or version. Its visible label
states the assembly subject, verdict and summary (e.g. `装配体「装配间隙 · 底座 + 立板」· 通过 · …`). Clicking either
kind of reference opens that part or assembly run in the panel.

## Project selection

**There is no default project.** Every CAD tool that needs a corpus — everything except `cad_session` (`info` / `init` / `bind`) — refuses until this session selects one:

```text
No CAD project is selected. There is no default cwd/root:
pass cad_session({action:"bind", args:{dir:"..."}}) or cad_session({action:"init", args:{dir:"..."}}), then retry.
```

- `cad_session` (`bind`) selects an EXISTING project marker. `dir` is required; nothing is copied or moved.
- `cad_session` (`init`) creates only `cad-data/project.json`; it also selects the new project when the session is unbound. If a project is already selected it does not rebind.
- `cd` never switches the project; the selection is fixed for the session. `cad_session` (`info`) reports `selected`, `boundRoot`, `mismatch`, `ambiguous`, `workspace`.
- A workspace root (`cad-workspace.json`) is a container, never a write target.
- The panel is an exception: it defaults to the conversation's corpus (the session's bound project, else its cwd) when that resolves to a discovered corpus, and a human pick overrides it; it shows "no project selected" only when nothing resolves. The write path still requires an explicit project.

If a task needs two projects, a moved project, or a shared corpus, stop and tell the user this is the C/D gap; work inside one selected project.

## Reading errors

- `invalid arguments: …` — the argument shape is wrong and the message names the path (`"parts[0].position"`, `"versionId" must be a string`). Fix that path.
- `unknown version "v999"` — pass a version id (`vNNN`), not a part id (`p001`) or a run id (`r044`).
- `tool "X" returned invalid output: …` — the tool's return violates its own contract. Retry will not change it; switch to the atomic tool in the same group or report a tool bug.
- A rejected manifest carries path + expected + a minimal example. Fix the named path and write again through `cad_assembly` (`write`).

## Router

| The question sounds like | Reach for |
| --- | --- |
| "make / change / reshape a part", "try another version" | `cad_part` (`generate`) |
| "use this STL/STEP someone sent me", "bring in a bought part" | `cad_part` (`import`) |
| "treat the whole machine as one body", "does it topple", "whole-assembly mass/CoM" | `cad_part` (`merge`) |
| "is it watertight", "do these two parts overlap", "what's the gap" | `cad_assembly` (`validate`) — default: worst 8 pairs + `pairSummary`; `includePairs: true` for every pair |
| "will it topple", "does it rest stably", "does the hinge hold", "does it sink" | `cad_simulate` (`physics`) |
| "does the mechanism move correctly", "what's the stroke", "does it jam mid-travel" | `cad_simulate` (`motion`) |
| "can a hand reach / grip the handle", "is there hand/forearm clearance", "will the housing block the crank" | `cad_assembly` (`check`) with declared `operatorAccess` — hand/forearm clearance, separate from motion |
| "how strong is it", "where does it break", "stress at this section" | `cad_simulate` (`stress`) |
| "where is the stress concentrated", "which way up is worst", "any hot spot under gravity" | `cad_simulate` (`hotspots`) — gravity hot-spot DETECTION, no verdict; it picks coordinates, then run `stress` with a declared case |
| "where should I look", "any sharp internal corner", "is this mesh clean" | `cad_inspect` (`attention`) |
| "the whole set looks crude", "where are the razor edges / blunt ends", "is it the right proportion", "do the parts line up" | `cad_check` (`appearance`) — assembly manifest; add `budgetPath` for the declared envelope |
| "I need to deliver this printed part", "is the D hole really a D hole" | `cad_see` (`review`) — top+iso, plus a section for an internal feature (`{axis:"y", atMm:18}` or `{axis:"y", fraction:0.68}`) |
| "does liquid fill it", "where are the dead zones", "does it drain" | `cad_simulate` (`lbm-fluid`) — the current project-fluid entry; `fluid` (MPM) is deprecated for new questions |
| "channel/duct flow numbers", "velocity profile vs Poiseuille at this Re" | `cad_simulate` (`lbm`) — box walls only |
| "how big / how many holes / is it watertight", whole-part numbers | `cad_inspect` (`measure`) `kind="part"` |
| "how long along a diagonal", "which point is the top" | `cad_inspect` (`measure`) `kind="part"` + `axis` / `axisVector` |
| "where are the holes", "what features", geometry you did not draw | `cad_inspect` (`features`) |
| "how thick is this wall", "what is behind this face", "gap along this line" | `cad_inspect` (`measure`) `kind="thickness"` |
| "hole spacing in this plane", "wall thickness in a cut", "angle in a section" | `cad_inspect` (`measure`) `kind="section"` |
| "hole spacing", "wall thickness here", "gap at this spot" | `cad_inspect` (`measure`) `kind="gap"` with point or datum endpoints |
| "how close do these two get", "minimum gap", "nearest point to this sphere" | `cad_inspect` (`measure`) `kind="gap"` with solid or sphere endpoints |
| "what angle is this", "are these faces parallel", "how far off axis is this bore" | `cad_inspect` (`measure`) `kind="angle"` |
| "does the declared interface hold", "check the BOM's tolerances" | `cad_assembly` (`check`) |
| "the check says N pairs are undeclared", "which interfaces should I declare" | `cad_assembly` (`suggest`) — ready-to-edit templates from the adjacency pass; review the datums it picked, it never writes |
| "is the evidence fresh?", "what is still unobserved?" | `cad_deliver` (`evidence`) — read-only evidence closure; the `verify` CLI for the six-row report; depth in `../../docs/llm/verify.md` |
| "which checks did this change invalidate?", "what went stale after the new version" | `cad_deliver` (`affected`) — fresh vs stale per changed version, plus the calls that refresh them |
| "write/update the assembly contract", "add an interface" | `cad_assembly` (`write`) |
| "can this actually be printed", "is this wall too thin", "will it need supports" | `cad_check` (`printability`) |
| "laser/waterjet cut: is this hole too small, wall too thin, holes too close after kerf" | `cad_check` (`sheet2d`) — section of a flat part with declared kerf/limits |
| "can this be turned from bar stock; does it fit the L/D/symmetry" | `cad_check` (`turning`) — bar Ø / L/D / rotational symmetry |
| "can a 3-axis mill reach this pocket/undercut; how many setups" | `cad_check` (`cnc`) — six principal directions + setup count |
| "can a sinker EDM electrode reach this cavity along one axis" | `cad_check` (`edm`) — single burn axis line of sight |
| "screen a family at once", "which of these parts is thin" | `cad_check` (`parts`) — one run per part |
| "is this one part or floating fragments", "shells > 1 warning" | `cad_inspect` (`measure`) `kind="part"` (`bodies` / `bodySizes` / `bodyVerdict`) |
| "what anchors does this version have", "I forgot a datum", "rename/add an anchor" | `cad_assembly` (`datums`) |
| "look from another angle / cut it open" | `cad_see` (`render`) |
| "reproduce this sidebar screenshot's exact view" | `cad_see` (`render`) — pass the caption's `pose` JSON (eye/target/up/fovDeg/projection/aspect) and, if present, `section.plane`; never guess a preset name for a rolled/free-orbit view |
| "where exactly in the assembly is this flange / clip / gear mesh", "find a local feature" | `cad_see` (`section`) — 1–3 parts + axis + `center`/`low`/`high` anchor, or `stationMm` for a known plane (e.g. a seam at x=146); one page with locator, ruler, legend and 3×3 cells. After reading the page, pass `cell: "A1".."C3"` on the same call to get that cell enlarged 3× as an ROI page |
| "the auto section missed; try the fixed layers" | `cad_see` (`slice`) — axis + `layer` 1..9 (10%..90% of the assembly extent; labels like `Y5`), no coordinate; same page contract, optional `cell` for a 3× ROI |
| "re-render this whole-machine screenshot" | `cad_see` (`assembly`) — pose + optional hiddenParts / isolated / explodePct / section plane; static manifest or assembly-run preview, not a simulation frame |
| "give this version a color/material design" | `cad_part` (`appearance`) — GLB sidecar; STL carries no color |
| "the reference image is gone from my context" | `cad_see` (`reference`) |
| "the user is only talking about a part", no geometry yet | `cad_part` (`create`) |
| "before I claim this is delivered" | `cad_deliver` (`plan`) → follow `next` → `cad_deliver` (`audit`) with claims |
| "what is missing / what should I run next?" | `cad_deliver` (`plan`) — read-only, one row per gap |
| "that old run should stop counting as evidence", "I mis-declared this run" | `cad_deliver` (`retire`) — keeps the artifacts (not deletion); needs a `reason`, `undo:true` reverses it |
| "the human should look at this", "ask them to review", "propose a rollback" | `cad_session` (`review`) |
| "what parts exist", "which version is current", "where do I start in this project" | `cad_inspect` (`versions`) — read-only project index, one row per part; no verdict, nothing written |
| "what must be decided before geometry", "space budget", "assembly/service order", "what is in evidence" | `cad_session` (`agreement`) — the design agreement, not the delivery checklist; write it before the second part type |
| "which authoring kernel am I on", "switch this project to CadQuery" | `cad_session` (`info`) / `cad_session` (`kernel`) — see `../../docs/llm/cadquery.md` |
| "what did v030 look like", "how did this change" | the panel's version gate + compare, or `cad_session` (`review`) with `items` |
| "a check no CAD tool covers" (FEM, optimisation, a custom metric) | `cad_python` (`run`) |
| "the runtime is missing / broken / I want it warm" | `cad_python` (`runtime`) |

**`cad_inspect` (`measure`) five kinds:** whole-part numbers → `kind="part"` (add `axis` / `axisVector` to project). "How far apart are two things" → `kind="gap"`, where you name both endpoints in the same family: solid (`aVersionId`/`bVersionId`), sphere (`aSphere`/`bSphere`), point (`aPoint`/`bPoint`) or datum (`aDatum`/`bDatum`). Renders carry no coordinates: get them from `cad_inspect` (`features`) first; when you cannot name a point, `kind="thickness"` takes a line.

**`cad_assembly` (`validate`) vs (`check`):** `validate` is ad-hoc (parts + poses → interference/clearance); `check` is contractual (manifest → declared interfaces + undeclared adjacency).

**An imported part is an ordinary version.** Every row applies; it becomes an interface endpoint once it declares datums.

## Conventions

- **Millimetres, z-up.** No tool takes a unit argument.
- **Datums** are declared `datum("name",[x,y,z])` at top level in final world coordinates; they do not affect the mesh. `datum_axis` / `datum_plane` / `datum_cyl` take `(name, point, dir)` — point first. `cad_assembly` (`datums`) lists or records; recording creates a new metadata version (mesh copied, no recompile), so point the manifest at the returned id.
- **The manifest** is `<workspace>/assembly/assembly.json` by default. Edit it through `cad_assembly` (`write`): that call validates the schema, versions and endpoints, then seals the revision.
- **BOSL2** is an OpenSCAD modelling library, not the standard-parts catalogue. Use it from `cad_part` (`generate`) with `scadCode` (`std`, `screws`, `gears`, `walls`, `threading`, `sliders`, `ball_bearings`) instead of hand-rolling a thread, gear or fillet.
- **Standard parts are tool-exposed.** `cad_part` (`library`) lists / gets / imports the 99 bundled specs (`op: "list" | "get" | "import"`). Display/render paths use the `visual` LOD automatically; `import` defaults to `fit` and accepts explicit `lod: "visual"` for simulation/checks/delivery, which all use the version's recorded LOD. A `library/parts/…/fit/model.step` path the user hands you can still be imported as `stock`; read `../../docs/llm/library.md` before answering catalogue questions.
- **`judge` / `scan` / `both`:** `judge` (default) returns the verdict; `scan` returns the field with no verdict; `both` returns both. The run report always records both halves. In `judge`, the reply still carries `nextLook` (`{tool, args, why}`).
- **Runtime:** measuring, checking and simulating use the pinned Python runtime (`cad_python` (`runtime`) provisions/repairs it; `cad_python` (`run`) shares it). `cad_deliver` (`audit`), `cad_part` (`create`), `cad_assembly` (`datums`), `cad_see` (`render`) and `cad_see` (`reference`) do not need it; `cad_assembly` (`check`) does.
- **Images are the largest context spend.** Give a new or reshaped part all four views; give a numeric iteration `views: ["iso"]`. The user's reference image is pruned first, so recall it before claiming a match.

## Discipline

- Fix watertightness first; assemble, measure and simulate only watertight versions.
- Make each part one connected solid: union touching bodies or model them as separate parts.
- Match the interface operator to the run kind; a motion-clearance interface needs a motion run that cites the delivered versions.
- Read the newest run for a subject; a newer run supersedes the older one, while older runs stay readable as history.
- Start with rigid checks (seconds) before fluid runs (minutes). Read the interference timeline and stroke; for skew surfaces measure point-to-point, for parallel faces measure clearance.

## Depth

The paths below are resolved from **this skill's directory** (the loader prints that base directory); the same files ship inside the package, so they work in a checkout and after `npm i`. If one is missing, say the depth layer is unavailable instead of guessing.

| Job | Skill | Long-form |
| --- | --- | --- |
| mechanism / rigid bodies / flow | `cad-simulation` | `../../docs/llm/engines.md` |
| assembly contracts, datums, fit | `cad-assembly` | `../../docs/llm/assembly.md` |
| authoring, importing, measuring | `cad-modeling-measure` | `../../docs/llm/modeling.md` |
| can it be made / process profiles | `cad-manufacturing` | `../../docs/llm/manufacturing.md` |
| conventions / delivery / traps | this file | `../../docs/llm/conventions.md` · `../../docs/llm/delivery.md` · `../../docs/llm/traps.md` |
| freshness, claims, custom checks | — | `../../docs/llm/verify.md` |
| process ids and evaluator status | — | `../../docs/llm/processes.md` |
| standard-parts catalogue | — | `../../docs/llm/library.md` |

Parameters and minimal calls: `../../docs/TOOL-CONTRACTS.md` (generated; do not hand-edit). Surface-only fields: `../../docs/llm/delivery.md`.
