#!/usr/bin/env node
// Acceptance for the design agreement (the pre-geometry intent file).
//
// WHY: the 2026-12-15 complex runs (hand-crank, planetary, turbofan) showed the
// expensive late decisions were knowable before geometry: 42 < 40 + 5, a 10 mm
// collar in a 4.75 mm stack, and a service order that only worked after the
// stand was removed. The agreement is the artifact for those decisions, and the
// gate makes the second generated part type stop until it is ready.
//
//   node --experimental-strip-types scripts/accept-agreement.mjs

import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertAgreementForNewPart,
  buildAgreementReport,
  evaluateAgreement,
  generateTargetsNewPart,
  writeAgreement,
} from '../src/host/agreement.ts';
import { projectStores } from '../src/host/project.ts';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
};

const base = (overrides = {}) => ({
  schemaVersion: 1,
  goal: 'hand-crank generator: 160×120×110, fixed shafts, 6:1',
  acceptance: ['LED lights at >= 60 rpm', 'assembly 21/21, 0 blocked insertions'],
  space: {
    facts: [
      { id: 'center_distance', value: 42, unit: 'mm', source: 'prompt', note: 'gear centre distance' },
      { id: 'rotor_radius', value: 40, unit: 'mm', source: 'prompt', note: 'Ø80 rotor disc' },
      { id: 'crank_shaft_radius', value: 5, unit: 'mm', source: 'prompt', note: 'Ø10 crank shaft' },
    ],
    checks: [
      { id: 'crank-clears-rotor', expr: 'center_distance >= rotor_radius + crank_shaft_radius', why: 'the crank shaft must not pass through the rotor disc plane' },
    ],
  },
  assembly: {
    units: [{ key: 'rotor', name: '转子盘' }, { key: 'crank', name: '曲柄盘' }],
    sequence: [
      { step: 1, action: 'insert', target: 'crank_shaft', note: 'front bearing first' },
      { step: 2, action: 'assemble', target: 'housing', note: 'close the shell last' },
    ],
  },
  scope: {
    inEvidence: ['geometry', 'assembly', 'motion'],
    notPromised: ['electrical bench', 'gear strength'],
    profiles: [{ process: 'fdm-petg', profile: 'project-local fdm-pla-0.4 (0.4 mm one-loop)', source: 'assumed', note: 'uncalibrated' }],
  },
  decisions: [],
  ...overrides,
});

console.log('design agreement acceptance\n');

// ── 1. the real arithmetic the runs hid ─────────────────────────────────────
{
  const ev = evaluateAgreement(base());
  // 42 >= 40 + 5 is false: a conflict, not a pass.
  check(ev.report.status === 'conflict', '42 >= 40 + 5 reports conflict, not pass', ev.report.status);
  const failed = ev.report.checks.find((c) => c.id === 'crank-clears-rotor');
  check(failed?.verdict === 'fail', 'the failing check names its verdict', JSON.stringify(failed));
  check(failed?.left === 42 && failed?.right === 45, 'the evaluator records both sides', `${failed?.left} vs ${failed?.right}`);
}

// The same shape catches the planetary run's axial stack: a 10 mm collar in a
// 4.75 mm input gap, and a 10 mm collar in a 4 mm output gap.
{
  const ev = evaluateAgreement(base({
    goal: 'planetary reducer 5:1',
    space: {
      facts: [
        { id: 'input_gap', value: 4.75, unit: 'mm', source: 'assumed', note: 'measured from the design stack' },
        { id: 'output_gap', value: 4, unit: 'mm', source: 'assumed', note: 'measured from the design stack' },
        { id: 'collar_width', value: 10, unit: 'mm', source: 'library' },
      ],
      checks: [
        { id: 'input-collar', expr: 'input_gap >= collar_width', why: 'shaft-collar.10 must fit' },
        { id: 'output-collar', expr: 'output_gap >= collar_width', why: 'shaft-collar.10 must fit' },
      ],
    },
  }));
  check(ev.report.status === 'conflict' && ev.report.checks.every((c) => c.verdict === 'fail'),
    'the planetary collar stack-up is caught by the same budget check', ev.report.status);
}

