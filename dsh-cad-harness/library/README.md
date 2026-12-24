# Standard-parts catalogue — catalog + geometry v0

v0 core: **99 specs / 14 families**, each with a `fit` LOD and a `visual` LOD.
Geometry is generated and committed; the files are self-contained (STEP/STL +
`part.json`), and no CAD kernel is needed to inspect or import them.

## Access status (2026-12-24)

The catalogue **ships** and has a first-class entry: `cad_part` (`action: "library"`)
with `op: "list" | "get" | "import"`. Import defaults to a `fit` stock version and
accepts an explicit `lod: "visual"`; it writes the catalogue datums and a structured
`libraryRef` (`specId` + `lod` + `catalogVersion`). Every display consumer automatically
reads the same spec's `visual` artifact; simulation/checks/delivery use the LOD recorded
on the version (both `fit` and `visual` are accepted; no forced rejection). There is
still no `library.lock`; `stockRef` in the assembly manifest remains free text. See
`docs/llm/library.md` for the calls.

## File count

- 99 specs × 2 formats = **198 files** if only one LOD is shipped.
- 99 specs × 2 LODs × 2 formats = **396 files** if every visual is distinct.
- Actual v0: **376 geometry files + 99 `part.json` = 475 files**
  - 10 specs use `visual.mode: "alias-fit"` (O-rings; the torus is already the
    complete shape): visual points at the fit files, no duplicate.
  - 89 specs have distinct visual geometry (threaded fasteners 37, washers 8,
    spring washers 7, retaining rings 8, keys 7, dowel pins 5, shaft collars 5,
    bearings 6, springs 6).
  - 376 = 188 STEP + 188 STL; 188 = 99 fit + 89 distinct visual.

Total size: about **47 MB** in `library/parts` (refined visual LODs add geometry to display files; fit LODs are unchanged).

## Layout

```text
library/
  catalog.json                 # 99 specs, package + frequency + LOD metadata
  catalog.schema.json          # JSON Schema 2020-12
  parts/<id>/
    fit/model.step
    fit/model.stl
    visual/model.step          # only for distinct visuals
    visual/model.stl
    part.json                  # datums, bbox, volume, generator, hashes
  generator/generate.py        # CadQuery authoring tool (not runtime)
  generator/dimensions.py      # nominal v0 dimension tables
  generator/requirements.txt   # cadquery==2.8.0
  generator/requirements.lock  # exact transitive pins for regeneration
```

Every generated spec has `status: "generated"`; `lod.fit.model` and
`lod.visual.model` carry relative paths and SHA-256 hashes. `part.json` carries
the datums and measured bbox/volume.

## What v0 is

- **Core = 99 specs**, under the `core.maxSpecs: 100` budget.
- **fit** is the default nominal/assembly representation: simplified, nominal
  dimensions, no helical threads, no bearing balls, spring envelope.
- **visual** is the display geometry and can also be explicitly chosen for
  simulation/checks/delivery: full display geometry with thread relief
  (external helical grooves for bolts/screws/set screws, internal helical ridges
  for nuts), hex sockets/ends, chamfers, collar set-screw holes, retaining-ring
  lug holes, offset split spring washers, bearing balls and real spring coils;
  a visual bbox must stay inside the fit envelope. Fastener `fit` models stay
  smooth by design, so renders that need threads must use the `visual` LOD.
- **LOD is chosen by the agent at import time**, not by package membership. `import` defaults to
  `fit`; pass `lod: "visual"` for the detailed geometry. Display always resolves the spec's
  `visual` artifact; checks/simulation/delivery use the LOD recorded in `libraryRef`; `list` /
  `get` return both LOD paths and reject `lod`. A catalogue spec missing the requested LOD is an
  error, not a silent fallback.
- `frequency.source: "assumed"` on every spec. This is an experience baseline,
  not usage data. No score is invented.
- `package` is metadata, never part of the ID: `iso4014.M16x60` is stable;
  `core/iso4014.M16x60` is forbidden.

## Family coverage (v0)

| family | specs | family | specs |
|---|---:|---|---:|
| `iso4014` hex bolt | 16 | `iso15` deep-groove bearing | 6 |
| `iso4762` socket cap | 7 | `iso3601` O-ring | 10 |
| `iso4026` set screw | 5 | `din471` shaft retaining ring | 8 |
| `iso4032` hex nut | 8 | `din6885` parallel key | 7 |
| `iso7040` lock nut | 1 | `iso2338` dowel pin | 5 |
| `iso7089` flat washer | 8 | `din2098` compression spring | 6 |
| `din127` spring washer | 7 | `shaft-collar` | 5 |

M16 sizes cover DN100 ball-valve flanges; DN100 gaskets are left to the optional
`full` bundle because they are application-specific.

## Package movement

The `core` and `full` packages are two **ID lists**, not two copies.

- **full → core (promotion)**: safe; keep the ID, add to core, remove from full.
- **core → full (demotion)**: breaking; major release + alias/deprecation only.
- Core has a soft budget of 100. A promotion can briefly exceed it; do not
  silently demote.
- `full` is currently empty. The optional data bundle will contain only specs
  **not** in core; resolver merges by ID and rejects duplicates.

Frequency data is not collected yet. The eventual ledger should count distinct
projects/assemblies per `libRef`, not raw quantity in one BOM.

## Regenerate

```bash
cd dsh-cad-harness/library/generator
uv pip install --python .venv/bin/python \
  --index-url https://mirrors.aliyun.com/pypi/simple -r requirements.lock
.venv/bin/python generate.py
```

`library/generator/.venv/` is the persistent local build environment (about
1.7 GB, gitignored). It is not needed by the plugin runtime; the generated STEP/STL
are what ship.

The generator deletes `library/parts` and regenerates all 99 specs, then updates
`catalog.json`. It fails if a visual bbox escapes its fit envelope. Nominal
dimensions are in `generator/dimensions.py`; each `part.json` records
`dimensionSource` (v0 is **not** a compliance certificate).

## Validate

```bash
node scripts/accept-library-catalog.mjs
```

Checks: 99/14 counts, core budget, stable IDs, package disjointness,
assumed-frequency labelling, generated fit+visual models, file existence and
SHA-256, visual bbox containment, alias-fit reuse, and the 376 + 99 = 475 file
count.

Optional JSON Schema check:

```bash
python3 - <<'EOF'
import json, jsonschema
schema = json.load(open('library/catalog.schema.json'))
data = json.load(open('library/catalog.json'))
print(len(list(jsonschema.Draft202012Validator(schema).iter_errors(data))))
EOF
```

## Next

1. Resolver/catalog merge + `library.lock`.
2. Optional `full` data bundle built from the same catalog source, excluding core IDs.
3. Replace `frequency.source: "assumed"` only after real usage data exists.
