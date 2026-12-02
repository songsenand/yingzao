#!/usr/bin/env node
// Acceptance for the appearance repair loop, measurement half (2026-12-02).
//
// What this pins: comparing two appearance runs is per-part, has a declared dead
// band, never invents cluster identity, and never turns "no change" into
// "improved". The tool wrapper and the real end-to-end run are checked
// separately; this is the arithmetic that the delta depends on.
//
//   node scripts/accept-appearance-delta.mjs
import { computeAppearanceDelta } from '../src/host/appearance-delta.ts';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

const report = (visible, findings = []) => ({
  judgement: {
    visibleSharpMm: visible,
    visibleSharpPerKmm2: 1,
    hiddenShare: 0.1,
    findings,
  },
});
const part = (name, visibleSharpMm, version = 'v001') => ({ part: name, version, visibleSharpMm });

// 1. identical runs -> zero, nothing called improved/regressed.
{
  const r = computeAppearanceDelta('r001', report(100, [part('a', 60), part('b', 40)]), report(100, [part('a', 60), part('b', 40)]));
  check(r.overall.visibleSharpMm.delta === 0, 'identical runs -> overall delta 0');
  check(r.improved.length === 0 && r.regressed.length === 0, 'identical runs -> nothing improved/regressed');
  check(r.perPart.every((p) => p.deltaMm === 0), 'identical runs -> every part delta 0');
}

// 2. improvement and regression are signed and named.
{
  const r = computeAppearanceDelta('r001', report(100, [part('a', 60), part('b', 40)]), report(70, [part('a', 30), part('b', 40)]));
  check(r.overall.visibleSharpMm.delta === -30, 'improvement -> overall negative', String(r.overall.visibleSharpMm.delta));
  check(r.improved.length === 1 && r.improved[0] === 'a', 'improvement -> names the part', r.improved.join(','));
  check(r.regressed.length === 0, 'improvement -> no regression invented');
}
{
  const r = computeAppearanceDelta('r001', report(100, [part('a', 60)]), report(130, [part('a', 90)]));
  check(r.overall.visibleSharpMm.delta === 30, 'regression -> overall positive');
  check(r.regressed.length === 1 && r.regressed[0] === 'a', 'regression -> names the part');
}

// 3. the dead band is declared and strict.
{
  check(computeAppearanceDelta('r', report(10, [part('a', 10)]), report(10, [part('a', 9.6)])).improved.length === 0,
    '0.4 mm change is inside the 0.5 mm dead band');
  check(computeAppearanceDelta('r', report(10, [part('a', 10)]), report(10, [part('a', 9.4)])).improved.length === 1,
    '0.6 mm change is a real improvement');
  const r = computeAppearanceDelta('r', report(10, [part('a', 10)]), report(10, [part('a', 9.4)]));
  check(r.epsilonMm === 0.5, 'the dead band is reported, not hidden', String(r.epsilonMm));
}

// 4. parts that appear or disappear are named, never silently zeroed.
{
  const r = computeAppearanceDelta('r001', report(100, [part('old', 100)]), report(40, [part('new', 40)]));
  check(r.added.includes('new'), 'new part is named', r.added.join(','));
  check(r.removed.includes('old'), 'removed part is named', r.removed.join(','));
  check(r.perPart.find((p) => p.part === 'new').deltaMm === null, 'one-sided part has no delta');
}

// 5. a version change with the same number is not an improvement.
{
  const r = computeAppearanceDelta('r001', report(100, [part('a', 100, 'v001')]), report(100, [part('a', 100, 'v002')]));
  check(r.improved.length === 0, 'version bump alone is not an improvement');
  const a = r.perPart.find((p) => p.part === 'a');
  check(a.versionBefore === 'v001' && a.versionAfter === 'v002', 'versions are reported on both sides');
}

// 6. overall falls back to the sum of findings when the judgement total is absent.
{
  const r = computeAppearanceDelta('r001',
    { judgement: { findings: [part('a', 12.34)] } },
    { judgement: { findings: [part('a', 10.04)] } });
  check(r.overall.visibleSharpMm.before === 12.3 && r.overall.visibleSharpMm.after === 10, 'fallback sums and rounds to 0.1',
    `${r.overall.visibleSharpMm.before} -> ${r.overall.visibleSharpMm.after}`);
}

// 7. perPart is ordered by absolute change (the reader wants the big movers first).
{
  const r = computeAppearanceDelta('r001',
    report(100, [part('small', 10), part('big', 50), part('flat', 40)]),
    report(80, [part('small', 8), part('big', 32), part('flat', 40)]));
  check(r.perPart[0].part === 'big', 'largest change sorts first', r.perPart.map((p) => p.part).join('>'));
}

// 8. empty reports are not a crash and not a fake pass.
{
  const r = computeAppearanceDelta('r001', {}, {});
  check(r.overall.visibleSharpMm.delta === null, 'no data -> delta null, not 0');
  check(r.perPart.length === 0 && r.improved.length === 0, 'no data -> no invented parts');
}

console.log(failures === 0
  ? '\nALL PASS — appearance delta is consistent'
  : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
