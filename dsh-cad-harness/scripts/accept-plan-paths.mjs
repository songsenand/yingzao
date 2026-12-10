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
      ],
    },
  };
  const manifestPath = join(root, 'assembly.json');
  const { writeFileSync } = await import('node:fs');
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

  const t0 = Date.now();
  const rows = await planPaths(project.store, manifestPath, [
    { part: 'part', along: '轴', travelMm: 30, sides: ['+'] },
    { part: 'part', along: '轴', travelMm: 30, sides: ['-'] },
    { part: 'part', along: '轴', travelMm: 30, sides: ['+'], twistDeg: 45 },
  ]);
  const ms = Date.now() - t0;
  const up = rows.find((r) => r.axis[2] > 0.9);
  const down = rows.find((r) => r.axis[2] < -0.9);
  check('+Z is free (the part sits above the base)', up?.verdict === 'free', JSON.stringify(up));
  check('−Z is blocked by the base, with the distance', down?.verdict === 'blocked' && Math.abs((down?.blockedAt ?? 0) - 0.5) < 0.01 && down?.by === 'base',
    JSON.stringify(down));
  check('a twist candidate is answered in the same call', rows.length === 3, `${rows.length} rows`);
  console.log(`      one call, 3 candidates: ${ms}ms`);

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
    specs: [{ part: 'part', along: '轴', travelMm: 30, sides: ['+'] }],
  }, exec);
  check('the plan_paths tool returns the table and the necessary-only scope',
    tool?.paths?.length === 1 && tool.paths[0]?.verdict === 'free' && /NECESSARY ONLY/.test(tool?.scope ?? ''),
    JSON.stringify(tool?.paths?.[0] ?? tool));
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log(`\n${fail === 0 ? 'OK' : `${fail} FAILURE(S)`}`);
process.exit(fail === 0 ? 0 : 1);
