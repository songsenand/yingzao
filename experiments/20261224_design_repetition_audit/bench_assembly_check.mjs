// Before/after benchmark for the large-assembly check.
// Run from the harness root with the pinned CAD runtime:
//   DSH_CAD_PYTHON_ROOT=~/.dsh/cad/runtime \
//     node --experimental-strip-types \
//     ../experiments/20261224_design_repetition_audit/bench_assembly_check.mjs \
//     ../../examples-next/planetary-reducer
//
// Measures the two phases the cad_assembly check tool runs back-to-back:
// the contract/adjacency worker call and the insertion-path sweeps.
import { join, resolve } from 'node:path';
import { openVersionStore } from '../../dsh-cad-harness/src/host/version.ts';
import { runAssemblyCheck } from '../../dsh-cad-harness/src/host/assembly-check.ts';
import { checkManifestInsertionsDetailed } from '../../dsh-cad-harness/src/host/insertions.ts';

const project = resolve(process.argv[2] ?? '../../examples-next/planetary-reducer');
const store = openVersionStore(join(project, 'cad-data'));
const manifest = join(project, 'assembly', 'assembly.json');
const clock = () => Date.now();
const fmt = (ms) => `${(ms / 1000).toFixed(1)}s`;

let t = clock();
const report = await runAssemblyCheck(store, manifest, { adjacencyThresholdMm: 0.2 });
console.log(JSON.stringify({ project, phase: 'contracts+adjacency', seconds: fmt(clock() - t), interfaces: report.results.length, undeclared: report.undeclared.length }));
t = clock();
const insertions = await checkManifestInsertionsDetailed(store, manifest);
console.log(JSON.stringify({
  project,
  phase: 'insertions',
  seconds: fmt(clock() - t),
  rows: insertions.results.length,
  blocked: insertions.results.filter((row) => row.verdict === 'blocked').length,
  skipped: insertions.results.filter((row) => row.verdict === 'skipped').length,
  nonFiniteAxes: insertions.results.filter((row) => row.axisWorld.some((value) => !Number.isFinite(value))).length,
}));
