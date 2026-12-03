# 0.2.1-preview.3 release notes

> **Preparing (not yet published)**: npm `latest` is currently 0.2.1-preview.2; this page describes 0.2.1-preview.3. Install the published version through the npm path; use the release page for the exact tarball name.

[中文](../../user/preview.md) | English

> **This is a near-production baseline, not a certification or release gate.** It installs, diagnoses itself, verifies and delivers, but it does not promise industrial tolerances, certified accuracy or long-term support. Treat it as a usable instrument, not a certificate.

## What changed since 0.2.1-preview.2

- **The npm page no longer calls itself unreleased**: the shipped README heading carries no release-status word, so it cannot contradict the real state again.
- **A path can no longer hijack an error code**: filesystem paths inside an error message do not take part in classification. A project under `.../ssl-rack/` used to have every refusal reported as a network failure with the wrong fix; our own `BOM gate` markers now win, and fuzzy network words are read from the first line only.

## What changed since 0.2.1-preview.1

- **The Agent reference ships in the package**: `docs/llm/` and its English mirror are part of the tarball, and skill pointers resolve as `../../docs/llm/<file>` from the skill directory — an installed plugin no longer needs a checkout.
- **Packing no longer breaks the local install**: `npm pack --dry-run` leaves the checkout's CAD preset untouched; a real pack snapshots it and `postpack` restores the exact bytes.
- **Rolling one part back**: new `cad_part revert` — it takes one part back to an earlier version by **adding a new version whose geometry is identical to the old one**, and re-points every contract node of that part in the same call. It is **not a way around the delivery checks**: the part must be verified again (printability, assembly, motion, …) before delivery, and the old versions and their evidence stay in history. `dryRun: true` previews it first.
- **One version per part in a contract**: every instance of a part must cite the same version; a mixed contract is refused at write time, and the delivery audit blocks one that was edited by hand. Two different shapes are two parts.

## What is in this release

- Natural language → OpenSCAD or CadQuery part → compile, render, version store;
- The model-facing catalog is compressed from 47 legacy tools to **9 job surfaces**
  (`cad_session`/`cad_part`/`cad_assembly`/`cad_check`/`cad_simulate`/`cad_inspect`/
  `cad_see`/`cad_python`/`cad_deliver`), with arguments under `action`;
- Standard-parts catalogue v0: 99 catalogue items with pre-generated STEP/STL
  (fit and visual LOD), shipped in the package; use `cad_part` (`action: "library"`)
  with `list` / `get` / `import` (fit is the assembly representation, visual is
  display-only) — see [the catalogue reference](../llm/library.md). This is not the
  optional BOSL2 modelling library;
- Five verification layers: geometry / assembly / rigid body & mechanism / fluid / process;
- **Check before you save**: `cad_part generate` takes `dryRun` (compile + measure, write nothing) and `preflight` (save only when the mesh is watertight and a single body; sub-1.2mm walls are a warning);
- **Sweep screen and fit envelopes**: `cad_check` `sweep` finds suspects over a declared joint range before a motion run; revolute joints can declare `overlapEnvelope` / `fit`, and motion supports a `gear` ratio;
- **Overhang is a support cost**: reported as a finding by default; only a process profile with `overhangDeg.hard: true` lowers the verdict to `difficult`;
- **Panel**: heat-map layers (fused risk / thickness / overhang / von Mises) and a light/dark theme that follows the host;
- **Four measurement families + history**: distance / three-point angle / section area / bore diameter; entries can be renamed, deleted, and travel with the screenshot caption;
- **Viewport navigation**: one 「View」 menu with front/back/left/right/top/bottom + iso, perspective↔orthographic, restore/Home; per-part hide / isolate / highlight in the assembly preview;
- **Audit view**: the machine page answers "which step has not been run", and a row jumps to the run or version it names;
- **Checks can be re-run**: manufacturing/assembly in one click, stress replayed (version re-pinned); a run that never saved its request is refused with the missing list;
- **Fluid progress and cancel**: a long run shows steps done / total and Cancel stops the solver process; the flow axis of a stubby part now comes from its cavity;
- **BOM CSV**: seven columns (part / version / qty / material / process / source / stock id), unconfirmed processes marked;
- **Part retirement**: an abandoned half can be retired (a reversible third state); the default is one sealed contract revision that removes its assembly nodes, the navigator folds it away, and preflight/audit stop demanding checks for it;
- **Delivery gate**: a CAD file can leave only through export or `cad_deliver` `present`; `present` takes `{versionId, format}`, the plugin generates the file and writes a sha256 receipt, and bare `present` of an arbitrary CAD path is rejected. Hard blockers make the state `blocked`; soft findings are `warnings` (`difficult` is only a warning label). Every warning must be explained in `evidence-exceptions.json` (`finding` + `reason` + `expiresAt`) before delivery; otherwise the gate refuses. A successful delivery writes a receipt;
- **Examples**: sewing rotary hook and 3-speed derailleur, each with a CadQuery variant; per "new in, old out", 3 older examples moved to the history table while keeping their directories and corpora;
- Assembly contract (BOM + executable ICD), delivery audit, evidence CLI;
- Risk-annotated export: a blocked delivery can still be exported, but the panel asks for confirmation, the filename carries `_UNVERIFIED`, and the project `exports/<id>/` keeps a manifest and the findings;
- **Machine explode view** remembers its on/off state and percentage, so reopening the preview keeps it.
- Playback export: the motion toolbar has **GIF** and **WebM**, exporting the whole trajectory from the **current camera** in the browser (nothing is uploaded); GIF uses the built-in 256-colour encoder;
- Two places a screenshot can go: **Shot** sends the current frame (annotations baked in) into the session; **Save** downloads that same image as a PNG;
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
- **Long tasks**: background **compile** jobs have submit/status/cancel/timeout/restart recovery; rendering and simulation are still synchronous. A timeout is reported, never treated as a pass.
- **English UI**: all client-visible strings go through i18n (same keys in zh/en;
  `accept:ui-i18n` scans literals), and the deep panel is English too as of 0.2.x.
  Host-side model-facing tool output/diagnostics remain Chinese.
- **English docs**: the complete English user set is available under `docs/en/user/`; HARNESS also has an English version. `docs/llm` has an English version too; `docs/dev` stays Chinese for now.
- **Export**: `_UNVERIFIED` is a warning, not a security boundary; renaming the file does not change the manifest verdict. A `difficult` export shows one warning before the download but keeps the original filename.
- **Schema/migration**: old projects open; an unknown newer `schemaVersion` is refused by `doctor`; there is no automatic migrator, so back up before migrating.
- **CI**: GitHub Actions now runs in tiers (fast / nightly full / tag release gate); a tag runs the Ubuntu + macOS full matrix, Windows smoke and the CadQuery pack. This machine runs Linux only.
- **Example display**: current examples follow "new in, old out"; a moved example keeps its directory, corpus and evidence and is only no longer shown as current.
- **Not in 0.2.1-preview.1** (outside this gate): visual sign-off, recorded clean-environment example runs, the full STEP path, async render/simulation jobs and the 0.3.0 panel overhaul; viewport picking is deferred.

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

Near term: the remaining 0.1.2-line items (recorded example runs, the full STEP path,
async render/simulation jobs) and visual sign-off; viewport
part picking waits until the viewport itself is more complete. Mid term is depth/quality
(assembly v2, criterion calibration, example corpus reruns) and evaluating a third
engine. Full order: [`docs/dev/TODO.md`](../../dev/TODO.md) (Chinese).
