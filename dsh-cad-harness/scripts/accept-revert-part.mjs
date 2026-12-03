#!/usr/bin/env node
// Acceptance for "one part, one version" and for rolling ONE part back.
//
// Two promises under test:
//   1. a contract cannot cite two versions of the same part (writer refuses, the
//      delivery audit blocks a hand-edited file);
//   2. a rollback is an ADDITION (new version, byte copy) that re-points every
//      contract node of the part in the same call, and refuses whenever a
//      dependency would be left half-old (retired part, variant, mixed contract,
//      merged body, lost datum, non-solid mesh).
//
//   node scripts/accept-revert-part.mjs
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { projectStores } from '../src/host/project.ts';
import { ensurePart, attachVersion, retirePart } from '../src/host/parts.ts';
import { saveVersion, listVersions } from '../src/host/version.ts';
import { beginRun } from '../src/host/runs.ts';
import { writeAssemblyContract } from '../src/host/assembly-contract.ts';
import { auditDelivery } from '../src/host/delivery-audit.ts';
import { revertPartVersion } from '../src/host/revert.ts';
import { writeBinaryStl } from '../src/host/mesh.ts';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
};
const refusal = async (fn, pattern, label) => {
  try {
    await fn();
    check(false, label, 'no error thrown');
  } catch (e) {
    check(pattern.test(String(e?.message ?? e)), label, String(e?.message ?? e).slice(0, 180));
  }
};

/** A closed 12-triangle box (watertight, one body). */
const boxStl = (dx = 1, dy = 1, dz = 1) => {
  const v = [0, 0, 0, dx, 0, 0, dx, dy, 0, 0, dy, 0, 0, 0, dz, dx, 0, dz, dx, dy, dz, 0, dy, dz];
  const t = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  return writeBinaryStl({ vertProperties: new Float32Array(v), triVerts: new Uint32Array(t) });
};
/** One triangle: an open surface, so the generate gate must reject it. */
const openStl = () => writeBinaryStl({ vertProperties: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), triVerts: new Uint32Array([0, 1, 2]) });

async function bareProject(name) {
  const root = await mkdtemp(join(tmpdir(), `revert-${name}-`));
  await mkdir(join(root, 'assembly'), { recursive: true });
  return { root, project: projectStores(root) };
}

async function addVersion(project, part, n, opts = {}) {
  const id = await saveVersion(project.store, {
    scadCode: `cube(${n});`,
    stl: opts.stl ?? boxStl(n, n, n),
    userIntent: `v${n}`,
    partId: part.id,
    backend: { kernel: 'openscad' },
    ...(opts.source ? { source: opts.source } : {}),
  });
  await attachVersion(project.partStore, part.id, id);
  return id;
}

const rootNode = (children, interfaces = []) => ({ id: 'root', name: 'revert-test', kind: 'assembly', children, interfaces });
const manifestOf = (children, interfaces = []) => ({
  schemaVersion: 1, name: 'revert-test', unit: 'mm', up: 'z', root: rootNode(children, interfaces),
});

async function createContract(project, children, interfaces = []) {
  return writeAssemblyContract(project, {
    mode: 'create', expectedRevision: 0, reason: 'test contract', root: rootNode(children, interfaces),
  });
}

const partNode = (id, name, version) => ({ id, name, kind: 'part', version });
const versionEntry = async (project, id) =>
  (JSON.parse(await readFile(join(project.root, 'manifest.json'), 'utf8')).versions ?? []).find((v) => v.id === id);

console.log('one part one version + part rollback acceptance\n');

// ── 1. the writer refuses a mixed contract ─────────────────────────────────
{
  const { project } = await bareProject('writer');
  const part = await ensurePart(project.partStore, 'yoke');
  const v1 = await addVersion(project, part, 1);
  const v2 = await addVersion(project, part, 2);

  await refusal(
    () => createContract(project, [partNode('a', '输入叉', v1), partNode('b', '输出叉', v2)]),
    /one part, one version/,
    'two versions of one part are refused at the writer',
  );

  const same = await createContract(project, [partNode('a', '输入叉', v2), partNode('b', '输出叉', v2)]);
  check(same.changed === true, 'the same version on two instances is accepted (two instances, one part)');

  const other = await ensurePart(project.partStore, 'pin');
  const v3 = await addVersion(project, other, 3);
  const merged = await writeAssemblyContract(project, {
    mode: 'merge', expectedRevision: 1, reason: 'add a second part',
    root: { id: 'root', children: [partNode('c', '销', v3)] },
  });
  check(merged.changed === true, 'a different part may carry its own version');
}

// ── 2. the audit blocks a hand-edited mixed contract ───────────────────────
{
  const { root, project } = await bareProject('audit');
  const part = await ensurePart(project.partStore, 'yoke');
  const v1 = await addVersion(project, part, 1);
  const v2 = await addVersion(project, part, 2);
  // Written by hand, no seal: exactly the bypass the writer cannot prevent.
  await writeFile(join(root, 'assembly/assembly.json'), JSON.stringify(manifestOf([
    partNode('a', '输入叉', v1), partNode('b', '输出叉', v2),
  ]), null, 2));
  const audit = await auditDelivery(project, { scanPaths: [], visualReview: 'off' });
  const finding = audit.findings.find((f) => f.code === 'mixed-part-versions');
  check(finding?.severity === 'blocked', 'a hand-edited mixed contract is a blocked audit finding', JSON.stringify(finding ?? null).slice(0, 160));
}