// ── 2. operator precedence, parentheses, unicode, errors ───────────────────
{
  const doc = base({
    space: {
      facts: [
        { id: 'a', value: 2, unit: 'mm', source: 'user' },
        { id: 'b', value: 3, unit: 'mm', source: 'user' },
        { id: 'c', value: 12, unit: 'mm', source: 'user' },
        { id: 'deg', value: 10, unit: 'deg', source: 'user' },
      ],
      checks: [
        { id: 'precedence', expr: 'a + b * 4 = 14' },
        { id: 'paren', expr: '(a + b) * 4 >= c' },
        { id: 'unicode', expr: 'c ≥ a × 2' },
      ],
    },
  });
  const ev = evaluateAgreement(doc);
  check(ev.report.checks.every((c) => c.verdict === 'pass'), 'precedence, parentheses and unicode operators evaluate', JSON.stringify(ev.report.checks));
  check(ev.report.status === 'ready', 'three pass checks make a ready agreement', ev.report.status);

  for (const [label, expr] of [
    ['unknown fact', 'missing_fact > 1'],
    ['no comparison', 'a + b'],
    ['mixed units', 'c >= deg'],
    ['division by zero', 'c / (a - 2) > 0'],
    ['bad token', 'a @ 2 > 0'],
    ['constant-only check', '1 >= 1'],
  ]) {
    const bad = evaluateAgreement(base({
      space: { facts: doc.space.facts, checks: [{ id: 'bad', expr }] },
    }));
    check(bad.report.status === 'invalid' && bad.report.checks[0]?.verdict === 'invalid',
      `${label} is invalid, not a silent pass`, bad.report.status);
  }
}

// ── 3. waivers are user decisions only ──────────────────────────────────────
{
  const withAssumed = base({
    decisions: [{ id: 'D1', question: 'crank through rotor?', answer: 'accept', by: 'assumed' }],
    space: {
      ...base().space,
      checks: [{ id: 'crank-clears-rotor', expr: 'center_distance >= rotor_radius + crank_shaft_radius', waivedBy: 'D1' }],
    },
  });
  const assumed = evaluateAgreement(withAssumed);
  check(assumed.report.status === 'invalid', 'an assumed decision cannot waive a failed check', assumed.report.status);
  check(assumed.report.problems.some((p) => p.includes('not a user decision')), 'the reason names the user requirement', assumed.report.problems.join(' | '));

  const withUser = base({
    decisions: [{ id: 'D1', question: 'crank through rotor?', answer: 'accept 78 mm shaft + mid cross-clamp', by: 'user', at: '2026-12-15' }],
    space: {
      ...base().space,
      checks: [{ id: 'crank-clears-rotor', expr: 'center_distance >= rotor_radius + crank_shaft_radius', waivedBy: 'D1' }],
    },
  });
  const user = evaluateAgreement(withUser);
  check(user.report.status === 'ready', 'a named user decision waives the failed check', user.report.status);
  check(user.report.checks[0]?.waived === true, 'the check is reported waived, not passed', JSON.stringify(user.report.checks[0]));
}

// ── 4. explicit noChecks is allowed; an empty space is not ──────────────────
{
  const noChecks = evaluateAgreement(base({
    space: { facts: [], checks: [], noChecks: { reason: 'aesthetic-only model; no numeric envelope', by: 'user' } },
  }));
  check(noChecks.report.status === 'ready', 'an explicit noChecks reason is a valid decision', noChecks.report.status);
  const empty = evaluateAgreement(base({ space: { facts: [], checks: [] } }));
  check(empty.report.status === 'incomplete', 'empty checks without noChecks is incomplete', empty.report.status);
}

