#!/usr/bin/env node
// Batch path-planner benchmark: time `plan_paths part:"*"` on a real project.
//
// Read-only: it searches candidates and prints verdict counts, but never writes
// the contract. `travelMm` is the only assumption; the point is the cost of a
// backfill sweep, not a claim that the assembly can be built.
//
//   node scripts/bench-plan-paths.mjs [projectDir] [travelMm]
//
// Default: examples/ice-castle-winder (43 parts, 0 declared paths).
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectStores } from '../src/host/project.ts';
import { planPaths } from '../src/host/plan-paths.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const root = resolve(process.argv[2] ?? join(REPO, 'examples', 'ice-castle-winder'));
const travelMm = Number(process.argv[3] ?? 30);
const store = projectStores(root).store;
const manifestPath = join(root, 'assembly', 'assembly.json');

const t0 = performance.now();
const rows = await planPaths(store, manifestPath, [{ part: '*', travelMm }]);
const ms = performance.now() - t0;
const by = rows.reduce((m, r) => { m[r.verdict] = (m[r.verdict] ?? 0) + 1; return m; }, {});
const candidates = rows.reduce((m, r) => { m[r.part] = (m[r.part] ?? 0) + 1; return m; }, {});

console.log(JSON.stringify({
  project: root,
  travelMm,
  parts: Object.keys(candidates).length,
  candidates: rows.length,
  verdicts: by,
  ms: Math.round(ms),
  msPerCandidate: +(ms / Math.max(1, rows.length)).toFixed(1),
}, null, 2));
