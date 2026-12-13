#!/usr/bin/env node
// The plan-vs-corpus verdict comparison.
//
// WHY THIS FILE EXISTS: `planVerdict` and the verify `verdict` are two different
// vocabularies that share only the word `blocked`. Comparing them raw made
// `corpus-vs-plan` fire on every CLEAN design (`not-excluded` vs `pass`), so the
// delivery gate could never be cleared — found in the universal-joint run
// (2026-12-03). The fix maps the corpus status onto the plan's states; this
// checks the mapping and the comparison, and that the gap still fires on a real
// disagreement.
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildDeliveryPlan, corpusDisagrees, planVerdictFromCorpus } from '../src/host/deliver-plan.ts';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
};

console.log('plan-vs-corpus verdict acceptance\n');

// ── 1. the mapping: states, not spellings ───────────────────────────────────
const table = [
  ['pass', 'not-excluded', 'a clean corpus is a clean plan'],
  ['warn', 'difficult', 'a marginal corpus is a marginal plan'],
  ['fail', 'excluded', 'a witnessed corpus is an excluded plan'],
  ['unobserved', 'blocked', 'nobody looked is "blocked" in plan words'],
  ['blocked', 'blocked', 'a blocked audit is also non-deliverable'],
  ['not-a-verdict', 'difficult', 'an unknown word is never a pass'],
];
for (const [word, want, why] of table) {
  const got = planVerdictFromCorpus(word);
  check(got === want, `corpus "${word}" reads as plan "${want}" (${why})`, `got ${got}`);
}

// ── 2. the reported regression: a clean design must not disagree ────────────
check(corpusDisagrees('not-excluded', 'pass') === false,
  'THE BUG: a clean plan and a clean corpus agree (universal-joint case)');
check(corpusDisagrees('blocked', 'unobserved') === false,
  'a plan waiting for evidence and an unobserved corpus agree');

// ── 3. a real disagreement still fires ──────────────────────────────────────
for (const [plan, corpus, why] of [
  ['not-excluded', 'fail', 'the audit counts a failing run the plan did not'],
  ['not-excluded', 'blocked', 'the audit is blocked but the plan claims clean'],
  ['excluded', 'pass', 'the plan has a witness the audit does not see'],
  ['blocked', 'warn', 'the plan waits for evidence while the audit is marginal'],
]) {
  check(corpusDisagrees(plan, corpus) === true, `plan "${plan}" vs corpus "${corpus}" disagrees (${why})`);
}

// ── 4. integration: a plan built from a bare project reports no such gap ────
{
  const dir = await mkdtemp(join(tmpdir(), 'plan-verdict-'));
  await mkdir(join(dir, 'assembly'), { recursive: true });
  await mkdir(join(dir, 'cad-data/versions/v1'), { recursive: true });
  await writeFile(join(dir, 'cad-data/versions/v1/datums.json'), JSON.stringify({
    points: [{ name: 'p', point: [0, 0, 0] }], axes: [], planes: [], cylinders: [],
  }));
  await writeFile(join(dir, 'assembly/assembly.json'), JSON.stringify({
    schemaVersion: 1, name: 'plan-verdict', unit: 'mm', up: 'z',
    manufacturing: { allowed: [{ id: 'fdm-pla-0.4' }], approvedBy: 'fixture' },
    root: {
      id: 'root', name: 'plan-verdict', kind: 'assembly',
      children: [{ id: 'a', name: 'A', kind: 'part', version: 'v1', insertions: [{ axis: [0, 0, 1], travelMm: 10, by: 'user', note: 'fixture: path compliance' }], process: 'fdm-pla-0.4' }],
      interfaces: [],
    },
  }));
  const plan = await buildDeliveryPlan(dir);
  const codes = plan.gaps.map((g) => g.code);
  check(!codes.includes('corpus-vs-plan'),
    'a project with no evidence does not report corpus-vs-plan', `${plan.planVerdict} vs ${plan.verdict}: ${codes.join(', ')}`);
  check(codes.includes('no-claims'), 'the real gaps are still reported (the check is not vacuous)');
  await rm(dir, { recursive: true, force: true });
}

console.log(failures ? `\naccept-plan-verdict: ${failures} FAILURE(S)` : '\naccept-plan-verdict: OK');
process.exit(failures === 0 ? 0 : 1);
