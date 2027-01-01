# Install and first run

[中文](../../user/install.md) | English

## Requirements

| Requirement | Notes |
|---|---|
| **dsh** (with the Web GUI) | The plugin is installed into a dsh profile; npm is recommended, tarball is the offline fallback, and a source checkout is for development |
| **Node ≥ 20 + pnpm** | For install/runtime; npm/tarball users do not build, but dsh still uses pnpm internally |
| **OpenSCAD** | Prepared by `setup` (mandatory); an existing 2025.06+ system install is used as-is. Official snapshot first; the OSS mirror is used only when the official source is unreachable or stays below 256 KB/s. You can also point `CAD_OPENSCAD_BIN` at a binary |
| **BOSL2** | Optional **OpenSCAD-only modelling library** (gears/threads/screws/walls), not the 99-item standard-parts catalogue. Download it yourself into `lib/BOSL2/`; it is not shipped |
| **Standard-parts catalogue v0** | 99 pre-generated specs (fit/visual, STEP/STL) shipped with the package; no install needed. use `cad_part` (`action: "library"`) with `list`/`get`/`import`; see [the catalogue reference](../../llm/library.md) |
| **Python** | **Not shipped.** `dsh-cad-setup` prepares the bundled CPython 3.13 runtime and dependencies by default (~350 MB; npmmirror first in CN); `--python=system` can reuse a system 3.13 |

The preview bundles the 99-part standard-parts catalogue but does **not** bundle OpenSCAD, BOSL2 or the Python runtime. OpenSCAD is provisioned as a portable download (official first, OSS mirror fallback) or reused from the system; the plugin calls it through a process boundary.

> **The OpenSCAD version affects speed**: on the same `plate.scad`, 2021.01 (CGAL) measured **2467 ms** and 2025.06+ (Manifold) **69 ms**; the gap grows with model complexity. Below 2025.06, `dsh-cad-doctor` reports `degraded` with that measurement.

The supported DSH range lives in `engines.dsh` in `dsh-cad-harness/package.json`; the current range, per-version results and container reproduction are in the [DSH version matrix](../../dev/DSH-MATRIX.md) (Chinese).

## Install

### A. npm (recommended; no build)

> npm installs the latest published version; when a newer preview ships, the same command upgrades.

```bash
dsh plugin --profile <your-profile> add dsh-cad-harness
npx dsh-cad-setup
npx dsh-cad-doctor
npx dsh-cad-backend --show
```

> If `npx dsh-cad-setup` is not found: the plugin commands live in the profile's `node_modules/.bin` (`$DSH_HOME/profiles/<your-profile>`, default `~/.dsh/profiles/...`). Enter that profile directory and run it there, or use `npx --prefix "<profile-dir>" dsh-cad-setup`.

### B. Tarball (offline / intranet fallback; no build)

> Take the tarball version from the release page.

```bash
tar -xzf dsh-cad-harness-<version>.tgz   # use the version on the release page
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
node scripts/setup.mjs                  # default auto; --python=system, --kernel cadquery optional
npx dsh-cad-doctor
```

After changing host code you must rebuild `lib/` and restart dsh (the host bundle is not hot-reloaded). npm/tarball users do not need this.

> In mainland China, point npm at npmmirror; the Python runtime prefers npmmirror, while OpenSCAD still comes from the official snapshot or this project's mirror (see [Configuration](configuration.md)).
>
> On first install, pnpm 12 prints `Agent skills awaiting approval: dsh-cad-harness` — that is its approval prompt for the skills shipped in the package, not an install failure; `pnpm approve` shows them.

`npx dsh-cad-setup` (or `node scripts/setup.mjs` in a checkout) **first** rewrites `presets/cad/preset.patch.yml` with **this machine's** `skills/` path, then provisions two hard prerequisites:

- **Python runtime**: a bundled CPython 3.13 (PBS, 21–34 MB) plus a ~350 MB dependency venv. Downloads prefer npmmirror in CN and fall back to GitHub; every archive is sha256-checked against the lock.
- **OpenSCAD**: an existing 2025.06+ copy is used as-is, otherwise the pinned build is downloaded. It is the shared renderer/exporter for both kernels.

If either piece fails, the plugin is **still installed** (the preset was written) and the command exits `3`; re-run it after fixing the network/source. `--python=off` / `--openscad=off` are explicit opt-outs for CI/offline.

`--python=system` uses an existing interpreter and accepts **CPython 3.13 only** (the lock ships cp313 wheels); dependencies still go into `$DSH_HOME/cad/runtime/venv`, never the system Python. `--from-python <file>` installs the interpreter from a local PBS archive (hash-checked); Python dependencies still need the pip index or a local cache. `--openscad=official|mirror|system` picks the OpenSCAD source. `--fluid=off|native|xlb-test|lettuce` only **records** the fluid profile (native is the default and needs no extra download); `xlb-test`/`lettuce` are heavy optional backends and require `--fluid-consent`; setup records consent, it does not install them. `--kernel openscad|cadquery` only **records** the authoring kernel; the CadQuery pack is a post-install step: `npx dsh-cad-provision --cadquery` (add `--select` to switch the kernel). `--check` and `--json` never download. Restart dsh afterwards.

The CadQuery authoring contract (`result` / `show_object`, datum order and error codes) is in the [CadQuery guide](../../llm/cadquery.md); the end-to-end example is [bracket.py](../../../dsh-cad-harness/examples/cadquery/bracket.py).

> **After a dsh upgrade, run `npx dsh-cad-setup` again and restart.** The preset is a verbatim copy of the
> `standard.patch.yml` of the dsh you installed, and dsh removes or renames internal rows between
> releases. A preset mounts as a whole: one mismatched line and the 「营造模式」 mode does not appear at
> all — no error, just a missing mode. `npx dsh-cad-doctor` reports `preset-standard-drift` and names
> this fix.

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
- **Inside a session**: in a Yingzao-mode session, bash's `python` / `python3` point at this pinned runtime (PATH is injected per session); `pip` is rejected immediately. To add a package, ask the agent to install it through the `cad_python` runtime (see [Advanced usage](advanced.md)). Standard-mode and other sessions keep their own PATH.

## BOSL2

If `include <BOSL2/std.scad>` fails, `OPENSCADPATH` must point at the directory that **contains** `BOSL2/` (usually `lib/`), not at `lib/BOSL2` itself. `dsh-cad-harness/scripts/accept-bosl2.mjs` checks the wiring.

## Verify the install

Start a **营造模式 (Yingzao mode)** session and say:

> Make a 20 mm cube.

A new version with four views means the install works. If not, see [troubleshooting](troubleshooting.md) or run `npx dsh-cad-doctor --json`.
