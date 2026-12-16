// E0 regression on the three actual example projects (examples-next).
//
// The three projects are a larger corpus than the synthetic unit fixtures:
// they exercise the interface obligations, stock/purchased scope, BOM-only
// nodes, and the known reducer claim scope mismatch. If examples-next is not
// present (it is not part of the tracked harness tree), this script SKIPs; it
// must not make CI depend on an untracked corpus. When present, the exact
// closure numbers below are asserted.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadEvidenceIndex } from '../src/host/evidence/load.ts';
import { closureFromIndex } from '../src/host/evidence/closure.ts';

let failures = 0;
let checks = 0;
const check = (ok, label, detail = '') => {
  checks++;
  if (!ok) failures++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
};

const base = resolve(import.meta.dirname, '..', '..', 'examples-next');
const expected = [
  {
    name: 'hand-crank-generator', status: 'closed', required: 24, open: 0, stale: 0,
    stock: 20, bomOnly: 14,
  },
  {
    name: 'turbofan-cutaway', status: 'closed', required: 68, open: 0, stale: 0,
    stock: 9, bomOnly: 0,
  },
  {
    name: 'planetary-reducer', status: 'open', required: 42, open: 1, stale: 1,
    stock: 11, bomOnly: 0, staleClaim: 'claim:3', staleWitness: 'r044',
  },
];

console.log('three-example evidence closure\n');
let present = 0;
for (const e of expected) {
  const root = join(base, e.name);
  if (!existsSync(root)) {
    console.log(`  SKIP ${e.name} (examples-next/${e.name} is not present)`);
    continue;
  }
  present++;
  const index = await loadEvidenceIndex(root);
  const closure = closureFromIndex(index);
  const t = closure.totals;
  console.log(`  ${e.name}: ${closure.status} required=${t.required} open=${t.open} stale=${t.stale} stock=${closure.context.stockVersionIds.length} bomOnly=${closure.context.bomOnlyPartIds.length}`);
  check(closure.status === e.status, `${e.name} closure status is ${e.status}`, closure.status);
  check(t.required === e.required && t.open === e.open && t.stale === e.stale,
    `${e.name} has the expected obligation totals`, JSON.stringify({ required: t.required, open: t.open, stale: t.stale }));
  check(closure.context.stockVersionIds.length === e.stock && closure.context.bomOnlyPartIds.length === e.bomOnly,
    `${e.name} keeps stock and BOM-only scope separate`, JSON.stringify({ stock: closure.context.stockVersionIds.length, bomOnly: closure.context.bomOnlyPartIds.length }));
  if (e.staleClaim) {
    const open = closure.obligations.find((o) => o.id === e.staleClaim);
    check(open?.status === 'stale' && open?.witnessIds.includes(e.staleWitness),
      `${e.name} ${e.staleClaim} remains the expected stale explicit-scope claim`,
      JSON.stringify(open));
  }
}
if (present === 0) {
  console.log('SKIP  no examples-next projects are present');
} else if (present < expected.length) {
  console.log(`NOTE  ${present}/${expected.length} three-example projects present; absent ones were skipped`);
}
if (failures > 0) {
  console.log(`\n${failures} check(s) FAILED`);
  process.exit(1);
}
console.log(`\nthree-example evidence closure: OK (${checks} checks, ${present}/${expected.length} projects present)`);
