#!/usr/bin/env node
// Acceptance: stale-evidence / premise warnings are about CURRENT evidence.
//
// Audit history is retained in `audit.runs.stale`, but a run whose citations
// are entirely superseded/retired (or that a newer run already superseded) must
// not keep asking for an exception on every delivery. Current and mixed
// current+old runs still warn. Also pins the two whyNext branches that used to
// fall through to "did not match a known rule".
//
//   node scripts/accept-stale-history.mjs
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { projectStores } = await import('../src/host/project.ts');
const { ensurePart, attachVersion } = await import('../src/host/parts.ts');
const { saveVersion } = await import('../src/host/version.ts');
const { recordVisualReview } = await import('../src/host/visual-review.ts');
const { beginRun } = await import('../src/host/runs.ts');
const { auditDelivery } = await import('../src/host/delivery-audit.ts');
const { auditExport } = await import('../src/host/export-gate.ts');
const { whyNext } = await import('../src/host/verify/findings.ts');

let failed = 0;
const check = (ok, label, detail = '') => {
  if (ok) console.log(`  PASS ${label}`);
  else { failed++; console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
};

const cubeStl = (size) => {
  const h = size / 2;
  const v = [[-h,-h,-h],[h,-h,-h],[h,h,-h],[-h,h,-h],[-h,-h,h],[h,-h,h],[h,h,h],[-h,h,h]];
  const faces = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]];
  const buf = Buffer.alloc(84 + 12 * 50);
  buf.write('stale-history cube fixture', 0, 'ascii');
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
};

async function projectWithVersions() {
  const root = mkdtempSync(join(tmpdir(), 'cad-stale-history-'));
  const project = projectStores(root);
  const part = await ensurePart(project.partStore, '支架', 'agent');
  const v1 = await saveVersion(project.store, {
    scadCode: 'cube([10,10,10], center=true);', stl: cubeStl(10), userIntent: 'old geometry', partId: part.id,
  });
  await attachVersion(project.partStore, part.id, v1);
  const v2 = await saveVersion(project.store, {
    scadCode: 'cube([10,10,12], center=true);', stl: cubeStl(12), userIntent: 'current geometry', partId: part.id,
  });
  await attachVersion(project.partStore, part.id, v2);
  await recordVisualReview({
    store: project.store, versionId: v2, views: ['top', 'iso'],
    note: 'reviewed current cube', source: 'review_visual',
  });
  mkdirSync(join(root, 'assembly'), { recursive: true });
  writeFileSync(join(root, 'assembly', 'assembly.json'), JSON.stringify({
    schemaVersion: 1, name: 'history', unit: 'mm', up: 'z',
    root: {
      id: 'root', name: 'history', kind: 'assembly',
      children: [{ id: 'a', name: '支架', kind: 'part', version: v2 }],
      interfaces: [],
    },
  }, null, 2));
  return { root, project, v1, v2 };
}

async function stalePremiseRun(project, versionId, id, { profileOnly = false } = {}) {
  const writer = await beginRun(project.runStore, { kind: 'printability', title: id });
  await writer.json('report.json', {
    verdict: 'pass',
    profiles: profileOnly ? [{ profileId: 'fdm-pla-0.4', profileHash: 'deadbeef' }] : [],
  });
  return await writer.commit({
    status: 'pass', judgement: 'not-excluded', summary: id, sourceVersionIds: [versionId],
    witness: {
      dependsOn: {
        ...(profileOnly ? { profiles: [{ id: 'fdm-pla-0.4', hash: 'deadbeef' }] } : {}),
        ...(profileOnly ? {} : { checker: { kind: 'printability', version: '0.0.0-stale', hash: 'stale-checker' } }),
      },
    },
  });
}

console.log('whyNext branches\n');
{
  const premise = whyNext('premise-stale');
  const profile = whyNext('profile-premise-stale');
  check(premise.why.join(' ').includes('premise') && !/did not match a known rule/.test(premise.why.join(' ')),
    'premise-stale has a real explanation, not the unknown-code fallback', JSON.stringify(premise));
  check(profile.why.join(' ').includes('profile') && !/did not match a known rule/.test(profile.why.join(' ')),
    'profile-premise-stale has a real explanation, not the unknown-code fallback', JSON.stringify(profile));
}

