# Install and first run

[中文](../../user/install.md) | English

## Requirements

| Requirement | Notes |
|---|---|
| **dsh** (with the Web GUI) | The plugin is installed into a dsh profile; npm is recommended, tarball is the offline fallback, and a source checkout is for development |
| **Node ≥ 20 + pnpm** | For install/runtime; npm/tarball users do not build, but dsh still uses pnpm internally |
| **OpenSCAD** | Prepared by `setup` (mandatory); an existing 2025.06+ system install is used as-is. Official snapshot first; the OSS mirror is used only when the official source is unreachable or stays below 256 KB/s. You can also point `CAD_OPENSCAD_BIN` at a binary |
| **BOSL2** | Optional **OpenSCAD-only modelling library** (gears/threads/screws/walls), not the 99-item standard-parts catalogue. Download it yourself into `lib/BOSL2/`; it is not shipped |
| **Standard-parts catalogue v0** | 99 pre-generated specs (fit/visual, STEP/STL) shipped with the package; no install needed. **the current preview has no `cad_part` catalogue select/import action yet.** See [the catalogue reference](../llm/library.md) |
| **Python** | **Not shipped.** The first analysis/simulation downloads about 400 MB into `$DSH_HOME/cad/runtime/` |

The preview bundles the 99-part standard-parts catalogue but does **not** bundle OpenSCAD, BOSL2 or the Python runtime. OpenSCAD is provisioned as a portable download (official first, OSS mirror fallback) or reused from the system; the plugin calls it through a process boundary.

## Install

### A. npm (recommended; no build)

> npm installs the latest published version (currently `0.1.2-preview.1`); once `0.2.0-preview.1` is published, the same command upgrades.

```bash
dsh plugin --profile <your-profile> add dsh-cad-harness
npx dsh-cad-setup
npx dsh-cad-doctor
npx dsh-cad-backend --show
```

### B. Tarball (offline / intranet fallback; no build)

> The repository version `0.2.0-preview.1` is unreleased; take the tarball version from the release page.

```bash
tar -xzf dsh-cad-harness-<version>.tgz   # use the version on the release page; the latest published version is 0.1.2-preview.1
dsh plugin --profile <your-profile> add -w "$PWD/package"
cd package
npx dsh-cad-setup
npx dsh-cad-doctor
npx dsh-cad-backend --show
```

### C. Source checkout (development)

```bash
dsh plugin --profile <your-profile> add -w /path/to/dsh-cad-harness
cd /path/to/dsh-cad-harness && pnpm install && pnpm run build
npm run setup
npx dsh-cad-doctor
```

After changing host code you must rebuild `lib/` and restart dsh (the host bundle is not hot-reloaded). npm/tarball users do not need this.

`npx dsh-cad-setup` (or `node scripts/setup.mjs` in a checkout) **first** rewrites `presets/cad/preset.patch.yml` with **this machine's** `skills/` path, then provisions two hard prerequisites:

- **Python runtime**: a bundled CPython 3.13 (PBS, 21–34 MB) plus a ~350 MB dependency venv. Downloads prefer npmmirror in CN and fall back to GitHub; every archive is sha256-checked against the lock.
- **OpenSCAD**: an existing 2025.06+ copy is used as-is, otherwise the pinned build is downloaded. It is the shared renderer/exporter for both kernels.

If either piece fails, the plugin is **still installed** (the preset was written) and the command exits `3`; re-run it after fixing the network/source. `--python=off` / `--openscad=off` are explicit opt-outs for CI/offline.

`--python=system` uses an existing interpreter and accepts **CPython 3.13 only** (the lock ships cp313 wheels); dependencies still go into `$DSH_HOME/cad/runtime/venv`, never the system Python. `--from-python <file>` installs from a local PBS archive (hash-checked). `--openscad=official|mirror|system` picks the OpenSCAD source. `--kernel openscad|cadquery` only **records** the authoring kernel; the CadQuery pack is a post-install step: `npx dsh-cad-provision --cadquery` (add `--select` to switch the kernel). `--check` and `--json` never download. Restart dsh afterwards.

Then check the environment:

```bash
npx dsh-cad-doctor          # kind=ok, or an explained degraded (e.g. OpenSCAD 2021)
npx dsh-cad-backend --show  # kernel=openscad, compileBackend=auto
```

`dsh-cad-backend` is the kernel / compile-backend entry point. This release ships **OpenSCAD** and **CadQuery**; `freecad` is still `planned` and cannot be selected. CadQuery needs the optional ~1.6 GiB pack installed explicitly; OpenSCAD always remains the renderer and mesh exporter.

> Exact flags follow the `dsh plugin --help` of the dsh version you run.

## Turn it on

Start a new session and choose the **营造模式 (Yingzao mode)** preset — or make it the default in Settings.

**Why is this required?** CAD tools are visible only to that preset: a normal coding session should not pay the tool-table cost for an unused plugin. In a standard session the panel says “this session has no CAD tools” instead of showing an empty list.



Then check the environment:

```bash
npx dsh-cad-doctor          # kind=ok, or an explained degraded (e.g. OpenSCAD 2021)
npx dsh-cad-backend --show  # kernel=openscad, compileBackend=auto
```

`dsh-cad-backend` is the kernel / compile-backend entry point. This release ships **OpenSCAD** and **CadQuery**; `freecad` is still `planned` and cannot be selected. CadQuery needs the optional ~1.6 GiB pack installed explicitly; OpenSCAD always remains the renderer and mesh exporter.

> Exact flags follow the `dsh plugin --help` of the dsh version you run.

## Turn it on

Start a new session and choose the **营造模式 (Yingzao mode)** preset — or make it the default in Settings.

**Why is this required?** CAD tools are visible only to that preset: a normal coding session should not pay the tool-table cost for an unused plugin. In a standard session the panel says “this session has no CAD tools” instead of showing an empty list.

## Python runtime (~350 MB, prepared by setup)

`dsh-cad-setup` prepares a **private Python runtime** under `$DSH_HOME/cad/runtime/`, shared by all projects.
It is a hard prerequisite (OpenSCAD datum parsing and CadQuery both need it), so it is not in the
"post-install kernels" list.

- **Why**: geometry analysis, exact measurement, physics/motion and fluid trends need scientific Python; the machine cannot be assumed to have a clean one.
- **Default source**: bundled CPython 3.13 (PBS, 21–34 MB download) plus a ~350 MB dependency venv; npmmirror first in CN, GitHub fallback.
- **Use system Python**: `--python=system` / `DSH_CAD_PYTHON=system` requires **CPython 3.13** (3.12/3.14 are refused; the lock is cp313-only); dependencies still go into the private venv.
- **Offline**: `--from-python <file>` / `DSH_CAD_PYTHON_ARCHIVE`, sha256-checked.
- **Warm it early**: `DSH_CAD_PYTHON=eager` provisions in the background at startup; a normal install already did it.
- **Cost**: about 350 MB; 3–11 minutes depending on network. Mirrors/indexes can be changed.

## BOSL2

If `include <BOSL2/std.scad>` fails, `OPENSCADPATH` must point at the directory that **contains** `BOSL2/` (usually `lib/`), not at `lib/BOSL2` itself. `dsh-cad-harness/scripts/accept-bosl2.mjs` checks the wiring.

## Verify the install

Start a **营造模式 (Yingzao mode)** session and say:

> Make a 20 mm cube.

A new version with four views means the install works. If not, see [troubleshooting](../../user/troubleshooting.md) (Chinese) or run `npx dsh-cad-doctor --json`.
