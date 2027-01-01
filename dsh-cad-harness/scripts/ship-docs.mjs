#!/usr/bin/env node
// ship-docs: put the Agent reference inside the package.
//
// An installed plugin has no git checkout. `docs/llm/` lives at the repository
// root, so it never travels with the tarball — and every "Full detail:
// docs/llm/x.md" pointer in a skill dead-ends for a user who ran `npm i`. This
// copies the reference to <package>/docs/, where a skill's relative pointer
// (`../../docs/llm/x.md`, resolved from the skill directory) lands on a real
// file in a checkout AND after install.
//
// The repository copy stays the source of truth; the shipped copy is generated
// and gitignored. Edit the source, run the build (`npm run build`).
//
//   node scripts/ship-docs.mjs           # (re)write the shipped copy
//   node scripts/ship-docs.mjs --check   # fail if missing/stale (gate use)
//   node scripts/ship-docs.mjs --clean   # remove the shipped copy
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');       // dsh-cad-harness/
const REPO = resolve(ROOT, '..');       // repository root

// Links that leave the shipped tree (archive notes, maintainer plans) are
// pointed at the public repository instead of directories the tarball does not
// carry.
const ARCHIVE_URL = 'https://github.com/songsenand/yingzao/blob/main/docs/archive/';
const DEV_URL = 'https://github.com/songsenand/yingzao/blob/main/docs/dev/';
const transform = (text) => text
  .replaceAll('](../archive/', `](${ARCHIVE_URL}`)
  .replaceAll('](../../archive/', `](${ARCHIVE_URL}`)
  .replaceAll('](../dev/', `](${DEV_URL}`)
  .replaceAll('](../../dev/', `](${DEV_URL}`);

const SETS = [
  { label: 'docs/llm', src: join(REPO, 'docs', 'llm'), dest: join(ROOT, 'docs', 'llm') },
];
// The Agent reference became English-only on 2027-01-01. Remove the old
// generated mirror from existing checkout build trees so a stale copy cannot be
// packed by accident.
const RETIRED = [
  { label: 'docs/en/llm', dest: join(ROOT, 'docs', 'en', 'llm') },
];

const check = process.argv.includes('--check');
const clean = process.argv.includes('--clean');

if (clean) {
  for (const set of SETS) {
    if (existsSync(set.dest)) rmSync(set.dest, { recursive: true, force: true });
    console.log(`ship-docs: removed ${set.label}`);
  }
  for (const set of RETIRED) {
    if (existsSync(set.dest)) rmSync(set.dest, { recursive: true, force: true });
    console.log(`ship-docs: removed ${set.label}`);
  }
  process.exit(0);
}

/** Current shipped body, or null when the file has not been generated yet. */
const current = (path) => {
  try { return readFileSync(path, 'utf8'); } catch { return null; }
};

let written = 0;
const stale = [];
for (const set of SETS) {
  if (!existsSync(set.src)) {
    console.error(`ship-docs: source missing: ${set.src}`);
    process.exit(1);
  }
  mkdirSync(set.dest, { recursive: true });
  const sources = readdirSync(set.src).filter((name) => name.endsWith('.md')).sort();
  const expected = new Set(sources);
  for (const name of sources) {
    const body = transform(readFileSync(join(set.src, name), 'utf8'));
    const target = join(set.dest, name);
    if (current(target) !== body) {
      if (check) stale.push(`${set.label}/${name}`);
      else { writeFileSync(target, body); written++; }
    }
  }
  for (const name of readdirSync(set.dest)) {
    if (name.endsWith('.md') && !expected.has(name)) {
      if (check) stale.push(`${set.label}/${name} (deleted at source)`);
      else { rmSync(join(set.dest, name), { force: true }); written++; }
    }
  }
}
for (const set of RETIRED) {
  if (!existsSync(set.dest)) continue;
  if (check) {
    stale.push(`${set.label} (retired)`);
  } else {
    rmSync(set.dest, { recursive: true, force: true });
    written++;
    console.log(`ship-docs: removed retired ${set.label}`);
  }
}

if (check) {
  if (stale.length > 0) {
    console.error(`ship-docs: the shipped copy is stale — run npm run build (or node scripts/ship-docs.mjs): ${stale.slice(0, 6).join(', ')}${stale.length > 6 ? ` … ${stale.length} total` : ''}`);
    process.exit(1);
  }
  console.log('ship-docs: the shipped copy matches docs/llm');
  process.exit(0);
}

console.log(`ship-docs: ${written === 0 ? 'up to date' : `${written} file(s) written`} (docs/llm)`);
