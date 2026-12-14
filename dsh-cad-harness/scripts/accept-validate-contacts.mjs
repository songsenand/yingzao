#!/usr/bin/env node
// `validate_assembly` contacts: a declared seat/sliding face is closer than the
// process clearance ON PURPOSE. Contact downgrades too_tight to ok, but never
// excuses penetration; the threshold stays the caller's.
//
//   node --experimental-strip-types scripts/accept-validate-contacts.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeBinaryStl } from '../src/host/mesh.ts';

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'cad-validate-contacts-'));

const { validateAssembly } = await import('../src/host/assembly.ts');

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`PASS  ${name}${detail ? `  — ${detail}` : ''}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? `  — ${detail}` : ''}`); }
};

function box(sx, sy, sz, z) {
  const hx = sx / 2, hy = sy / 2, hz = sz / 2;
  const v = [[-hx,-hy,-hz],[hx,-hy,-hz],[hx,hy,-hz],[-hx,hy,-hz],[-hx,-hy,hz],[hx,-hy,hz],[hx,hy,hz],[-hx,hy,hz]]
    .map(([x, y, zz]) => [x, y, zz + z]);
  const f = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]];
  return new Uint8Array(writeBinaryStl({
    vertProperties: new Float32Array(v.flat()),
    triVerts: new Uint32Array(f.flat()),
  }));
}

const touching = [
  { name: 'a', stl: box(10, 10, 10, 5) },
  { name: 'b', stl: box(10, 10, 10, 15) },
];
const plain = await validateAssembly(touching, 0.75, 1e-3);
const plainPair = plain.pairs.find((p) => p.partA === 'a' || p.partB === 'a');
check('without a contact declaration a 0mm seat is too_tight',
  plain.overallStatus === 'fail' && plain.pairs.some((p) => p.status === 'too_tight'), JSON.stringify(plain.pairs));

const withContact = await validateAssembly(touching, 0.75, 1e-3, [{ a: 'a', b: 'b' }]);
const contactPair = withContact.pairs.find((p) => p.partA === 'a' || p.partB === 'a');
check('a declared contact pair is ok, not too_tight',
  withContact.overallStatus === 'pass' && contactPair?.status === 'ok' && contactPair?.contact === true, JSON.stringify(withContact.pairs));
check('the threshold is unchanged; the contact is recorded separately',
  withContact.intentionalContacts === 1 && withContact.thresholdMm === 0.75, JSON.stringify({ n: withContact.intentionalContacts, t: withContact.thresholdMm }));

const overlapping = [
  { name: 'a', stl: box(10, 10, 10, 5) },
  { name: 'b', stl: box(10, 10, 10, 14) }, // 1mm into a
];
const penetrated = await validateAssembly(overlapping, 0.75, 1e-3, [{ a: 'a', b: 'b' }]);
check('contact never excuses interference (the pair still fails)',
  penetrated.overallStatus === 'fail' && penetrated.pairs.some((p) => p.status === 'interference'), JSON.stringify(penetrated.pairs));

const wrongPair = await validateAssembly(touching, 0.75, 1e-3, [{ a: 'a', b: 'nope' }]);
check('a contact pair that names no real pair exempts nothing',
  wrongPair.overallStatus === 'fail' && wrongPair.intentionalContacts === 0, JSON.stringify({ status: wrongPair.overallStatus, n: wrongPair.intentionalContacts }));

console.log(fail === 0 ? '\ncontacts: PASS' : `\ncontacts: ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
