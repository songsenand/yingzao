# Advanced usage

[中文](../../user/advanced.md) | English

## Install extra Python packages

Tell the agent which library you need. Packages go into the **user overlay** (`$DSH_HOME/cad/user-site/`): it is your machine, your network, and upgrades of the runtime **do not wipe it**. All calculation tools can use it, and every verification records it in provenance.

- **Default: add, do not override.** Packages already in the lock stay at the locked version, so numpy does not fork silently.
- **Forcing a locked dependency to change**: say explicitly “override locked X because …”. The package goes into a separate directory placed first on `sys.path` (a real replacement, not just a report); the reason is written to the install record and to each verification's provenance.

## Appearance / colour (GLB sidecar)

If you have a self-contained GLB, the agent can attach it to a version (`appearance.glb` + `appearance.json`).

- `model.stl` remains the **geometry truth**; the panel still previews STL only.
- The GLB opens in an external viewer; an in-panel viewer is not implemented.
- Colour is not a geometry pass condition: a coloured render does not mean a printed colour, and does not affect printability.

## Import existing files

The **📂** control at the top of the panel lists geometry in the workspace that has no version (STL / STEP / 3MF / DXF).

- Select to preview: no version, no measurement, no agent context.
- When satisfied, fill in **part name and unit**, then “Import as version”. Only then can it be measured, assembled and delivered.
- 3MF must contain exactly one object; DXF needs an extrusion depth.
- If the file is outside the workspace, use “📂 Import by path…”.

## Multiple projects / switching projects

When a large project has several components (`components/*/`) or several example corpora coexist, use the **Project** dropdown at the top of the panel to switch what you are looking at.

- This is **read-only browsing**: agent writes always stay in the session directory.
- Switching does not change the session's corpus root; it only changes which corpus you view in the panel.
- The panel follows the current conversation by default (bound project first, else the session's working directory); an explicit choice you make is kept. After you select one it loads that corpus immediately instead of waiting for the next poll.
- The right-hand panel opens automatically only when CAD activity happens in the current conversation; writes from another conversation in the same project do not raise it.

## Put an external script's simulation result into the panel

A trajectory computed by your own Python (or anything else) does not need a plugin
change — it comes in through a command:

```bash
dsh-cad-import-run --project . --trajectory sim/traj.json --kind physics \
    --title "external · 3 s @6400 rpm" --versions v016,v014 --stl-dir sim/parts
```

- The file is the shape the panel already plays: `{ times: [...], parts: [{ name, frames: [[x,y,z,qx,qy,qz,qw], ...] }] }`;
- it is **validated**: times strictly increasing, each part's frame count equal to `times`, every frame 7 finite numbers — an unplayable file is never written into the corpus;
- `--stl-dir` holds `<part name>.stl` so the playback has geometry; without it you get poses only (playable, shapeless);
- `--versions` must be real version ids in the corpus (typos are refused) and is recorded as the run's source;
- an imported run is **`check`**, not `pass`: the venue did not witness how the numbers were produced. `--status` can override it, but that is your claim.

It writes through the **same RunWriter the tools use** (same lock, same index), so what the panel
lists and what the delivery audit reads are the same kind of artifact — there is no side channel.
