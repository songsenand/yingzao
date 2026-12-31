# 0.2.1-preview.3 release notes

> **Released (2026-12-06)**: npm `latest` is 0.2.1-preview.3 (0.2.0 is not released on its own). Install the published version through the npm path; use the release page for the exact tarball name.
>
> This page is the preview.3 release note; UI labels and positions describe that release. Later code
> has changed them (for example, replay export moved to the details **Export** tab and the simulation
> entries became **Functional simulation** / **Whole-machine simulation**). For the current UI, see
> [Panel and viewport](panel.md).

[中文](../../user/preview.md) | English

> **This is a near-production baseline, not a certification or release gate.** It installs, diagnoses itself, verifies and delivers, but it does not promise industrial tolerances, certified accuracy or long-term support. Treat it as a usable instrument, not a certificate.

## What changed since 0.2.1-preview.2

- **Attention management**: the model can name a part with `@pNNN` and pin a record to a version (`cad_deliver invite`); the panel grows a "to look at" strip and a per-turn footer, and one click locates that record in the viewport or panel. Duplicate reminders are de-duplicated, and a read mark expires with the version. See [DECISION-LOG](../../DECISION-LOG.md) 2026-12-04/05.
- **Assembly extractability (retention)**: `cad_check` gains `retention` — against a declared disassembly sequence it checks whether a part can actually come out (a closed cavity, or a part blocked by one that can leave, does not count as retained); the verdict enters the contract, the delivery audit and `verify`/`claim`/`run` evidence, and `acceptedFree` explicitly accepts a part that is free but stays put.
- **Replay entries consolidated**: the 「Simulation」 section of the navigator is always present and a `run` can be named; the machine page gains a 「Replay」 tab listing every replay-class run, and a row plays in the viewport. Runs with no part can be pinned too.
- **Delivery gate and the review turn**: the review turn now branches on "is the design finished" (finished → deliver, unfinished → defer); the delivery-gate reminder no longer reads the turn text, and an explained warning is no longer printed as UNEXPLAINED.
- **Pitcher-pump 304 example**: pump head + bench plumbing, with contract, motion and single-phase-fluid evidence.
- **`$fn` and meshes**: `$fn` became a default value and the saved mesh is normalized at the compile boundary.

## What is in this release

- Natural language → OpenSCAD or CadQuery part → compile, render, version store;
- The model-facing catalog was compressed from 47 legacy tools (the count at the time) to **9 job surfaces**
  (`cad_session`/`cad_part`/`cad_assembly`/`cad_check`/`cad_simulate`/`cad_inspect`/
  `cad_see`/`cad_python`/`cad_deliver`), with arguments under `action`;
- Standard-parts catalogue v0: 99 catalogue items with pre-generated STEP/STL
  (fit and visual LOD), shipped in the package; use `cad_part` (`action: "library"`)
  with `list` / `get` / `import`: display always uses visual; import defaults to fit, or explicitly choose visual for simulation/checks/delivery — see [the catalogue reference](../llm/library.md). This is not the
  optional BOSL2 modelling library;
