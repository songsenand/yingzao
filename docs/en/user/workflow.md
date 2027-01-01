# From description to delivery

One complete pass through the tool. Every step says what you see, what you decide, and what you must **not** assume.

## Before you start

- Start a new session with the **营造模式 (Yingzao mode)** preset. A normal coding session does not see CAD tools on purpose: it should not pay the tool-table cost for an unused plugin.
- `dsh-cad-setup` prepares the Python runtime (~350 MB) and OpenSCAD; every project shares them afterwards.

## 1. Describe

A good description usually has five parts:

| Element | Example |
|---|---|
| Function | A mounting plate carrying a 20 mm bearing |
| Dimensions | 60×40×8 mm |
| Interfaces | Four corner M3 countersunk holes, one 20 mm centre hole, spacing 50×30 |
| Process | FDM / PLA, 0.4 mm nozzle |
| Acceptance | Bearing presses in without wobble; bottom face must be flat |

You do not need all five at once. Fill gaps later — but the earlier you state **process and acceptance**, the more meaningful later checks are.

<a id="complex-projects"></a>
### Complex projects: discuss first, then write the prompt

Simple parts can be described directly. For complex projects (multiple parts, bought parts, motion/assembly constraints, or a size budget and acceptance boundaries), discuss with the agent before starting:

- agree on **buy vs make**, **processes**, **verify scope**, **size limits** and **non-goals** first;
- write the result as a `PROMPT.md` and use it as the single requirement input for that session;
- then let the agent model from that prompt.

Getting the design straight before writing the prompt reduces rework and usually saves time and tokens compared with “build first, look later”. Full example: [desktop hand-crank generator prompt](../../user/examples/hand-crank-generator.md) (Chinese); its kickoff table records buy/make, processes, verification, size limits and non-goals, plus the decisions the user confirmed.

### Multi-part projects: see the design agreement first

If the project has more than one part, before generating a second distinct part the agent writes a **design agreement** (`agreement.json` in the project). You will see a project-level summary:

- **Space budget**: centre distances, radii and axial stacks as numbers, plus checks for whether they collide;
- **Assembly order**: which assembly units exist and what comes out or goes in first;
- **Scope and acceptance**: what is not in evidence, what is not promised, which process profile applies;
- **Decisions that need your call**: the agent's assumptions are marked `assumed`; your answers are recorded as `user`.

A failed space check is not a pass: the agent asks you "change the design, or accept this deviation". Only a `ready` agreement lets it continue to a second distinct part. It is not the delivery evidence checklist ("what evidence is still missing before delivery").

To disable the gate temporarily, set `DSH_CAD_AGREEMENT_GATE=off`; fields, check commands and examples are in [Design agreement](../../llm/agreement.md).

## 2. Generate and self-check

The agent writes geometry code, compiles, renders four views, and **reads the images itself** before showing you.

You see:

- a new **version** (`v001`, `v002`, …); old versions remain;
- four views plus bounding-box dimensions;
- a warning if the mesh is open or has multiple disconnected solids.

**Do not assume** the first version is final. Treat it as a representative part: confirm its shape and key features first, then ask for the rest of the family.

## 3. Review

Look at the model in the right-hand **panel**. Ask three questions in order:

1. **Is the shape right?** Orbit around it; compare with the function you described; is anything extra or missing?
2. **Are the fits right?** Measure the key dimensions; box the areas you doubt. The panel has four
   measurement families: **distance** (two points), **angle** (three points, measured AT the middle one),
   **section area** (turn on the section cut, click the cut face) and **hole** (click inside a bore on the
   cut face — it reports the equivalent diameter). The **section** cuts along your view by default (the plane
   is parallel to the screen); the only slider is **depth**. Orbit, then press "cut along view" to re-aim;
   the axis cut still does X/Y/Z. Measurements line up below the viewport; **click a name
   to rename it**, **✕ to delete it**, and they travel with the screenshot caption.
3. **Does it move right?** For a mechanism, replay the trajectory; pause on a suspicious frame and point at it.

The more specific the feedback, the better:

- Good: “Change the centre hole to 22, keep it perpendicular to the bottom, everything else unchanged.”
- Bad: “It feels wrong.”

## 4. Iterate

Every edit creates a new version. You can:

- compare views and numbers between two versions;
- pin one revision as a baseline;
- revisit any old version; nothing is lost.

**Preserve intent**: say what changes and what must not. For example, “hole to 22, keep spacing and outline” — otherwise the agent may change something else.

## 5. Verify

Run checks when needed. Four families, chosen by your question:

