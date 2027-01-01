# LLM documentation

This is the reference layer for **agents**. User docs live in `docs/user/` (Chinese) and
`docs/en/user/` (English); do not mix them.

## Call surface (since 2026-11-16)

A production session exposes **9 surfaces / 61 ops**. The call form is `cad_<surface>({ action: "<op>", args: { … } })`; this directory uses that form. Legacy tool names (`generate_part`, `check_assembly`, …) are internal op names; calling them directly fails with `unknown tool`.

| surface | actions |
|---|---|
| `cad_session` | `info` · `init` · `bind` · `review` · `kernel` · `agreement` |
| `cad_part` | `create` · `rename` · `generate` · `import` · `merge` · `role` · `appearance` · `retire` · `revert` · `library` |
| `cad_assembly` | `write` · `validate` · `check` · `datums` · `suggest` · `plan_paths` |
| `cad_check` | `printability` · `sheet2d` · `turning` · `cnc` · `edm` · `parts` · `appearance` · `sweep` · `retention` |
| `cad_simulate` | `physics` · `motion` · `fluid` · `lbm` · `lbm-fluid` · `stress` · `hotspots` |
| `cad_inspect` | `measure` · `features` · `attention` · `analyze` · `versions` |
| `cad_see` | `render` · `section` · `slice` · `assembly` · `review` · `reference` |
| `cad_python` | `run` · `runtime` |
| `cad_deliver` | `plan` · `preflight` · `audit` · `affected` · `retire` · `purchase` · `present` · `defer` · `invite` · `evidence` |

`catalog` / `help` are read-only actions on every surface: `catalog` lists the ops, `help` gives the legacy parameters. `cad_session({ action: "help" })` without an `op` returns a compact index of all nine surfaces (required fields, runnable examples, process-catalog ids, shipped profile ids and recurring traps); use it before a per-op `help` or reading plugin source.

Session permission follows DSH's `Read Only` / `Workspace Write` / `Full access` preset. Under `Read Only`, actions that write the project corpus (generate, assembly write, checks/simulations, delivery, review records, ...) are refused with `[sandbox: read-only]`; pure reads and `cad_session bind`, `cad_deliver invite`, `cad_see reference`/`render`/`assembly` still work. `Workspace Write` additionally requires the project to sit inside the session workspace. `cad_python` is refused under `Read Only` and still runs with user privileges under `Workspace Write`. A permission error is not a broken tool: ask the user to switch the session permission, then retry.

Six actions added on 2026-11-25: `cad_session kernel` (switch the project authoring kernel), `cad_assembly suggest` (interface suggestions), `cad_check sweep` (pre-motion sweep screen), `cad_simulate hotspots` (gravity-direction hot spots), `cad_deliver affected` (which checks a change invalidated) / `retire` (retire a run). Parameters and return shapes are in `TOOL-CONTRACTS.md`; long form: `kernel` in `cadquery.md`, `suggest` / `sweep` in `assembly.md`, `hotspots` in `engines.md`, `affected` / `retire` in `delivery.md`.

`cad_inspect versions` was added on 2026-12-01: a read-only project index, one row per part (name → latest version / version count / status), with **no verdict and nothing written to disk**. Use it for a cold start; it does not replace `cad_deliver audit`.

Added on 2026-12-15: `cad_session agreement` (design agreement) — the project-level `<project>/agreement.json` with four tables (space budget / assembly sequence / scope and acceptance / decisions), evaluable `space.checks`, and a gate before the second generated part type. It is **not** `cad_deliver.plan` (the delivery evidence checklist). See `agreement.md`.

Added on 2026-12-16: `cad_deliver evidence` — read-only recomputation of the evidence closure, returning obligations, selected witnesses, status and why anything is open. It runs no check and writes nothing. See `delivery.md`.

