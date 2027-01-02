<div align="center">

# Yingzao (营造) · dsh-cad-harness

**The agent generates. The plugin closes the loop.**

A dsh plugin for mechanical CAD: the agent writes parametric code to design, the plugin runs a set of CAD tools over fit, motion and manufacturability, and the reports and version history show up in the **Model & checks** panel in the DSH Web sidebar — the final call is still yours.

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen.svg)](docs/en/user/install.md)
[![Platform](https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-lightgrey.svg)](docs/en/user/limits.md)
[![npm](https://img.shields.io/npm/v/dsh-cad-harness?label=npm)](https://www.npmjs.com/package/dsh-cad-harness)
[![Status](https://img.shields.io/badge/status-0.2.2--preview.1-orange.svg)](docs/dev/RELEASE-NOTES-0.2.2-preview.1.md)

[中文](README.md) · [Quick start](#quick-start) · [Verification](#verification) · [Documentation](#documentation)

</div>

| Part | Whole machine | Contract & assembly | Motion playback |
|---|---|---|---|
| ![Hull rear section v237 of the 320 mm RC speedboat](docs/images/readme/boat-320-hull-rear-v237.png) | ![320 mm RC speedboat, 35-part assembly](docs/images/readme/boat-320-machine.png) | ![Assembly bench: a 35-part assembly check](docs/images/readme/boat-320-contract-bench-r308.png) | ![Rudder linkage playback r323](docs/images/readme/boat-320-rudder-playback-r323.gif) |
| Hull rear section v237: canopy / battery bay / gear well | 35 parts, **595 pairs, 0 interference** (r297) | **38/38 interfaces pass**, 0 hard conflicts (r308) | **24/24 poses, 0 interference** (r323) |

> All four images come from one project: a **320 mm RC speedboat** (59 part records, 42 active, 237 versions). Its modelling and checks were done in a Yingzao-mode session with **DeepSeek-V4.1-Flash-1214** (the 2026-12-14 weights); the screenshots were captured from the panel on 2026-12-31.

```bash
dsh plugin --profile <your-profile> add dsh-cad-harness
```

## Contents

- [Who it's for, and who it isn't](#who-its-for-and-who-it-isnt)
- [About the project](#about-the-project)
- [Quick start](#quick-start)
- [Examples](#examples)
- [Technology stack](#technology-stack)
- [Known limits](#known-limits)
- [What's new](#whats-new-022-preview1)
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
- You expect the plugin to reduce token consumption.

These are usage expectations, not admission criteria. If your need falls into the second list, a professional tool is usually a better fit.

## About the project

Geometry generation is no longer the bottleneck; **knowing whether the result is correct** is. A system that can generate but cannot verify produces things that only "look right".

Yingzao closes the loop **generate → verify → iterate → deliver**:

- **Generate**: the agent writes parametric code (OpenSCAD or CadQuery) and compiles it into immutable versions.
- **Verify**: dimensions, volume, wall thickness, clearance, interference, motion stroke and fluid trends are numbers from the engine, not the language model "eyeballing" it.
- **Iterate**: every version can be browsed, pinned and compared; old versions and old runs are never overwritten.
- **Deliver**: export a single version, or the whole project (every part STL + assembly manifest + notes); a whole-machine STL can also be merged from assembly poses. Purchased parts need this project's user approval; history is only a reference menu.

It is not aimed at the chat-box demo of "draw me a part". The **multimodal LLM** reads and writes SCAD/Python, looks at renders and decides the next step; the **DSH plugin** provides CAD tools, immutable versions, numerical verification and the delivery gate. It does not pursue fully automatic modelling: repeated generation and checking go to the agent, design judgement stays with you.

## Quick start

### Install (recommended: npm)

```bash
dsh plugin --profile <profile> add dsh-cad-harness
npx dsh-cad-setup                   # preset + Python runtime + OpenSCAD
npx dsh-cad-doctor                  # kind=ok, or an explained degraded
```

Restart dsh. For the offline tarball, a source checkout, kernel choice and mirror settings such as `CAD_OPENSCAD_MIRROR` / `CAD_OPENSCAD_ARCHIVE`, see [Install and first run](docs/en/user/install.md) and [Configuration](docs/en/user/configuration.md).

### Use

1. Start a new session and choose the **营造模式 (Yingzao mode)** preset.
2. Open the **Model & checks** tab on the right (if it is missing, restart dsh and start a new Yingzao mode session).
3. Describe what you need, for example:

> Make a 60×40×8 mounting plate, four M3 countersunk holes, one 20 mm through hole in the centre.

For more complex projects (for example, a hand-crank generator): [discuss the design first and write a high-quality prompt before starting](docs/en/user/workflow.md#complex-projects); this usually saves time and tokens.

The panel shows versions, renders and check results. A typical conversation:

1. You describe the requirement, constraints and acceptance criteria.
2. The agent generates parametric code and registers `v001`.
3. The engine runs dimension, wall-thickness, clearance, printability and assembly checks and writes a report.
4. The agent reads the renders and report, finds problems and generates `v002`.
5. After you confirm, export a single version or the assembly.

Versions are immutable: `v002` never rewrites `v001`; a report is bound to the version it actually checked. See [From description to delivery](docs/en/user/workflow.md) for the design agreement and the full flow, [Panel and viewport](docs/en/user/panel.md) for `@` references in the composer, and [Troubleshooting](docs/en/user/troubleshooting.md) for install or post-upgrade problems.

### Verification

When a model is generated, the **Evidence** tab in the right-hand panel reports dimensions, wall thickness, clearance, interference, motion and printability results. Reports use “excluded / difficult / not excluded / not evaluated”; **not evaluated is not a pass**.

Before delivery, you can also run a read-only evidence check in a terminal:

```bash
npx dsh-cad-verify /path/to/project --advisory
```

It checks whether the six evidence rows `requirements / model / fit / make / review / delivery` are missing or stale; it does not run CAD, write runs or judge the design. Exit codes, claims and custom checks (`npx dsh-cad-check-register`) are in [verify](docs/llm/verify.md) and [Verification](docs/en/user/verification.md).

## Examples

### 320 mm RC speedboat: a complete, assemblable and moving machine

![320 mm RC speedboat, 35-part assembly](docs/images/readme/boat-320-machine.png)

A 320 mm RC speedboat with a single 8520 motor: a split hull (rear and front), canopy and electronics hatch, propulsion shafting, an 8T→40T gear pair, a two-blade propeller, a 9g servo with a linkage steering chain, rudder bracket and blade, battery and electronics envelopes, and M3 fasteners — printed parts, bought parts and library fasteners in one assembly list. The current machine has **35 parts** (31 versions).

| Check | Result |
|---|---|
| Project size | 59 part records (42 active), **237 versions** |
| Machine assembly | 35 parts / 31 versions, **595 pairs** of static clearance (r297) |
| Static interference | **0 interference, 0 too tight** (r297) |
| Assembly contract | **38/38 interfaces pass**, 0 hard conflicts (r308) |
| Verification boundary | geometry / kinematics only; watertightness, flotation, thrust, strength and range are not verified |

All four images below come from this one project (its project data is not distributed with this repository). Its modelling and checks were done in a Yingzao-mode session with **DeepSeek-V4.1-Flash-1214** (the 2026-12-14 weights); the screenshots were captured from the panel on 2026-12-31.

#### Part: hull rear section v237

![Hull rear section v237 of the 320 mm RC speedboat](docs/images/readme/boat-320-hull-rear-v237.png)

The hull rear section carries the canopy opening, battery bay, gear well, transom shaft-tube hole and the top-slotted linkage hole in one part; v237 adds the six M2 canopy-screw holes and restores the matching nut-seat datums.

| Check | Result |
|---|---|
| Printability (FDM/PETG geometry screen) | `not-excluded`, thinnest wall **1.079 mm** (r296) |
| Visual review | top + iso (`review_visual`) |
| Assembly relationship | hull seam, canopy, servo tray, shaft tube, battery, motor base, rudder bracket and other interfaces pass in r308 |

#### Contract and assembly bench: r308

![Assembly bench: a 35-part assembly check](docs/images/readme/boat-320-contract-bench-r308.png)

The assembly bench lays out the current assembly list: one nameplate per part, with the assembly table and the parts field in one scene. The check reports interface verdicts alongside insertion paths, covering assembly problems that static interference cannot see.

| Check | Result |
|---|---|
| Contract | revision 60, 38 interfaces |
| Interface verdicts | **38/38 pass**, 0 hard conflicts |
| Undeclared adjacency | 26 pairs, listed separately (not counted as conflicts) |
| Insertion paths | 4 free / 11 need reordering / **0 blocked** / 20 grouped |

#### Motion playback: steering mechanism r323

![Steering mechanism playback r323, 35-part machine in the scene](docs/images/readme/boat-320-rudder-playback-r323.gif)

With all 35 parts in the scene, the servo steering chain is played back: the horn drives the link, pins and tiller, which turn the rudder shaft and blade. Every frame of the playback is sampled from real geometry, not hand-placed.

| Check | Result |
|---|---|
| Scene | all 35 parts in the scene (31 versions) |
| Drive | horn; tiller, link, pins, rudder shaft and blade follow |
| Sampling | **24/24** |
| Interference | **0** |

> These results cover geometry and kinematics only; r308 still has 26 pairs of undeclared adjacency, and watertightness, flotation, thrust, range and structural strength are not verified.
>
> The three earlier basic examples (M8 bolt and nut, 64:1 reducer, DN100 ball valve) keep their sources and images in [docs/readme-models/](docs/readme-models/), [docs/images/readme/](docs/images/readme/) and [examples/README.md](examples/README.md).

## Technology stack

| Layer | Used |
|---|---|
| Geometry kernel | **OpenSCAD** + **Manifold** backend; optional **CadQuery** (B-rep, separate pack); BOSL2 is an optional **OpenSCAD modelling library** (threads/gears/screws), not the standard-parts catalogue |
| Standard-parts catalogue | **99 specs / 14 families** shipped, pre-generated STEP/STL (fit/visual); **from 0.2.1-preview.1** use `cad_part` (`action: "library"`) with `list`/`get`/`import` — see [library/README](dsh-cad-harness/library/README.md) |
| Numerical checks | Python, trimesh, manifold3d, numpy, shapely, Pillow |
| Host | **DeepSeek Harness** plugin; Node.js ≥ 20, TypeScript |
| Panel | React + WebGL viewport, running inside the DSH Web GUI |
| Evidence | immutable versions, JSON reports, six evidence rows, claims / policy / delivery audit |

## Known limits

- **Not native CAD**: no feature tree, sketch constraints or drag editing; the source of geometry is code, and STEP can come in and be exported per part (round-trip and full audit are still pending).
- **Started as a personal tool**: documentation and acceptance were added after the results exceeded expectations; the early commit history is messy.
- **No formal benchmark baseline**: `examples/bench` has only one N=1 exploratory run from an older plugin version; the current version has not been rerun at N≥3. It is not a comparable benchmark; see [examples/bench/README.md](examples/bench/README.md).
- **Uneven tool maturity**: printability and assembly checks are relatively mature; CNC, EDM, sheet metal, turning and die casting remain `partial`; dynamic simulation is limited by the solver.
- **Fluid simulation is in preview**: internal flow (any geometry/direction, Δp drive, multiple outlets, forces) works; **external flow, rotating machinery and free surface do not**, and there is no external ground truth — quote trends, not absolute values. What works, what is missing, why it is frozen and the order to resume: [fluid summary](docs/dev/FLUID-SUMMARY-2026-12-09.md) (Chinese).
- **Long tasks**: background jobs cover OpenSCAD compilation and panel-initiated fluid runs (with progress and cancel); rendering, motion/physics/stress simulation remain synchronous.
- **English is machine-translated**: the English user docs, the English Agent reference (`docs/llm`) and `HARNESS.en.md` have not been human-polished; the client UI is in English, but model-side output may still be Chinese.
- **Complex projects cost more**: the context cost of long tasks is real.

## What's new (0.2.2-preview.1)

> **0.2.2-preview.1 is released (2026-12-31)** and is npm `latest`. Use the release page for the exact tarball name.
>
> This is a preview, not the 0.2.2 stable release; the 0.2.x stable line remains postponed. Of the 17 stable-release gates, Q1's token A/B is not signed off, Q4/Q5 await sign-off, and Q6 has not started.
>
> Full details, evidence and known issues: [0.2.2-preview.1 release notes](docs/dev/RELEASE-NOTES-0.2.2-preview.1.md).

> Of 0.2.0's 17 gate items, 13 functional gates, **12 are closed**; Q1's token A/B is still "implemented, not signed off", and the rest is tracked in the [release plan](docs/dev/RELEASE-0.2.0.md).

- **DSH compatibility**: the supported range is now `>=0.2.1-rc.2 <0.4.0`, covering 26 published versions (25 PASS + 1 upstream blocked), with the tarball install path checked as well.
- **Evidence Core and delivery**: obligations, witnesses and one resolver, delivery closure, structured waivers and the read-only `cad_deliver evidence`; see what is missing or stale before delivery.
- **Assembly paths and hierarchy**: sub-assembly-local paths, batched `plan_paths` candidates, two-stage retract, twist locks, snap fits and `attachedTo` groups; every part needs a path or a human-signed waiver.
- **Fluid**: native LBM is the default, with arbitrary flow direction, Δp drive, multiple outlets and wall force, plus slices and streamlines; `simulate_fluid` (MPM) is deprecated in favour of `simulate_fluid_lbm` (`lbm-fluid`), with removal no earlier than 0.3.0.
- **Design agreement and whole-machine verification**: multi-part projects write `agreement.json` first (space, assembly, scope and acceptance); preview or defer can no longer stand in for whole-machine verification.
- **Panel and viewport**: the parts, contract and assembly benches share layout and top view; assembly playback adds piece-by-piece grouping, labels that follow parts and a smooth explode animation; screenshots can go straight into the composer; sections support local focus and exact planes.
- **Runtime**: the default Python runtime restores Pillow 13.0.0; the project process catalogue gains PETG, 5-axis and stock entries.

## Documentation

| Document | What it covers |
|---|---|
| [docs/en/user/](docs/en/user/) | User guide: install, workflow, verification, limits, troubleshooting |
| [docs/llm/](docs/llm/) | Agent reference (English-only): engine boundaries, traps, delivery discipline |
| [docs/dev/](docs/dev/) | Maintainer entry: architecture, design, decisions, plans, audits (Chinese) |
| [docs/dev/DSH-MATRIX.md](docs/dev/DSH-MATRIX.md) | Supported DSH range and per-version compatibility matrix (Chinese) |
| [examples/README.md](examples/README.md) | Examples index: current / historical / fixtures / benchmark / sandbox |
| [HARNESS.en.md](HARNESS.en.md) | What it is, what it is not, boundaries and trade-off principles |
| [DESIGN.md](DESIGN.md) | Current design: architecture, modules, interfaces, full environment-variable list (Chinese) |
| [docs/README.md](docs/README.md) | Documentation map and "one authority per fact" (Chinese) |

The English **user** guides (top-level `docs/en/user/`) and the English-only Agent reference are complete through 0.2.2-preview.1. Prompt examples under `docs/user/examples/` are intentionally Chinese-only (examples age quickly). Maintainer docs (`docs/dev`, `DESIGN.md`) remain Chinese. The Chinese [README.md](README.md) is the authoritative entry point.

## Contributing

- Full rules are in [CONTRIBUTING.md](CONTRIBUTING.md): every commit must be signed off with `git commit -s` (DCO 1.1); DCO is not a CLA.
- Commit messages follow [AGENTS.md](AGENTS.md): `Why` / `Verified` / `Risk` (plus `Decision` when a direction was chosen). `Verified` must name a falsifiable observation.
- Directional decisions go to [docs/DECISION-LOG.md](docs/DECISION-LOG.md) (append-only).
- Third-party assets in the benchmark corpus are materialised at use time, never committed (see [examples/bench/ATTRIBUTION.md](examples/bench/ATTRIBUTION.md)).

## License

Apache License 2.0. The full text is in [LICENSE](LICENSE), third-party notices in [NOTICE](NOTICE), and the audit detail in [docs/THIRD-PARTY-AUDIT.md](docs/THIRD-PARTY-AUDIT.md).

Commercial use, modification, closed-source redistribution and sale are permitted; the conditions are to include a copy of the license with any distribution, keep the copyright and NOTICE notices, and mark modified files. It also contains an explicit patent grant and a patent-retaliation clause.

BOSL2 (BSD-2-Clause) is **not distributed with this repository**: download it yourself into `lib/BOSL2/` (gitignored).
