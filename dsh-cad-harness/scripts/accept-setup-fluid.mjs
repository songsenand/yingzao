// F5: `dsh-cad-setup --fluid=...` records an explicit, consented profile.
// It must never install anything, never silently accept a heavy profile, and
// must preserve the geometry-kernel fields in backend.json.
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const SETUP = fileURLToPath(new URL('./setup.mjs', import.meta.url));
let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};
const work = await mkdtemp(join(tmpdir(), 'setup-fluid-'));
const run = (home, args) => spawnSync(process.execPath, [SETUP, '--openscad=off', '--python=off', '--json', '--out', join(work, 'preset.yml'), ...args], {
  encoding: 'utf8', timeout: 30000, env: { ...process.env, DSH_HOME: home },
});
const parse = (r) => { try { return JSON.parse(r.stdout); } catch { return null; } };
const readFluid = async (home) => JSON.parse(await readFile(join(home, 'cad', 'fluid.json'), 'utf8'));

try {
  const home = join(work, 'home');
  const native = run(home, ['--fluid', 'native']);
  check(native.status === 0 && parse(native)?.fluid === 'native', '--fluid native accepted', `${native.status}: ${native.stderr}`);
  check((await readFluid(home)).allowed.join(',') === 'native', 'native profile allows only native');

  const off = run(home, ['--fluid', 'off']);
  check(off.status === 0 && (await readFluid(home)).allowed.length === 0, '--fluid off allows no backend', JSON.stringify(await readFluid(home)));

  const before = await readFile(join(home, 'cad', 'fluid.json'), 'utf8');
  const heavy = run(home, ['--fluid', 'xlb-test']);
  check(heavy.status === 2 && String(heavy.stderr).includes('746 MB'), 'heavy profile without consent is refused with size', heavy.stderr.trim());
  check(await readFile(join(home, 'cad', 'fluid.json'), 'utf8') === before, 'refused consent does not rewrite fluid.json');

  const consented = run(home, ['--fluid', 'xlb-test', '--fluid-consent']);
  const cfg = await readFluid(home);
  check(consented.status === 0 && cfg.allowed.join(',') === 'native,xlb', 'xlb-test consent records native+xlb', JSON.stringify(cfg));
  check(cfg.consent?.xlb?.accepted === true && cfg.consent?.xlb?.sizeMB === 746 && cfg.consent?.xlb?.license === 'Apache-2.0',
    'consent carries size/license', JSON.stringify(cfg.consent));

  const bad = run(home, ['--fluid', 'freecad']);
  check(bad.status === 2 && String(bad.stderr).includes('unknown --fluid'), 'unknown profile is refused', bad.stderr.trim());

  // --check must not rewrite; backend.json must survive a fluid-only change.
  await mkdir(join(home, 'cad'), { recursive: true });
  await writeFile(join(home, 'cad', 'backend.json'), JSON.stringify({ kernel: 'cadquery', compileBackend: 'manifold', binaryPath: '/opt/openscad' }));
  const checkRun = spawnSync(process.execPath, [SETUP, '--check', '--json', '--out', join(work, 'preset.yml')], { encoding: 'utf8', env: { ...process.env, DSH_HOME: home } });
  check(checkRun.status === 0 && parse(checkRun)?.fluid === 'xlb-test', '--check reports the recorded profile', JSON.stringify(parse(checkRun)));
  check(await readFile(join(home, 'cad', 'fluid.json'), 'utf8') === JSON.stringify(cfg, null, 2) + '\n', '--check does not rewrite fluid.json');
  const backend = JSON.parse(await readFile(join(home, 'cad', 'backend.json'), 'utf8'));
  check(backend.kernel === 'cadquery' && backend.compileBackend === 'manifold' && backend.binaryPath === '/opt/openscad',
    'fluid profile preserves kernel fields', JSON.stringify(backend));
} finally {
  await rm(work, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} FAILURE(S)` : '\nOK');
process.exit(failures ? 1 : 0);
