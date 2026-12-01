#!/usr/bin/env node
// Acceptance for appearance ownership v0 (2026-12-01).
//
// What this guards: "appearance part vs structural part" is NOT a part label.
// The declaration lives on a functional group (budget.json `groups[].exposure`)
// and the measurement lives on the geometry (visibility). This script pins the
// comparison rules, the boundaries, and the one thing that must never happen:
// a mismatch silently changing a verdict or dropping an unknown declaration.
//
//   node scripts/accept-appearance-exposure.mjs
import { reconcileExposure, EXPOSURE_THRESHOLDS } from '../src/host/appearance-exposure.ts';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

const parts = [
  { id: 'shell', group: 'front' },
  { id: 'rib', group: 'frame' },
  { id: 'screw', group: 'frame' },      // purchased: no finding, must stay "unmeasured"
];
const findings = [
  { part: 'shell', visibleSharpMm: 10, hiddenSharpMm: 90 },
  { part: 'rib', visibleSharpMm: 80, hiddenSharpMm: 20 },
];

// 1. omitted exposure = mixed, both judged, never a conflict.
{
  const r = reconcileExposure([{ id: 'front' }, { id: 'frame' }], parts, findings);
  check(r.groups.every((g) => g.declared === 'mixed'), 'omitted exposure is mixed');
  check(r.conflicts.length === 0, 'mixed never conflicts');
  check(r.declaredGroups === 0, 'omitted declarations are not counted as declared', String(r.declaredGroups));
  check(r.groups[0].measured.visibleShare === 0.1, 'visible share = visible/(visible+hidden)', String(r.groups[0].measured.visibleShare));
}

// 2. exterior but hidden -> conflict.
{
  const r = reconcileExposure([{ id: 'front', exposure: 'exterior' }], parts, findings);
  check(r.conflicts.length === 1, 'exterior + 10% visible -> one conflict');
  check(r.conflicts[0]?.kind === 'exterior-hidden', 'and the kind names it', r.conflicts[0]?.kind);
  check(r.declaredGroups === 1, 'explicit declaration is counted', String(r.declaredGroups));
}

// 3. internal but visible -> conflict.
{
  const r = reconcileExposure([{ id: 'frame', exposure: 'internal' }], parts, findings);
  check(r.conflicts.length === 1, 'internal + 80% visible -> one conflict');
  check(r.conflicts[0]?.kind === 'internal-visible', 'and the kind names it', r.conflicts[0]?.kind);
}

// 4. boundaries are strict, and match the documented thresholds.
{
  check(EXPOSURE_THRESHOLDS.exteriorHiddenBelow === 0.25, 'exterior threshold is 0.25');
  check(EXPOSURE_THRESHOLDS.internalVisibleAbove === 0.5, 'internal threshold is 0.50');
  const at = (visible) => reconcileExposure(
    [{ id: 'g', exposure: 'exterior' }],
    [{ id: 'p', group: 'g' }],
    [{ part: 'p', visibleSharpMm: visible, hiddenSharpMm: 100 - visible }],
  );
  check(at(25).conflicts.length === 0, 'exterior at exactly 25% does not conflict');
  check(at(24).conflicts.length === 1, 'exterior at 24% conflicts');
  const inside = (visible) => reconcileExposure(
    [{ id: 'g', exposure: 'internal' }],
    [{ id: 'p', group: 'g' }],
    [{ part: 'p', visibleSharpMm: visible, hiddenSharpMm: 100 - visible }],
  );
  check(inside(50).conflicts.length === 0, 'internal at exactly 50% does not conflict');
  check(inside(51).conflicts.length === 1, 'internal at 51% conflicts');
}

// 5. a group with no judged member is reported, not silently green.
{
  const r = reconcileExposure([{ id: 'frame', exposure: 'internal' }],
    [{ id: 'screw', group: 'frame' }], []);
  check(r.groups[0].measured === null, 'no judged member -> measured null');
  check(r.conflicts.length === 0, 'and no conflict is invented');
  check(r.groups[0].parts.length === 1, 'the member is still named');
}

// 6. purchased/reference members are listed as unmeasured, never counted.
{
  const r = reconcileExposure([{ id: 'frame' }], parts, findings);
  const frame = r.groups.find((g) => g.id === 'frame');
  check(frame.measured.judgedParts === 1, 'only the judged member counts', String(frame.measured.judgedParts));
  check(frame.measured.unmeasuredParts.includes('screw'), 'the unjudged member is named as unmeasured');
}

// 7. an unknown exposure value is not dropped and does not exempt anything.
{
  const r = reconcileExposure([{ id: 'front', exposure: 'EXTERNAL' }], parts, findings);
  check(r.groups[0].declared === 'mixed', 'unknown value falls back to mixed');
  check(r.groups[0].declaredRaw === 'EXTERNAL', 'and the raw value is kept', String(r.groups[0].declaredRaw));
  check(r.conflicts.length === 0, 'unknown value does not invent a conflict');
}

// 8. one conflicting group does not contaminate the other.
{
  const r = reconcileExposure(
    [{ id: 'front', exposure: 'exterior' }, { id: 'frame', exposure: 'mixed' }],
    parts, findings,
  );
  check(r.conflicts.length === 1 && r.conflicts[0].group === 'front', 'only the offending group conflicts');
  check(r.groups.find((g) => g.id === 'frame').conflict === undefined, 'mixed group stays clean');
}

// 9. empty groups: no crash, nothing claimed.
{
  const r = reconcileExposure([], parts, findings);
  check(r.groups.length === 0 && r.conflicts.length === 0, 'no groups -> empty report');
  check(typeof r.note === 'string' && r.note.length > 0, 'the report always carries its note');
}

console.log(failures === 0
  ? '\nALL PASS — appearance ownership v0 is consistent'
  : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
