// Acceptance for the shared client assembly-path module (two consumers:
// exploded view + assembly-step animation): motion extraction + order plan.
//   node --experimental-strip-types scripts/accept-assembly-plan.mjs
import * as THREE from 'three';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

const { motionFromInsertion, resolveAssemblyPlan } = await import('../src/client/assembly-path.ts');

const box = (x, y, z) => new THREE.Box3(
  new THREE.Vector3(-x / 2, -y / 2, -z / 2), new THREE.Vector3(x / 2, y / 2, z / 2));

// motionFromInsertion
{
  const m = motionFromInsertion({
    part: 'housing', verdict: 'free', axisWorld: [0, 0, 1], entrySides: ['-'], clearedAt: 5,
  }, box(10, 10, 20));
  check(m?.dir.z === -1 && m?.span === 20, 'axisWorld + entrySide "-" gives a negative dir; span is at least the part extent',
    JSON.stringify({ dir: m?.dir.toArray(), span: m?.span }));
}
{
  const m = motionFromInsertion({
    part: 'pin', verdict: 'blocked-until', removalDirection: [0, 0, 1], clearedAt: 30,
    twist: { angleDeg: -42, axisPoint: [0, 0, 5], axisDir: [0, 0, 1] },
    unseatMm: 2, retract: { axis: [1, 0, 0], distanceMm: 4 },
  });
  check(m?.verdict === 'blocked-until' && m?.dir.z === 1 && m?.span === 30 &&
    m?.twist?.angleDeg === -42 && m?.unseatMm === 2 && m?.retract?.distanceMm === 4,
    'twist/unseat/retract phases survive extraction', JSON.stringify({ twist: m?.twist, unseat: m?.unseatMm, retract: m?.retract }));
  check(motionFromInsertion({ part: 'x', verdict: 'blocked', clearedAt: 3 }) === null,
    'blocked rows are not playable');
  check(motionFromInsertion({ part: 'x', verdict: 'free' }) === null,
    'no clearedAt means no playable motion');
}

// resolveAssemblyPlan: declared order
{
  const boxes = new Map([
    ['A', box(4, 4, 8)], ['B', box(4, 4, 8)], ['C', box(4, 4, 8)],
  ]);
  const report = {
    insertions: [
      { part: 'A', verdict: 'free', removalDirection: [0, 0, 1], clearedAt: 6 },
      { part: 'B', verdict: 'blocked-until', removalDirection: [0, 0, -1], clearedAt: 10, order: { step: 1, removedBefore: ['A'] } },
      { part: 'C', verdict: 'blocked', clearedAt: 2, reason: 'hits base' },
    ],
    assemblySequence: { source: 'declared', steps: [{ step: 2, part: 'A' }, { step: 1, part: 'B' }] },
  };
  const plan = resolveAssemblyPlan(report, ['A', 'B', 'C'], boxes);
  check(plan.source === 'declared' && plan.steps.map((s) => s.nodeId).join(',') === 'B,A',
    'declared assemblySequence is authoritative and sorted by step', JSON.stringify(plan.steps.map((s) => s.nodeId)));
  check(plan.unavailable.length === 1 && plan.unavailable[0].nodeId === 'C',
    'blocked rows are listed as unavailable with their reason');
}
// resolveAssemblyPlan: legacy report fallback (no assemblySequence)
{
  const report = {
    insertions: [
      { part: 'A', verdict: 'free', axisWorld: [0, 0, 1], entrySides: ['+'], clearedAt: 6 },
      { part: 'B', verdict: 'blocked-until', axisWorld: [0, 0, 1], entrySides: ['+'], clearedAt: 10, order: { step: 1, removedBefore: ['A'] } },
    ],
  };
  const plan = resolveAssemblyPlan(report, ['A', 'B']);
  check(plan.source === 'legacy' && plan.steps.map((s) => s.nodeId).join(',') === 'B,A',
    'a report without assemblySequence falls back to the removal relation (marked legacy)',
    JSON.stringify({ source: plan.source, steps: plan.steps.map((s) => s.nodeId) }));
  const issues = resolveAssemblyPlan({
    insertions: [{ part: 'A', verdict: 'free', clearedAt: 6 }],
    assemblySequence: { source: 'check', steps: [{ step: 1, part: 'A' }], issues: ['declared order rejected'] },
  }, ['A']);
  check(issues.source === 'check' && issues.issues.length === 1,
    'issues from a rejected declaration are carried to the UI');
}

console.log(failures === 0 ? '\nOK' : `\n${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
