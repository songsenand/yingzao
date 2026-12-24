#!/usr/bin/env node
// Gross feature sanity is separate from the process verdict. A 0.05 mm plate is
// below the 0.1 mm floor: the printability verdict may be excluded, but the
// report must also say "likely units/parameter/generation error", which is what
// would have caught the 0.01 mm gear teeth. A 2 mm plate must not get the flag.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveRuntimeDir, venvPython } from './lib/runtime-dir.mjs';
import { openVersionStore } from '../src/host/version.ts';
import { checkPrintability } from '../src/host/inspect.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const localRuntime = resolveRuntimeDir(REPO);
if (!process.env.DSH_CAD_PYTHON_ROOT?.trim()) process.env.DSH_CAD_PYTHON_ROOT = localRuntime;
const py = venvPython(localRuntime);
const root = mkdtempSync(join(tmpdir(), 'geometry-sanity-'));
const versions = join(root, 'cad-data', 'versions');
mkdirSync(versions, { recursive: true });
for (const [id, thickness] of [['v001', 0.05], ['v002', 2.0]]) {
  const dir = join(versions, id);
  mkdirSync(dir, { recursive: true });
  execFileSync(py, ['-c',
    `import trimesh; trimesh.creation.box(extents=[20,20,${thickness}]).export(r"${join(dir, 'model.stl')}")`,
  ], { stdio: 'inherit' });
  writeFileSync(join(dir, 'datums.json'), JSON.stringify({ points: [], axes: [], planes: [], cylinders: [] }));
}
let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
};
const store = openVersionStore(join(root, 'cad-data'));
const thin = await checkPrintability(store, { versionId: 'v001', wallMinMm: 1.2, samples: 600 });
check(thin.geometrySanity?.verdict === 'suspicious' && thin.geometrySanity?.rule === 'gross-feature-floor',
  'a 0.05 mm feature gets the gross sanity flag', JSON.stringify(thin.geometrySanity));
check(thin.geometrySanity?.measuredMm === thin.minWallMm && (thin.minWallMm ?? 1) < 0.1,
  'the flag carries the measured value and the 0.1 mm floor', JSON.stringify({ measured: thin.minWallMm, floor: thin.geometrySanity?.floorMm }));
check(thin.findings.some((f) => f.includes('几何自检') && /单位|参数/.test(f)),
  'the finding says this is likely a units/parameter error, not just printability');
const thick = await checkPrintability(store, { versionId: 'v002', wallMinMm: 1.2, samples: 600 });
check(thick.geometrySanity === undefined, 'a 2.0 mm feature is not flagged', JSON.stringify(thick.geometrySanity));
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
