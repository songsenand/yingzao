#!/usr/bin/env node
// Evidence lifecycle: stale runs are identified by delivery_audit and can be
// retired in ONE batch call. This is the loop that previously took N retire calls.
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { projectStores } from '../src/host/project.ts';
import { ensurePart, attachVersion } from '../src/host/parts.ts';
import { saveVersion } from '../src/host/version.ts';
import { beginRun, listRuns } from '../src/host/runs.ts';
import { deliveryAuditValue } from '../src/host/deliver-audit-value.ts';
import { registerCadTools } from '../src/host/tools.ts';

let failures = 0;
const check = (ok, label, detail = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`); };

function cubeStl(side) {
  const h = side / 2;
  const v = [
    [-h,-h,-h],[h,-h,-h],[h,h,-h],[-h,h,-h],
    [-h,-h,h],[h,-h,h],[h,h,h],[-h,h,h],
  ];
  const faces = [
    [0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],
    [1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7],
  ];
  const buf = Buffer.alloc(84 + 12 * 50);
  buf.write('dsh batch-retire cube fixture', 0);
  buf.writeUInt32LE(12, 80);
  let o = 84;
  for (const [i, j, k] of faces) {
    const a = v[i], b = v[j], c = v[k];
    const u = [b[0]-a[0], b[1]-a[1], b[2]-a[2]];
    const w = [c[0]-a[0], c[1]-a[1], c[2]-a[2]];
    let n = [u[1]*w[2]-u[2]*w[1], u[2]*w[0]-u[0]*w[2], u[0]*w[1]-u[1]*w[0]];
    const len = Math.hypot(...n) || 1;
    n = n.map((x) => x / len);
    for (const p of [n, a, b, c]) for (const x of p) { buf.writeFloatLE(x, o); o += 4; }
    o += 2;
  }
  return buf;
}

const workspace = mkdtempSync(join(tmpdir(), 'batch-retire-'));
const project = projectStores(workspace);
const part = await ensurePart(project.partStore, '支架', 'agent');
const v1 = await saveVersion(project.store, {
  scadCode: 'cube([10,10,10], center=true);', stl: cubeStl(10), userIntent: 'v1',
  datums: [{ name: '角点', point: [5, 5, 5] }], partId: part.id,
});
await attachVersion(project.partStore, part.id, v1);
const v2 = await saveVersion(project.store, {
  scadCode: 'cube([12,12,12], center=true);', stl: cubeStl(12), userIntent: 'v2',
  datums: [{ name: '角点', point: [6, 6, 6] }], partId: part.id,
});
await attachVersion(project.partStore, part.id, v2);
mkdirSync(join(workspace, 'assembly'), { recursive: true });
writeFileSync(join(workspace, 'assembly', 'assembly.json'), JSON.stringify({
  schemaVersion: 1, name: 'batch-retire', unit: 'mm', up: 'z',
  root: {
    id: 'root', name: 'batch-retire', kind: 'assembly',
    children: [{ id: 'a', name: '支架', kind: 'part', version: v2 }],
    interfaces: [],
  },
}, null, 2));
const r1 = await beginRun(project.runStore, { kind: 'physics', title: 'old 1', sourceVersionIds: [v1] });
await r1.commit({ status: 'pass', summary: 'old 1', hasGeometry: false, sourceVersionIds: [v1] });
const r2 = await beginRun(project.runStore, { kind: 'physics', title: 'old 2', sourceVersionIds: [v1] });
await r2.commit({ status: 'pass', summary: 'old 2', hasGeometry: false, sourceVersionIds: [v1] });

const audit = await deliveryAuditValue(project, { manifestPath: join(workspace, 'assembly', 'assembly.json') });
const candidates = audit.runs?.retireCandidates?.runIds ?? [];
check(candidates.includes(r1.id) && candidates.includes(r2.id), 'the audit names both stale runs as retire candidates', JSON.stringify(candidates));
check(/runIds/.test(audit.runs.retireCandidates.call), 'the audit carries a batch-call hint');

const tools = new Map();
const ctx = {
  tools: { register: (def) => { tools.set(def.name, def); } },
  attachments: { saveImages: async (items) => items.map((it) => ({ kind: 'stub', name: it.name })) },
  reflect: { get: () => undefined }, on: () => {},
};
registerCadTools(ctx);
const exec = { agent: { session: { header: { id: `batch-retire-${process.pid}-${Date.now()}`, cwd: workspace } } } };
await tools.get('init_project').execute({ dir: workspace }, exec);
const result = await tools.get('retire_run').execute({
  runIds: [r1.id, r2.id], reason: 'stale geometry; kept as history',
}, exec);
check(result.runIds?.length === 2 && result.results?.length === 2, 'one call retires both runs', JSON.stringify(result));
check(result.retiredCount === 2 && result.activeCount === 0, 'both are retired and none remain active');
check((await listRuns(project.runStore)).every((r) => r.retiredAt), 'both runs carry the retired state in the corpus');
const after = await deliveryAuditValue(project, { manifestPath: join(workspace, 'assembly', 'assembly.json') });
check((after.runs?.stale ?? []).length === 0, 'the stale list is empty after the batch retire', JSON.stringify(after.runs?.stale));
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
