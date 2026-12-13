#!/usr/bin/env node
// Acceptance for the batch path planner (`planPaths`, engine half of agent
// planning): one worker call answers many candidates with free/blocked, the
// measured distance, the blockers and the twist peak.
//
//   node --experimental-strip-types scripts/accept-plan-paths.mjs
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeBinaryStl } from '../src/host/mesh.ts';
import { createProjectMarker, projectStores } from '../src/host/project.ts';
import { createPart, attachVersion } from '../src/host/parts.ts';
import { saveVersion } from '../src/host/version.ts';
import { planPaths } from '../src/host/plan-paths.ts';

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`PASS  ${name}${detail ? `  — ${detail}` : ''}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? `  — ${detail}` : ''}`); }
};

function boxStl(sx, sy, sz) {
  const hx = sx / 2, hy = sy / 2, hz = sz / 2;
  const v = [[-hx,-hy,-hz],[hx,-hy,-hz],[hx,hy,-hz],[-hx,hy,-hz],[-hx,-hy,hz],[hx,-hy,hz],[hx,hy,hz],[-hx,hy,hz]];
  const faces = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]];
  return Buffer.from(writeBinaryStl({
    vertProperties: new Float32Array(v.flat()),
    triVerts: new Uint32Array(faces.flat()),
  }));
}

