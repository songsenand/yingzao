# 0.2.2-preview.1 release notes

> **Released (2026-12-31)**: npm `latest` is 0.2.2-preview.1; the previous release is 0.2.1-preview.3. Install the published version through the npm path; use the release page for the exact tarball name.
>
> This is a preview, not the 0.2.2 stable release; the 0.2.x stable line remains postponed. Of the 17 stable-release gates, Q1's token A/B is not signed off, Q4 and Q5 await sign-off, and Q6 release engineering has not started. For the current UI, see [Panel and viewport](panel.md).

[中文](../../user/preview.md) | English

> **This is a near-production baseline, not a certification or release gate.** It installs, diagnoses itself, verifies and delivers, but it does not promise industrial tolerances, certified accuracy or long-term support. Treat it as a usable instrument, not a certificate.

## What changed since 0.2.1-preview.3

- **DSH compatibility**: the supported range is now `>=0.2.1-rc.2 <0.4.0`; the 26-version DSH matrix is **25 PASS + 1 upstream BLOCKED**, and the tarball install path is also **25 PASS + 1 BLOCKED**. The old floor still activates, and new versions recover the image-offload retry as well.
- **Evidence Core and delivery**: obligations, witnesses and one resolver now share a single evidence chain; delivery closure and structured waivers join it, and the read-only `cad_deliver evidence` answers "which evidence is missing, and which has gone stale" before delivery.
- **Assembly paths and hierarchy**: sub-assembly-local paths, batched `plan_paths` candidates, two-stage retract, twist locks, snap fits, `printInPlace` and `attachedTo` groups are supported; every part needs a path or a human-signed waiver.
- **Fluid**: native LBM is the default, with arbitrary flow direction, Δp drive, multiple outlets, wall force, and slice/streamline inspection; fluid jobs have progress and cancel. **`simulate_fluid` (MPM) is deprecated**; use `simulate_fluid_lbm` (action `lbm-fluid`). It remains callable for one minor release and is removed no earlier than 0.3.0.
- **Design agreement and whole-machine verification**: multi-part projects write `agreement.json` first (space, assembly, scope and acceptance); preview or defer can no longer stand in for whole-machine verification, and `defer` is no longer delivery.
- **Panel and viewport**: the parts, contract and assembly benches share layout and top view; assembly playback adds piece-by-piece grouping, labels that follow parts and a smooth explode animation; screenshots can go straight into the composer; sections support local focus and exact planes.
- **Runtime**: the default Python runtime restores Pillow 13.0.0; the project process catalogue gains PETG, 5-axis and stock entries.

## What is in this release

This remains a usable instrument: natural language → an OpenSCAD or CadQuery part → compile, render and version store; the model-facing catalogue is now **9 job surfaces** (currently covering **57 legacy tool names**); five verification layers cover geometry, assembly, rigid body/mechanism, fluid and process; assembly contracts, evidence checks, delivery audits and replayable motion/fluid runs stay in the project. Start from the [README](../../../README.md); for the interface and tools see [Panel and viewport](panel.md) and [Verification](verification.md).

## Compatibility and upgrade

- **DSH**: `engines.dsh` and `cad.dshRuntime` are `>=0.2.1-rc.2 <0.4.0`. The 0.4.0 stable release and later are outside the supported declaration.
- **Tool surface**: the frozen 0.2.1-preview.1 contract remains additive; apart from the `simulate_fluid` deprecation there are no renames, removals or newly required parameters.
- **Upgrade**: reinstall through the npm path, then run `npx dsh-cad-setup` and `npx dsh-cad-doctor`. Old projects open; an unknown newer schemaVersion is refused by `doctor`, and there is no automatic migrator.
- **Rollback**: npm versions are immutable; if `latest` points at the wrong build, move the dist-tag first and release a new version.

## Known limits

- **Preview**: the 0.2.x stable line remains postponed; gate status lives in [TODO](../../dev/TODO.md) and the [release plan](../../dev/RELEASE-0.2.0.md).
- **Fluid**: trends only, not industrial CFD; external flow, rotating machinery and free surfaces are outside this release.
- **Long tasks**: rendering, motion/physics/stress simulation remain synchronous; background jobs cover compilation and panel-initiated fluid runs.
- **Examples and English**: example sources and corpora are not in the npm package; English user docs and model references are machine-translated, and `docs/dev` remains Chinese-first.

## After this release

The next version number is not fixed yet. Current priorities are in [`docs/dev/TODO.md`](../../dev/TODO.md); mid-term work includes assembly v2, criterion calibration, example-corpus reruns and evaluating a third engine.