// ── 3. the rollback: new version, every node re-pointed ────────────────────
{
  const { root, project } = await bareProject('happy');
  const part = await ensurePart(project.partStore, 'yoke');
  const v1 = await addVersion(project, part, 1);
  const v2 = await addVersion(project, part, 2);
  await createContract(project, [partNode('a', '输入叉', v2), partNode('b', '输出叉', v2)]);
  const run = await beginRun(project.runStore, { kind: 'printability', title: 'v2 screen' });
  await run.commit({ status: 'pass', judgement: 'not-excluded', summary: 'v2 ok', sourceVersionIds: [v2] });

  const preview = await revertPartVersion(project, { versionId: v1, dryRun: true });
  check(preview.dryRun === true && preview.newVersion === 'v003', 'dryRun predicts the new version without writing', JSON.stringify(preview.newVersion));
  check((await listVersions(project.store)).length === 2, 'dryRun creates no version');
  check(!(await readFile(join(root, 'cad-data/journal.jsonl')).catch(() => null)), 'dryRun writes no journal');

  const res = await revertPartVersion(project, { versionId: v1, reason: 'v2 加厚后干涉' });
  check(res.newVersion === 'v003' && res.fromVersion === v2, 'a new version replaces the contract version', `${res.fromVersion} → ${res.newVersion}`);
  check(res.repointed.length === 2, 'both instances are re-pointed', JSON.stringify(res.repointed));

  const manifest = JSON.parse(await readFile(join(root, 'assembly/assembly.json'), 'utf8'));
  check(manifest.root.children.every((c) => c.version === res.newVersion), 'the contract cites the new version on every node');

  const entry = await versionEntry(project, res.newVersion);
  check(entry?.parentVersion === v2, 'the new version parents the old head', String(entry?.parentVersion));
  check(entry?.source?.kind === 'revert' && entry?.source?.fromVersionId === v1, 'the version records what it rolled back to', JSON.stringify(entry?.source ?? null));
  const bytes = [v1, res.newVersion].map((id) => null);
  const v1Bytes = await readFile(join(project.root, 'versions', v1, 'model.stl'));
  const newBytes = await readFile(join(project.root, 'versions', res.newVersion, 'model.stl'));
  check(Buffer.compare(v1Bytes, newBytes) === 0, 'the geometry is a byte copy of the target');

  const journal = await readFile(join(root, 'cad-data/journal.jsonl'), 'utf8');
  const line = JSON.parse(journal.trim().split('\n').pop());
  check(line.from === v2 && line.to === res.newVersion && line.reason === 'v2 加厚后干涉', 'the journal holds one line with from/to/reason', JSON.stringify(line));

  check(res.staleKinds.includes('printability'), 'the replaced version\'s evidence is named as stale', JSON.stringify(res.staleKinds));
  check((await listVersions(project.store)).length === 3, 'the old versions stay (history is append-only)');
}

// ── 4. refusals ─────────────────────────────────────────────────────────────
{
  const { root, project } = await bareProject('retired');
  const part = await ensurePart(project.partStore, 'yoke');
  const v1 = await addVersion(project, part, 1);
  const v2 = await addVersion(project, part, 2);
  await createContract(project, [partNode('a', 'A', v2)]);
  await retirePart(project.partStore, part.id, { reason: 'no longer in the design' });
  await refusal(() => revertPartVersion(project, { versionId: v1 }), /retired/, 'a retired part is not rolled back');
  void root;
}
{
  const { project } = await bareProject('variant');
  const inContract = await ensurePart(project.partStore, 'yoke');
  const v1 = await addVersion(project, inContract, 1);
  const v2 = await addVersion(project, inContract, 2);
  await createContract(project, [partNode('a', 'A', v2)]);
  const variant = await ensurePart(project.partStore, 'experiment');
  const x1 = await addVersion(project, variant, 3);
  await addVersion(project, variant, 4);
  await refusal(() => revertPartVersion(project, { versionId: x1 }), /no node in the contract/, 'a part outside the contract is a variant, not a rollback');
  void v1;
}
{
  const { root, project } = await bareProject('mixed');
  const part = await ensurePart(project.partStore, 'yoke');
  const v1 = await addVersion(project, part, 1);
  const v2 = await addVersion(project, part, 2);
  await writeFile(join(root, 'assembly/assembly.json'), JSON.stringify(manifestOf([
    partNode('a', '输入叉', v1), partNode('b', '输出叉', v2),
  ]), null, 2));
  await refusal(() => revertPartVersion(project, { versionId: v1 }), /mixes versions/, 'a mixed contract must be fixed before any rollback');
}
{
  const { project } = await bareProject('merged');
  const part = await ensurePart(project.partStore, 'yoke');
  const v1 = await addVersion(project, part, 1);
  const v2 = await addVersion(project, part, 2);
  await createContract(project, [partNode('a', 'A', v2)]);
  const kinematic = await ensurePart(project.partStore, 'merged-body');
  await addVersion(project, kinematic, 3, {
    source: { kind: 'merged', from: [{ name: 'yoke', versionId: v2 }], at: new Date().toISOString() },
  });
  await refusal(() => revertPartVersion(project, { versionId: v1 }), /merged version/, 'a merged body built from the replaced version blocks the rollback');
}
{
  const { project } = await bareProject('mesh');
  const part = await ensurePart(project.partStore, 'yoke');
  const v1 = await addVersion(project, part, 1);
  const v2 = await addVersion(project, part, 2);
  await createContract(project, [partNode('a', 'A', v2)]);
  const bad = await addVersion(project, part, 3, { stl: openStl() });
  await addVersion(project, part, 4);
  await refusal(() => revertPartVersion(project, { versionId: bad }), /not watertight/, 'a target that would fail the generate gate is refused');
}

console.log(failures ? `\naccept-revert-part: ${failures} FAILURE(S)` : '\naccept-revert-part: OK');
process.exit(failures === 0 ? 0 : 1);
