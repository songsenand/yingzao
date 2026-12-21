[中文](../../llm/library.md) | English

# Standard-parts catalogue: what `library/` is, and how to call it

> Long-form reference; the short rule lives in `skills/cad-toolbox/SKILL.md`.

**99 pre-generated specs (14 families) ship with the plugin and are reached through `cad_part`'s `library` op.**
The production surface has 9 surfaces / 57 ops.
This is not BOSL2, and not the spring `standardId` seed used by the assembly checker.

## Three different things

| Name | What it is | Where | How to use |
|---|---|---|---|
| **Standard-parts catalogue v0** | 99 specs / 14 families, pre-generated STEP/STL; `fit` and `visual` LODs | `library/catalog.json`, `library/parts/<id>/` | `cad_part` (`action: "library"`): `list` / `get` / `import` |
| **BOSL2** | Optional **OpenSCAD-only** modelling library (threads, gears, screws, walls, bearings) | user-provided `lib/BOSL2/`, not shipped | `include <BOSL2/...>` inside `scadCode` only |
| **Spring `standardId`** | One seed (pen spring) for the assembly check | `src/host/standard-parts.ts` | fills `spring-behaviour` fields in `cad_assembly` (`action: "check"`) |

"Standard part" means one of these three; name which one when documenting or answering.

## Three calls

```text
cad_part({ action: "library", args: { op: "list", family?: "iso4762", package?: "core", query?: "M5", limit?: 30 } })
cad_part({ action: "library", args: { op: "get", specId: "iso4762.M5x16" } })
cad_part({ action: "library", args: { op: "import", specId: "iso4762.M5x16", part?, userIntent?, render? } })
```

- **`list`**: one row per spec (id / spec / package / LODs / datums) plus family counts; 30 rows by default,
  max 100. List first, then `get`/`import`; do not guess an id.
- **`get`**: params, datums (point/dir/normal), bbox, volume, and both LOD paths with SHA-256.
- **`import`**: stores the `fit` LOD as a **stock version**, returns `versionId`, `part`, and a structured
  `libraryRef`: `{ specId, lod: "fit", catalogVersion, package, family, stlSha256, stepSha256 }`.
  There is no LOD argument at all: passing `lod` is refused (even `"fit"`, on list/get/import); `list` filters by family/package/query.

`import` also writes the `part.json` datums (`axis` / `seat` / `top` …) into the version, so the assembly
manifest can reference them directly. The default part name is the language-neutral `<spec> <standard>` (`M5×16 ISO 4762`), not the `specId`; pass `part` to localize it (`M5×16 socket head cap screw` / `M5×16 内六角圆柱头螺钉`). Importing the same spec again
iterates that part (a new version, not a new part). The catalogue SHA-256 is checked before import; a mismatch
refuses the bytes.

## fit vs visual

- **Forced roles, not a user/agent choice**: `fit` is contract/assembly/collision/measurement/check/motion/delivery
  geometry; `visual` is display geometry only. There is no per-call choice of LOD.
- **`import` always creates a `fit` version** (`libraryRef.lod: "fit"`). `visual` is never imported as a library
  version: the panel, `render_part`, `review_visual`, library import previews and assembly renders resolve the same
  spec's `visual` artifact automatically from `libraryRef`. Render tools take no LOD argument; an agent neither
  needs nor should import visual separately.
- **Contracts/checks refuse visual versions**: `write_assembly`, `check_assembly`, `validate_assembly` and other
  geometry-consuming checks/simulations accept only `fit` library versions. A legacy project carrying a
  `libraryRef.lod: "visual"` version is refused by version id and specId, never silently measured or assembled.
- Fastener `fit` geometry is deliberately a smooth nominal shank with no threads; `visual` carries the full
  display form: external thread relief with hex sockets/ends on bolts, screws and set screws; internal thread
  ridges on nuts; edge chamfers on washers, pins, keys and collars; a radial set-screw hole on shaft collars;
  lug holes on retaining rings; an offset split-ribbon spring washer; bearing balls and real spring coils.
  Plain rods in a render mean the render wrongly used `fit`, not that the part was self-drawn; do not draw a
  separate smooth OpenSCAD fastener and call it a catalogue part.
- A visual bbox must stay inside the fit envelope (the generator fails otherwise).
- `alias-fit` is used only for O-rings (the torus is already the complete shape): no separate visual file;
  visual reuses fit.

## Catalogue contents

- `library/catalog.json`: 99 specs, 14 families, `package` (all `core` today),
  `frequency.source: "assumed"`, LOD paths and SHA-256, family `fitRule` / `visualRule` / datums.
- `library/parts/<id>/part.json`: datums, bbox, volume, generator, dimension source.
- `library/parts/<id>/fit/model.{step,stl}`: contract representation; `visual/model.{step,stl}`: display only.
- IDs are stable, e.g. `iso4762.M5x16`; **do not put the `core/` package prefix in an id**.

`accept-library-catalog` checks 99/14, IDs, hashes, alias, visual bbox and file count;
`accept-library-tool` checks list → get → import fit → `libraryRef`, catalogue datums landing on the version, import refusing `lod`, display paths resolving visual automatically, and contracts refusing legacy visual versions;
the E2E writes a coaxial interface between two catalogue parts and lets `check_assembly` measure the offset.

## Can claim / cannot claim

- **Can**: list/filter the catalogue; get one spec; create a fit version with import (no LOD choice); reference catalogue datums.
- **Cannot**: call catalogue parts certified (nominal dimensions, `source: purchased`); use visual as evidence or import it as an assembly version;
  treat `stockRef` free text as the catalogue; call BOSL2 or the spring `standardId` a catalogue part.

`assembly.json`'s `stockRef` is still free text, not a catalogue resolver; `elastic.standardId` only knows the
spring seed. A version's `libraryRef` (`specId + lod + catalogVersion`; new imports are always `lod: "fit"`) is the stable identity — the installed
path moves on upgrade, so never use the path as identity.

## Not done yet

- The `full` package (specs outside core) is still `planned`;
- The hard gate is in the tools: import has no LOD argument, display reads are overridden to visual, and `write_assembly`/`check_assembly`/`validate_assembly` plus geometry consumers refuse visual library versions; it does not rely on prompts or version marks.
