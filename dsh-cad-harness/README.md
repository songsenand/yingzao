# dsh-cad-harness

**The agent generates. The plugin closes the loop.**

A dsh plugin for mechanical CAD — fit, motion and manufacturability checked before
you accept a model, and the final call left to you.

| Part | Whole machine | Contract & assembly | Motion playback |
|---|---|---|---|
| ![Hull rear section v237 of the 320 mm RC speedboat](https://cdn.jsdelivr.net/gh/songsenand/yingzao@main/docs/images/readme/boat-320-hull-rear-v237.png) | ![320 mm RC speedboat, 35-part assembly](https://cdn.jsdelivr.net/gh/songsenand/yingzao@main/docs/images/readme/boat-320-machine.png) | ![Assembly bench: a 35-part assembly check](https://cdn.jsdelivr.net/gh/songsenand/yingzao@main/docs/images/readme/boat-320-contract-bench-r308.png) | ![Rudder linkage playback r323](https://cdn.jsdelivr.net/gh/songsenand/yingzao@main/docs/images/readme/boat-320-rudder-playback-r323.gif) |
| Hull rear section v237: canopy / battery bay / gear well | 35 parts, **595 pairs, 0 interference** (r297) | **38/38 interfaces pass**, 0 hard conflicts (r308) | **24/24 poses, 0 interference** (r323) |

> All four images come from one project (320 mm RC speedboat). Modelling and checks: **DeepSeek-V4.1-Flash-1214** (2026-12-14 weights); screenshots 2026-12-31.

## Install

```bash
dsh plugin --profile <profile> add dsh-cad-harness
npx dsh-cad-setup                   # preset + Python runtime + OpenSCAD
npx dsh-cad-doctor                  # kind=ok, or an explained degraded
```

> The plugin commands live in the profile's `node_modules/.bin`; if `npx dsh-cad-setup`
> is not found, enter `$DSH_HOME/profiles/<profile>` (default `~/.dsh/profiles/...`) first.

`setup` writes this machine's skill path into the preset; an absolute path from the
packing machine would be wrong here, so the package ships without it. It then prepares
the two hard prerequisites: the bundled Python 3.13 runtime (npmmirror first) and
OpenSCAD (system 2025.06+ if present, otherwise the pinned download). If either piece
fails, the plugin is still installed and the command exits `3`; re-run it after fixing
the source. Restart dsh, then start a session with the 「营造模式」 preset.

**After a dsh upgrade, run `npx dsh-cad-setup` again and restart.** The preset is a
verbatim copy of dsh's `standard.patch.yml`, and dsh removes or renames internal rows
between releases. A preset mounts as a whole: one stale row and the 「营造模式」 mode
does not appear at all — no error, just a missing mode. `npx dsh-cad-doctor` reports
`preset-standard-drift` and names this fix.

> pnpm 12 prints `Agent skills awaiting approval: dsh-cad-harness` on first install.
> That is its approval prompt for the skills shipped in the package, not a failure.

## Requirements

- Node.js >= 20
- dsh, with the CAD bundle enabled for the profile
- OpenSCAD: `setup` takes an existing 2025.06+ copy or installs the pinned snapshot;
  2021.01 works but `doctor` reports `degraded` — the same model measured 2467 ms on it
  against 69 ms on a Manifold build. `CAD_OPENSCAD_BIN` overrides the choice
- Python runtime: prepared by `setup` (~350 MB; `--python=system` reuses a system
  CPython 3.13, `--from-python` is the offline path)
- CadQuery pack optional, ~1.6 GiB, post-install: `npx dsh-cad-provision --cadquery`
- BOSL2 optional, under `lib/BOSL2/` in the source checkout

## Session permissions

CAD tools follow the session's DSH permission preset. `Read Only` blocks project
writes (generation, assembly writes, checks/simulations, delivery, review records,
...); pure reads and host-state actions (project binding, attention pins, reference
images, the render cache) still work. `Workspace Write` additionally requires the
project to sit inside the session workspace. `cad_python` is blocked in `Read Only`;
under `Workspace Write` it still runs with your user privileges, not an OS sandbox.
See `docs/user/limits.md` in the source repository.

## What's new in 0.2.2-preview.1

- **DSH compatibility**: the supported range is `>=0.2.1-rc.2 <0.4.0`, covering 26 published versions (25 PASS + 1 upstream blocked), with the tarball install path checked as well. The image-offload retry handles both the old `agent/request-error` and the new `agent/request-finish` events.
- **Evidence Core**: obligations, witnesses and one resolver, delivery closure, structured waivers and the read-only `cad_deliver evidence`; stale checker/profile/manifest premises are surfaced instead of silently accepted.
- **Assembly paths and hierarchy**: sub-assembly-local paths, batched `plan_paths` candidates, two-stage retract, twist locks, snap fits, `printInPlace` and `attachedTo` groups; every part needs a path or a human-signed waiver.
- **Fluid**: native LBM is the default, with arbitrary direction, Δp drive, multiple outlets, wall force, slices and streamlines. `simulate_fluid` (MPM) is deprecated in favour of `simulate_fluid_lbm` (`lbm-fluid`); removal is no earlier than 0.3.0.
- **Design agreement, verification and UI**: multi-part projects start with `agreement.json`; the assembly bench, smooth explode, fit labels, screenshot-in-composer and focused sections are in this release.
- Full notes: [docs/user/preview.md](https://github.com/songsenand/yingzao/blob/main/docs/user/preview.md); release history: [source repository](https://github.com/songsenand/yingzao/blob/main/docs/dev/RELEASE-NOTES-0.2.2-preview.1.md).

## Documentation

The Agent reference ships inside the package (`docs/llm/`, English mirror in
`docs/en/llm/`) beside the tool contracts (`docs/TOOL-CONTRACTS.md`): a skill
points at `../../docs/llm/<file>` from its own directory, so an installed
plugin's agent can read the long-form rules without a git checkout. The user
guide and maintainer notes (`docs/user/`, `docs/dev/`) stay in the source
repository.

## License

Apache-2.0. Third-party notices are in the repository `NOTICE`.