console.log('\nhistorical runs are not current delivery warnings\n');
{
  const { root, project, v1, v2 } = await projectWithVersions();
  try {
    const old = await stalePremiseRun(project, v1, 'r-old', { profileOnly: true });
    // A current green run keeps the corpus moving.
    const clean = await beginRun(project.runStore, { kind: 'physics', title: 'current green' });
    await clean.commit({ status: 'pass', summary: 'stable', hasGeometry: false, sourceVersionIds: [v2] });

    const audit = await auditDelivery(project, { manifestPath: join(root, 'assembly', 'assembly.json') });
    check(audit.runs.stale.some((r) => r.id === old.id),
      'history remains visible in structured runs.stale', JSON.stringify(audit.runs.stale));
    check(!audit.findings.some((f) => f.code === 'stale-evidence'),
      'a run citing only superseded geometry does NOT produce a stale-evidence warning',
      JSON.stringify(audit.findings.filter((f) => f.code === 'stale-evidence')));
    check(!audit.findings.some((f) => f.code === 'premise-stale' || f.code === 'profile-premise-stale'),
      'a historical run with stale checker/profile premises does NOT produce a delivery warning',
      JSON.stringify(audit.findings.filter((f) => f.code.includes('premise-stale'))));

    const gate = await auditExport(project);
    const historicalCodes = new Set(['stale-evidence', 'premise-stale', 'profile-premise-stale']);
    check(!gate.findings.some((f) => historicalCodes.has(f.code)),
      'the full export gate does not surface a historical stale/premise finding',
      JSON.stringify(gate.findings.filter((f) => historicalCodes.has(f.code))));
    check(!gate.unexplained.some((f) => historicalCodes.has(f.code)),
      'and none of those historical codes needs an evidence-exception',
      JSON.stringify(gate.unexplained.filter((f) => historicalCodes.has(f.code))));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

console.log('\ncurrent premise runs still warn\n');
{
  const { root, project, v1, v2 } = await projectWithVersions();
  try {
    const old = await stalePremiseRun(project, v1, 'r-old', { profileOnly: true });
    const currentProfile = await stalePremiseRun(project, v2, 'r-profile', { profileOnly: true });
    const currentChecker = await stalePremiseRun(project, v2, 'r-checker');
    const mixed = await beginRun(project.runStore, { kind: 'physics', title: 'mixed citations' });
    await mixed.commit({ status: 'pass', summary: 'old+new', hasGeometry: false, sourceVersionIds: [v1, v2] });

    const audit = await auditDelivery(project, { manifestPath: join(root, 'assembly', 'assembly.json') });
    check(!audit.findings.some((f) => f.code === 'stale-evidence'),
      'a mixed current+old citation is history, not a stale-evidence warning',
      JSON.stringify(audit.findings.filter((f) => f.code === 'stale-evidence')));
    const premise = audit.findings.find((f) => f.code === 'premise-stale');
    check(premise?.severity === 'warn' && premise.detail.includes(currentChecker.id) && !premise.detail.includes(old.id),
      'current checker-premise staleness still warns and excludes history', JSON.stringify(premise));
    const profile = audit.findings.find((f) => f.code === 'profile-premise-stale');
    check(profile?.severity === 'warn' && profile.detail.includes(currentProfile.id) && !profile.detail.includes(old.id),
      'current profile-premise staleness still warns and excludes history', JSON.stringify(profile));
    check(audit.runs.stale.some((r) => r.id === old.id) && audit.runs.stale.some((r) => r.id === mixed.id),
      'historical and mixed runs remain listed in runs.stale for audit');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

console.log(failed ? `\naccept-stale-history: ${failed} FAILURE(S)` : '\naccept-stale-history: PASS');
process.exit(failed ? 1 : 0);
