#!/usr/bin/env node
// The overlay moved from the runtime payload to the data dir. This test pins the
// one-time migration: an old `$DSH_HOME/cad/runtime/user-site` is still read, and
// a writable runtime moves it to `$DSH_HOME/cad/user-site` without losing a package.
//
// It uses fake `.dist-info` records (no pip, no network, no interpreter), so it is
// fast enough to run in the default chain.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'cad-overlay-move-'));
process.env.DSH_HOME = home;
process.env.DSH_CAD_PYTHON_ROOT = join(home, 'cad', 'runtime');
delete process.env.DSH_CAD_USER_SITE;
delete process.env.DSH_CAD_OVERRIDE_SITE;

let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  PASS ${name}`);
  else { failed++; console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};

try {
  const { pythonOverlayDir, readPythonOverlay } = await import('../src/host/python-runtime.ts');
  const legacy = join(home, 'cad', 'runtime', 'user-site');
  const next = join(home, 'cad', 'user-site');
  const dist = join(legacy, 'six-1.17.0.dist-info');
  mkdirSync(dist, { recursive: true });
  writeFileSync(join(dist, 'METADATA'), 'Name: six\nVersion: 1.17.0\n');
  writeFileSync(join(legacy, 'six.py'), 'VERSION = "1.17.0"\n');

  check('the default overlay is now $DSH_HOME/cad/user-site', pythonOverlayDir() === next, pythonOverlayDir());
  check('the legacy overlay exists before the read', existsSync(legacy));

  const overlay = await readPythonOverlay();
  check('a legacy package is still visible through the read fallback',
    overlay.packages.some((p) => p.name === 'six' && p.version === '1.17.0'), JSON.stringify(overlay.packages));
  check('a writable runtime migrates the legacy dir to the data dir',
    existsSync(next) && !existsSync(legacy), `${next} exists=${existsSync(next)}; legacy exists=${existsSync(legacy)}`);
  check('the overlay reports the new dir', overlay.dir === next, overlay.dir);
  check('no legacy fallback is reported after a successful move', overlay.legacyDir === undefined, String(overlay.legacyDir));
} finally {
  rmSync(home, { recursive: true, force: true });
}

console.log(failed ? `\naccept-python-overlay-move: ${failed} FAILURE(S)` : '\naccept-python-overlay-move: PASS');
process.exit(failed ? 1 : 0);
