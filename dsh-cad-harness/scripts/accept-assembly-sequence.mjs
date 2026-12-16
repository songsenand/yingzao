// Acceptance for the explicit assembly order (assemblySequence):
//   - manifest/schema structure: only assembly nodes, array of unique direct-child ids
//   - buildAssemblySequence: declared order coverage + blocked-until witness constraints;
//     absent declaration derives from the validated removal sequence (reverse);
//   - applyInsertionResults: issues fail the check; sequence lands on the report.
//
//   node --experimental-strip-types scripts/accept-assembly-sequence.mjs

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

const { validateManifest } = await import('../src/host/manifest.ts');
const { buildAssemblySequence, applyInsertionResults } = await import('../src/host/insertions.ts');

const row = (part, extra = {}) => ({
  part, version: null, by: 'assumed', axisWorld: [0, 0, 1], travelMm: 10,
  verdict: 'free', entrySides: ['+'], clearedAt: 5, ...extra,
});
const A = row('A');
const B = row('B', { verdict: 'blocked-until', clearedAt: 12, order: { step: 1, removedBefore: ['A'] } });

// ── manifest structure ──────────────────────────────────────────────────────
const base = () => ({
  schemaVersion: 1,
  root: {
    id: 'root', kind: 'assembly', name: 'root',
    children: [
      { id: 'a', kind: 'part', name: 'A', version: 'v001', insertions: [{ axis: [0, 0, 1], travelMm: 10 }] },
      { id: 'b', kind: 'part', name: 'B', version: 'v002', insertions: [{ axis: [0, 0, 1], travelMm: 10 }] },
    ],
  },
});
const seqPaths = (m) => validateManifest(m).filter((i) => String(i.path).includes('assemblySequence')).map((i) => i.path);
{
  const m = base(); m.root.assemblySequence = ['b', 'a'];
  check(seqPaths(m).length === 0, 'a valid per-level assemblySequence passes the manifest validator', JSON.stringify(validateManifest(m)));
  const absent = base();
  check(seqPaths(absent).length === 0, 'an absent assemblySequence is allowed (check fills source:"check")');
  const onPart = base(); onPart.root.children[0].assemblySequence = ['a'];
  check(seqPaths(onPart).length > 0, 'assemblySequence on a part node is refused');
  const dup = base(); dup.root.assemblySequence = ['a', 'a'];
  check(seqPaths(dup).some((p) => p.endsWith('/1')), 'duplicate installation step is refused');
  const unknown = base(); unknown.root.assemblySequence = ['a', 'ghost'];
  check(seqPaths(unknown).some((p) => p.endsWith('/1')), 'non-child id in assemblySequence is refused');
  const nonArray = base(); nonArray.root.assemblySequence = 'a,b';
  check(seqPaths(nonArray).length > 0, 'non-array assemblySequence is refused');
}

// ── declared order ──────────────────────────────────────────────────────────
{
  const ok = buildAssemblySequence(['B', 'A'], [A, B], [{ step: 0, name: 'A' }, { step: 1, name: 'B' }]);
  check(ok.source === 'declared' && ok.issues === undefined &&
    ok.steps.map((s) => `${s.step}:${s.part}`).join(',') === '1:B,2:A',
    'declared order that puts the blocked part before its blocker is accepted', JSON.stringify(ok));
}
{
  const bad = buildAssemblySequence(['A', 'B'], [A, B], [{ step: 0, name: 'A' }, { step: 1, name: 'B' }]);
  check(bad.source === 'check' && (bad.issues ?? []).some((s) => /installs "B" after "A"/.test(s)),
    'declared order violating removedBefore is rejected and reported', JSON.stringify(bad));
  check(bad.steps.map((s) => s.part).join(',') === 'B,A',
    'rejected declaration falls back to the derived order for playback', JSON.stringify(bad.steps));
}
{
  const missing = buildAssemblySequence(['B'], [A, B]);
  check((missing.issues ?? []).some((s) => /omits installation step "A"/.test(s)),
    'declared order must cover every installable step', JSON.stringify(missing.issues));
  const extra = buildAssemblySequence(['B', 'A', 'ghost'], [A, B]);
  check((extra.issues ?? []).some((s) => /"ghost"/.test(s)),
    'declared order may not list a non-step id', JSON.stringify(extra.issues));
  const blocked = row('C', { verdict: 'blocked', clearedAt: undefined });
  const incl = buildAssemblySequence(['B', 'A', 'C'], [A, B, blocked]);
  check((incl.issues ?? []).some((s) => /"C"/.test(s)),
    'blocked parts are not installable steps', JSON.stringify(incl.issues));
}

// ── derived order ───────────────────────────────────────────────────────────
{
  const d = buildAssemblySequence(undefined, [A, B], [{ step: 0, name: 'A' }, { step: 1, name: 'B' }]);
  check(d.source === 'check' && d.steps.map((s) => `${s.step}:${s.part}`).join(',') === '1:B,2:A',
    'absent declaration derives the assembly order as the reverse removal sequence', JSON.stringify(d));
  const partial = buildAssemblySequence(undefined, [A, B], [{ step: 1, name: 'B' }]);
  check(partial.steps.map((s) => s.part).join(',') === 'B,A',
    'derived order appends installable steps missing from the removal sequence', JSON.stringify(partial.steps));
  const none = buildAssemblySequence(undefined, []);
  check(none.source === 'check' && none.steps.length === 0, 'no installable rows gives an empty sequence');
}

// ── report wiring / status ──────────────────────────────────────────────────
{
  const report = (overallStatus = 'pass') => ({ overallStatus, summary: {} });
  const r1 = report();
  applyInsertionResults(r1, [A, B], undefined, buildAssemblySequence(undefined, [A, B], [{ step: 0, name: 'A' }, { step: 1, name: 'B' }]));
  check(r1.assemblySequence?.steps.length === 2 && r1.overallStatus === 'pass',
    'applyInsertionResults writes assemblySequence and keeps a pass', `${r1.overallStatus}`);
  const r2 = report();
  applyInsertionResults(r2, [A, B], undefined, buildAssemblySequence(['A', 'B'], [A, B]));
  check(r2.overallStatus === 'fail' && (r2.assemblySequence?.issues ?? []).length > 0,
    'a rejected declared sequence fails the check', `${r2.overallStatus}`);
}

console.log(failures === 0 ? '\nOK' : `\n${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
