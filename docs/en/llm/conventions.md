# Conventions: the coordinate system, datums, manifests and runs every tool assumes

[中文](../../llm/conventions.md) | English
> Long-form reference; short rules live in `skills/cad-toolbox/SKILL.md`.


## Conventions every tool assumes

- **Millimetres, z-up.** No tool takes a unit argument.
- **Part names are human-readable, and checked.** A part's `name` is what the `@` menu, the panel, run titles and export files print: `底座`, `输出齿轮`, `M5×16 内六角螺钉`. Chinese uses `<function>[-<qualifier>]`; English uses ordinary words separated by spaces (`bracket`, `top beam`, `output gear` — English is a first-class case; the check rejects machine syntax, not language); standard parts use `<size> <standard/family>`. 1–24 characters (a one-character Chinese name is fine; English needs at least 2). The library default is the language-neutral `M5×16 ISO 4762`; pass `part` to localize it (`M5×16 socket head cap screw` / `M5×16 内六角圆柱头螺钉`). Refused: store ids (`p003`, `v010`), snake_case/camelCase (`hook_body`, `barrelFront`), file names (`hook_body.scad`), process words (`测试/临时/最终/副本/未命名`, `test/tmp/final/copy`), version suffixes (`齿轮 v2`) and request sentences (`做一个底座`). `cad_part` (`create`), a declared `part` in `generate` / `import` / `merge`, and `library` imports are checked; an invalid name is refused with a suggestion. Fix a legacy name with `cad_part` (`rename`) — the part id, and every version/run/node pointing at it, does not change; historical run titles and contract node labels keep the name they recorded.
- **A CAD project must be selected EXPLICITLY; there is no default cwd/root.** The first corpus-needing CAD tool in a session refuses until the session selects one: `cad_session({ action: "bind", args: { dir: "..." } })` for an existing `cad-data/project.json` (or legacy `cad-data/`), or `cad_session({ action: "init", args: { dir: "..." } })` for a new project (if unbound, it also selects the new marker; if already selected, it does not rebind). `dir` is required; there is no live-cwd default. `cd` never switches. `cad_session` (`action: "info"`) reports `selected`, `boundRoot`, `mismatch`, `ambiguous`, `workspace`; an empty path is `selected:false`, not a fallback. A workspace root (`cad-workspace.json`) is a container, never a write target. The panel defaults to the conversation's corpus (the session's bound project, else its cwd) when that resolves to a discovered corpus, and a human may pick another in the dropdown; it shows "no project selected" only when nothing resolves. If a task needs to switch projects in one session, move/rename a project, share it between people, or write to two projects, stop and tell the user this is the C-lite gap (C/D are deferred); do not fork a corpus (a copied corpus is still a fork) or add symlinks.
- **`cad_part` (`action: "generate"`) renders are the shape channel.** Omitted `views` attaches all
  four (front/side/top/iso) — the default for a new shape. For a numeric iteration where no shape
  decision is being made, `views: []` is an explicit choice to attach none (the version is still
  registered and the panel still shows `model.stl`); it is respected, not overridden. Renders are for
  *shape*; numbers come from `cad_inspect` (`action: "measure"`). Human review is for the decisions a
  render can actually inform, not a tax on every registration.
- **Delivery needs a separate, per-version AGENT visual review.** Call
  `cad_see` (`action: "review"`) on every printed part's exact version (top+iso, plus a
  section for an internal feature) and write a note saying what you checked. This is the
  agent's own check, not human acceptance; human review is requested separately (`cad_deliver`
  `invite` / `request_review`) and belongs where a human decision is actually needed.
  `cad_deliver` (`action: "audit"`) blocks the newest printed part if the record is missing or
  older than the version. A review of the parent does not cover a shape
  change; re-review after a fix.
