# Archived acceptance scripts

Archived 2026-12-02. These tests cover **milestone or prototype semantics that no
longer exist**; their successors are in `scripts/` and are wired. They are kept
only as history — **not run by any npm script or CI job**, and not maintained.

| archived | superseded by |
|---|---|
| `accept-p0.mjs`, `accept-p1.mjs` | the defects were fixed in 2026-10; current suites cover the tools |
| `accept-m2.mjs` | `accept-assembly-golden`, `accept-check-assembly-branches` |
| `accept-m3.mjs` | `accept-physics-*` |
| `accept-m36.mjs` | `accept-motion-*` |
| `accept-inspect.mjs` | `accept-measure-*`, `accept-cad-inspect-surface` |
| `accept-assembly.mjs` | `accept-assembly-golden`, `accept-assembly-contract` |
| `accept-cad-inspect-registered.mjs` | `accept-cad-inspect-surface`, `accept-surface-cutover` |

Imports were rewritten to `../../src/...` so the files still parse, but they are
not part of the build or the acceptance chains.
