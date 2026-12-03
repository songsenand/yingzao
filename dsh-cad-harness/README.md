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

## What's new in 0.2.1-preview.3

- **Measurement**: distance, three-point angle, section area and hole diameter, with a renameable/deletable measurement history that travels with the screenshot.
- **Viewport**: one 「View」 menu with front/back/left/right/top/bottom + iso, perspective↔orthographic, restore/Home; per-part hide/isolate/highlight.
- **Checks**: `run.json` records the request, so manufacturing/assembly can re-run and stress can replay on the current version; missing inputs are refused by name.
- **Fluid**: the flow axis follows the cavity; long runs show progress and can be cancelled; plaster/outside particles are pushed back (penetration 7,098→0).
- **Delivery**: audit view in the panel, BOM CSV export, and the risk-annotated export gate.
- **Part retirement**: an abandoned half is retired (reversible), not deleted; the default removes its assembly nodes in one sealed contract revision and the navigator folds it away.
- **Per-part rollback**: `cad_part` `revert` takes one part back to an older version by appending a NEW version with identical geometry and re-pointing every node of that part in the contract in one call. It does not bypass the gate: the part must be re-verified after the rollback. `dryRun: true` previews it, and the journal records `from`/`to`.
- **One part, one version**: every instance of a part in one contract must point at the same version; a mixed write is refused and the delivery audit blocks a hand-edited mixed contract. Two different shapes are two parts.
- **Error codes**: a filesystem path inside an error message no longer changes the code or the hint (a project under `.../ssl-rack/` used to report every refusal as a network failure).
- **Standard-parts catalogue**: 99 specs / 14 families ship with the package; `cad_part` (`action: "library"`) lists, gets and imports them (`list` / `get` / `import`). `fit` is the assembly/contract geometry, `visual` is display-only, and the version records `libraryRef`.
- **Delivery gate**: a CAD file can leave only through export or `cad_deliver` `present` (the latter takes `{versionId, format}` and the plugin generates the file and its sha256 receipt); bare `present` of an arbitrary CAD path is rejected. Hard blockers make the state `blocked`; soft findings are `warnings` (`difficult` is only a warning label, not a third state). Every warning must be explained in `evidence-exceptions.json` (`finding` + `reason` + `expiresAt`) before delivery; otherwise the gate refuses. A successful delivery writes a receipt.
- **Kickoff gate**: a blank project must write its `brief` on the assembly root first (`processes` / `verify` / `buyVsMake` / `limits`; `limits` is `maxX`/`maxY`/`maxZ` in mm, or `{source:"none", note}`); without it the design/check/simulate tools are refused, and old projects need one brief.
- **Delivery reminder (agent first)**: every user turn that used a design/verification tool is checked; ordinary iteration injects the gaps, a completion claim/delivery attempt gets one follow-up, and only an ineffective reminder reaches the panel. `cad_deliver` `defer` stops the reminder for a revision.
- `generate` still takes `dryRun` / `preflight`; `cad_check` `sweep` screens a joint range before a motion run; motion supports a `gear` ratio.
- Full notes, evidence and known issues: `docs/dev/RELEASE-NOTES-0.2.0.md` in the source repository.

## Documentation

The Agent reference ships inside the package (`docs/llm/`, English mirror in
`docs/en/llm/`) beside the tool contracts (`docs/TOOL-CONTRACTS.md`): a skill
points at `../../docs/llm/<file>` from its own directory, so an installed
plugin's agent can read the long-form rules without a git checkout. The user
guide and maintainer notes (`docs/user/`, `docs/dev/`) stay in the source
repository.

## License

Apache-2.0. Third-party notices are in the repository `NOTICE`.
