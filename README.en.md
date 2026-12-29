<div align="center">

# Yingzao (营造) · dsh-cad-harness

**The agent generates. The plugin closes the loop.**

A dsh plugin for mechanical CAD: the agent writes parametric code to design, the plugin runs a set of CAD tools over fit, motion and manufacturability, and the reports and version history show up in the **Model & checks** panel in the DSH Web sidebar — the final call is still yours.

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen.svg)](docs/en/user/install.md)
[![Platform](https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-lightgrey.svg)](docs/en/user/limits.md)
[![npm](https://img.shields.io/npm/v/dsh-cad-harness?label=npm)](https://www.npmjs.com/package/dsh-cad-harness)
[![Status](https://img.shields.io/badge/status-0.2.1--preview.3-orange.svg)](docs/dev/RELEASE-0.2.0.md)

[中文](README.md) · [Quick start](#quick-start) · [Verification](#verification) · [Documentation](#documentation)

</div>

| Part | Assembly | Motion |
|---|---|---|
| ![M8 bolt and nut](docs/images/readme/m8-bolt-nut.png) | ![Three-stage 64:1 spur reducer](docs/images/readme/reducer-64.png) | ![DN100 ball valve, 90° travel](docs/images/readme/ball-valve-90.gif) |
| Real **M8×1.25** thread, about **5.2 turns** engaged | 24 instances / 276 pairs, **0 interference**, ratio **64.000** | **0→90°** travel, 24/24 poses, **0 interference** |

```bash
dsh plugin --profile <your-profile> add dsh-cad-harness
```

## Contents

- [Who it's for, and who it isn't](#who-its-for-and-who-it-isnt)
- [About the project](#about-the-project)
- [Examples](#examples)
- [Technology stack](#technology-stack)
- [Quick start](#quick-start)
- [Usage](#usage)
- [Verification](#verification)
- [What's new](#whats-new-021-preview3)
- [Known limits](#known-limits)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [License](#license)

## Who it's for, and who it isn't

Yingzao's role is to provide a venue for the agent: a standard, stable way to produce mechanical parts, with channels for reviewing, recomputing and delivering them. It does not take on the job of improving the agent's 3D capability. Geometry ability depends on the model itself; that is not something a single plugin can take responsibility for.

### It fits

- You already have a design intent and acceptance criteria, are willing to describe them in words, and accept that the agent writes parametric code rather than dragging features.
- You need parts or assemblies that can be manufactured, assembled and made to function, not merely renders that look plausible.
- You work mainly on assemblies, at a complexity within the agent's ability. The benefit usually grows with complexity: not because objects that could not be designed become designable, but because cases that can be designed yet cannot be manufactured, assembled or made to function are corrected and caught before delivery.
- You are willing to judge from evidence: versions, numerical reports, interference and stroke checks; and you accept that the final judgement remains with the human.
- You care about the floor: fewer of the agent's worst outcomes, rather than relying on occasional high-quality output.

### It does not fit

- You want a "one sentence, one picture" demo, or treat 3D generation itself as the selling point.
- You need native CAD interaction: sketch constraints, feature trees, drag editing.
- You need certified precision: industrial tolerances, engineering drawings, precise FEA/CFD, production BOMs. This provides trend judgements and numbers within its boundaries, not certification.
- You expect the plugin to reduce token consumption; see the next section.

These are usage expectations, not admission criteria. If your need falls into the second list, a professional tool is usually a better fit.

### On tokens: not cheaper, but more predictable

(Internal measurement, small sample.) On the same task, average token consumption with the plugin is not lower than without it; it is slightly higher. The variance, however, is significantly smaller: the cost of a run can be estimated in advance and is less likely to fluctuate widely.

Reducing token consumption is planned, but it ranks below capability: we will not cut verification or necessary checks to save tokens. The reasonable expectation is predictable cost and effective investment, not lower cost.

## About the project

Geometry generation is no longer the bottleneck; **knowing whether the result is correct** is. A system that can generate but cannot verify produces things that only "look right".

Yingzao closes the loop **generate → verify → iterate → deliver**:

- **Generate**: the agent writes parametric code (OpenSCAD or CadQuery) and compiles it into immutable versions.
- **Verify**: dimensions, volume, wall thickness, clearance, interference, motion stroke and fluid trends are numbers from the engine, not the language model "eyeballing" it.
- **Iterate**: every version can be browsed, pinned and compared; old versions and old runs are never overwritten.
- **Deliver**: export a single version, or the whole project (every part STL + assembly manifest + notes); a whole-machine STL can also be merged from assembly poses.

It is not aimed at the chat-box demo of "draw me a part". The **multimodal LLM** reads and writes SCAD/Python, looks at renders and decides the next step; the **DSH plugin** provides CAD tools, immutable versions, numerical verification and the delivery gate. It does not pursue fully automatic modelling: repeated generation and checking go to the agent, design judgement stays with you.

## Examples

Three examples, one per layer: a basic part, an assembly, and a motion simulation.

### Basic part: M8 bolt and nut

![M8 bolt and nut, real M8×1.25 thread](docs/images/readme/m8-bolt-nut.png)

> Make an M8×30 hex bolt and an M8 hex nut; thread M8×1.25, nut across-flats 13, thickness 6.5; real threads, not plain holes.

| Check | Result |
|---|---|
| Thread | **M8×1.25**, nut 6.5 mm high, about **5.2 turns** engaged |
| Nut across-flats / height | **13.00 / 6.50 mm** |
| Bolt | M8×30, hex head across-flats 13 |
| Bounding box | 13.00 × 14.88 × 35.50 mm |
| Volume | **2.44 cm³** (measured from STL) |
| Thread geometry | real threads generated by BOSL2 `threaded_rod` / `threaded_nut`, not plain holes |

Source: [docs/readme-models/m8-bolt-nut.scad](docs/readme-models/m8-bolt-nut.scad). Render script: [docs/readme-models/render.py](docs/readme-models/render.py).

### Assembly: three-stage 64:1 spur gear reducer

![Three-stage 64:1 spur gear reducer with six gears and four shafts](docs/images/readme/reducer-64.png)

Three spur-gear stages in series, 48:12 tooth ratio, overall ratio 64.000; six gears, four Ø5 shafts, eight 685ZZ bearings, a 106×48×42 mm housing in FDM nylon, with input and output on opposite sides.

| Check | Result |
|---|---|
| Overall ratio | **64.000** (three stages, exact) |
| Centre distance | 24.0 mm (identical across stages) |
| Gears | 3 × z12 / 3 × z48, m0.8, face width 8 |
| Assembly size | 24 instances, **276 pairs** |
| Static interference | **0 interference, 0 too tight** |
| Assembly contract | **23/23 interfaces pass**, 0 hard conflicts |

The assembly check answers static interference and interface fit only; it does not answer tooth loads, efficiency or noise.

### Motion simulation: DN100 ball valve

![DN100 ball valve, 90° motion](docs/images/readme/ball-valve-90.gif)

The valve travels from fully open to fully closed over a 90° stroke, sampled at 24 poses.

| Check | Result |
|---|---|
| Stroke | **0→90°** |
| Sampling | **24/24** |
| Interference | **0** |
| Joint drift | 0 |

The motion check answers whether it moves, collides or runs out of stroke; it does not answer sealing, torque or pressure drop.

> Examples demonstrate capability; material strength, wear, noise and print orientation still need separate verification.

## Technology stack

| Layer | Used |
|---|---|
| Geometry kernel | **OpenSCAD** + **Manifold** backend; optional **CadQuery** (B-rep, separate pack); BOSL2 is an optional **OpenSCAD modelling library** (threads/gears/screws), not the standard-parts catalogue |
| Standard-parts catalogue | **99 specs / 14 families** shipped, pre-generated STEP/STL (fit/visual); **from 0.2.1-preview.1** use `cad_part` (`action: "library"`) with `list`/`get`/`import` — see [library/README](dsh-cad-harness/library/README.md) |
| Numerical checks | Python, trimesh, manifold3d, numpy, shapely, Pillow |
| Host | **DeepSeek Harness** plugin; Node.js ≥ 20, TypeScript |
| Panel | React + WebGL viewport, running inside the DSH Web GUI |
| Evidence | immutable versions, JSON reports, six evidence rows, claims / policy / delivery audit |

## Quick start

`setup` prepares OpenSCAD (2021.01 works but `doctor` reports `degraded`; 2025.06+ / Manifold is recommended). An existing 2025.06+ system install is used as-is; otherwise the official snapshot is tried first and the OSS mirror is used only when the official source is unreachable or stays below 256 KB/s. The Python runtime is prepared in the same step.

**The version is a capability, not a preference**: on the same `plate.scad`, 2021.01 (CGAL) measured **2467 ms** against **69 ms** on a Manifold build — 36x, and the gap grows with model complexity. Below 2025.06, `doctor` reports that number and `compile.ts` warns once when it first resolves an older binary.

Network and offline (three switches; none of them changes how the package is distributed):

| Variable | Effect |
|---|---|
| `CAD_OPENSCAD_BIN` | Use an existing binary; skip the download |
| `CAD_OPENSCAD_MIRROR` | Override the mirror base (intranet or regional mirror); the pinned SHA-256 still decides |
| `CAD_OPENSCAD_ARCHIVE` | Local offline archive, same as `--from`; no network at all |

`LICENSE.GPL-2.0`, `SOURCE-OFFER.md` (GPL-2.0 §3(b) written offer) and `manifest.json` (per-file SHA-256) are published next to the binaries under the same mirror prefix; only the latter two are tracked here, so the repository keeps a single license file and automated SPDX detection stays unambiguous. See [dsh-cad-harness/mirror/](dsh-cad-harness/mirror/).

> `setup` prepares the private Python runtime (about 350 MB; npmmirror first in CN) and OpenSCAD. The CadQuery pack (~1.6 GiB) is a post-install step. None are shipped in the tarball.

### Install (recommended: npm)

```bash
dsh plugin --profile <your-profile> add dsh-cad-harness
```

> For offline / intranet installs, use the GitHub Release tarball (`dsh plugin add -w`); see [install](docs/en/user/install.md).

Then run the one-time setup so the preset, Python runtime and OpenSCAD are in place:

```bash
npx dsh-cad-setup                   # preset + Python runtime + OpenSCAD; no prompt
npx dsh-cad-doctor                  # kind=ok, or an explained degraded
```

> The plugin commands live in the profile's `node_modules/.bin` (`$DSH_HOME/profiles/<your-profile>`, default `~/.dsh/profiles/...`). If `npx dsh-cad-setup` is not found in your terminal, enter that profile directory first and run it there.

Setup writes the preset first, then provisions the two hard prerequisites. If one fails, the plugin is
still installed and the command exits `3`; fix the network/source and re-run it. `--python=system` reuses
an existing CPython 3.13, `--from-python` installs the interpreter from a local archive (dependencies still need the pip index/cache), and `--python=off`
skips it. In a **Yingzao (cad) session**, bash `python` / `python3` default to this pinned runtime (the
PATH is injected per session; `pip` is refused fast, and packages still go through `cad_python runtime
install`). Standard and other sessions keep their PATH. `--kernel` only records the authoring kernel; the
CadQuery pack is installed later with `npx dsh-cad-provision --cadquery`. Fluid defaults to **native**
(numpy+numba, no extra download); `--fluid=off|native|xlb-test|lettuce` only records the profile, and the
heavy backends `xlb-test` / `lettuce` also require `--fluid-consent`; setup does not download them for you.

> pnpm 12 prints `Agent skills awaiting approval: dsh-cad-harness` on first install. That is its approval prompt for the skills shipped in the package, not a failure; `pnpm approve` reviews them.

Behind a Chinese network, point npm at npmmirror so the package comes from the registry mirror; the Python runtime prefers npmmirror already, and OpenSCAD still comes from the official snapshot or this project's mirror (the switches above).

### Alternative: source checkout (contributors)

```bash
git clone https://github.com/songsenand/yingzao.git
cd yingzao/dsh-cad-harness && pnpm install && npm run build
dsh plugin --profile <your-profile> add -w "$PWD"
node scripts/setup.mjs
npx dsh-cad-doctor
```

### Turn on Yingzao mode

1. Start a new session and choose the **营造模式 (Yingzao mode)** preset; normal sessions do not see CAD tools, on purpose.
   - **If you work in Yingzao mode most of the time, make it the default**: Settings → **Agent presets** → on the **营造模式** card, click **"Set as new task default"**. New sessions then start in Yingzao mode — no per-session pick, and no risk of the choice applying only to the current blank session.
   - The trade-off: every new session carries the CAD tool table. If you only need it occasionally, keep the default **Standard mode** and switch per session; to undo, set Standard mode as the new-task default the same way.
2. Open the **Model & checks** tab on the right. If the tab is missing, restart dsh and start a new Yingzao mode session.
3. Describe what you need:

> Make a 60×40×8 mounting plate, four M3 countersunk holes, one 20 mm through hole in the centre.

This is what it looks like (windup-frog assembly, 12 parts / 12 versions; the screenshot shows an earlier UI, and the current detail tabs are **Overview / Relations / Evidence / Export / How to use**):

![Model preview page (early UI screenshot): version picker, assembly viewport, verification state and export entry](docs/images/readme/model-preview.png)

The panel gives you:

- **Four-part sidebar**: top to bottom, a **selection bar** (project dropdown + object selector — two selectors only; the object selector is the breadcrumb button showing the current object and opening the navigator overlay with **Machine demo** / **Contract & assembly** / **Functional simulation** / **Whole-machine simulation**, parts, runs and versions) → **viewport** → **details** (tabs: Overview / Relations / Evidence / Export / How to use) → **status bar**. The tabs are read-only and never change the 3D viewport; playback GIF / WebM export lives in the details **Export** tab, and the viewport function bar carries no export controls. Attention/review items, the delivery audit and the screenshot tray open inside the details region; operation results are shown in the status bar; **⤢** expands the details region in place (the viewport yields) instead of covering the viewport. A project is a folder containing CAD data (`cad-data/`); the root and nested folders are peer projects. **Default object**: a fresh open lands on the machine preview when the machine has usable content, otherwise on the first active part; deep links, recent records and agent targets take priority.
- **Version history**: `v001`, `v002`, … every generation/modification is an immutable version; open, compare, pin, revisit.
- **3D viewport**: orbit, zoom and pan, with bounding-box numbers.
- **Machine section: four fixed entries**: **Machine demo** / **Contract & assembly** / **Functional simulation** / **Whole-machine simulation** — shown only when the project has the data, never swapped. **Machine demo** assembles the manifest's part@version nodes directly and supports explode, **in the same viewport** — no dialog; when opened from a part page it returns with **← Part**. The left rail opens with the shared `📸 Shot` / `💾 Save` pair that every 3D viewport has, then `💥 Explode` (when on, the slider appears underneath; 0% returns to the assembled pose), with **no Assemble button**; the right rail is the same `🧊 View` / `🎨 Background` / `🧩 Parts` column as every other viewport, all chips the same size with the same 4px gap. **Exploded view** pulls parts out statically along the same assembly paths; beyond the declared paths it adds clear spacing from each part's bounding box (parts moving the same way and overlapping laterally are packed by their authored positions, so the gap only opens as the slider moves) and frames the union with padding (declared service poses turn open with the slider; `printInPlace` parts stay put). **Contract & assembly** shows the current declaration and the latest assembly check on one page: the 3D view is the placard bench, whose left rail is `📸 Shot` / `💾 Save` → `🔧 Assemble` and whose right rail is the same View / Background / Parts column. The parts list starts collapsed as a `🧩 Parts` chip; only expanded does it become the translucent panel with `26/40` and the no-version / retired notes. The parts layout region keeps the old footprint (default 1000×capD), and a square **assembly table** is added by solving backwards so that the table is **1/7 of the whole site** (tunable 1/6–1/8): site = parts layout region + table. On the 1000×640 baseline the site grows to about 1080×691 with a ~327 mm table, and the parts are re-packed into the L-shaped area outside it (extremely crowded benches grow the site and table at the same ratio instead of shrinking parts away). Ground and grid are drawn on the site bounds plus about 4% padding (min 24 mm) instead of following the viewport radius. Clicking `🔧 Assemble` plays the parts **one at a time in assembly order**: each part flies from the bench onto the assembly table and is inserted in its own step while the remaining parts wait on the parts bench; the bench shows parts at its display scale, while the assembled product is always fitted to the table: `t = table side / (1.14 × real assembly footprint)`, no longer capped at `t ≤ 1` (the footprint's longest side occupies ~87.7% of the table side, and a square bounding footprint ~77% of its area). Small assemblies are enlarged to fill the table; large ones are shrunk to fit. A part first flies to a far staging point F scaling to the display scale (`t < 1` passes through 1:1, `t ≥ 1` goes straight to `t`), then follows the validated insertion path at t. Auto-plays the checked assembly steps (bottom bar: previous / auto play or pause / next / step selector / timeline / speed; the timeline runs at constant display-mm speed so longer travel takes longer — base 500 mm/s with 0.5/1/2/4× speed multipliers; the removal path runs in reverse, with `retract` / `unseat` / `twist` phases when declared; `blocked` / `skipped` stay out with their reason; `printInPlace` and `attachedTo` members are not separate steps); clicking `🔧 Assemble` again returns to the bench; the assembly view keeps the right-side Parts chip/list. Steps whose validated path comes from below the table are shown clamped to the tabletop, with the clipped travel stated in the data row; the exploded view also uses the ground as a fixed datum and never draws a part through it. The assembly order can be declared per level as `assemblySequence`; the check validates it and writes it into the report (when omitted the check derives it and marks the source); an older report without it is labelled as a legacy fallback. The machine page no longer has a ← Part chip (a preview opened from a part page keeps it for closing), and the machine name / contract summary no longer floats over the viewport. The assembly list is no longer a main entry (only **Export BOM** remains under Machine demo); `validate_assembly` runs (assemblies) live under Runs and the machine's Evidence tab.
- **Contract & assembly**: one entry shows both the current declaration (interfaces / tolerances / completeness) and the latest assembly check (verdict / provenance / report); the contract page's stage keeps the latest check's 3D parts bench (placards / side list / click to pin / assembly demo). Declaration and run stay separate data but are no longer two selector entries;
- **Layered assembly**: every component (`kind:"assembly"` subassembly node) in the manifest may have its own internal `assemblySequence` and insertion paths. The contract bench's parts list groups by assembly step (`N groups / M parts`) and expands to the parts inside each group. The assembly view offers **Continuous assembly** (first assemble each component on its own local bench, then move components to the main bench for inter-component assembly), **Machine (between components)**, or one **Component**'s internal assembly; the step tree expands the component's real internal steps and jumps the timeline. Old reports without per-level data still play through the flat fallback but are prominently labelled “legacy report fallback”; re-run the assembly check to get the hierarchy;
- **Operator accessibility**: the manifest may declare `operatorAccess` (grip cylinder, user-declared hand clearance, forearm direction/radius, operating sweep). `check_assembly` tests the hand and forearm clearance against real geometry at every sampled pose and writes the result into the assembly-check report and delivery evidence. It is independent of mechanism motion/interference, does not require the handle to protrude, and uses no stick figure or skeleton. A failure names the first blocking part and pose; missing geometry/datum is skipped, never a pass;
- **The project follows the conversation**: opening the panel defaults the project selector to the current conversation (bound project first, else its working directory); you can still pick another corpus. The agent's write path still requires an explicit project.
- **Reference parts and assemblies with `@`**: in a Yingzao-mode composer, type `@` to pick a part or assembly run from the current working directory's corpus; the draft and sent message show a readable attribute label, and clicking it locates the object in the panel. See “Pick parts and assemblies with `@`” below; standard-mode sessions do not show these candidates.
- **One viewport chrome**: every 3D viewport shares the same tool names and order (Shot / Save → Annotate → Measure → Thickness → Section → Heatmap, subsets by capability); View / Background / Restore share one corner; floating part lists are translucent at rest and opaque under the pointer. The old generic 「More (export / display / analysis)」 fold is gone; the area below the viewport no longer reserves a blank band behind a disclosure.
- **Measure and annotate**: two-point distance, three-point angle, section area, hole diameter, wall thickness and section cuts, red-box annotations (an `×` inside each box removes that box; several boxes add a Clear all control below the viewport); measurement and thickness read-outs sit on the model with their own `×` to clear them in place, and the value/button are not repeated below the viewport; thickness is measured **along the clicked face's normal** through the material (independent of viewing angle, not the old slanted view-ray distance); measured entries can be renamed and deleted, and travel with the screenshot note.
- **Screenshots go straight into the composer, and are reproducible**: the viewport's `📸 Shot` puts the current frame (measure lines / annotation boxes included) directly into the current session's composer as a pending attachment, with an editable automatic caption — camera pose (`eye/target/up`, fov, projection, aspect) and the real section plane; whole-machine/replay shots also carry hidden, isolated and exploded state. Add a sentence and press Enter to send; no shot dialog appears. Only when the composer cannot take the image (submission in flight / unavailable) does the old dialog open instead. Its **Copy view call** still copies a ready-to-paste `cad_see` call (part versions use `render`, whole-machine stills use `assembly`) that re-renders the same view/visibility/explode state.
- **Local-focus sections, known-plane cuts, fixed fallback and ROI**: to find a small feature inside an assembly, the agent can use `cad_see` action `section` (1–3 parts + axis + a `center`/`low`/`high` anchor to pick the cut automatically) for a page with cut-plane locators, axis ruler, full legend and 3×3 cells; when the plane is already known (for example a seam at x=146), `stationMm` cuts that exact plane without guessing an anchor. Passing `cell` (A1..C3) on the same call enlarges that cell 3× as an ROI page while keeping the locators, ruler and legend. If the auto cut misses, `slice` checks the fixed 10%–90% layers along an axis (`layer` 1..9, still no coordinate). There is no per-session 4-image hard cap.
- **Fluid progress and cancel**: long runs show `steps done / total` and can be cancelled at any time — cancelling terminates the solver process rather than pretending to stop.
- **Functional simulation / Whole-machine simulation**: motion, rigid-body and fluid timelines; pause on a frame. The machine page splits simulations by coverage: **Functional simulation** lists runs that do not cover every geometry node in the manifest and labels them `Functional n/N`; **Whole-machine simulation** lists only runs covering every geometry node (`Whole n/N`). Entries follow the evidence: without a whole-machine run there is no **Whole-machine simulation** row, and an empty preview is not used to impersonate that view. A whole-machine motion requirement needs a PASS motion/physics run covering every geometry part; a subassembly claim cannot replace it. For projects with two or more geometry parts (and at least two distinct geometry versions), **both functional simulation and whole-machine simulation are required evidence at the delivery gate**: a whole-machine run does not substitute for a functional run, nor the reverse. Choosing **Functional simulation** or **Whole-machine simulation** from the top navigator immediately selects the newest playable run in that scope and starts playback; the selected run can be switched from the scope's simulation-run selector inside the viewport; the list below only describes records and never changes the viewport. The nav's **Runs → Simulation** filter reaches the same runs. The details tabs are **Overview / Relations / Evidence / Export / How to use** (shared by machine, part and run pages; the unregistered-file page keeps Overview / How to use); they only switch the details pane, never reload or change the 3D viewport, and the evidence table stays below it.
- **Verification state**: assembly checks, printability and delivery audit results, including "needs review".
- **Theming**: the panel's surfaces, text and buttons follow the DSH Web GUI light/dark setting, including the tool chips and playback controls over the viewport. The 3D viewport ground stays a studio preset from **Background**; pick Graphite or Midnight for a dark ground.
- **Export**: single-version STL/3MF/OBJ/OFF/WRL, or a project ZIP; a blocked delivery audit asks for confirmation.

> The panel is a **read-only viewport plus the human's pointing channel**: it does not replace the agent writing code or the engine producing truth; it lets you see, measure and point at the problem.

Next: read [From description to delivery](docs/en/user/workflow.md) or [Verification](docs/en/user/verification.md).

## Usage

A typical conversation has five steps:

1. You describe the requirement, constraints and acceptance criteria.
2. The agent generates parametric SCAD and registers it as `v001`.
3. The engine runs dimension, wall thickness, clearance, printability and assembly checks, and writes the results into reports.
4. The agent reads the renders and reports, finds problems and generates `v002`.
5. After you confirm, export a single version (STL / 3MF etc.) or the assembly, or hand it to a downstream process.

Versions are immutable: `v002` never rewrites `v001`; a report is bound to the version it actually checked, and an old version's report does not automatically become evidence for the current version.

### Design agreement (decisions before geometry)

Before a multi-part project generates its second distinct part type, the agent writes a project-level `agreement.json` (`cad_session` → `agreement`). It puts the four decisions that belong before geometry on one page:

- **Space budget**: axes, radii, axial stacks as numbers with evaluable inequality checks (for example `42 >= 40 + 5`);
- **Assembly sequence**: which units exist and what comes out or goes in first;
- **Scope and acceptance**: what is not in evidence, what is not promised, which process profile applies;
- **Decisions**: your calls and the agent's assumptions kept apart.

A failed check is a `conflict`, not a pass: change the design, or accept it explicitly and record it as a `user` decision. Only a `ready` agreement opens the gate for the second distinct part type; `DSH_CAD_AGREEMENT_GATE=off` disables it temporarily. It is **not** the delivery evidence checklist `cad_deliver.plan` — that answers "what evidence is still missing before delivery".

Full schema and examples: [docs/llm/agreement.md](docs/en/llm/agreement.md).

### Pick parts and assemblies with `@`

Type `@` in the composer of a Yingzao-mode session to pick from the **current working directory's** project corpus:

- **Parts**: one row per live part with a version, showing its human name and latest version;
- **Assemblies**: one row per live assembly run (the `validate_assembly` assembly-gap check), showing the assembly subject, verdict and metric summary.

After picking, the composer shows a readable reference label — for example
`Part “stool top” · latest v003` or `Assembly “Assembly gap · stool top + leg” · Pass · 21 pairs · 0 interference` —
instead of exposing store ids such as `p001` to the human and the model; the sent message shows the same
attribute text. The underlying reference is still a stable `@pNNN` / `@rNNN` token for the agent, and clicking
the label locates that part or assembly run in the **Model & checks** panel. The scope is deliberate: only in
Yingzao mode, and only objects in the current working directory; standard-mode sessions do not see these
candidates.

## Verification

```bash
# after tarball install
npx dsh-cad-verify /path/to/project --advisory
npx dsh-cad-verify /path/to/project --block --strict

# source checkout
cd dsh-cad-harness
node scripts/verify.mjs /path/to/project --advisory
```

`verify` is read-only: it checks the six rows `requirements / model / fit / make / review / delivery`, reports missing/stale evidence and claim witnesses, and never runs CAD, writes a run, or judges the design.

- Default advisory (exit 0); `--block`: pass 0 / warn 1 / blocked|fail 2 / usage 3; `--strict` turns warn into 2.
- Claims: `<project>/claims.json` or `--claims <file>`; policy: `<project>/evidence-policy.json` or `--policy <file>`. No policy means advisory.
- Single-part trial scope: when the manifest has exactly one direct part, no interfaces, and the explicit `brief.verify` / claims scope excludes `assembly`/`motion`/`retention`, the `fit` row is `not-applicable` and `validate_assembly` is not required; `check_assembly` must still cover the current version for insertion-path evidence, and printability plus visual review stay required. Multiple parts with zero interfaces remain blocked.
- Project-specific criteria live in `<project>/checks/<id>/`: register with `check-register`, enable with `--checks`. Registration runs the negative samples; a check whose negative sample passes is refused. Every check must account for each criterion with a finding or `skipped`, and a check must not write to the project.
- Details: [docs/en/llm/verify.md](docs/en/llm/verify.md).

### DSH version compatibility (local container matrix)

The supported DSH range is declared in `dsh-cad-harness/package.json` under
`engines.dsh`: `>=0.2.1-rc.2 <0.3.0`. Under DSH's `includePrerelease` semantics there are
**20 published versions** inside that range as of 2026-12-22; all were tested one by one with
the **current working tree (package `0.2.1-preview.3`)** in kern
containers (19 PASS + 1 upstream block, see
[DSH-MATRIX.md](docs/dev/DSH-MATRIX.md)); the table below is the current guide:

| Status | DSH version |
|---|---|
| ✅ Works (9 rc versions, covered by the support promise) | `0.2.1-rc.2` `0.2.1-rc.3` `0.2.1-rc.4` `0.2.1-rc.5` `0.2.2-rc.1` `0.2.2-rc.2` `0.2.2-rc.3` `0.2.2-rc.4` `0.2.2-rc.5` |
| ✅ Passed (10 prereleases, including `0.3.0` rc; not promised) | `0.2.2-alpha.2` `0.2.2-alpha.3` `0.2.3-alpha.2` `0.2.3-alpha.3` `0.2.3-alpha.4` `0.3.0-alpha.1` `0.3.0-rc.1` `0.3.0-rc.2` `0.3.0-rc.3` `0.3.0-rc.4` |
| ❌ Unusable (upstream bug, not the plugin) | `0.2.3-alpha.1` |

`0.2.2-rc.1` is the baseline pinned by CI and by the checked-in preset. The 8 versions
below the floor (`0.2.0-rc.1/2`, `0.2.1-alpha.1–5`, `0.2.1-rc.1`) and `0.3.0` final and later are
outside the tested range: neither promised nor ruled out; the `0.3.0` alpha/rc prereleases are still below `0.3.0` in semver and are included above. Every row ran the same
T0–T2 assertions (install → regenerate the preset from that version's own
`standard.patch.yml` → compose → activate → the 9 CAD tool surfaces → one real
`cad_session` call); the full table and failure reasons are in
[docs/dev/DSH-MATRIX.md](docs/dev/DSH-MATRIX.md). The repository also ships a local
matrix that uses [kern](https://github.com/getkern/kern) (rootless, no daemon)
to run each version in a throwaway container: **regenerate the preset for that
version → composition → activation → the 9 CAD tool surfaces → one real
`cad_session` call**. It never installs dsh globally and never writes to `~/.dsh`.

```bash
cd dsh-cad-harness
node scripts/accept-dsh-matrix.mjs          # 0.2.1-rc.2 + 0.2.2-rc.5 + 0.2.3-alpha.3/4 by default
node scripts/accept-dsh-matrix.mjs --json
node scripts/accept-dsh-matrix.mjs --engine local   # debug: same assertions on the host
```

Install [kern](https://github.com/getkern/kern) first (rootless single binary, no daemon):

```bash
curl -fsSL https://raw.githubusercontent.com/getkern/kern/main/install.sh | sh
```

To avoid installing into `~/.local/bin`, put the binary at `<--state>/bin/kern`
(the script checks `PATH` first, then that path; `KERN_BIN` also works).

Without a container runtime, `--engine local` runs the same assertions on the host,
but it uses the host's Node and is not evidence of version compatibility.

The test box uses `--privileged` (so DSH's nested bwrap can start) and `--memory 4g`.
It is still rootless and daemonless, and only the repo and the version volume are
mounted. Installation uses `--net host`; the test phase uses `--net none`, with
model traffic on loopback only.

The first run installs DSH into a named volume (about 1.2 GB per version) and
later runs reuse it; results go to `dsh-cad-harness/verification/dsh-matrix/`.
The cache defaults to `~/.cache/yingzao-dsh-matrix`; `--state` can point it at a
throwaway directory inside the repo, and the whole directory can be deleted.
Containers cover Linux x64 only; the native Windows/macOS paths remain covered
by CI.

> Run this from a normal terminal: kern needs the systemd user bus and cannot
> start inside DSH's own bwrap sandbox.

## What's new (0.2.1-preview.3)

> **0.2.1-preview.3 is released (2026-12-06)** and is npm `latest`. Use the release page for the exact tarball name.
>
> **0.2.0 is not released on its own; the 0.2.1 line uses the same 17 gate items as its pre-release gate.**
>
> Of 0.2.0's 17 gate items, 13 functional gates, **12 are closed**; Q1's token A/B is still
> "implemented, not signed off", and the rest is tracked in the [release plan](docs/dev/RELEASE-0.2.0.md).

- **Attention management**: the model can name a part with `@pNNN` and pin a record to a version (`cad_deliver invite`); the panel grows a "to look at" strip and a per-turn footer, and one click locates that record in the viewport or panel. Duplicate reminders are de-duplicated, and a read mark expires with the version.
- **Assembly extractability (retention)**: `cad_check` gains `retention` — it checks, against a declared disassembly sequence, whether a part can actually come out (a closed cavity, or a part blocked by one that can leave, does not count as retained); the verdict enters the contract, the delivery audit and `verify`/`claim`/`run` evidence, and `acceptedFree` explicitly accepts a part that is free but stays put.
- **Replay entries consolidated**: the 「Simulation」 section of the navigator is always present and a `run` can be named; the machine page gains a 「Replay」 tab listing every replay-class run, and a row plays in the viewport. Runs with no part can be pinned too.
- **Delivery gate and the review turn**: the review turn now branches on "is the design finished" (finished → deliver, unfinished → defer); the delivery-gate reminder no longer reads the turn text, and an explained warning is no longer printed as UNEXPLAINED.
- **Pitcher-pump 304 example**: pump head + bench plumbing, with contract, motion and single-phase-fluid evidence.
- **`$fn` and meshes**: `$fn` became a default value and the saved mesh is normalized at the compile boundary.
- Capabilities already in preview.2 (four measurement families, viewport navigation, audit view, fluid progress/cancel, re-runnable checks, BOM CSV, part retirement and per-part rollback, standard-parts catalogue, kickoff gate) are in the [release notes](docs/user/preview.md).
- Full details, evidence and known issues: [0.2.1-preview.3 release notes](docs/dev/RELEASE-NOTES-0.2.1-preview.3.md).

## Known limits

- **Not native CAD**: no feature tree, sketch constraints or drag editing; the source of geometry is code, and STEP can come in and be exported per part (round-trip and full audit are still pending).
- **Started as a personal tool**: documentation and acceptance were added after the results exceeded expectations; the early commit history is messy.
- **No formal benchmark baseline**: `examples/bench` has only one N=1 exploratory run; none of the 6 tasks passed the machine checks, and 03 was left unfinished because of the server-side quota (429). It is not a comparable benchmark.
- **Uneven tool maturity**: printability and assembly checks are relatively mature; CNC, EDM, sheet metal, turning and die casting remain `partial`; dynamic simulation is limited by the solver.
- **Fluid simulation is in preview**: internal flow (any geometry/direction, Δp drive, multiple outlets, forces) works; **external flow, rotating machinery and free surface do not**, and there is no external ground truth — quote trends, not absolute values. What works, what is missing, why it is frozen and the order to resume: [fluid summary](docs/dev/FLUID-SUMMARY-2026-12-09.md) (Chinese).
- **Not every example is one-command rerunnable**: `examples/*/cad-data/` is gitignored; historical examples keep only documentation, source and renders.
- **Current examples follow "new in, old out"**: when new examples enter the current table, an equal number of older ones move to the history table; directories, corpora and evidence are never deleted, only no longer shown as current.
- **Long tasks**: background jobs cover OpenSCAD compilation and panel-initiated fluid runs (with progress and cancel); rendering, motion/physics/stress simulation remain synchronous.
- **English is machine-translated**: the English user docs, `docs/en/llm` and `HARNESS.en.md` have not been human-polished; the client UI is in English, but model-side output may still be Chinese.
- **Not cheap**: that exploratory run consumed 81.41M tokens; the context cost of long tasks is real.

## Documentation

| Document | What it covers |
|---|---|
| [docs/en/user/](docs/en/user/) | User guide: install, workflow, verification, limits, troubleshooting |
| [docs/en/llm/](docs/en/llm/) | Agent reference: engine boundaries, traps, delivery discipline |
| [docs/dev/](docs/dev/) | Maintainer entry: architecture, design, decisions, plans, audits (Chinese) |
| [examples/README.md](examples/README.md) | Examples index: current / historical / fixtures / benchmark / sandbox |
| [HARNESS.en.md](HARNESS.en.md) | What it is, what it is not, boundaries and trade-off principles |
| [DESIGN.md](DESIGN.md) | Current design: architecture, modules, interfaces, full environment-variable list (Chinese) |
| [docs/README.md](docs/README.md) | Documentation map and "one authority per fact" (Chinese) |

The English **user** and **agent** documentation is complete through 0.2.1-preview.3. Maintainer docs (`docs/dev`, `DESIGN.md`) remain Chinese. The Chinese [README.md](README.md) is the authoritative entry point.

## Contributing

- Full rules are in [CONTRIBUTING.md](CONTRIBUTING.md): every commit must be signed off with `git commit -s` (DCO 1.1); DCO is not a CLA.
- Commit messages follow [AGENTS.md](AGENTS.md): `Why` / `Verified` / `Risk` (plus `Decision` when a direction was chosen). `Verified` must name a falsifiable observation.
- Directional decisions go to [docs/DECISION-LOG.md](docs/DECISION-LOG.md) (append-only).
- Third-party assets in the benchmark corpus are materialised at use time, never committed (see [examples/bench/ATTRIBUTION.md](examples/bench/ATTRIBUTION.md)).

## License

Apache License 2.0. The full text is in [LICENSE](LICENSE), third-party notices in [NOTICE](NOTICE), and the audit detail in [docs/THIRD-PARTY-AUDIT.md](docs/THIRD-PARTY-AUDIT.md).

Commercial use, modification, closed-source redistribution and sale are permitted; the conditions are to include a copy of the license with any distribution, keep the copyright and NOTICE notices, and mark modified files. It also contains an explicit patent grant and a patent-retaliation clause.

BOSL2 (BSD-2-Clause) is **not distributed with this repository**: download it yourself into `lib/BOSL2/` (gitignored).
