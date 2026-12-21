// Acceptance for the shared client assembly-path module (two consumers:
// exploded view + assembly-step animation): motion extraction + order plan.
//   node --experimental-strip-types scripts/accept-assembly-plan.mjs
import * as THREE from 'three';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

const { motionFromInsertion, resolveAssemblyPlan, resolveAssemblyTree } = await import('../src/client/assembly-path.ts');
const { buildAssemblyGroups } = await import('../src/client/assembly-groups.ts');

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

// resolveAssemblyTree: per-level metadata keeps each level's own order/steps.
{
  const rootSeq = {
    source: 'declared',
    steps: [{ step: 1, part: 'engine' }, { step: 2, part: 'screw' }],
  };
  const report = {
    insertions: [
      { part: 'engine', levelId: 'root', verdict: 'free', axisWorld: [0, 0, 1], entrySides: ['+'], clearedAt: 10 },
      { part: 'screw', levelId: 'root', verdict: 'free', axisWorld: [0, 0, 1], entrySides: ['+'], clearedAt: 4 },
      { part: 'rotor', levelId: 'engine', verdict: 'free', axisWorld: [0, 0, 1], entrySides: ['+'], clearedAt: 3 },
      { part: 'cap', levelId: 'engine', verdict: 'blocked-until', axisWorld: [0, 0, 1], entrySides: ['+'], clearedAt: 2, order: { step: 1, removedBefore: ['rotor'] } },
    ],
    assemblySequence: rootSeq,
    assemblyLevels: [
      { id: 'root', children: ['engine', 'screw'], assemblySequence: rootSeq },
      {
        id: 'engine', parent: 'root', children: ['rotor', 'cap'],
        assemblySequence: { source: 'check', steps: [{ step: 2, part: 'rotor' }, { step: 1, part: 'cap' }] },
      },
    ],
  };
  const treeBoxes = new Map([
    ['screw', box(4, 4, 8)], ['rotor', box(4, 4, 8)], ['cap', box(4, 4, 8)],
  ]);
  const tree = resolveAssemblyTree(report, ['screw', 'rotor', 'cap'], treeBoxes);
  check(tree.hierarchical && tree.levels.length === 2 &&
    tree.levels[0]?.id === 'root' && tree.levels[1]?.id === 'engine' &&
    tree.root.steps.map((s) => s.nodeId).join(',') === 'engine,screw',
    'root level keeps its own component/leaf order', JSON.stringify(tree.root.steps.map((s) => s.nodeId)));
  const engine = tree.root.units.engine;
  check(engine?.parent === 'root' &&
    engine.steps.map((s) => s.nodeId).join(',') === 'cap,rotor' &&
    engine.leafIds.join(',') === 'rotor,cap' &&
    engine.source === 'check',
    'component level resolves its internal sequence and leaf set', JSON.stringify(engine && {
      steps: engine.steps.map((s) => s.nodeId), leafIds: engine.leafIds, source: engine.source,
    }));
  check(tree.root.leafIds.includes('rotor') && tree.root.leafIds.includes('cap') &&
    tree.root.leafIds.includes('screw') &&
    tree.root.steps.find((s) => s.nodeId === 'engine')?.motion.span === 10,
    'component step motion uses the component box/cleared distance while leaves stay known');
  const legacy = resolveAssemblyTree({
    insertions: report.insertions.slice(0, 2).map((r) => ({ ...r, levelId: undefined })),
    assemblySequence: rootSeq,
  }, ['engine', 'screw'], treeBoxes);
  check(!legacy.hierarchical && legacy.root.units && Object.keys(legacy.root.units).length === 0 &&
    legacy.root.steps.length === 2,
    'a report without assemblyLevels stays on the legacy flat root plan');
}

// buildAssemblyGroups: step groups, component descendants, host followers, other.
{
  const report = {
    insertions: [
      { part: 'engine', levelId: 'root', verdict: 'free', axisWorld: [0, 0, 1], entrySides: ['+'], clearedAt: 10 },
      { part: 'screw', levelId: 'root', verdict: 'free', axisWorld: [0, 0, 1], entrySides: ['+'], clearedAt: 4 },
      { part: 'rotor', levelId: 'engine', verdict: 'free', axisWorld: [0, 0, 1], entrySides: ['+'], clearedAt: 3 },
      { part: 'cap', levelId: 'engine', verdict: 'free', axisWorld: [0, 0, 1], entrySides: ['+'], clearedAt: 2 },
    ],
    assemblySequence: { source: 'declared', steps: [{ step: 1, part: 'engine' }, { step: 2, part: 'screw' }] },
    assemblyLevels: [
      { id: 'root', children: ['engine', 'screw'], assemblySequence: { source: 'declared', steps: [{ step: 1, part: 'engine' }, { step: 2, part: 'screw' }] } },
      { id: 'engine', parent: 'root', children: ['rotor', 'cap'], assemblySequence: { source: 'check', steps: [{ step: 1, part: 'rotor' }, { step: 2, part: 'cap' }] } },
    ],
  };
  const nodes = [
    { id: 'rotor', name: '转子', attachedTo: undefined },
    { id: 'cap', name: '端盖', attachedTo: undefined },
    { id: 'screw', name: '螺钉', attachedTo: undefined },
    { id: 'washer', name: '垫圈', attachedTo: 'screw' },
    { id: 'decal', name: '标签', attachedTo: undefined },
  ];
  const grouping = buildAssemblyGroups(report, nodes, { levelNames: { engine: '机芯' } });
  check(grouping.stepCount === 2 && grouping.groups.length === 3 &&
    grouping.groups[0]?.kind === 'component' &&
    grouping.groups[0]?.name === '机芯' &&
    grouping.groups[0]?.memberIds.join(',') === 'rotor,cap' &&
    grouping.groups[1]?.kind === 'host' &&
    grouping.groups[1]?.memberIds.join(',') === 'screw,washer' &&
    grouping.groups[2]?.kind === 'other' &&
    grouping.groups[2]?.memberIds.join(',') === 'decal',
    'groups cover component leaves, host followers and leftover parts', JSON.stringify(grouping));
}

console.log(failures === 0 ? '\nOK' : `\n${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
