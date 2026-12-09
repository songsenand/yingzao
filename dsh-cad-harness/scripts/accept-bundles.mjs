// Do the shipped bundles match the source they claim to be built from?
//
// WHY THIS EXISTS. On 2026-12-09 every UI fix in this round was verified in the
// sandbox and then "did not change" in the real GUI: `lib/client.js` was a day
// old, because the sandbox runs `sandbox/preview/dist/bundle.js` (rebuilt by
// accept-ui on every run) while the host serves `lib/client.js` (rebuilt only by
// `npm run build`). Two artifacts, one of them silently stale — the same class of
// "green on old code" that the sandbox port guard and the preview auto-build fix.
//
// This makes staleness a FAILING observation instead of a mystery screenshot.
//
//   node scripts/accept-bundles.mjs
//
// Exit 0 = every bundle is at least as new as its newest input.
import { readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Newest mtime among the files under one directory (recursive), ignoring maps. */
function newest(dir) {
  let best = { path: '', mtime: 0 };
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) { walk(path); continue; }
      if (!/\.(ts|tsx|css|json)$/.test(entry.name)) continue;
      const { mtimeMs } = statSync(path);
      if (mtimeMs > best.mtime) best = { path, mtime: mtimeMs };
    }
  };
  walk(dir);
  return best;
}

const pairs = [
  // bundle, its inputs, what the stale one costs.
  ['lib/client.js', ['src/client', 'src/shared'], 'the WEB GUI serves this one — a stale copy is why "the fix did not change"'],
  ['lib/index.js', ['src/host', 'src/shared'], 'the host half: routes, tools, projections'],
  ['sandbox/preview/dist/bundle.js', ['src/client', 'src/shared', 'sandbox/preview'], 'the acceptance pages render this one'],
];

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

for (const [bundle, inputs, why] of pairs) {
  const built = statSync(join(ROOT, bundle));
  const src = inputs.map((d) => newest(join(ROOT, d))).reduce((a, b) => (b.mtime > a.mtime ? b : a));
  const stale = src.mtime > built.mtimeMs + 1;
  const rel = (p) => p.replace(`${ROOT}/`, '');
  check(!stale, `${bundle} is newer than its newest input`,
    stale
      ? `${rel(src.path)} is ${Math.round((src.mtime - built.mtimeMs) / 60000)} min newer — rebuild before believing anything (${why})`
      : `${rel(src.path)}`);
}

console.log(`\n${failures === 0 ? 'OK' : `${failures} STALE BUNDLE(S)`}`);
process.exit(failures === 0 ? 0 : 1);