// ── 5. shape validation and revisioned writes ──────────────────────────────
const root = await mkdtemp(join(tmpdir(), 'agreement-'));
try {
  const missing = await buildAgreementReport(root);
  check(missing.status === 'missing' && !missing.exists, 'a fresh project reports missing, not ready');
  check(await readFileSafe(join(root, 'agreement.json')) === null, 'show does not create the file');

  const stale = await writeAgreement(root, { agreement: base(), expectedRevision: 7, reason: 'wrong base' }).catch((e) => e);
  check(stale instanceof Error && /stale revision/.test(stale.message), 'a stale expectedRevision is refused', stale instanceof Error ? stale.message : 'no error');

  const first = await writeAgreement(root, { agreement: base(), expectedRevision: 0, reason: 'kickoff agreement' });
  check(first.exists && first.revision === 1, 'create writes revision 1', `${first.revision}`);
  check(first.status === 'conflict', 'the known crank conflict is saved and reported', first.status);
  const stored = JSON.parse(await readFile(join(root, 'agreement.json'), 'utf8'));
  check(stored.schemaVersion === 1 && Array.isArray(stored.history) && stored.history.length === 1, 'schemaVersion and history are stored', JSON.stringify(stored.history));

  const second = await writeAgreement(root, {
    agreement: base({
      decisions: [{ id: 'D1', question: 'crank through rotor?', answer: 'accept 78 mm shaft', by: 'user', at: '2026-12-15' }],
      space: {
        ...base().space,
        checks: [{ id: 'crank-clears-rotor', expr: 'center_distance >= rotor_radius + crank_shaft_radius', waivedBy: 'D1' }],
      },
    }),
    expectedRevision: 1,
    reason: 'user accepted the 78 mm shaft',
  });
  check(second.revision === 2 && second.status === 'ready', 'a user waiver makes revision 2 ready', `${second.revision}/${second.status}`);
  check(second.checks[0]?.waived === true, 'the second revision keeps the waived record');
  const stored2 = JSON.parse(await readFile(join(root, 'agreement.json'), 'utf8'));
  check(stored2.history.length === 2 && stored2.history[1].reason === 'user accepted the 78 mm shaft', 'each write appends a history reason', JSON.stringify(stored2.history));

  const invalid = await writeAgreement(root, {
    agreement: { ...base(), space: { facts: [{ id: 'x', value: 1, unit: 'mm', source: 'user' }], checks: [{ id: 'c', expr: 'x >' }] } },
    expectedRevision: 2,
    reason: 'bad expression',
  }).catch((e) => e);
  check(invalid instanceof Error && /invalid shape/.test(invalid.message), 'an unevaluable check is refused at write', invalid instanceof Error ? invalid.message : 'no error');
  const still = await buildAgreementReport(root);
  check(still.revision === 2 && still.status === 'ready', 'a refused write leaves the previous revision intact');

  const dup = await writeAgreement(root, {
    agreement: base({ space: { facts: [{ id: 'a', value: 1, unit: 'mm', source: 'user' }, { id: 'a', value: 2, unit: 'mm', source: 'user' }], checks: [{ id: 'c', expr: 'a > 0' }] } }),
    expectedRevision: 2,
    reason: 'duplicate fact',
  }).catch((e) => e);
  check(dup instanceof Error && /duplicate id/.test(dup.message), 'duplicate fact ids are refused', dup instanceof Error ? dup.message : 'no error');
} finally {
  await rm(root, { recursive: true, force: true });
}

