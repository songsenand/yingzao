# Configuration (user knobs)

[中文](../../user/configuration.md) | English

| Variable | Purpose | Default |
|---|---|---|
| `CAD_OPENSCAD_BIN` | Point at your own OpenSCAD executable | the plugin's candidate chain |
| `CAD_OPENSCAD_MIRROR` | Override the OpenSCAD download mirror (intranet / regional mirror) | official source first, OSS fallback |
| `CAD_OPENSCAD_ARCHIVE` | Local offline archive; same as `--from`, no network at all | — |
| `DSH_CAD_PYTHON` | `auto` / `eager` / `off` / `system` — policy for the Python runtime; `system` requires CPython **3.13** | `auto` |
| `DSH_CAD_PYTHON_ARCHIVE` | Local PBS archive, same as `--from-python`; fully offline (sha256-checked) | — |
| `DSH_CAD_PYTHON_MIRROR` | Override the PBS download mirror (npmmirror first, GitHub fallback) | npmmirror |
| `DSH_CAD_IMAGE_WINDOW` | Retained image window in context (lower it when a long session is rejected upstream) | 24; `1` for headless sessions |

All environment variables and diagnostic switches (including internal ones) are in [DESIGN.md §32](../../../DESIGN.md); only the user-facing knobs are listed here.

## Common combinations

- **Slow network / want a warm first run**: `DSH_CAD_PYTHON=eager` provisions in the background at startup; `dsh-cad-setup` already does this by default.
- **Machine already has Python 3.13**: `DSH_CAD_PYTHON=system` builds a venv from it, while locked dependencies are still installed from the lock; 3.12/3.14 are refused (cp313-only lock).
- **Fully offline**: point `DSH_CAD_PYTHON_ARCHIVE` at a local PBS archive (21–34 MB, hash-checked).
- **Long session rejected for too many images**: lower `DSH_CAD_IMAGE_WINDOW`; use `1` for headless sessions.
- **Intranet / offline OpenSCAD install**: point `CAD_OPENSCAD_MIRROR` at an internal mirror, or `CAD_OPENSCAD_ARCHIVE` at a local archive; both are still checked against the pinned sha256.
