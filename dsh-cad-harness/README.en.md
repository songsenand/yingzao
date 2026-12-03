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
npx dsh-cad-setup   # preset + OpenSCAD
npx dsh-cad-doctor                  # kind=ok, or an explained degraded
npx dsh-cad-backend --show          # kernel=openscad, compileBackend=auto
# restart dsh; then choose the 「营造模式」 preset for a new session
```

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

## Preview limits

- Export is **risk-annotated**, not an approval: a blocked delivery can be
  exported only after confirmation, with `_UNVERIFIED` in the filename and a
  manifest under the project `exports/` directory.
- Background jobs cover **OpenSCAD compile only**; rendering and simulation are
  still synchronous.
- UI English covers the tab title, environment notices, export dialog and main
  empty states; the deep panel is still mostly Chinese.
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

- **Measurement**: distance, three-point angle, section area and hole diameter, with a renameable/deletable measurement history that travels with the screenshot.
- **Viewport**: one 「View」 menu with front/back/left/right/top/bottom + iso, perspective↔orthographic, restore/Home; per-part hide/isolate/highlight.
- **Checks**: `run.json` records the request, so manufacturing/assembly can re-run and stress can replay on the current version; missing inputs are refused by name.
- **Fluid**: the flow axis follows the cavity; long runs show progress and can be cancelled; outside particles are pushed back (penetration 7,098→0).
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

The Agent reference (`docs/llm/`, English mirror in `docs/en/llm/`) ships inside
the package beside the tool contracts, so an installed plugin's agent reads its
long-form rules without a checkout. The user guide and maintainer notes
(`docs/user/`, `docs/dev/`) stay in the source repository; the maintainer docs
remain Chinese for 0.2.0.
