# dsh-cad-harness (Yingzao / 营造)

Installable half of **Yingzao (营造)**: an LLM-driven CAD harness with a verification
loop (OpenSCAD/Manifold compile + render, layered geometry/assembly/physics/
fluid/process checks, immutable versions, and an evidence policy).

This package is normally installed as a dsh plugin bundle, not imported as a
library.

## Install

npm (recommended; no build, `lib/` is included):

```bash
dsh plugin --profile <profile> add dsh-cad-harness
npx dsh-cad-setup   # preset + Python runtime + OpenSCAD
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

`npx dsh-cad-setup --check` reports whether the preset is stale. The package
ships with the CAD skill path omitted on purpose: an absolute path from the
packing machine would be wrong here.

**After a dsh upgrade, run `npx dsh-cad-setup` again and restart.** The preset is
a verbatim copy of dsh's `standard.patch.yml`, and dsh removes or renames internal
rows between releases. A preset mounts as a whole: one stale row and the 「营造模式」
mode does not appear at all — no error, just a missing mode. `npx dsh-cad-doctor`
reports `preset-standard-drift` and names this fix.

## Requirements

- Node.js >= 20
- dsh, with the CAD bundle enabled for the profile
- OpenSCAD on `PATH` (or `CAD_OPENSCAD_BIN`); 2021.01 works but `doctor` reports
  `degraded`; 2025.06+ enables the Manifold backend
- BOSL2 optional, under `lib/BOSL2/` in the source checkout
- Python runtime: prepared by `setup` (~350 MB; `--python=system` reuses a system
  CPython 3.13, `--from-python` is the offline path)
- CadQuery pack optional, ~1.6 GiB, post-install: `npx dsh-cad-provision --cadquery`

## Session permissions

CAD tools follow the session's DSH permission preset. `Read Only` blocks project
writes (generation, assembly writes, checks/simulations, delivery, review records,
...); pure reads and host-state actions (project binding, attention pins, reference
images, the render cache) still work. `Workspace Write` additionally requires the
project to sit inside the session workspace. `cad_python` is blocked in `Read Only`;
under `Workspace Write` it still runs with your user privileges, not an OS sandbox.
See `docs/user/limits.md` in the source repository.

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

## What's new in 0.2.1-preview.3

- **Attention management**: `cad_deliver` `invite` pins a record to a version, `@pNNN` names a part in chat, and the panel's "to look at" strip / per-turn footer locate that record in one click. Duplicate reminders are de-duplicated and a read mark expires with the version.
- **Assembly extractability**: `cad_check` `retention` walks a declared disassembly sequence and reports whether a part can actually come out (a closed cavity, or a part blocked by one that can leave, is not retained). The verdict enters the contract, the delivery audit and `verify` / `claim` / `run` evidence; `acceptedFree` accepts a part that is free but stays put.
- **Replay**: the simulation section of the navigator stays visible, a `run` can be named, and the machine page gains a Replay tab; runs with no part can be pinned too.
- **Delivery gate**: the review turn branches on "is the design finished" (deliver vs defer), the gate reminder no longer reads the turn text, and explained warnings are no longer printed as UNEXPLAINED.
- **`$fn` / meshes**: `$fn` became a default value and the saved mesh is normalized at the compile boundary.
- **Examples**: pitcher-pump 304 (pump head + bench plumbing) with contract, motion and single-phase-fluid evidence.
- Full notes: [docs/user/preview.md](https://github.com/songsenand/yingzao/blob/main/docs/user/preview.md); the release history is in the [source repository](https://github.com/songsenand/yingzao/blob/main/docs/dev/RELEASE-NOTES-0.2.1-preview.3.md).

## Documentation

The Agent reference (`docs/llm/`, English mirror in `docs/en/llm/`) ships inside
the package beside the tool contracts, so an installed plugin's agent reads its
long-form rules without a checkout. The user guide and maintainer notes
(`docs/user/`, `docs/dev/`) stay in the source repository; the maintainer docs
remain Chinese for 0.2.0.
