[中文](../../llm/agreement.md) | English

# Design agreement

The project-level intent written before geometry, at `<project>/agreement.json`. It answers which decisions are settled before modelling and which are still open. It is **not** `assembly.json` (the sealed contract), **not** `cad_deliver.plan` (the delivery evidence checklist), and **not** a WBS.

## When to write it

- Multi-part assembly: **before the second distinct part type is generated**. A single-part project never needs it; a new version of an existing part does not trigger it.
- Gate: `cad_part.generate` refuses a second distinct generated part type until the agreement is `ready`; `dryRun` / `preflight` do not trigger it; `DSH_CAD_AGREEMENT_GATE=off` disables it.
- A draft is allowed: `write` saves `incomplete` / `conflict` documents; only `ready` opens the gate.

## The four tables

| Table | What it records | Why |
|---|---|---|
| `space` | `facts` (value + unit + source) and `checks` (evaluable inequalities); or `noChecks` (reason + by) | Centre distance vs sum of radii, collar vs axial stack — computable without geometry |
| `assembly` | `units` (assembly units) and `sequence` (insert / remove / service order) | Which fastener becomes reachable after which removal; keep path/order out of the late check |
| `scope` | `inEvidence` / `notPromised` / `profiles` | Which parts carry evidence, which are BOM-only, which process profile applies; a decision, not a check default. The evidence layer maps a label to an evidence domain (geometry/assembly/motion/strength/flow/retention/manufacturability/appearance/review) or a part id; `notPromised` wins, and out-of-scope obligations stay visible but are not required |
| `decisions` | `question / answer / by / at` | Keep user decisions separate from `assumed` defaults; only a named USER decision can waive a failed check |

`brief` still holds the four kickoff decisions (processes / verify / buyVsMake / limits). `agreement` holds space, assembly, scope and the decisions that follow. `assembly.json`'s `interfaces` remain the sealed contract. Do not copy the brief or the interface list into the agreement.

## Read and write

```text
cad_session({ action: "agreement", args: { op: "show" } })
cad_session({ action: "agreement", args: { op: "check" } })
cad_session({ action: "agreement", args: {
  op: "write", expectedRevision: 0, reason: "kickoff",
  agreement: { ... }
} })
```

- `show` / `check` are read-only and do not create the file; `write` **replaces the whole file**, requires `expectedRevision` (0 creates) and refuses a stale value; every write appends a `history` entry.
- `revision`, `updatedAt` and `history` are written by the tool; do not hand-edit `agreement.json`.
- Status is computed, never authored: `missing` / `invalid` / `incomplete` / `conflict` / `ready`.
  - `invalid`: malformed shape, unknown fact, bad expression, mixed units, duplicate id, or a waiver that is not a user decision;
  - `conflict`: a check evaluated to fail without a user waiver;
  - `incomplete`: shape is sound but a required table is empty.

## space.checks

Fact `id` is the variable used by expressions; all facts used in one check must share a unit (`mm` / `deg` / `count` …). `source` is `prompt | user | library | assumed`.

`expr` accepts numbers, fact ids, `+ - * /`, parentheses and **one comparison** (`<= >= < > == != =`). Unicode `≤ ≥ × ÷` is normalized. No function calls or assignments. Every check must reference at least one fact; a constant `1 >= 1` is not a budget.

```json
"space": {
  "facts": [
    { "id": "center_distance", "value": 42, "unit": "mm", "source": "prompt" },
    { "id": "rotor_radius", "value": 40, "unit": "mm", "source": "prompt" },
    { "id": "crank_shaft_radius", "value": 5, "unit": "mm", "source": "prompt" }
  ],
  "checks": [
    { "id": "crank-clears-rotor",
      "expr": "center_distance >= rotor_radius + crank_shaft_radius",
      "why": "the Ø10 crank shaft must not pass through the Ø80 rotor disc plane" }
  ]
}
```

This evaluates `42 >= 45`: a `conflict`, not a pass. Change the design (shorten the shaft, move an axis, shrink the disc) or have the user accept it explicitly and reference the decision with `waivedBy`; an `assumed` decision cannot waive a check.

With no numeric budget, use `space.noChecks` with a `reason` and `by`. An empty `checks` array is not a pass.

## Field quick reference

- `goal`: one sentence; `acceptance`: at least one observable criterion.
- `decisions[].by`: `user | assumed`; `by: "user"` requires `at`.
- `scope.profiles[].source`: `builtin | project | assumed`; assumed profiles are listed as assumptions in the report.
- `assembly.sequence[].step`: positive integer starting at 1, unique; `action` is a non-empty string (`insert` / `remove` / `assemble` / `service` …); `target` is a part name or unit key.

## Example: space and order before modelling

```json
{
  "schemaVersion": 1,
  "goal": "Desktop hand-crank planetary reducer 5:1",
  "acceptance": ["5 input turns -> 1 output turn", "21-part assembly with 0 blocked insertions"],
  "space": {
    "facts": [
      { "id": "height_envelope", "value": 55, "unit": "mm", "source": "prompt" },
      { "id": "collar_width", "value": 10, "unit": "mm", "source": "library" }
    ],
    "checks": [
      { "id": "collar-fits", "expr": "height_envelope >= collar_width",
        "why": "shaft-collar.10 must fit in the axial stack" }
    ]
  },
  "assembly": {
    "units": [{ "key": "core", "name": "19-part core assembly" }],
    "sequence": [
      { "step": 1, "action": "insert", "target": "carrier", "note": "from below" },
      { "step": 2, "action": "assemble", "target": "housing", "note": "drop over the carrier last" }
    ]
  },
  "scope": {
    "inEvidence": ["geometry", "assembly", "motion"],
    "notPromised": ["torque", "efficiency", "life"],
    "profiles": [{ "process": "fdm", "profile": "fdm-pla-0.4", "source": "builtin" }]
  },
  "decisions": []
}
```

That table does not prove the collar fits (`55 >= 10` is too loose); its job is to force the real stack-up: replace 55 with the actual sum (bearing 8 + gear 10 + collar 10 + housing …), and the conflict appears immediately.

## Boundaries

- It creates no geometry, version or run, and does not replace `brief`, `assembly.json` or `cad_deliver.plan`.
- It is authored, not generated: the model writes, the user approves, the tool validates. No WBS, work items or parallel groups.
- It does not replace a check: a grey assertion in the agreement is not evidence; it only moves the decision earlier.
