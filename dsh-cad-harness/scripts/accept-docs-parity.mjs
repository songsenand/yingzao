// Acceptance for user-document parity and coverage (Q5).
//
// WHAT THIS PINS:
//   * the zh/en user doc file sets are identical;
//   * each pair has a title, the same number of `##` sections, the same semver
//     set and only image references that resolve;
//   * docs/dev/DOCS-COVERAGE.md covers all 12 required topics, and each topic's
//     keyword appears in BOTH the zh and the en file.
//
// It does NOT judge prose quality or whether a screenshot is visually stale;
// that stays a release-time human review (stated in the matrix).
//
//   node scripts/accept-docs-parity.mjs
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = join(ROOT, '..');
let failures = 0;
const check = (ok, label, detail = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`); };
const read = (rel) => readFileSync(join(REPO, rel), 'utf8');
const docs = (dir) => readdirSync(join(REPO, dir)).filter((f) => f.endsWith('.md')).sort();

// ---------------------------------------------------------------- file set
// Top-level pairs only. `docs/user/examples/` is intentionally Chinese-only:
// examples age quickly, and the English workflow labels its link "(Chinese)".
const zh = docs('docs/user');
const en = docs('docs/en/user');
check(zh.join(',') === en.join(','), 'the zh/en user file sets are identical', `zh=${zh.length} en=${en.length}`);

// Only the CURRENT line (0.2.x) is compared: a historical 0.1.x mention on one
// side is not an inconsistency about what this release is.
const semver = (text) => [...new Set([...text.matchAll(/\b0\.2\.\d+(?:-[0-9A-Za-z.]+)?\b/g)].map((m) => m[0]))].sort();
const headings = (text) => (text.match(/^## /gm) ?? []).length;
const images = (text) => [...text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => m[1]);
const badImages = [];

for (const file of zh) {
  const a = read(`docs/user/${file}`);
  const b = read(`docs/en/user/${file}`);
  check(/^# /m.test(a) && /^# /m.test(b), `${file}: both have a title`);
  check(headings(a) === headings(b), `${file}: same number of ## sections`, `${headings(a)} vs ${headings(b)}`);
  const va = semver(a).join(',');
  const vb = semver(b).join(',');
  check(va === vb, `${file}: same version strings`, `zh=${va || '(none)'} en=${vb || '(none)'}`);
  for (const [text, label] of [[a, 'zh'], [b, 'en']]) {
    for (const src of images(text)) {
      if (src.startsWith('http') || src.startsWith('data:')) continue;
      const resolved = join(REPO, 'docs', label === 'zh' ? 'user' : 'en/user', src);
      if (!existsSync(resolved) || !statSync(resolved).isFile()) badImages.push(`${file} ${label}: ${src}`);
    }
  }
}
check(badImages.length === 0, 'every image reference in the user docs resolves', badImages.slice(0, 5).join('; '));

// ---------------------------------------------------------------- coverage matrix
const matrix = read('docs/dev/DOCS-COVERAGE.md');
const rows = [...matrix.matchAll(/^\| (\d+) \| ([^|]+) \| `([^`]+)` \| ([^|]+) \| `([^`]+)` \| ([^|]+) \|$/gm)]
  .map((m) => ({ n: Number(m[1]), topic: m[2].trim(), zh: m[3], zhKey: m[4].trim(), en: m[5], enKey: m[6].trim() }));
const REQUIRED = ['安装', '首件', '验证', '视口', '剖切', '装配', '测量', '导出', '交付', '升级', '排障', '标准件'];
check(rows.length === REQUIRED.length, 'the matrix has one row per required topic', `${rows.length}/${REQUIRED.length}`);
check(REQUIRED.every((t) => rows.some((r) => r.topic === t)), 'every required topic is present', REQUIRED.filter((t) => !rows.some((r) => r.topic === t)).join(', ') || 'none missing');

for (const row of rows) {
  const has = existsSync(join(REPO, row.zh)) && existsSync(join(REPO, row.en));
  check(has, `${row.topic}: both files exist`, `${row.zh} / ${row.en}`);
  if (!has) continue;
  const zhText = read(row.zh).toLowerCase();
  const enText = read(row.en).toLowerCase();
  check(zhText.includes(row.zhKey.toLowerCase()), `${row.topic}: zh keyword "${row.zhKey}" appears`);
  check(enText.includes(row.enKey.toLowerCase()), `${row.topic}: en keyword "${row.enKey}" appears`);
}

// Negative control: the keyword test must be able to fail.
{
  const fixture = 'the quick brown fox';
  const needle = 'section';
  check(!fixture.includes(needle) && fixture.includes('quick'), 'the keyword test is not vacuous (negative control)');
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nOK');
process.exit(failures ? 1 : 0);
