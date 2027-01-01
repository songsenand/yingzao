# Configuration (user knobs)

[中文](../../user/configuration.md) | English

| Variable | Purpose | Default |
|---|---|---|
| `CAD_OPENSCAD_BIN` | Point at your own OpenSCAD executable | system 2025.06+ preferred, else the plugin-downloaded snapshot |
| `CAD_OPENSCAD_MIRROR` | Override the OpenSCAD download mirror (intranet / regional mirror) | official source first, OSS fallback |
| `CAD_OPENSCAD_ARCHIVE` | Local offline archive; same as `--from`, no network at all | — |
| `DSH_CAD_PYTHON` | `auto` / `eager` / `off` / `system` — policy for the Python runtime; `system` requires CPython **3.13** | `auto` |
| `DSH_CAD_PYTHON_ARCHIVE` | Local PBS archive, same as `--from-python`; interpreter-only offline (sha256-checked), dependencies still need the pip index/cache | — |
| `DSH_CAD_PYTHON_MIRROR` | Override the PBS download mirror (npmmirror first, GitHub fallback) | npmmirror |
| `DSH_CAD_IMAGE_WINDOW` | Set to `1` to apply the cad preset's 24-image window to sessions with **no preset name** (e.g. headless); other sessions are unaffected | off (cad-preset sessions already have the 24-image window) |

All environment variables and diagnostic switches (including internal ones) are in [DESIGN.md §32](../../../DESIGN.md); only the user-facing knobs are listed here.

## Common combinations

- **Slow network / want a warm first run**: `DSH_CAD_PYTHON=eager` provisions in the background at startup; `dsh-cad-setup` already does this by default.
- **Machine already has Python 3.13**: `DSH_CAD_PYTHON=system` builds a venv from it, while locked dependencies are still installed from the lock; 3.12/3.14 are refused (cp313-only lock).
- **Interpreter offline**: point `DSH_CAD_PYTHON_ARCHIVE` at a local PBS archive (21–34 MB, hash-checked) and use `--python=auto`; Python dependencies still need the pip index or a local cache.
- **Long session rejected for too many images**: make sure the session runs the cad preset (it carries the 24-image window); for sessions without a preset name (e.g. headless), set `DSH_CAD_IMAGE_WINDOW=1` so the same window applies.
- **Intranet / offline OpenSCAD install**: point `CAD_OPENSCAD_MIRROR` at an internal mirror, or `CAD_OPENSCAD_ARCHIVE` at a local archive; both are still checked against the pinned sha256.