const root = mkdtempSync(join(tmpdir(), 'plan-paths-'));
try {
  await createProjectMarker(root, 'plan-paths fixture');
  const project = projectStores(root);
  const base = await createPart(project.partStore, 'base', 'agent');
  const vBase = await saveVersion(project.store, {
    scadCode: 'cube([100,100,10], center=true);', stl: boxStl(100, 100, 10), userIntent: 'base', partId: base.id,
  });
  await attachVersion(project.partStore, base.id, vBase);
  const cover = await createPart(project.partStore, 'cover', 'agent');
  const vCover = await saveVersion(project.store, {
    scadCode: 'translate([0,0,30]) cube(10, center=true);', stl: boxStl(10, 10, 10), userIntent: 'cover', partId: cover.id,
  });
  await attachVersion(project.partStore, cover.id, vCover);
  const part = await createPart(project.partStore, 'part', 'agent');
  const vPart = await saveVersion(project.store, {
    scadCode: 'translate([0,0,25]) cube(10, center=true);', stl: boxStl(10, 10, 10), userIntent: 'part', partId: part.id,
    datumSet: { points: [], axes: [{ name: '轴', point: [0, 0, 0], dir: [0, 0, 1] }], planes: [], cylinders: [] },
  });
  await attachVersion(project.partStore, part.id, vPart);
  // Move the part up to z20..30 via node translate (the STL is at the origin).
  const manifest = {
    schemaVersion: 1, name: 'plan', unit: 'mm', up: 'z',
    root: {
      id: 'root', kind: 'assembly',
      children: [
        { id: 'base', kind: 'part', version: vBase, transform: { translate: [0, 0, 5] } },
        { id: 'part', kind: 'part', version: vPart, transform: { translate: [0, 0, 15] } },
        { id: 'cover', kind: 'part', version: vCover, transform: { translate: [0, 0, 30] } },
      ],
    },
  };
  const manifestPath = join(root, 'assembly.json');
  const { writeFileSync } = await import('node:fs');
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  // A pose part: check_assembly bakes it; plan_paths must use the same placement
  // instead of rejecting it (otherwise the search and the verdict disagree).
  const poseManifest = JSON.parse(JSON.stringify(manifest));
  const poseChild = poseManifest.root.children.find((c) => c.id === 'part');
  poseChild.transform.pose = { datum: '轴', angleDeg: 45 };
  const posePath = join(root, 'assembly-pose.json');
  writeFileSync(posePath, JSON.stringify(poseManifest, null, 2));
  // A group: the cover travels with `part`; searching the host must use the
  // union, and the member must not become a separate candidate.
  const groupManifest = JSON.parse(JSON.stringify(manifest));
  groupManifest.root.children.find((c) => c.id === 'cover').attachedTo = 'part';
  const groupPath = join(root, 'assembly-group.json');
  writeFileSync(groupPath, JSON.stringify(groupManifest, null, 2));
  // A root-level subassembly unit: its leaves are one body, and the leaves must
  // never be offered as separate candidates.
  const unitManifest = JSON.parse(JSON.stringify(manifest));
  const baseNode = unitManifest.root.children.find((c) => c.id === 'base');
  const partNode = unitManifest.root.children.find((c) => c.id === 'part');
  const coverNode = unitManifest.root.children.find((c) => c.id === 'cover');
  unitManifest.root.children = [
    baseNode,
    { id: 'sub', kind: 'assembly', children: [partNode, coverNode] },
  ];
  const unitPath = join(root, 'assembly-unit.json');
  writeFileSync(unitPath, JSON.stringify(unitManifest, null, 2));

  const t0 = Date.now();
  const rows = await planPaths(project.store, manifestPath, [
    { part: 'part', along: '轴', travelMm: 40, sides: ['+'] },
    { part: 'part', along: '轴', travelMm: 40, sides: ['-'] },
    { part: 'part', along: '轴', travelMm: 40, sides: ['+'], twistDeg: 45 },
    { part: 'part', along: '轴', travelMm: 40, sides: ['+'],
      poses: [{ part: 'cover', axis: [1, 0, 0], translateMm: 20 }] },
    { part: 'part', along: '轴', travelMm: 40, sides: ['+'], snapMaxMm3: 2000 },
    { part: 'part', along: '轴', travelMm: 40, sides: ['+'], snapMaxMm3: 1 },
    { part: 'part', along: '轴', travelMm: 30, sides: ['+'],
      poses: [{ part: 'cover', axis: [0, 0, 1], translateMm: 30 }] },
  ]);
  const ms = Date.now() - t0;
  const up = rows.find((r) => r.axis[2] > 0.9 && (r.poses ?? []).length === 0);
  const down = rows.find((r) => r.axis[2] < -0.9);
  const posed = rows.find((r) => (r.poses ?? []).length > 0);
  check('+Z is blocked by the cover at 5.5mm', up?.verdict === 'blocked' && Math.abs((up?.blockedAt ?? 0) - 5.5) < 0.01 && up?.by === 'cover',
    JSON.stringify(up));
  check('−Z is blocked by the base, with the distance', down?.verdict === 'blocked' && Math.abs((down?.blockedAt ?? 0) - 0.5) < 0.01 && down?.by === 'base',
    JSON.stringify(down));
  check('a posed candidate moves the cover aside and clears', posed?.verdict === 'free' && Math.abs((posed?.clearedAt ?? 0) - 25.5) < 0.01,
    JSON.stringify(posed));
  const snapped = rows.find((r) => (r.snapMeasuredMm3 ?? 0) > 0 && !r.warning);
  const snapWarn = rows.find((r) => /transient measured/.test(r.warning ?? ''));
  check('a straight snap candidate tolerates the transient and clears',
    snapped?.verdict === 'free' && Math.abs((snapped?.clearedAt ?? 0) - 25.5) < 0.01 && (snapped?.snapMeasuredMm3 ?? 0) > 900,
    JSON.stringify(snapped));
  check('an over-cap straight snap is free but warned', snapWarn?.verdict === 'free' && /snapFit declared 1(\.0)?mm3/.test(snapWarn?.warning ?? ''),
    snapWarn?.warning);
  const unobserved = rows.find((r) => r.verdict === 'unobserved');
check('a travel that ends inside the envelope is unobserved, with the reason',
  unobserved !== undefined && /inside the assembly envelope/.test(unobserved?.reason ?? ''),
  JSON.stringify(unobserved));
check('blockedAt is a sampled step and contactAt refines the first contact',
  up?.stepMm === 0.5 && (up?.contactAt ?? 99) < (up?.blockedAt ?? 0) && (up?.contactAt ?? 0) >= (up?.blockedAt ?? 0) - 0.5,
  JSON.stringify({ blockedAt: up?.blockedAt, contactAt: up?.contactAt, step: up?.stepMm }));
check('clearedAt is a sampled step and clearAt refines the first clear',
  posed?.stepMm === 0.5 && (posed?.clearAt ?? 0) < (posed?.clearedAt ?? 0) && (posed?.clearAt ?? 0) >= (posed?.clearedAt ?? 0) - 0.5,
  JSON.stringify({ clearedAt: posed?.clearedAt, clearAt: posed?.clearAt, step: posed?.stepMm }));
check('all seven candidates are answered in the same call', rows.length === 7, `${rows.length} rows`);
  // Backfill mode: '*' expands to every part that still needs a path. base and
  // cover have no datum, so they get world-axis candidates; part has '轴'.
  const backfill = await planPaths(project.store, manifestPath, [{ part: '*', travelMm: 40, sides: ['+'] }]);
  const backfillParts = new Set(backfill.map((r) => r.part));
  check('part:"*" expands to every part that still needs a path',
    backfillParts.has('base') && backfillParts.has('part') && backfillParts.has('cover') &&
      backfill.every((r) => r.verdict !== 'error'),
    JSON.stringify([...backfillParts]));
  check('a no-datum part gets world-axis candidates in backfill mode',
    backfill.some((r) => r.part === 'base' && Math.abs(r.axis[2]) > 0.9) &&
      backfill.some((r) => r.part === 'part' && Math.abs(r.axis[2]) > 0.9),
    JSON.stringify(backfill.filter((r) => r.part === 'base').slice(0, 2)));
  const poseRows = await planPaths(project.store, posePath, [{ part: 'part', along: '轴', travelMm: 40, sides: ['+'] }]);
  check('a transform.pose part is baked and searched, not rejected',
    poseRows.length === 1 && poseRows[0].verdict !== 'error' && Math.abs(poseRows[0].axis[2]) > 0.9,
    JSON.stringify(poseRows));
  const poseBackfill = await planPaths(project.store, posePath, [{ part: '*', travelMm: 40, sides: ['+'] }]);
  check('the pose part is included in backfill mode',
    poseBackfill.some((r) => r.part === 'part' && r.verdict !== 'error'),
    JSON.stringify(poseBackfill.filter((r) => r.part === 'part').slice(0, 2)));
  const groupRows = await planPaths(project.store, groupPath, [{ part: 'part', along: '轴', travelMm: 40, sides: ['+'] }]);
  check('a group host is searched as its union, not as the bare host',
    groupRows.length === 1 && groupRows[0].verdict !== 'error',
    JSON.stringify(groupRows));
  const groupBackfill = await planPaths(project.store, groupPath, [{ part: '*', travelMm: 40, sides: ['+'] }]);
  check('a group member is not offered as its own candidate',
    !groupBackfill.some((r) => r.part === 'cover') &&
      groupBackfill.some((r) => r.part === 'part' && r.verdict !== 'error'),
    JSON.stringify(groupBackfill.map((r) => r.part)));
  const unitRows = await planPaths(project.store, unitPath, [{ part: 'sub', axis: [0, 0, 1], travelMm: 40, sides: ['+'] }]);
  check('a subassembly unit is searched as one body',
    unitRows.length === 1 && unitRows[0].part === 'sub' && unitRows[0].verdict !== 'error',
    JSON.stringify(unitRows));
  const unitBackfill = await planPaths(project.store, unitPath, [{ part: '*', travelMm: 40, sides: ['+'] }]);
  check('a unit is searched at the root and its leaves at the unit level',
    unitBackfill.some((r) => r.part === 'sub' && r.verdict !== 'error') &&
      unitBackfill.some((r) => r.part === 'part' && r.verdict !== 'error') &&
      unitBackfill.some((r) => r.part === 'cover' && r.verdict !== 'error'),
    JSON.stringify(unitBackfill.map((r) => r.part)));
  const unitInternal = await planPaths(project.store, unitPath, [{ part: 'part', axis: [0, 0, 1], travelMm: 40, sides: ['+'] }]);
  check('a spec for a leaf is routed to its own level, not the root',
    unitInternal.length === 1 && unitInternal[0].part === 'part' && unitInternal[0].verdict !== 'error',
    JSON.stringify(unitInternal));
  console.log(`      one call, ${rows.length} candidates: ${ms}ms`);

  // Tool path: the agent calls cad_assembly action=plan_paths (surface facade);
  // the tool resolves the manifest and returns the same table.
  const { registerCadTools } = await import('../src/host/tools.ts');
  const tools = new Map();
  registerCadTools({
    tools: { register: (def) => { tools.set(def.name, def); } },
    attachments: { saveImages: async (items) => items.map((it) => ({ kind: 'stub', name: it.name })) },
    reflect: { get: () => undefined }, on: () => {},
  });
  const exec = { agent: { session: { header: { id: `plan-${process.pid}-${Date.now()}`, cwd: root } } } };
  await tools.get('init_project').execute({ dir: root }, exec);
  const tool = await tools.get('plan_paths').execute({
    manifestPath,
    specs: [{ part: 'part', along: '轴', travelMm: 40, sides: ['+'],
      poses: [{ part: 'cover', axis: [1, 0, 0], translateMm: 20 }] }],
  }, exec);
  check('the plan_paths tool returns the table (with the pose) and the necessary-only scope',
    tool?.paths?.length === 1 && tool.paths[0]?.verdict === 'free'
      && (tool.paths[0]?.poses ?? []).length === 1 && /NECESSARY ONLY/.test(tool?.scope ?? ''),
    JSON.stringify(tool?.paths?.[0] ?? tool));
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log(`\n${fail === 0 ? 'OK' : `${fail} FAILURE(S)`}`);
process.exit(fail === 0 ? 0 : 1);