- Five verification layers: geometry / assembly / rigid body & mechanism / fluid / process;
- **Check before you save**: `cad_part generate` takes `dryRun` (compile + measure, write nothing) and `preflight` (save only when the mesh is watertight and a single body; sub-1.2mm walls are a warning);
- **Sweep screen and fit envelopes**: `cad_check` `sweep` finds suspects over a declared joint range before a motion run; revolute joints can declare `overlapEnvelope` / `fit`, and motion supports a `gear` ratio;
- **Overhang is a support cost**: reported as a finding by default; only a process profile with `overhangDeg.hard: true` lowers the verdict to `difficult`;
- **Panel**: heat-map layers (fused risk / thickness / overhang / von Mises) and a light/dark theme that follows the host;
- **Four measurement families + history**: distance / three-point angle / section area / bore diameter; entries can be renamed, deleted, and travel with the screenshot caption;
- **Annotation boxes**: drag a box in the viewport to mark an issue region; each box carries an `×` inside its corner to remove that box, a bottom 「Clear all N」 appears only once there is more than one box, and Restore also clears them;
- **Measurement and thickness read-outs**: like annotation boxes, the read-out sits on the model with its own `×` to clear it in place; the value and a Clear measure / Clear thickness button are no longer repeated below the viewport; measurement-history entries keep their own delete; **thickness is measured along the clicked face's surface normal** into the material (independent of camera angle, not the slanted view-ray length; no number is reported when the normal finds no opposite face);
- **Viewport navigation**: one 「View」 menu with front/back/left/right/top/bottom + iso, perspective↔orthographic, restore/Home; per-part hide / isolate / highlight in the assembly preview;
- **Audit view**: the machine page answers "which step has not been run", and a row jumps to the run or version it names;
- **Checks can be re-run**: manufacturing/assembly in one click, stress replayed (version re-pinned); a run that never saved its request is refused with the missing list;
- **Fluid progress and cancel**: a long run shows steps done / total and Cancel stops the solver process; the flow axis of a stubby part now comes from its cavity;
- **BOM CSV**: seven columns (part / version / qty / material / process / source / stock id), unconfirmed processes marked;
- **Part retirement**: an abandoned half can be retired (a reversible third state); the default is one sealed contract revision that removes its assembly nodes, the navigator folds it away, and preflight/audit stop demanding checks for it;
- **Delivery gate**: a CAD file can leave only through export or `cad_deliver` `present`; `present` takes `{versionId, format}`, the plugin generates the file and writes a sha256 receipt, and bare `present` of an arbitrary CAD path is rejected. Hard blockers make the state `blocked`; soft findings are `warnings` (`difficult` is only a warning label). Every warning must be explained in `evidence-exceptions.json` (`finding` + `reason` + `expiresAt`) before delivery; otherwise the gate refuses. A successful delivery writes a receipt;
- **Attention and replay**: `@pNNN` in chat locates a part; `cad_deliver invite` pins a record to a version; the machine page's 「Replay」 tab lists every replay-class run and a row plays in the viewport;
- **Assembly extractability**: `cad_check` `retention` walks the declared disassembly sequence and reports whether a part can actually come out; the verdict enters the contract and the delivery audit;
- **Examples**: sewing rotary hook and 3-speed derailleur, each with a CadQuery variant; per "new in, old out", 3 older examples moved to the history table while keeping their directories and corpora;
- Assembly contract (BOM + executable ICD), delivery audit, evidence CLI;
- Risk-annotated export: a blocked delivery can still be exported, but the panel asks for confirmation, the filename carries `_UNVERIFIED`, and the project `exports/<id>/` keeps a manifest and the findings;
- **Machine explode view** remembers its on/off state and percentage, so reopening the preview keeps it.
- Playback export: the motion toolbar has **GIF** and **WebM**, exporting the whole trajectory from the **current camera** in the browser (nothing is uploaded); GIF uses the built-in 256-colour encoder;
- Where a screenshot goes: **Shot** inserts the current frame (annotations baked in) directly into the current session's composer as a pending attachment; **Save** downloads that same image as a PNG. The shot dialog opens only when the composer cannot take it (submission in flight / unavailable);
- A screenshot's automatic caption (**camera pose** `eye/target/up`, fov, projection, aspect, the real section plane; whole-machine/replay shots also carry hidden, isolated and exploded state) rides into the composer with the image as editable text. **Copy view call** in the fallback dialog copies a ready-to-paste `cad_see` call (part versions use `render`, whole-machine stills use `assembly`) that re-renders the same view/visibility/explode state.
- Environment self-check: `dsh-cad-doctor` distinguishes “not installed / not configured / broken project / missing capability” and gives the next step.

## Install

See [install](install.md). The minimum path:

