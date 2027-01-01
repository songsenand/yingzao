# dsh-cad-harness (Yingzao / 营造)

**The agent generates. The plugin closes the loop.**

Installable half of **Yingzao (营造)**: an LLM-driven CAD harness with a verification
loop (OpenSCAD/Manifold compile + render, layered geometry/assembly/physics/
fluid/process checks, immutable versions, and an evidence policy).

A dsh plugin for mechanical CAD — fit, motion and manufacturability checked before
you accept a model, and the final call left to you. This package is normally
installed as a dsh plugin bundle, not imported as a library.

| Part | Whole machine | Contract & assembly | Motion playback |
|---|---|---|---|
| ![Hull rear section v237 of the 320 mm RC speedboat](https://cdn.jsdelivr.net/gh/songsenand/yingzao@main/docs/images/readme/boat-320-hull-rear-v237.png) | ![320 mm RC speedboat, 35-part assembly](https://cdn.jsdelivr.net/gh/songsenand/yingzao@main/docs/images/readme/boat-320-machine.png) | ![Assembly bench: a 35-part assembly check](https://cdn.jsdelivr.net/gh/songsenand/yingzao@main/docs/images/readme/boat-320-contract-bench-r308.png) | ![Rudder linkage playback r323](https://cdn.jsdelivr.net/gh/songsenand/yingzao@main/docs/images/readme/boat-320-rudder-playback-r323.gif) |
| Hull rear section v237: canopy / battery bay / gear well | 35 parts, **595 pairs, 0 interference** (r297) | **38/38 interfaces pass**, 0 hard conflicts (r308) | **24/24 poses, 0 interference** (r323) |

> All four images come from one project (320 mm RC speedboat). Modelling and checks: **DeepSeek-V4.1-Flash-1214** (2026-12-14 weights); screenshots 2026-12-31.

## Install

npm (recommended; no build, `lib/` is included):

```bash
dsh plugin --profile <profile> add dsh-cad-harness
npx dsh-cad-setup                   # preset + Python runtime + OpenSCAD
npx dsh-cad-doctor                  # kind=ok, or an explained degraded
npx dsh-cad-backend --show          # kernel=openscad, compileBackend=auto
# restart dsh; then choose the 「营造模式」 preset for a new session
```

> The plugin commands live in the profile's `node_modules/.bin`; if `npx dsh-cad-setup`
> is not found, enter `$DSH_HOME/profiles/<profile>` (default `~/.dsh/profiles/...`) first.

Tarball (offline / intranet fallback; no build):

```bash
tar -xzf dsh-cad-harness-<version>.tgz   # use the release page version
dsh plugin --profile <profile> add -w "$PWD/package"
cd package
npx dsh-cad-setup
npx dsh-cad-doctor
npx dsh-cad-backend --show
```

Source checkout (development):

```bash
dsh plugin --profile <profile> add -w /path/to/dsh-cad-harness
cd /path/to/dsh-cad-harness && pnpm install && pnpm run build
node scripts/setup.mjs
```

`setup` writes this machine's skill path into the preset; an absolute path from the
packing machine would be wrong here, so the package ships without it. `npx dsh-cad-setup
--check` reports whether the preset is stale. It then prepares the two hard
prerequisites: the bundled Python 3.13 runtime (npmmirror first) and OpenSCAD (system
2025.06+ if present, otherwise the pinned download). If either piece fails, the plugin
is still installed and the command exits `3`; re-run it after fixing the source. Restart
dsh, then start a session with the 「营造模式」 preset.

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
See `docs/en/user/limits.md` in the source repository.

## Preview limits

- Export is **risk-annotated**, not an approval: a blocked delivery can be
  exported only after confirmation, with `_UNVERIFIED` in the filename and a
  manifest under the project `exports/` directory.
- Background jobs cover **OpenSCAD compile** and panel-initiated fluid runs (with
  progress and cancel); rendering, motion/physics/stress simulation are still synchronous.
- The client UI is fully translated (zh/en share the same keys); host-side model
  output and diagnostics may still be Chinese.
- OpenSCAD 2021.01 works but has no Manifold backend; 2025.06+ is recommended.
- OpenSCAD is the default kernel; CadQuery is an optional B-rep pack (about 1.6 GiB, installed explicitly), and FreeCAD remains planned.

## Commands

```bash
npx dsh-cad-doctor --json
npx dsh-cad-backend --show
npx dsh-cad-verify <project> --advisory
npx dsh-cad-check-register <project> --id <id>
npx dsh-cad-clean                 # dry-run; --apply to remove stale temp dirs
```

The `dsh-cad-*` binaries are declared in `package.json`; they are on `PATH` when
the package is linked into a profile/tool installation. From an unpacked tarball,
`node scripts/*.mjs` is the reliable form.

## What's new in 0.2.2-preview.1

- **DSH compatibility**: the supported range is `>=0.2.1-rc.2 <0.4.0`, covering 26 published versions (25 PASS + 1 upstream blocked), with the tarball install path checked as well. The image-offload retry handles both the old `agent/request-error` and the new `agent/request-finish` events.
- **Evidence Core**: obligations, witnesses and one resolver, delivery closure, structured waivers and the read-only `cad_deliver evidence`; stale checker/profile/manifest premises are surfaced instead of silently accepted.
- **Assembly paths and hierarchy**: sub-assembly-local paths, batched `plan_paths` candidates, two-stage retract, twist locks, snap fits, `printInPlace` and `attachedTo` groups; every part needs a path or a human-signed waiver.
- **Fluid**: native LBM is the default, with arbitrary direction, Δp drive, multiple outlets, wall force, slices and streamlines. `simulate_fluid` (MPM) is deprecated in favour of `simulate_fluid_lbm` (`lbm-fluid`); removal is no earlier than 0.3.0.
- **Design agreement, verification and UI**: multi-part projects start with `agreement.json`; the assembly bench, smooth explode, fit labels, screenshot-in-composer and focused sections are in this release.
- Full notes: [docs/en/user/preview.md](https://github.com/songsenand/yingzao/blob/main/docs/en/user/preview.md); release history: [source repository](https://github.com/songsenand/yingzao/blob/main/docs/dev/RELEASE-NOTES-0.2.2-preview.1.md).

## Documentation

The Agent reference ships inside the package (`docs/llm/`, English-only) beside
the tool contracts (`docs/TOOL-CONTRACTS.md`): a skill points at
`../../docs/llm/<file>` from its own directory, so an installed plugin's agent can read
the long-form rules without a git checkout. The user guide (`docs/user/`, `docs/en/user/`) and
maintainer notes (`docs/dev/`) stay in the source repository; maintainer docs remain
Chinese for 0.2.x.

## License

Apache-2.0. Third-party notices are in the repository `NOTICE`.
