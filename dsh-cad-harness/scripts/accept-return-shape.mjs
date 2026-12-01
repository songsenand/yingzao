#!/usr/bin/env node
// C3 first cut: the validate assembly facade shortens its default reply.
//
// The legacy `validate_assembly` contract is intentionally unchanged: it still
// returns every pair, and the surface trim is the only thing that shortens the
// model-facing value. This test drives the real surface builder with a fake
// legacy body, so it proves the trim hook is wired without a CAD/Python run.

import { buildCadAssemblySurface } from '../src/host/surface-assembly.ts';
import { buildCadSimulateSurface } from '../src/host/surface-simulate.ts';
import { buildCadDeliverSurface } from '../src/host/surface-deliver.ts';
import { trimAssemblyCheck, trimDeliveryAudit, trimDeliveryPlan, trimSimulateMotion, trimValidateAssembly } from '../src/host/surface-trim.ts';

let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  PASS ${name}`);
  else { failed++; console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};

const pair = (i, status, minDistance, intersectionVolume = 0) => ({
  partA: `a${i}`, partB: `b${i}`, intersectionVolume, minDistance, status,
});

// 2 interference, 3 too-tight, 115 clear: the 8 kept rows must be the decisions.
const pairs = [
  pair(0, 'interference', 0, 100),
  pair(1, 'interference', 0, 50),
  pair(2, 'too_tight', 0.1),
  pair(3, 'too_tight', 0.2),
  pair(4, 'too_tight', 0.3),
  ...Array.from({ length: 115 }, (_, i) => pair(5 + i, 'ok', 1 + i / 100)),
];
const full = {
  overallStatus: 'fail',
  judgement: 'excluded',
  judgedBy: {
    parts: 10, pairs: pairs.length, nonWatertight: [],
    interference: 2, tooTight: 3,
    clearanceThresholdMm: 0.75, interferenceEpsilonMm3: 0.001,
  },
  parts: Array.from({ length: 10 }, (_, i) => ({ name: `p${i}`, watertight: true, volume: 1000 + i })),
  pairs,
};

const tools = new Map([[ 'validate_assembly', {
  name: 'validate_assembly',
  description: 'fake legacy body; returns every pair',
  parameters: { parts: { type: 'array', required: true, description: 'parts' } },
  surface: { id: 'cad_assembly', action: 'validate', trim: trimValidateAssembly },
  execute: async () => full,
} ]]);
const surface = buildCadAssemblySurface(tools);

const run = async (args = {}) => surface.execute({ action: 'validate', args }, {});

const trimmed = await run();
check('default reply keeps the decision pairs only', trimmed.pairs.length === 8, String(trimmed.pairs.length));
check('default reply keeps the judgement', trimmed.judgement === 'excluded');
check('pairSummary reports the full population',
  trimmed.pairSummary?.pairCount === pairs.length &&
  trimmed.pairSummary?.interference === 2 &&
  trimmed.pairSummary?.tooTight === 3 &&
  trimmed.pairSummary?.ok === 115,
  JSON.stringify(trimmed.pairSummary));
check('pairSummary reports the extremes and the declared thresholds',
  trimmed.pairSummary?.worstClearanceMm === 0 &&
  trimmed.pairSummary?.maxIntersectionMm3 === 100 &&
  trimmed.pairSummary?.clearanceThresholdMm === 0.75 &&
  trimmed.pairSummary?.interferenceEpsilonMm3 === 0.001,
  JSON.stringify(trimmed.pairSummary));
check('the kept rows are interference first, then the tightest gaps',
  trimmed.pairs[0].intersectionVolume === 100 &&
  trimmed.pairs[1].intersectionVolume === 50 &&
  trimmed.pairs[2].minDistance === 0.1 &&
  trimmed.pairs[3].minDistance === 0.2 &&
  trimmed.pairs[4].minDistance === 0.3,
  JSON.stringify(trimmed.pairs.slice(0, 5)));
check('pairsOmitted states how much was not shown', trimmed.pairsOmitted === 112, String(trimmed.pairsOmitted));
check('the note names the opt-in', /includePairs:true/.test(String(trimmed.note)), String(trimmed.note));

const fullChars = JSON.stringify(full).length;
const trimmedChars = JSON.stringify(trimmed).length;
check('the default reply is materially smaller', trimmedChars * 2 < fullChars, `${trimmedChars} vs ${fullChars}`);

const all = await run({ includePairs: true });
check('includePairs returns the full witness list', all.pairs.length === pairs.length, String(all.pairs.length));
check('includePairs does not add a second summary', all.pairSummary === undefined && all.pairsOmitted === undefined);

const three = await run({ maxPairs: 3 });
check('maxPairs caps the default list', three.pairs.length === 3 && three.pairsOmitted === 117, `${three.pairs.length}/${three.pairsOmitted}`);
check('maxPairs keeps the worst rows', three.pairs[0].intersectionVolume === 100 && three.pairs[1].intersectionVolume === 50);
const capped = await run({ maxPairs: 999 });
check('maxPairs is capped at 50', capped.pairs.length === 50, String(capped.pairs.length));
const zero = await run({ maxPairs: 0 });
check('maxPairs 0 falls back to the default 8', zero.pairs.length === 8, String(zero.pairs.length));

const small = { ...full, pairs: [pair(0, 'ok', 1), pair(1, 'ok', 2)] };
const smallTool = new Map([[ 'validate_assembly', {
  name: 'validate_assembly', description: '', parameters: {},
  surface: { id: 'cad_assembly', action: 'validate', trim: trimValidateAssembly },
  execute: async () => small,
} ]]);
const smallSurface = buildCadAssemblySurface(smallTool);
const smallOut = await smallSurface.execute({ action: 'validate', args: {} }, {});
check('a complete list is not truncated and carries no note',
  smallOut.pairs.length === 2 && smallOut.pairsOmitted === undefined && smallOut.note === undefined,
  JSON.stringify({ pairs: smallOut.pairs.length, omitted: smallOut.pairsOmitted, note: smallOut.note }));

// ---------------------------------------------------------------------------
// cad_assembly.check
// ---------------------------------------------------------------------------
const checkItem = (i) => ({ interfaceId: `I${i}`, a: `a${i}.x`, b: `b${i}.y`, verdict: 'hard-violation', measured: i, detail: 'detail' });
const checkFull = {
  overallStatus: 'fail',
  judgement: 'excluded',
  judgedBy: { hardViolations: 30, intentFlags: 25, skipped: 15, undeclared: 100 },
  summary: { interfaces: 70, pass: 0, hardViolations: 30, intentFlags: 25, skipped: 15, undeclared: 100 },
  hardViolations: Array.from({ length: 30 }, (_, i) => checkItem(i)),
  intentFlags: Array.from({ length: 25 }, (_, i) => ({ ...checkItem(100 + i), verdict: 'intent-flag' })),
  skipped: Array.from({ length: 15 }, (_, i) => ({ ...checkItem(200 + i), verdict: 'skipped' })),
  features: Array.from({ length: 10 }, (_, i) => ({ partId: `p${i}`, partName: `p${i}`, featureIndex: i, kind: 'hole-pattern', verdict: 'pass', matched: 1, detail: 'ok' })),
  undeclared: Array.from({ length: 100 }, (_, i) => ({ partA: `p${i}`, partB: `q${i}`, minDistance: 100 - i, intersectionVolume: i })),
};
const checkTool = new Map([[ 'check_assembly', {
  name: 'check_assembly',
  description: 'fake assembly check',
  parameters: {},
  surface: { id: 'cad_assembly', action: 'check', trim: trimAssemblyCheck },
  execute: async () => checkFull,
} ]]);
const checkSurface = buildCadAssemblySurface(checkTool);
const checked = await checkSurface.execute({ action: 'check', args: {} }, {});
check('check caps each list at the default 20',
  checked.hardViolations.length === 20 && checked.hardViolationsOmitted === 10 &&
  checked.intentFlags.length === 20 && checked.intentFlagsOmitted === 5 &&
  checked.undeclared.length === 20 && checked.undeclaredOmitted === 80,
  JSON.stringify({ hard: checked.hardViolations.length, hardOmitted: checked.hardViolationsOmitted, intent: checked.intentFlags.length, undeclared: checked.undeclared.length }));
check('check keeps small lists intact',
  checked.skipped.length === 15 && checked.features.length === 10 &&
  checked.skippedOmitted === undefined && checked.featuresOmitted === undefined);
check('check sorts undeclared pairs closest-first and summarizes them',
  checked.undeclared[0].minDistance === 1 &&
  checked.undeclaredSummary?.count === 100 &&
  checked.undeclaredSummary?.closestMm === 1 &&
  checked.undeclaredSummary?.maxIntersectionMm3 === 99,
  JSON.stringify(checked.undeclaredSummary));
check('check keeps the verdict', checked.judgement === 'excluded');
check('check note names the opt-in', /includeDetails:true/.test(String(checked.note)), String(checked.note));
const checkedAll = await checkSurface.execute({ action: 'check', args: { includeDetails: true } }, {});
check('check includeDetails returns every row',
  checkedAll.hardViolations.length === 30 && checkedAll.intentFlags.length === 25 &&
  checkedAll.undeclared.length === 100 && checkedAll.hardViolationsOmitted === undefined);
const checkedFive = await checkSurface.execute({ action: 'check', args: { maxItems: 5 } }, {});
check('check maxItems caps every list',
  checkedFive.hardViolations.length === 5 && checkedFive.undeclared.length === 5 &&
  checkedFive.hardViolationsOmitted === 25 && checkedFive.undeclaredOmitted === 95);

const smallCheck = {
  overallStatus: 'pass',
  judgement: 'not-excluded',
  judgedBy: { hardViolations: 1, intentFlags: 0, skipped: 0, undeclared: 3 },
  summary: { interfaces: 4, pass: 1, hardViolations: 1, intentFlags: 0, skipped: 0, undeclared: 3 },
  hardViolations: [checkItem(0)],
  intentFlags: [],
  skipped: [],
  features: [],
  undeclared: checkFull.undeclared.slice(0, 3),
};
const smallCheckSurface = buildCadAssemblySurface(new Map([[ 'check_assembly', {
  name: 'check_assembly', description: '', parameters: {},
  surface: { id: 'cad_assembly', action: 'check', trim: trimAssemblyCheck },
  execute: async () => smallCheck,
} ]]));
const smallCheckOut = await smallCheckSurface.execute({ action: 'check', args: {} }, {});
check('check leaves a small reply untouched (no summary tax)',
  JSON.stringify(smallCheckOut) === JSON.stringify(smallCheck));

// ---------------------------------------------------------------------------
// cad_simulate.motion
// ---------------------------------------------------------------------------
const motionEvents = Array.from({ length: 144 }, (_, i) => ({
  step: i,
  timeSec: i / 100,
  partA: `a${i % 12}`,
  partB: `b${i % 12}`,
  volumeMm3: i,
  ...(i % 7 === 0 ? { label: `hit${i}` } : {}),
  overlapBboxMm: [0, 0, 0, 1, 1, 1],
}));
const motionFull = {
  overallStatus: 'fail',
  interferenceCount: motionEvents.length,
  interferenceEvents: motionEvents,
  interferenceChecks: 48,
  candidatePairs: 20,
  interferencePairChecks: 960,
  samplingSatisfied: true,
  maxSampleGapDeg: 7.5,
  maxJointDriftMm: 0.1,
  jointViolations: ['joint 1 drifts', 'joint 2 drifts'],
  excludedJointPairs: [['a1', 'b1'], ['a2', 'b2'], ['a3', 'b3']],
  jointPairScan: false,
  jointFitsUnresolved: 2,
  jointExemptions: Array.from({ length: 10 }, (_, i) => ({
    partA: `a${i}`, partB: `b${i}`, resolved: i % 2 === 0, maxVolumeMm3: i, frames: 1,
  })),
  initialJointGaps: Array.from({ length: 10 }, (_, i) => ({ joint: `j${i}`, gapMm: i })),
  geometrySuspects: ['far part', 'dummy part', 'box part'],
  gears: Array.from({ length: 20 }, (_, i) => ({ a: `g${i}`, b: `h${i}`, ratio: -2, turnsA: 1, turnsB: -2, measuredRatio: -2, agrees: true })),
  followers: { a: { travelMm: 4, axis: 'x', periodSec: 1 }, b: { travelMm: 0, axis: 'y', periodSec: 1 } },
  pivots: { a: [0, 0, 0], b: [1, 1, 1] },
  keyframes: ['start', 'end'],
  runId: 'r999',
  playback: '/runs/r999',
  stepsRun: 240,
  durationSec: 2,
  hasCrank: true,
  closedLoop: false,
  loopJoints: [],
  jointExemptRule: 'rule',
  geometrySuspectRule: 'rule',
};
const motionTool = new Map([[ 'simulate_motion', {
  name: 'simulate_motion',
  description: 'fake motion body',
  parameters: {},
  surface: { id: 'cad_simulate', action: 'motion', trim: trimSimulateMotion },
  execute: async () => motionFull,
} ]]);
const motionSurface = buildCadSimulateSurface(motionTool);
const motion = await motionSurface.execute({ action: 'motion', args: {} }, {});
check('motion default caps the event timeline', motion.interferenceEvents.length === 8 && motion.interferenceEventsOmitted === 136, `${motion.interferenceEvents.length}/${motion.interferenceEventsOmitted}`);
check('motion summary names the unique pairs, window and worst event',
  motion.interferenceSummary?.pairCount === 12 &&
  motion.interferenceSummary?.firstSec === 0 &&
  Math.abs(motion.interferenceSummary?.lastSec - 1.43) < 1e-9 &&
  motion.interferenceSummary?.worstEvent?.volumeMm3 === 143,
  JSON.stringify(motion.interferenceSummary));
check('motion caps gears and reports the omission', motion.gears.length === 8 && motion.gearsOmitted === 12);
check('motion puts unresolved joint exemptions first',
  motion.jointExemptions.length === 8 && motion.jointExemptionsOmitted === 2 &&
  motion.jointExemptions.slice(0, 5).every((x) => x.resolved === false) &&
  motion.jointExemptions[0].maxVolumeMm3 === 9,
  JSON.stringify(motion.jointExemptions.map((x) => [x.resolved, x.maxVolumeMm3])));
check('motion caps the starting-gap list worst-first',
  motion.initialJointGaps.length === 8 && motion.initialJointGaps[0].gapMm === 9 && motion.initialJointGapsOmitted === 2,
  JSON.stringify(motion.initialJointGaps.map((x) => x.gapMm)));
check('motion keeps the small lists intact',
  motion.excludedJointPairs.length === 3 && motion.jointViolations.length === 2 && motion.geometrySuspects.length === 3);
check('motion note names the opt-in', /includeEvents:true/.test(String(motion.note)), String(motion.note));
const motionAll = await motionSurface.execute({ action: 'motion', args: { includeEvents: true } }, {});
check('motion includeEvents returns the full timeline',
  motionAll.interferenceEvents.length === 144 && motionAll.gears.length === 20 && motionAll.interferenceSummary === undefined);
const motionThree = await motionSurface.execute({ action: 'motion', args: { maxEvents: 3 } }, {});
check('motion maxEvents caps every detail list',
  motionThree.interferenceEvents.length === 3 && motionThree.gears.length === 3 &&
  motionThree.initialJointGaps.length === 3 && motionThree.interferenceEventsOmitted === 141);

const smallMotion = {
  overallStatus: 'pass',
  interferenceCount: 2,
  interferenceEvents: motionFull.interferenceEvents.slice(0, 2),
  gears: motionFull.gears.slice(0, 2),
  jointExemptions: motionFull.jointExemptions.slice(0, 2),
  initialJointGaps: motionFull.initialJointGaps.slice(0, 2),
  excludedJointPairs: motionFull.excludedJointPairs.slice(0, 2),
  jointViolations: motionFull.jointViolations.slice(0, 2),
  geometrySuspects: motionFull.geometrySuspects.slice(0, 2),
  followers: motionFull.followers,
  pivots: motionFull.pivots,
  keyframes: motionFull.keyframes,
  runId: 'r999',
};
const smallMotionSurface = buildCadSimulateSurface(new Map([[ 'simulate_motion', {
  name: 'simulate_motion', description: '', parameters: {},
  surface: { id: 'cad_simulate', action: 'motion', trim: trimSimulateMotion },
  execute: async () => smallMotion,
} ]]));
const smallMotionOut = await smallMotionSurface.execute({ action: 'motion', args: {} }, {});
check('motion leaves a small reply untouched (no summary tax)',
  JSON.stringify(smallMotionOut) === JSON.stringify(smallMotion));

// ---------------------------------------------------------------------------
// cad_deliver.audit
// ---------------------------------------------------------------------------
const auditFindings = [
  { severity: 'blocked', code: 'failing-assembly', detail: 'r063 failed' },
  { severity: 'blocked', code: 'visual-review-missing', detail: 'v077 has no review' },
  { severity: 'blocked', code: 'contract-without-motion', detail: 'no motion interface' },
  ...Array.from({ length: 20 }, (_, i) => ({ severity: 'warn', code: `warn-${i}`, detail: `warn ${i}` })),
  ...Array.from({ length: 15 }, (_, i) => ({ severity: 'info', code: `info-${i}`, detail: `info ${i}` })),
  { severity: 'blocked', code: 'stale-evidence', detail: '38/65 runs stale' },
];
const auditFull = {
  verdict: 'excluded',
  judgement: 'excluded',
  summary: '3 blocked finding(s)',
  findings: auditFindings,
  runs: {
    total: 100,
    failing: Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, kind: 'assembly', summary: 'fail', sourceVersionIds: [], current: i < 3 })),
    stale: Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, kind: 'assembly', status: 'fail', superseded: ['v001'] })),
    retired: Array.from({ length: 5 }, (_, i) => ({ id: `x${i}`, kind: 'assembly', reason: 'old', retiredAt: '2026-01-01' })),
    duplicateGroups: Array.from({ length: 12 }, (_, i) => ({ signature: `sig-${i}`, count: 2, runIds: ['a', 'b'] })),
    latestByKind: { assembly: { id: 'r064', status: 'pass', timestamp: '2026-11-21' } },
  },
  versions: {
    total: 100, neverCited: Array.from({ length: 30 }, (_, i) => `v${i}`),
    currentUncited: Array.from({ length: 15 }, (_, i) => `c${i}`),
    supersededUncited: Array.from({ length: 40 }, (_, i) => `s${i}`),
    newest: 'v100', newestTimestamp: '2026-11-21',
  },
  parts: { total: 20, retired: 1, newestNeverValidated: Array.from({ length: 25 }, (_, i) => `p${i}`) },
  contract: {
    name: 'asm', interfaces: 4, kinematicInterfaces: 1, byCheck: { coaxial: 2 },
    staleNodes: Array.from({ length: 12 }, (_, i) => ({ name: `n${i}`, version: 'v001', newest: 'v002' })),
    retiredNodes: Array.from({ length: 3 }, (_, i) => ({ id: `n${i}`, name: `n${i}`, version: null })),
    geometryNewerThanCheck: true, revision: 3, hash: 'abc', changedSinceCheck: true,
  },
  visual: {
    required: true, checked: 2,
    missing: Array.from({ length: 15 }, (_, i) => ({ name: `p${i}`, version: `v${i}` })),
    stale: Array.from({ length: 8 }, (_, i) => ({ name: `p${i}`, version: `v${i}`, reviewedAt: '2026-01-01' })),
  },
  unregistered: {
    scanned: 100,
    files: Array.from({ length: 30 }, (_, i) => ({ path: `m${i}.stl`, newerThanNewestVersion: true })),
    exempt: [{ path: 'ref.stl', reason: 'vendor' }],
    missingExempt: Array.from({ length: 4 }, (_, i) => ({ path: `m${i}.stl`, reason: '?' })),
    truncated: false,
  },
  brief: { manifest: true, present: true, processes: ['FDM'], verify: ['assembly'], assumed: Array.from({ length: 12 }, (_, i) => ({ item: `a${i}`, kind: 'assumption' })) },
};
const auditTool = new Map([[ 'delivery_audit', {
  name: 'delivery_audit',
  description: 'fake delivery audit',
  parameters: {},
  surface: { id: 'cad_deliver', action: 'audit', trim: trimDeliveryAudit },
  execute: async () => auditFull,
} ]]);
const auditSurface = buildCadDeliverSurface(auditTool);
const audited = await auditSurface.execute({ action: 'audit', args: {} }, {});
check('audit keeps every blocked finding and caps the rest',
  audited.findings.filter((f) => f.severity === 'blocked').length === 4 &&
  audited.findings.length === 14 && audited.findingsOmitted === 25,
  JSON.stringify({ kept: audited.findings.length, blocked: audited.findings.filter((f) => f.severity === 'blocked').length, omitted: audited.findingsOmitted }));
check('audit counts findings by severity',
  audited.findingCounts?.blocked === 4 && audited.findingCounts?.warn === 20 && audited.findingCounts?.info === 15,
  JSON.stringify(audited.findingCounts));
check('audit caps the run evidence lists',
  audited.runs.failing.length === 10 && audited.runs.failingOmitted === 20 &&
  audited.runs.stale.length === 10 && audited.runs.staleOmitted === 30 &&
  audited.runs.retired.length === 5 && audited.runs.duplicateGroups.length === 10 && audited.runs.duplicateGroupsOmitted === 2,
  JSON.stringify({ failing: audited.runs.failing.length, stale: audited.runs.stale.length, dup: audited.runs.duplicateGroups.length }));
check('audit caps the version/part/contract/visual evidence',
  audited.versions.neverCited.length === 10 && audited.versions.neverCitedOmitted === 20 &&
  audited.versions.supersededUncited.length === 10 && audited.versions.supersededUncitedOmitted === 30 &&
  audited.parts.newestNeverValidated.length === 10 && audited.parts.newestNeverValidatedOmitted === 15 &&
  audited.contract.staleNodes.length === 10 && audited.contract.staleNodesOmitted === 2 &&
  audited.visual.missing.length === 10 && audited.visual.missingOmitted === 5);
check('audit caps unregistered files and assumes',
  audited.unregistered.files.length === 10 && audited.unregistered.filesOmitted === 20 &&
  audited.brief.assumed.length === 10 && audited.brief.assumedOmitted === 2);
check('audit keeps the verdict and names the opt-in',
  audited.verdict === 'excluded' && /includeDetails:true/.test(String(audited.note)), String(audited.note));
const auditedAll = await auditSurface.execute({ action: 'audit', args: { includeDetails: true } }, {});
check('audit includeDetails returns every finding and list',
  auditedAll.findings.length === auditFindings.length && auditedAll.runs.failing.length === 30 &&
  auditedAll.versions.neverCited.length === 30 && auditedAll.findingsOmitted === undefined);
const auditedThree = await auditSurface.execute({ action: 'audit', args: { maxItems: 3 } }, {});
check('audit maxItems caps every list',
  auditedThree.findings.length === 7 && auditedThree.runs.failing.length === 3 &&
  auditedThree.versions.neverCited.length === 3 && auditedThree.findingsOmitted === 32);
const smallAudit = {
  verdict: 'not-excluded', judgement: 'not-excluded', summary: 'ok',
  findings: [{ severity: 'blocked', code: 'b', detail: 'b' }, { severity: 'warn', code: 'w', detail: 'w' }],
  runs: { total: 1, failing: [], stale: [], retired: [], duplicateGroups: [], latestByKind: {} },
  versions: { total: 1, neverCited: [], currentUncited: [], supersededUncited: [], newest: 'v1', newestTimestamp: null },
  parts: { total: 1, retired: 0, newestNeverValidated: [] },
  contract: { name: null, interfaces: 0, kinematicInterfaces: 0, byCheck: {}, staleNodes: [], retiredNodes: [], geometryNewerThanCheck: false, revision: 0, hash: null, changedSinceCheck: false },
  visual: { required: false, checked: 0, missing: [], stale: [] },
  unregistered: { scanned: 0, files: [], exempt: [], missingExempt: [], truncated: false },
  brief: { manifest: false, present: false, processes: [], verify: [], assumed: [] },
};
const smallAuditSurface = buildCadDeliverSurface(new Map([[ 'delivery_audit', {
  name: 'delivery_audit', description: '', parameters: {},
  surface: { id: 'cad_deliver', action: 'audit', trim: trimDeliveryAudit },
  execute: async () => smallAudit,
} ]]));
const smallAuditOut = await smallAuditSurface.execute({ action: 'audit', args: {} }, {});
check('audit leaves a small reply untouched (no summary tax)',
  JSON.stringify(smallAuditOut) === JSON.stringify(smallAudit));

// ---------------------------------------------------------------------------
// cad_deliver.plan
// ---------------------------------------------------------------------------
const planRow = (i, status, check = 'printability') => ({
  id: `row-${i}`, target: `target-${i}`, check, why: `${status} reason ${i}`,
  status, evidence: { runId: `r${i}` }, where: { parts: [`p${i}`] },
  next: check === 'coaxial' ? 'cad_assembly({action:"check"})' : `cad_check({action:"${check}",args:{versionId:"v${i}"}})`,
});
let planId = 0;
const planRowsOf = (n, status, check) => Array.from({ length: n }, (_, i) => planRow(planId++, status, check));
const planRows = [
  ...planRowsOf(100, 'pass', 'printability'),
  ...planRowsOf(30, 'exempt', 'none'),
  ...planRowsOf(10, 'fail', 'validate_assembly'),
  ...planRowsOf(10, 'blocked', 'motion-clearance'),
  ...planRowsOf(25, 'unobserved', 'coaxial'),
  ...planRowsOf(16, 'unobserved', 'check_printability'),
  ...planRowsOf(16, 'unobserved', 'review_visual'),
  ...planRowsOf(8, 'unobserved', 'distance'),
  ...planRowsOf(2, 'unobserved', 'motion-clearance'),
  ...planRowsOf(3, 'warn', 'check_printability'),
];
const planFull = {
  planVerdict: 'excluded',
  corpusVerdict: 'excluded',
  process: 'fdm-pla-0.4',
  processSource: 'user',
  summary: { total: 220, pass: 100, warn: 3, fail: 10, blocked: 10, unobserved: 67, exempt: 30 },
  rows: planRows,
  gaps: [
    { code: 'g1', what: 'no printability run', why: 'printed part', next: 'cad_check({action:"printability"})' },
    { code: 'g2', what: 'no review', why: 'visual gate', next: 'cad_see({action:"review"})' },
  ],
  next: ['cad_check({action:"printability"})', 'cad_see({action:"review"})'],
  verification: { generatedAt: '2026-12-01T00:00:00Z', verdict: 'excluded', rows: [{ id: 'assembly', status: 'fail' }], findings: [], checks: [] },
};
const planTool = new Map([[ 'deliver', {
  name: 'deliver',
  description: 'fake delivery plan',
  parameters: {},
  surface: { id: 'cad_deliver', action: 'plan', trim: trimDeliveryPlan },
  execute: async () => planFull,
} ]]);
const planSurface = buildCadDeliverSurface(planTool);
const planned = await planSurface.execute({ action: 'plan', args: {} }, {});
check('plan keeps every hard row and two examples per check group',
  planned.rows.length === 32 && planned.rows.slice(0, 20).every((row) => row.status === 'fail' || row.status === 'blocked') &&
  planned.rows.slice(20).every((row) => row.status === 'unobserved' || row.status === 'warn') &&
  planned.rowsOmitted === 188,
  JSON.stringify({ rows: planned.rows.length, omitted: planned.rowsOmitted }));
check('plan groups attention by check so no category is hidden',
  planned.rowGroups.length === 6 &&
  planned.rowGroups.map((g) => `${g.status}:${g.check}:${g.count}`).join('|') ===
    'unobserved:coaxial:25|unobserved:check_printability:16|unobserved:review_visual:16|unobserved:distance:8|unobserved:motion-clearance:2|warn:check_printability:3',
  JSON.stringify(planned.rowGroups.map((g) => `${g.status}:${g.check}:${g.count}`)));
check('plan groups carry examples and a next template only when it is uniform',
  planned.rowGroups.every((g) => g.exampleIds.length === 2) &&
  planned.rowGroups[0].nextTemplate === 'cad_assembly({action:"check"})' &&
  planned.rowGroups.slice(1).every((g) => g.nextTemplate === undefined),
  JSON.stringify(planned.rowGroups));
check('plan summarizes the full board',
  planned.rowCounts?.total === 220 && planned.rowCounts?.pass === 100 && planned.rowCounts?.exempt === 30 &&
  planned.rowCounts?.fail === 10 && planned.rowCounts?.blocked === 10 &&
  planned.rowCounts?.unobserved === 67 && planned.rowCounts?.warn === 3 &&
  planned.rowCounts?.groups === 6 && planned.rowCounts?.shown === 32 && planned.rowCounts?.omitted === 188,
  JSON.stringify(planned.rowCounts));
check('plan keeps the verdicts and next actions',
  planned.planVerdict === 'excluded' && planned.corpusVerdict === 'excluded' && planned.next.length === 2);
check('plan note names the opt-in', /includeDetails:true/.test(String(planned.note)), String(planned.note));
const plannedAll = await planSurface.execute({ action: 'plan', args: { includeDetails: true } }, {});
check('plan includeDetails returns the full board',
  plannedAll.rows.length === 220 && plannedAll.rowsOmitted === undefined &&
  plannedAll.rowCounts === undefined && plannedAll.rowGroups === undefined);
const plannedOne = await planSurface.execute({ action: 'plan', args: { maxExamples: 1 } }, {});
check('plan maxExamples controls examples per group',
  plannedOne.rows.length === 26 && plannedOne.rowsOmitted === 194 &&
  plannedOne.rowGroups.every((g) => g.exampleIds.length === 1) &&
  plannedOne.rowCounts?.groups === 6);
const allPassPlan = {
  ...planFull,
  summary: { total: 5, pass: 5, warn: 0, fail: 0, blocked: 0, unobserved: 0, exempt: 0 },
  rows: Array.from({ length: 5 }, (_, i) => planRow(i, 'pass')),
  gaps: [], next: [],
};
const allPassSurface = buildCadDeliverSurface(new Map([[ 'deliver', {
  name: 'deliver', description: '', parameters: {},
  surface: { id: 'cad_deliver', action: 'plan', trim: trimDeliveryPlan },
  execute: async () => allPassPlan,
} ]]));
const allPassOut = await allPassSurface.execute({ action: 'plan', args: {} }, {});
check('plan on an all-pass board returns no rows but keeps the counts',
  allPassOut.rows.length === 0 && allPassOut.rowGroups.length === 0 &&
  allPassOut.rowCounts?.total === 5 && allPassOut.rowCounts?.pass === 5 &&
  allPassOut.rowsOmitted === 5);
const gapOnlyPlan = {
  ...planFull,
  summary: { total: 2, pass: 0, warn: 0, fail: 1, blocked: 1, unobserved: 0, exempt: 0 },
  rows: [planRow(0, 'fail'), planRow(1, 'blocked')],
  gaps: [], next: [],
};
const gapOnlySurface = buildCadDeliverSurface(new Map([[ 'deliver', {
  name: 'deliver', description: '', parameters: {},
  surface: { id: 'cad_deliver', action: 'plan', trim: trimDeliveryPlan },
  execute: async () => gapOnlyPlan,
} ]]));
const gapOnlyOut = await gapOnlySurface.execute({ action: 'plan', args: {} }, {});
check('plan leaves a gap-only board untouched (no summary tax)',
  JSON.stringify(gapOnlyOut) === JSON.stringify(gapOnlyPlan));

// Live wiring: the real tools.ts metadata must carry the trim, or the fake-tool
// test above would be testing a mechanism nothing uses.
const { registerCadTools } = await import('../src/host/tools.ts');
const { SURFACE_OPS } = await import('../src/host/surface.ts');
const liveTools = new Map();
const ctx = {
  tools: { register: (definition) => { liveTools.set(definition.name, definition); return () => {}; } },
  connection: { fetch: { register: () => (() => {}) } },
  attachments: { saveImages: async () => [] },
  reflect: { get: () => undefined },
  on: () => () => {},
  effect: (fn) => { try { fn(); } catch { /* ignore registration effects */ } },
  logger: { debug() {}, info() {}, warn() {}, error() {} },
};
registerCadTools(ctx);
const liveSurface = buildCadAssemblySurface(liveTools);
const validateOp = liveSurface[SURFACE_OPS]?.find((op) => op.op === 'validate');
check('the live cad_assembly.validate declares a trim', typeof validateOp?.trim === 'function');
const checkOp = liveSurface[SURFACE_OPS]?.find((op) => op.op === 'check');
check('the live cad_assembly.check declares a trim', typeof checkOp?.trim === 'function');
const liveSimulate = buildCadSimulateSurface(liveTools);
const motionOp = liveSimulate[SURFACE_OPS]?.find((op) => op.op === 'motion');
check('the live cad_simulate.motion declares a trim', typeof motionOp?.trim === 'function');
const liveDeliver = buildCadDeliverSurface(liveTools);
const auditOp = liveDeliver[SURFACE_OPS]?.find((op) => op.op === 'audit');
check('the live cad_deliver.audit declares a trim', typeof auditOp?.trim === 'function');
const planOp = liveDeliver[SURFACE_OPS]?.find((op) => op.op === 'plan');
check('the live cad_deliver.plan declares a trim', typeof planOp?.trim === 'function');

console.log(failed ? `\naccept-return-shape: ${failed} FAILURE(S)` : '\naccept-return-shape: PASS');
process.exit(failed ? 1 : 0);