```bash
dsh plugin --profile <profile> add dsh-cad-harness   # npm; tarball is the offline fallback (see install)
npx dsh-cad-setup                 # write the preset + prepare Python/OpenSCAD
npx dsh-cad-backend --show
npx dsh-cad-doctor
npx dsh-cad-verify <project> --advisory
# restart dsh
```

`setup` writes the preset first, then prepares the Python runtime and OpenSCAD: an existing 2025.06+ system install is used as-is, otherwise the pinned build is downloaded (official snapshot first, OSS mirror as fallback). 2021.01 works but `doctor` reports `degraded`. The plugin does not ship OpenSCAD, and OpenSCAD is the default kernel, not the only possible one. This release ships OpenSCAD and CadQuery; the optional ~1.6 GiB CadQuery pack is a post-install step (`npx dsh-cad-provision --cadquery`). FreeCAD remains `planned` and cannot be selected.

## Known limits

- **Approval/rollback**: browse, pin and compare versions. The agent can propose a revert; approving it in the panel creates a new version. There is no separate version sign-off workflow.
- **Python runtime**: prepared by `setup` (~350 MB); `--python=system` reuses a system 3.13, `--from-python` is the offline path.
- **BOSL2**: optional OpenSCAD modelling library; needed when using its threads/gears/screws modules, and a missing copy is reported rather than silently producing empty geometry.
- **Kernel**: OpenSCAD plus optional CadQuery; one authoring kernel per project, old versions keep their pin. OpenSCAD remains the rendering/export dependency.
- **Long tasks**: background **compile** jobs have submit/status/cancel/timeout/restart recovery; panel-initiated fluid runs have progress and cancel; rendering, motion/physics/stress simulation are still synchronous. A timeout is reported, never treated as a pass.
- **English UI**: all client-visible strings go through i18n (same keys in zh/en;
  `accept:ui-i18n` scans literals), and the deep panel is English too as of 0.2.x.
  Host-side model-facing tool output/diagnostics remain Chinese.
- **English docs**: the complete English user set is available under `docs/en/user/`; HARNESS also has an English version. `docs/llm` has an English version too; `docs/dev` stays Chinese for now.
- **Export**: `_UNVERIFIED` is a warning, not a security boundary; renaming the file does not change the manifest verdict. A `difficult` export shows one warning before the download but keeps the original filename.
- **Schema/migration**: old projects open; an unknown newer `schemaVersion` is refused by `doctor`; there is no automatic migrator, so back up before migrating.
- **CI**: GitHub Actions now runs in tiers (fast / nightly full / tag release gate); a tag runs the Ubuntu + macOS full matrix, Windows smoke and the CadQuery pack. This machine runs Linux only.
- **Example display**: current examples follow "new in, old out"; a moved example keeps its directory, corpus and evidence and is only no longer shown as current.
- **Still open on the 0.2.1 line** (outside this gate): visual sign-off, recorded clean-environment example runs, the full STEP path, async render/simulation jobs and the 0.3.0 panel overhaul; viewport picking is deferred.

## Reporting a problem

Please include:

1. `npx dsh-cad-doctor --json` (or at least `kind` and the failing checks);
2. OS, dsh version, OpenSCAD version;
3. reproduction steps (the sentence, the button);
4. the original error text, not just “it failed”.

## Where data lives

- Project corpus: `<project>/cad-data/` (versions, runs, export records under `exports/`);
- Runtime: `$DSH_HOME/cad/runtime/`;
- Kernel/compile backend: `$DSH_HOME/cad/backend.json`;
- Uninstalling the plugin does not delete project data; deleting the project directory does. Back up first.

## After this release

The next release is being prepared as `0.2.2-preview.1` (not released yet). For current priorities,
see [`docs/dev/TODO.md`](../../dev/TODO.md) (Chinese); mid term includes assembly v2, criterion
calibration, example-corpus reruns and evaluating a third engine.
