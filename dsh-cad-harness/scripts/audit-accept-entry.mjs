#!/usr/bin/env node
// Which `accept-*.mjs` scripts have no entry? Run the unwired ones and classify.
//
// "No entry" means the file is not named by any npm script, by the CI workflow,
// or by another script. Those tests still run when typed by hand, but nothing
// guarantees they run after a change — the failure mode is rot, not a red build.
//
// WHAT THIS DOES: discovers the unwired set, executes each one with a timeout,
// and writes a table of PASS / FAIL / ENV / TIMEOUT. It does not change code and
// it does not delete anything.
//
//   node scripts/audit-accept-entry.mjs                 # all unwired, print table
//   node scripts/audit-accept-entry.mjs --json          # machine-readable
//   node scripts/audit-accept-entry.mjs --only a,b      # subset
//   node scripts/audit-accept-entry.mjs --timeout 120000 --jobs 4
//
// A test may spawn a detached Python worker that inherits the pipe; killing only
// the node child would leave `close` pending forever. Each child gets its own
// process group and is killed with `-pid`, and the promise resolves on a short
// fallback timer even if the pipe stays open.
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const JSON_OUT = argv.includes('--json');
const num = (flag, fallback) => { const i = argv.indexOf(flag); return i >= 0 ? Number(argv[i + 1]) : fallback; };
const TIMEOUT_MS = num('--timeout', 120_000);
const JOBS = Math.max(1, num('--jobs', 4));
const ONLY = argv.includes('--only') ? new Set(argv[argv.indexOf('--only') + 1].split(',').map((s) => s.trim())) : null;

const files = readdirSync(join(ROOT, 'scripts')).filter((f) => f.startsWith('accept') && f.endsWith('.mjs')).sort();
const blobs = new Map(files.map((f) => [f, readFileSync(join(ROOT, 'scripts', f), 'utf8')]));
const pkg = readFileSync(join(ROOT, 'package.json'), 'utf8');
let workflow = '';
try { workflow = readFileSync(join(ROOT, '..', '.github', 'workflows', 'preview.yml'), 'utf8'); } catch { /* optional */ }

function wired(file) {
  if (pkg.includes(file) || workflow.includes(file)) return true;
  for (const [other, text] of blobs) if (other !== file && text.includes(file)) return true;
  for (const f of readdirSync(join(ROOT, 'scripts'))) {
    if (f.endsWith('.sh') && readFileSync(join(ROOT, 'scripts', f), 'utf8').includes(file)) return true;
  }
  return false;
}

const header = (file) => blobs.get(file).split('\n').slice(0, 6).join(' ').replace(/\s+/g, ' ').slice(0, 160);

function classify(code, out, timedOut) {
  if (timedOut) return 'TIMEOUT';
  if (code === 0) return 'PASS';
  if (/needs a provisioned python|DSH_CAD_PYTHON_ROOT|python runtime|openscad .*not found|firefox .*not found|EROFS|read-only file system/i.test(out)) return 'ENV';
  if (/no such file or directory/i.test(out) && /corpus|cad-data|examples\//i.test(out)) return 'ENV';
  return 'FAIL';
}

function run(file) {
  return new Promise((resolve) => {
    const started = Date.now();
    let out = '';
    let done = false;
    let timer;
    const finish = (timedOut, code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ file, out, code, ms: Date.now() - started, timedOut });
    };
    const child = spawn(process.execPath, [join('scripts', file)], {
      cwd: ROOT, env: process.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('close', (code) => finish(false, code));
    child.on('error', (e) => { out += String(e); finish(false, null); });
    timer = setTimeout(() => {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
      // Detached grandchildren can hold the pipe; do not wait for 'close'.
      setTimeout(() => finish(true, null), 1_500);
    }, TIMEOUT_MS);
  });
}

const unwired = files.filter((f) => !wired(f)).filter((f) => !ONLY || ONLY.has(f));
const rows = [];
let next = 0;
async function worker() {
  while (next < unwired.length) {
    const file = unwired[next++];
    process.stderr.write(`run ${file} ... `);
    const r = await run(file);
    const last = r.out.split('\n').map((s) => s.trim()).filter(Boolean).pop() ?? '';
    const row = { file, status: classify(r.code, r.out, r.timedOut), ms: r.ms, last: last.slice(0, 140), head: header(file) };
    rows.push(row);
    process.stderr.write(`${row.status} (${(row.ms / 1000).toFixed(1)}s)\n`);
    // Persist after every row: a killed audit still leaves usable data.
    writeFileSync(join(ROOT, '..', 'docs', 'dev', '.accept-entry-audit.json'), JSON.stringify(rows, null, 2));
  }
}
await Promise.all(Array.from({ length: JOBS }, () => worker()));

const order = { PASS: 0, ENV: 1, FAIL: 2, TIMEOUT: 3 };
rows.sort((a, b) => order[a.status] - order[b.status] || a.file.localeCompare(b.file));
if (JSON_OUT) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  console.log(`unwired accept scripts: ${rows.length} (timeout ${TIMEOUT_MS / 1000}s, jobs ${JOBS})\n`);
  console.log('| script | status | s | last line |');
  console.log('|---|---|---:|---|');
  for (const r of rows) console.log(`| \`${r.file}\` | ${r.status} | ${(r.ms / 1000).toFixed(1)} | ${r.last.replace(/\|/g, '\\|')} |`);
  const counts = rows.reduce((m, r) => (m[r.status] = (m[r.status] ?? 0) + 1, m), {});
  console.log(`\n${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(' · ')}`);
}