// ── 6. gate: first part free, second distinct part needs a ready agreement ──
const gateRoot = await mkdtemp(join(tmpdir(), 'agreement-gate-'));
try {
  const version = {
    id: 'v001', timestamp: '2026-12-15T00:00:00.000Z', userIntent: 'base', parentVersion: null,
    partId: 'p001', status: 'draft', sourceFile: 'model.scad',
  };
  await mkdir(join(gateRoot, 'cad-data'), { recursive: true });
  await mkdir(join(gateRoot, 'cad-data/parts'), { recursive: true });
  await writeFile(join(gateRoot, 'cad-data/manifest.json'), JSON.stringify({ versions: [version] }));
  await writeFile(join(gateRoot, 'cad-data/parts/manifest.json'), JSON.stringify({
    schemaVersion: 1,
    parts: [{ id: 'p001', name: '底座', nameSource: 'agent', createdAt: '2026-12-15T00:00:00.000Z', lastActiveAt: '2026-12-15T00:00:00.000Z', versionIds: ['v001'] }],
  }));
  const project = projectStores(gateRoot);
  check(await generateTargetsNewPart(project, { part: '底座' }) === false, 'an existing part name is a variant, not a new type');
  check(await generateTargetsNewPart(project, { part: '立柱' }) === true, 'a new name is a new part type');
  check(await generateTargetsNewPart(project, { newPart: true }) === true, 'newPart:true is a new part type');
  check(await generateTargetsNewPart(project, {}) === false, 'no name with one active part iterates it');

  const blocked = await assertAgreementForNewPart(project, { isNewPart: true, targetName: '立柱' }).catch((e) => e);
  check(blocked instanceof Error && /Design agreement required/.test(blocked.message), 'the second generated part type is blocked without an agreement', blocked instanceof Error ? blocked.message.slice(0, 120) : 'no error');
  check(blocked instanceof Error && /missing/.test(blocked.message), 'the gate names the missing agreement', blocked instanceof Error ? blocked.message.slice(0, 200) : '');

  await assertAgreementForNewPart(project, { isNewPart: false, targetName: '底座' });
  check(true, 'a new version of an existing part is not blocked');

  await writeAgreement(gateRoot, { agreement: base(), expectedRevision: 0, reason: 'gate fixture' });
  const stillConflict = await assertAgreementForNewPart(project, { isNewPart: true, targetName: '立柱' }).catch((e) => e);
  check(stillConflict instanceof Error && /failed checks/.test(stillConflict.message), 'a conflict agreement does not open the gate', stillConflict instanceof Error ? stillConflict.message.slice(0, 160) : 'no error');

  await writeAgreement(gateRoot, {
    agreement: base({
      decisions: [{ id: 'D1', question: 'crank through rotor?', answer: 'accept 78 mm shaft', by: 'user', at: '2026-12-15' }],
      space: { ...base().space, checks: [{ id: 'crank-clears-rotor', expr: 'center_distance >= rotor_radius + crank_shaft_radius', waivedBy: 'D1' }] },
    }),
    expectedRevision: 1,
    reason: 'user waiver',
  });
  await assertAgreementForNewPart(project, { isNewPart: true, targetName: '立柱' });
  check(true, 'a ready agreement opens the gate');

  const old = process.env.DSH_CAD_AGREEMENT_GATE;
  process.env.DSH_CAD_AGREEMENT_GATE = 'off';
  await writeAgreement(gateRoot, {
    agreement: base({ space: { facts: [{ id: 'x', value: 1, unit: 'mm', source: 'user' }], checks: [{ id: 'nope', expr: 'x > 2' }] } }),
    expectedRevision: 2,
    reason: 'force a conflict under the disabled gate',
  });
  await assertAgreementForNewPart(project, { isNewPart: true, targetName: '立柱' });
  check(true, 'DSH_CAD_AGREEMENT_GATE=off disables the gate');
  if (old === undefined) delete process.env.DSH_CAD_AGREEMENT_GATE;
  else process.env.DSH_CAD_AGREEMENT_GATE = old;
} finally {
  await rm(gateRoot, { recursive: true, force: true });
}

function readFileSafe(path) {
  return readFile(path, 'utf8').catch(() => null);
}

console.log(failures ? `\naccept-agreement: ${failures} FAILURE(S)` : '\naccept-agreement: OK');
process.exit(failures === 0 ? 0 : 1);
