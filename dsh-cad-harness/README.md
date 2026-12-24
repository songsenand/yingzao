# dsh-cad-harness

**The agent generates. The plugin closes the loop.**

A dsh plugin for mechanical CAD — fit, motion and manufacturability checked before
you accept a model, and the final call left to you.

| Part | Assembly | Motion |
|---|---|---|
| ![M8 bolt and nut](https://cdn.jsdelivr.net/gh/songsenand/yingzao@main/docs/images/readme/m8-bolt-nut.png) | ![Three-stage 64:1 spur reducer](https://cdn.jsdelivr.net/gh/songsenand/yingzao@main/docs/images/readme/reducer-64.png) | ![DN100 ball valve, 90° travel](https://cdn.jsdelivr.net/gh/songsenand/yingzao@main/docs/images/readme/ball-valve-90.gif) |
| Real **M8×1.25** thread, about **5.2 turns** engaged | 24 instances / 276 pairs, **0 interference**, ratio **64.000** | **0→90°** travel, 24/24 poses, **0 interference** |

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

## What's new in 0.2.1-preview.3

- **Attention management**: `cad_deliver` `invite` pins a record to a version, `@pNNN` names a part in chat, and the panel's "to look at" strip / per-turn footer locate that record in one click. Duplicate reminders are de-duplicated and a read mark expires with the version.
- **Assembly extractability**: `cad_check` `retention` walks a declared disassembly sequence and reports whether a part can actually come out (a closed cavity, or a part blocked by one that can leave, is not retained). The verdict enters the contract, the delivery audit and `verify` / `claim` / `run` evidence; `acceptedFree` accepts a part that is free but stays put.
- **Replay**: the simulation section of the navigator stays visible, a `run` can be named, and the machine page gains a Replay tab; runs with no part can be pinned too.
- **Delivery gate**: the review turn branches on "is the design finished" (deliver vs defer), the gate reminder no longer reads the turn text, and explained warnings are no longer printed as UNEXPLAINED.
- **`$fn` / meshes**: `$fn` became a default value and the saved mesh is normalized at the compile boundary.
- **Examples**: pitcher-pump 304 (pump head + bench plumbing) with contract, motion and single-phase-fluid evidence.
- Full notes: [docs/user/preview.md](https://github.com/songsenand/yingzao/blob/main/docs/user/preview.md); the release history is in the [source repository](https://github.com/songsenand/yingzao/blob/main/docs/dev/RELEASE-NOTES-0.2.1-preview.3.md).

## Documentation

The Agent reference ships inside the package (`docs/llm/`, English mirror in
`docs/en/llm/`) beside the tool contracts (`docs/TOOL-CONTRACTS.md`): a skill
points at `../../docs/llm/<file>` from its own directory, so an installed
plugin's agent can read the long-form rules without a git checkout. The user
guide and maintainer notes (`docs/user/`, `docs/dev/`) stay in the source
repository.

## License

Apache-2.0. Third-party notices are in the repository `NOTICE`.
