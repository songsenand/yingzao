// Acceptance for the machine object (T2.5).
//
// The assembly manifest is the project's own statement of what the machine is;
// the navigator shows it as ONE object instead of scattering its runs across four
// run categories. This checks the reduction, not the pixels:
//   node  scripts/accept-machine.mjs
const { parseMachine } = await import('../src/client/assembly.ts');

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

// The toy-balance shape: nested assemblies, duplicate part instances, transforms.
const doc = {
  name: 'toy-pan-balance 玩具托盘天平',
  root: {
    id: 'machine',
    kind: 'assembly',
    children: [
      { id: 'base', kind: 'part', part: '底座立柱', version: 'v001' },
      {
        id: 'beamGroup',
        kind: 'assembly',
        children: [
          { id: 'beam', kind: 'part', part: '横梁', version: 'v003', transform: { translate: [0, 0, 101] } },
          { id: 'stirrupL', kind: 'part', part: '吊架', version: 'v029' },
          { id: 'stirrupR', kind: 'part', part: '吊架', version: 'v029' },
        ],
      },
      { id: 'emptyGroup', kind: 'assembly', children: [] },
    ],
  },
};

const m = parseMachine(doc);
check(m !== null, 'a manifest with part nodes produces a machine');
check(m?.name === 'toy-pan-balance 玩具托盘天平', 'the machine keeps the manifest name', m?.name);
check(m?.nodes.length === 4, 'nested assemblies contribute their nodes (4)', String(m?.nodes.length));
check(m?.distinctParts === 3, 'duplicate instances count once in distinctParts (3)', String(m?.distinctParts));
check(m?.nodes.filter((n) => n.part === '吊架').length === 2, 'two hanger INSTANCES stay two nodes');
check(m?.levels.length === 3 &&
  m.levels[0]?.id === 'machine' && !m.levels[0]?.parent &&
  m.levels[0]?.children.join(',') === 'base,beamGroup,emptyGroup' &&
  m.levels[1]?.id === 'beamGroup' && m.levels[1]?.parent === 'machine' &&
  m.levels[1]?.children.join(',') === 'beam,stirrupL,stirrupR' &&
  m.levels[2]?.id === 'emptyGroup' && m.levels[2]?.children.length === 0,
  'the manifest assembly levels are kept as a tree (root + nested + empty)',
  JSON.stringify(m?.levels));
check(m?.nodes[0]?.levelId === 'machine' &&
  m?.nodes.find((n) => n.id === 'beam')?.levelId === 'beamGroup' &&
  m?.nodes.find((n) => n.id === 'stirrupL')?.levelId === 'beamGroup',
  'each part node says which assembly level directly owns it',
  JSON.stringify(m?.nodes.map((n) => [n.id, n.levelId])));
check(m?.nodes[0]?.version === 'v001', 'a node keeps its pinned version', String(m?.nodes[0]?.version));
// The whole-machine 3D preview needs the authored placement, not just the name.
const beam = m?.nodes.find((n) => n.part === '横梁');
check(JSON.stringify(beam?.translate) === '[0,0,101]', 'a node keeps its translate for the 3D preview',
  JSON.stringify(beam?.translate));
const rotated = parseMachine({
  root: { kind: 'assembly', children: [
    { id: 'a', kind: 'part', part: '甲', version: 'v001', transform: { rotate: [0, 0, 90] } },
    { id: 'b', kind: 'part', part: '乙', version: 'v001', transform: { translate: [0, 0] } },
  ] },
});
check(JSON.stringify(rotated?.nodes[0]?.rotate) === '[0,0,90]', 'a node keeps its rotate',
  JSON.stringify(rotated?.nodes[0]?.rotate));
check(rotated?.nodes[1]?.translate === undefined, 'a malformed translate is dropped, not half-read',
  JSON.stringify(rotated?.nodes[1]?.translate));

check(parseMachine({ root: { kind: 'assembly', children: [] } }) === null, 'an empty assembly is NOT a machine');
check(parseMachine({}) === null, 'a payload without a root is null');
check(parseMachine(null) === null, 'null is null');
check(
  parseMachine({ root: { kind: 'assembly', children: [{ id: 'x', kind: 'part', part: '  ' }] } }) === null,
  'a node with a blank part name does not invent a part',
);
// microscope5's shape: the part is named `name`, not `part`. Reading only `part`
// made a valid manifest look like "no machine" in the panel.
const named = parseMachine({
  name: '显微镜',
  root: { kind: 'assembly', children: [{ id: 'base', kind: 'part', name: '底座', version: 'v001' }] },
});
check(named?.nodes[0]?.part === '底座', 'a node that names its part in `name` is understood', named?.nodes[0]?.part);
check(named?.name === '显微镜', 'the machine name still comes from the document', named?.name);
const both = parseMachine({ root: { kind: 'part', id: 'x', part: '甲', name: '乙' } });
check(both?.nodes[0]?.part === '甲', 'when both fields exist, `part` wins (the older, more specific field)');

// The contract tab needs the declared wording, not just how many lines it has.
const contracted = parseMachine({
  name: '有契约的机器',
  root: {
    id: 'm', kind: 'assembly',
    interfaces: [
      { id: '1', a: 'base.top', b: 'arm.bottom', type: '贴合', severity: 'hard',
        tolerance: { min: -0.2, max: 0.2 }, nominal: { quantity: '距离', value: 0 },
        check: 'distance', note: '紧固' },
      { id: '2', a: 'base.side', b: 'arm.side', type: '间隙', severity: 'intent' },
    ],
    children: [{ kind: 'part', part: '甲', version: 'v001' }],
  },
});
check(contracted?.contract.interfaces === 2 && contracted.interfaces.length === 2,
  'interface rows survive the reduction (2)', String(contracted?.interfaces.length));
check(contracted?.contract.withTolerance === 1, 'the tolerance count still matches the rows');
check(contracted?.interfaces[0]?.a === 'base.top' && contracted.interfaces[0]?.b === 'arm.bottom',
  'an interface keeps its endpoint pair');
check(JSON.stringify(contracted?.interfaces[0]?.tolerance) === '{"min":-0.2,"max":0.2}',
  'an interface keeps its tolerance', JSON.stringify(contracted?.interfaces[0]?.tolerance));
check(contracted?.interfaces[1]?.tolerance === undefined,
  'an interface without tolerance says so by absence, not a fake zero');

const fallback = parseMachine({ root: { id: 'machine', children: [{ kind: 'part', part: '甲' }] } });
check(fallback?.name === 'machine', 'no name anywhere falls back to the root id', fallback?.name);
check(fallback?.nodes[0]?.version === null, 'a node without a version says null, not empty string');

console.log(failures ? `\nFAILED (${failures})` : '\nOK');
process.exit(failures ? 1 : 0);