| You want to know | Check | You see |
|---|---|---|
| Is the part itself right? | geometry / printability | dimensions, wall thickness, overhang, single solid |
| Is the assembly right? | assembly check | per-interface results, clearance, **undeclared** neighbours |
| Does the mechanism move / collide? | motion | trajectory, interference timeline, stroke |
| Does fluid flow? | fluid | particle replay, trend numbers |

### More panel entries

- **Audit** (top right of the machine page): "which step has not been run". It lists, worst first, current
  failures, versions no run cites, superseded history, nodes pinning an older version, a contract older than
  the geometry, missing/stale visual reviews, and unregistered files. **A row jumps** to the run or version
  it names, so you can look at the evidence directly.
- **Re-run checks** (evidence section): manufacturing and assembly **re-run in one click**; stress can be
  **replayed** when a recent run saved its request (the version is re-pinned to the one you are looking at,
  joints unchanged). Runs written before requests were saved are **refused with the missing list**
  (e.g. `material, loads, constraints`) instead of being re-run on defaults.
- **Fluid progress and cancel**: a long run shows "Fluid 40% (400/1000 steps)" and **Cancel** stops the
  solver process. **BOM CSV export** (machine page) has eight columns — part, version, qty, material,
  process, source, stock id, purchase approval — with unconfirmed processes marked and purchase
  status shown as approved / pending / rejected.

How to read a report (excluded / difficult / not excluded / not evaluated): [Verification](verification.md#reading-a-report). Every “excluded” names a location and “measured vs required”; go look at that point in the panel.

## 6. Deliver

When satisfied, export. A single version can be STL / 3MF / OBJ / OFF / WRL. For a whole project use **Project ZIP** — every part STL + assembly manifest + README (plus a placed `assembly.stl` when a manifest exists), or **Project STL** to merge the placed assembly into one multi-shell mesh (no boolean union; appropriate for preview/quoting).

Before delivery, confirm:

- every part has a printability check under the process you declared;
- every declared interface has a result, not “skipped”;
- the claim you want to make (“this assembly fits”, “this part prints”) has a corresponding check record, not just a render;
- every purchased part has this project's user approval (the BOM `采购许可` column is neither pending nor rejected).

## 7. You already have files

See [Advanced usage · importing existing files](advanced.md) (preview, import as version, one-object 3MF, DXF depth, import by path).

## Standard parts (the 99-item catalogue)

For bolts, nuts, washers, bearings and springs you do not model them from scratch: ask the agent to use
`cad_part` (`action: "library"`).

- `op: "list"` filters by family / keyword (e.g. `iso4762`, `M5`);
- `op: "get"` shows one spec's dimensions, datums, bbox and both LODs;
- `op: "import"` turns the **fit** LOD into a `stock` version in the project by default, or you can explicitly pass `lod: "visual"` to select the visual geometry; the catalogue datums come along. `list` / `get` reject `lod` and already return both LODs.

Rules:

- **Display is forced by the plugin to use `visual`**: panels and renders always use visual, even when the version stores `fit`. **Simulation and the delivery gate let the agent choose**: import `fit` by default (nominal geometry), or explicitly import `visual` when needed; contracts/checks/simulation use the LOD recorded on the version.
- Importing the same spec again **iterates that part** (a new version), it does not create a duplicate part.
- Catalogue dimensions are **nominal**, `source: purchased`, not a compliance certificate; strength/life checks still go through your normal verification flow.
- This is not BOSL2: BOSL2 is an optional modelling library (threads/gears); the catalogue is 99 pre-generated parts.

### Purchased parts: reference menu and purchase approval

A catalogue spec means geometry exists; it does not mean the part is available or that you approved buying it. Every purchased part needs **this project's** user approval:

- The Agent uses `cad_deliver` `purchase` to see this project's purchased parts and their status. The reference menu lists parts approved before first, but every item in this project's list still needs this project's confirmation — history is only a preference and does **not** approve this project;
- After you explicitly confirm, the Agent records approval or rejection. It must not self-approve;
- An unapproved purchased part blocks final delivery, but design, checks, renders and simulations continue; a single printed-part geometry export is not blocked by other pending purchases;
- The plugin stores no stock, quantity or procurement lead time; the reference menu only remembers what was approved before. BOM CSV shows each purchased part's approval status.

## A “do not assume” list

- Do not assume “looks good” = printable.
- Do not assume “not excluded” = accepted.
- Do not assume “no error” = checked (look for “not evaluated / skipped”).
- Do not assume the first version is right (review a representative part first).
- Do not assume changing one dimension leaves everything else alone (read the new report).
