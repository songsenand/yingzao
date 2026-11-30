#!/usr/bin/env node
// Offline-source and status contracts for `dsh-cad-provision`:
//
//   1. `--python=off` is a real off switch (no download, exit 0).
//   2. `--from-python` is hash-checked against the lock; a wrong file fails
//      BEFORE any network is touched and names both the env var and the hash.
//   3. `--cadquery --check` reports "missing" as a status (exit 1), not a crash,
//      when the pack root is empty.
//
// No network and no real installs: this is the guard that "offline" and
// "not installed" are classified, not guessed.

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PROVISION = fileURLToPath(new URL('./provision.mjs', import.meta.url));
let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

const work = await mkdtemp(join(tmpdir(), 'python-source-'));
const env = (home) => ({ ...process.env, DSH_HOME: home });
const run = (home, args, extra = {}) => spawnSync(process.execPath, [PROVISION, '--json', ...args], {
  encoding: 'utf8', timeout: 60000, env: { ...env(home), ...extra },
});
const parse = (r) => { try { return JSON.parse(r.stdout); } catch { return null; } };

try {
  const off = run(join(work, 'off-home'), ['--python=off']);
  check(off.status === 0 && parse(off)?.python?.skipped === true, '--python=off exits 0 and reports skipped', `${off.status}`);

  const bad = join(work, 'not-a-pbs.tar.gz');
  await writeFile(bad, 'this is not the pinned archive\n');
  const mismatch = run(join(work, 'archive-home'), ['--python', '--from-python', bad]);
  const payload = parse(mismatch);
  const reason = String(payload?.python?.reason ?? '');
  check(mismatch.status === 1, 'a wrong local archive exits 1', `${mismatch.status}`);
  check(/sha256 mismatch/i.test(reason), 'the wrong archive is refused by hash', reason);
  check(/DSH_CAD_PYTHON_ARCHIVE/.test(reason), 'the refusal names the offline switch', reason);

  const missing = run(join(work, 'cq-home'), ['--cadquery', '--check'], {
    DSH_CAD_CQ_PACK: join(work, 'no-pack'),
  });
  const cq = parse(missing);
  check(missing.status === 1 && cq?.cadquery?.installed === false, '--cadquery --check reports a missing pack', `${missing.status}`);
  check(Boolean(cq?.cadquery?.root), 'the missing pack reports the root it looked in', JSON.stringify(cq?.cadquery));
} finally {
  await rm(work, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nOK');
process.exit(failures ? 1 : 0);