- **Anchors**: declare `datum("name", [x,y,z])` at top level, in **final world
  coordinates** (a transform at the call site does not move the echoed value).
  Datums do not affect the mesh. Extended kinds exist for assemblies:
  `datum_axis`, `datum_plane`, `datum_cyl`.
- **Anchors are declarations, not metadata.** If you forgot one, or need the exact
  names and coordinates to write an interface against, use `cad_assembly` (`action: "datums"`) on the
  version you already have — `cad_assembly({ action: "datums", args: { versionId } })` lists,
  `cad_assembly({ action: "datums", args: { versionId, datums } })` records. Recording creates a **new version** (parent = the one you gave;
  the mesh is copied byte-for-byte, so no renders and no recompile): an interface
  RESOLVES against an anchor, so moving it in place would change what old runs meant.
  Point your manifest at the returned version id. Do **not** spend a `cad_part` (`action: "generate"`)
  round on a version whose only change is an anchor — that costs four renders and
  rewrites the geometry for nothing.
- **The assembly manifest is an ordinary file in your workspace**, by default
  `<workspace>/assembly/assembly.json`, and `cad_assembly` (`action: "check"`) resolves a relative
  `manifestPath` against the workspace first (the plugin data root is only a
  fallback for old corpora). Edit it only through `cad_assembly` (`action: "write"`),
  which validates the schema, versions and endpoints and seals every revision — a
  generic write/edit or a shell patch is refused; never copy the file anywhere.
- **BOSL2 is an OpenSCAD modelling library, not the standard-parts catalogue.** It is available
  in `cad_part` (`action: "generate"`) (`std.scad`, plus `screws.scad`,
  `gears.scad`, `walls.scad`, `threading.scad`, `sliders.scad`,
  `ball_bearings.scad`). Use it instead of hand-rolling a thread, a gear or a fillet.
  The 99 pre-generated catalogue in `library/` is a different thing; see
  `docs/en/llm/library.md` for its fit/visual rules and the live `cad_part` (`library`) calls.
- **`judge` / `scan` / `both`.** The judgement tools (`cad_check` (`action: "printability"`),
  `cad_simulate` (`action: "stress"`)) take `mode`: `judge` (default) returns the verdict and NO
  field, `scan` returns the field and NO verdict, `both` returns both as separate
  keys. The RUN always records both halves — the mode trims the reply, not the
  record. In `judge` mode the reply still carries `nextLook`: runnable observations
  (`{tool, args, why}`) for this same version, because a verdict without a place is
  the failure HARNESS §11.14 exists to prevent.
- **`cad_inspect` (`action: "analyze"`) can fuse ONE stress run.** Pass `stressRunId`; the run must cite the
  version. `strength` is the absolute warn/bad layer (safe to be silent), while
  `strength-concentration` carries the run's local peaks at `|u|=0.5` — a LOOK, not a
  risk. Without a run, strength is `notMapped`, never 0. `cellMm` controls clustering:
  a long corner chain needs a cell large enough to merge its stress peaks (the 40mm
  V-notch root: 8mm kept 6 separate peaks; 16mm merged the corner and the nearest one,
  count 2).
- **Rigid simulation costs seconds, fluid costs minutes.** Ask for the cheap
  check first.
- **Images are the biggest context spend.** Each attached render lives in your
  context for several rounds before the budget prunes it. New or reshaped parts
  deserve all four views; a numeric iteration (a hole Ø, a length you will
  verify with `cad_inspect` (`action: "measure"`)) does not — pass `views: ["iso"]` to `cad_part` (`action: "generate"`)
  and keep the budget for the screenshots that carry information.
- **A reference image the user attached will be pruned from your context** after
  roughly five render rounds (the oldest images go first, and theirs is the
  oldest). The first user message then carries a placeholder naming the local
  file. Before you claim a shape matches the reference — and again before you
  finish — `read_image` that path and look at it. Designing "from the picture"
  while the picture is no longer in view is how a machine ends up with the wrong
  silhouette and a green assembly check.