Local-focus sections (2026-12-24/25/28): `cad_see section` takes 1–3 parts + axis and either a `center/low/high` anchor, letting the viewer compute the station, or `stationMm` for a known plane (for example a seam at x=146). It returns one page with cut-plane locators, axis ruler, legend and 3×3 cells. Passing `cell: "A1".."C3"` on the same call enlarges that cell 3× as an ROI page. When the auto cut misses, `cad_see slice` (axis + `layer` 1..9) checks the fixed 10%–90% layers, optionally with `cell`; `slice` still takes no coordinate. There is no per-session 4-image unique budget and no `feature:*` feature anchor yet (not validated).

## Reading order

1. **`skills/cad-toolbox`** — read the router first: which question belongs to which tool, and what each output family may claim.
2. **`docs/llm/` (this directory)** — read deeper when needed: engine boundaries, traps, delivery discipline, coordinate/manifest conventions.
3. **`dsh-cad-harness/docs/TOOL-CONTRACTS.md`** — the authority for each internal op's parameters and fields (generated; do not hand-edit; call names are the table above; surface-only `present` / `defer` / `invite` / `evidence` are in `delivery.md`).
4. **`HARNESS.en.md` / `DESIGN.md`** — only when the question is “why was it designed this way?”.

## In this directory

| File | Content | Status |
|---|---|---|
| `engines.md` | Boundaries of motion/physics/fluid/LBM/stress, and what they cannot answer | present |
| `cadquery.md` | CadQuery authoring contract, `result`/`show_object`, datum order and error codes | present |
| `assembly.md` | Manifest shape, seven operators, pose, thresholds, imported parts/stock | present |
| `manufacturing.md` | Printability checklist, process profiles, trust ladder, calibration, sealed cavities/tool reach | present |
| `processes.md` | Process catalogue: `allowed` decision space vs `support` evaluator; planned/partial tiers and handoff | present |
| `modeling.md` | Import formats/units, merge/genus, OpenSCAD degrees/radians, twist, reference images | present |
| `library.md` | 99-item standard-parts catalogue, fit/visual, BOSL2 vs spring seed, and the `cad_part` (`library`) list/get/import calls | present |
| `purchasing.md` | Purchased-part reference menu and project purchase approval: not inventory, history is not this project's permission; delivery gate and future inventory plugin boundary | present |
| `delivery.md` | Delivery discipline: claims, evidence, coverage, representative parts | present |
| `conventions.md` | mm/z-up, datum, manifest, judge/scan/both, run | present |
| `traps.md` | Long-form traps (rack pitch, pivot, lattice units…) | present |
| `verify.md` | V1 evidence verification: six rows, status, claims/freshness, policy, exit codes | present |
| `agreement.md` | Design agreement: four tables, evaluable checks, revisions and the gate; distinct from `cad_deliver.plan` | present |

## Removed

The pearl execution layer (`cad_deliver.pearl`, templates/contract/repair) was removed on
2026-12-02; history lives in [`docs/archive/PEARL-LLM-2026.en.md`](../archive/PEARL-LLM-2026.en.md).

## Writing rules

- **Imperative**: say what to do / not do / check, not the history of a tool.
- **Every line changes a decision.** Explanations of “why” belong in `DESIGN.md` / `DECISION-LOG.md`.
- **No install, marketing or tutorials**; those live in `docs/user/`, `docs/en/user/`, and the
  root `README.md` / `README.en.md`.
- **Do not copy field tables**; fields live in `TOOL-CONTRACTS.md`. Here write what a field means and when it cannot be trusted.
- **Long explanations here, short rules in the skill.** Every skill rule should point at a section here.

## Authority order

| Fact | Authority |
|---|---|
| Call names / actions | the table above + `skills/cad-toolbox` |
| Parameters, fields, return shape | `dsh-cad-harness/docs/TOOL-CONTRACTS.md` (generated; indexed by internal op name) |
| Which tool, when | `skills/cad-toolbox` |
| Field meaning and traps | this directory + tool descriptions |
| Current design/architecture | `DESIGN.md` |
| Historical choices | `docs/DECISION-LOG.md` (append-only) |

One fact is defined in one place; elsewhere only a link.
