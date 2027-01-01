#!/usr/bin/env node
// Documentation consistency gate.
//
// The ledger (`docs/TOOL-SURFACE-V1.json`) and `package.json` are the machine
// truth. This script checks that the documents still agree with them and with
// each other: tool tables, op counts, version strings, install paths, the
// HARNESS bilingual pair, and local Markdown links.
//
// It is read-only. Failures must name the file and the missing/extra fact.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');          // dsh-cad-harness/
const REPO = resolve(ROOT, '..');          // repository root

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
function read(path) {
  try { return readFileSync(path, 'utf8'); } catch { return ''; }
}
function has(file, text) { return read(file).includes(text); }

const ledger = JSON.parse(read(join(ROOT, 'docs/TOOL-SURFACE-V1.json')));
const pkg = JSON.parse(read(join(ROOT, 'package.json')));
const expected = new Set(Object.entries(ledger.tools ?? {}).map(([, entry]) => `${entry.surface}.${entry.action}`));
const expectedSurfaces = new Set(Object.values(ledger.tools ?? {}).map((entry) => entry.surface));

function tablePairs(file) {
  const pairs = [];
  for (const raw of read(file).split(/\r?\n/)) {
    // DESIGN keeps its table inside a blockquote.
    const line = raw.replace(/^\s*>\s?/, '');
    const match = line.match(/^\|\s*`(cad_[a-z]+)`\s*\|\s*(.*?)\s*\|\s*$/);
    if (!match) continue;
    const actions = match[2].replace(/（已弃用）/g, '').replace(/\(deprecated\)/g, '');
    for (const part of actions.split('·')) {
      const action = part.trim().replace(/^`|`$/g, '').trim();
      if (/^[a-z0-9_-]+$/.test(action)) pairs.push(`${match[1]}.${action}`);
    }
  }
  return pairs;
}

// ── 1. Surface tables must equal the frozen ledger exactly ──────────────────
check('ledger declares 9 surfaces', expectedSurfaces.size === 9, String(expectedSurfaces.size));
check('ledger declares 61 tool pairs', expected.size === 61, String(expected.size));

for (const [file, label] of [
  [join(REPO, 'DESIGN.md'), 'DESIGN.md §26.4'],
  [join(REPO, 'docs/llm/README.md'), 'docs/llm/README.md'],
  [join(REPO, 'docs/en/llm/README.md'), 'docs/en/llm/README.md'],
]) {
  const pairs = tablePairs(file);
  const unique = new Set(pairs);
  const missing = [...expected].filter((pair) => !unique.has(pair));
  const extra = [...unique].filter((pair) => !expected.has(pair));
  check(`${label}: no duplicate action`, pairs.length === unique.size, `${pairs.length} rows, ${unique.size} unique`);
  check(`${label}: all 61 ledger actions present`, missing.length === 0, missing.join(', '));
  check(`${label}: no action outside the ledger`, extra.length === 0, extra.join(', '));
  check(`${label}: 9 surfaces`, new Set(pairs.map((pair) => pair.split('.')[0])).size === 9, String(new Set(pairs.map((pair) => pair.split('.')[0])).size));
}

// ── 2. Counts that are easy to leave stale ──────────────────────────────────
check('docs/llm/README.md says 9 surfaces / 61 ops', has(join(REPO, 'docs/llm/README.md'), '9 个 surface / 61 个 op'));
check('docs/en/llm/README.md says 9 surfaces / 61 ops', has(join(REPO, 'docs/en/llm/README.md'), '9 surfaces / 61 ops'));
check('docs/README.md says 61 internal ops', has(join(REPO, 'docs/README.md'), '61 个内部 op'));
check('docs/llm/library.md says 61 ops', has(join(REPO, 'docs/llm/library.md'), '61 个 op'));
check('docs/en/llm/library.md says 61 ops', has(join(REPO, 'docs/en/llm/library.md'), '61 ops'));
check('docs/user/preview.md says 57 legacy tools', has(join(REPO, 'docs/user/preview.md'), '57 个旧工具'));
check('docs/en/user/preview.md says 57 legacy tools', has(join(REPO, 'docs/en/user/preview.md'), '57 legacy tool names'));
for (const [file, pattern] of [
  [join(REPO, 'DESIGN.md'), '9 个 surface / 39 个 op'],
  [join(REPO, 'docs/llm/README.md'), '9 个 surface / 39'],
  [join(REPO, 'docs/en/llm/README.md'), '9 surfaces / 39'],
  [join(REPO, 'docs/README.md'), '39 个内部 op'],
]) {
  check(`${file.replace(REPO + '/', '')} has no stale 39-op claim`, !has(file, pattern), pattern);
}

// ── 3. Version strings follow package.json ─────────────────────────────────
const version = pkg.version;
check('package version is present', typeof version === 'string' && version.length > 0);
check('package is publishable (no private: true)', pkg.private !== true);

// The HEADLINE is the one place a reader looks first: the status badge, the
// release-notes title, or the "what's new" heading. A plain substring test used
// to pass while the headline advertised a different version (README said
// 0.2.1-preview.1, package.json said 0.2.0, and "0.2.0" still appeared in prose),
// which is exactly the drift this gate exists to catch.
const HEADLINES = [
  ['README.md', join(REPO, 'README.md'), /^## 本版变化（([^）]+)）$/m],
  ['README.en.md', join(REPO, 'README.en.md'), /^## What's new \(([^)]+)\)$/m],
  ['docs/user/preview.md', join(REPO, 'docs/user/preview.md'), /^# (\S+) 版本说明$/m],
  ['docs/en/user/preview.md', join(REPO, 'docs/en/user/preview.md'), /^# (\S+) release notes$/m],
  ['dsh-cad-harness/README.md', join(ROOT, 'README.md'), /^## What's new in (\S+)/m],
  ['DESIGN.md §7', join(REPO, 'DESIGN.md'), /仓库 (\S+) (?:已发布|准备中)/],
];
for (const [label, file, pattern] of HEADLINES) {
  const match = read(file).match(pattern);
  check(`${label} headline names ${version}`, match?.[1] === version, match ? `says ${match[1]}` : 'no headline version found');
}
// The shields.io badge repeats it with `--` standing in for the prerelease dash.
for (const [label, file] of [['README.md', join(REPO, 'README.md')], ['README.en.md', join(REPO, 'README.en.md')]]) {
  const match = read(file).match(/badge\/status-([0-9A-Za-z.-]+)-orange\.svg/);
  const badged = match?.[1]?.replace(/--/g, '-');
  check(`${label} badge names ${version}`, badged === version, badged ? `says ${badged}` : 'no status badge found');
}
// The release state is a FACT with an objective source: does the tag for this
// version exist? Deriving it from memory is how 0.2.1-preview.2 shipped a README
// that still said "(unreleased)" — the docs were flipped by hand, the ordering
// went wrong, and nothing noticed. Now the tag decides, so the two states the
// gate demands are:
//   tagged   → the docs must say this version is out
//   untagged → the docs must say it is still being prepared
// and the wrong word for the current state fails, in the right direction whichever
// way the release is going.
const tagged = (() => {
  const result = spawnSync('git', ['tag', '-l', `v${version}`], { cwd: REPO, encoding: 'utf8' });
  return (result.stdout ?? '').trim().length > 0;
})();
const readmeZh = read(join(REPO, 'README.md'));
const readmeEn = read(join(REPO, 'README.en.md'));
if (tagged) {
  check(`README.md names v${version} as released (tag exists)`, readmeZh.includes(`${version} 已发布`) && !readmeZh.includes(`${version} 准备中`));
  check(`README.en.md names v${version} as released (tag exists)`, readmeEn.includes(`${version} is released`) && !readmeEn.includes(`${version} is preparing`));
} else {
  check(`README.md names v${version} as still preparing (no tag yet)`, readmeZh.includes(`${version} 准备中`) && !readmeZh.includes(`${version} 已发布`));
  check(`README.en.md names v${version} as still preparing (no tag yet)`, readmeEn.includes(`${version} is preparing`) && !readmeEn.includes(`${version} is released`));
}

// ── 4. HARNESS.md and HARNESS.en.md are the same version and cover the same
//       positioning statements that were added in v2.5 ─────────────────────
const harnessZh = read(join(REPO, 'HARNESS.md'));
const harnessEn = read(join(REPO, 'HARNESS.en.md'));
check('HARNESS.md is v2.5', harnessZh.includes('v2.5'));
check('HARNESS.en.md is v2.5', harnessEn.includes('v2.5'));
check('HARNESS bilingual: §6.2 present', harnessZh.includes('6.2') && harnessEn.includes('6.2'));
check('HARNESS bilingual: §11.18 present', harnessZh.includes('11.18') && harnessEn.includes('11.18'));
check('HARNESS bilingual: §11.19 present', harnessZh.includes('11.19') && harnessEn.includes('11.19'));
check('HARNESS bilingual: import-run entry documented', harnessZh.includes('dsh-cad-import-run') && harnessEn.includes('dsh-cad-import-run'));
check('HARNESS bilingual: no-zero-product-gaps rule', harnessZh.includes('不承诺没有产品缺口') && harnessEn.includes('No promise of zero product gaps'));

// ── 5. Install path: npm first, tarball fallback ───────────────────────────
check('README.md: npm install path', has(join(REPO, 'README.md'), '推荐：npm'));
check('README.md: tarball fallback', has(join(REPO, 'README.md'), 'tarball'));
check('README.en.md: npm install path', has(join(REPO, 'README.en.md'), 'recommended: npm'));
check('README.en.md: tarball fallback', has(join(REPO, 'README.en.md'), 'tarball'));
check('docs/user/install.md: npm first', has(join(REPO, 'docs/user/install.md'), '方式 A：npm'));
check('docs/user/install.md: tarball fallback', has(join(REPO, 'docs/user/install.md'), '方式 B：tarball'));
check('docs/en/user/install.md: npm first', has(join(REPO, 'docs/en/user/install.md'), 'A. npm'));
check('docs/en/user/install.md: tarball fallback', has(join(REPO, 'docs/en/user/install.md'), 'B. Tarball'));

// ── 6. Stale capability claims that used to be in live user docs ───────────
const liveUser = [
  join(REPO, 'README.md'), join(REPO, 'README.en.md'),
  ...['docs/user', 'docs/en/user'].flatMap((dir) => ['README.md', 'install.md', 'preview.md', 'limits.md', 'what-is-yingzao.md', 'configuration.md', 'workflow.md', 'verification.md', 'troubleshooting.md', 'advanced.md'].map((name) => join(REPO, dir, name))),
];
for (const phrase of ['六向轴吸附', '六标准视图', '没有 B-rep', 'No B-rep', 'No second geometry kernel']) {
  const hits = liveUser.filter((file) => existsSync(file) && has(file, phrase));
  check(`live user docs: no "${phrase}"`, hits.length === 0, hits.map((file) => file.replace(REPO + '/', '')).join(', '));
}

// ── 7. Env appendix and user configuration agree ──────────────────────────
for (const [file, label] of [
  [join(REPO, 'DESIGN.md'), 'DESIGN.md'],
  [join(REPO, 'README.md'), 'README.md'],
  [join(REPO, 'docs/user/configuration.md'), 'docs/user/configuration.md'],
  [join(REPO, 'docs/en/user/configuration.md'), 'docs/en/user/configuration.md'],
]) {
  check(`${label}: CAD_OPENSCAD_MIRROR documented`, has(file, 'CAD_OPENSCAD_MIRROR'));
  check(`${label}: CAD_OPENSCAD_ARCHIVE documented`, has(file, 'CAD_OPENSCAD_ARCHIVE'));
}
check('DESIGN.md drops the dead CAD_SKIP_CONTACTS knob', !has(join(REPO, 'DESIGN.md'), 'CAD_SKIP_CONTACTS'));

// ── 8. Gate status: ONE number, cross-checked between the documents ───────
// Each document states the closed-gate count in its own wording; the gate parses
// the numbers and requires them to agree. Fixed literals ("12" here, "共 11"
// there) let README claim 12 while TODO claimed 11 and still passed.
const COUNT_PATTERNS = [
  ['README.md', join(REPO, 'README.md'), /13 项功能门禁 \*\*(\d+) 项收口\*\*/],
  ['README.en.md', join(REPO, 'README.en.md'), /13 functional gates, \*\*(\d+) are closed\*\*/],
  ['RELEASE-0.2.0.md', join(REPO, 'docs/dev/RELEASE-0.2.0.md'), /13 项功能门禁 \*\*(\d+) 项已收口\*\*/],
  ['RELEASE-NOTES-0.2.0.md', join(REPO, 'docs/dev/RELEASE-NOTES-0.2.0.md'), /汇总：(\d+) 项功能门禁收口/],
  ['TODO.md', join(REPO, 'docs/dev/TODO.md'), /共 (\d+)/],
];
const counts = [];
for (const [label, file, pattern] of COUNT_PATTERNS) {
  const match = read(file).match(pattern);
  counts.push(match ? Number(match[1]) : null);
  check(`${label} states a closed-gate count`, match !== null, 'no count found');
}
check('the five documents agree on the closed-gate count',
  counts.every((n) => n !== null) && new Set(counts).size === 1 && counts[0] >= 0 && counts[0] <= 13,
  counts.join(' / '));

// ── 9. The packaged custom-check CLI is discoverable ──────────────────────
check('package.json exposes dsh-cad-check-register', pkg.bin?.['dsh-cad-check-register'] === './scripts/check-register.mjs');
check('package.json ships scripts/check-register.mjs', (pkg.files ?? []).includes('scripts/check-register.mjs'));
check('README.md names dsh-cad-check-register', has(join(REPO, 'README.md'), 'dsh-cad-check-register'));
check('docs/llm/verify.md names dsh-cad-check-register', has(join(REPO, 'docs/llm/verify.md'), 'npx dsh-cad-check-register'));
check('docs/en/llm/verify.md names dsh-cad-check-register', has(join(REPO, 'docs/en/llm/verify.md'), 'npx dsh-cad-check-register'));

// ── 10. Every 2026-11-25 action has a long-form home ──────────────────────
for (const [file, label, needle] of [
  [join(REPO, 'docs/llm/cadquery.md'), 'docs/llm/cadquery.md', 'action: "kernel"'],
  [join(REPO, 'docs/en/llm/cadquery.md'), 'docs/en/llm/cadquery.md', 'action: "kernel"'],
  [join(REPO, 'docs/llm/assembly.md'), 'docs/llm/assembly.md', 'suggest'],
  [join(REPO, 'docs/en/llm/assembly.md'), 'docs/en/llm/assembly.md', 'suggest'],
  [join(REPO, 'docs/llm/assembly.md'), 'docs/llm/assembly.md', 'sweep'],
  [join(REPO, 'docs/en/llm/assembly.md'), 'docs/en/llm/assembly.md', 'sweep'],
  [join(REPO, 'docs/llm/engines.md'), 'docs/llm/engines.md', 'hotspots'],
  [join(REPO, 'docs/en/llm/engines.md'), 'docs/en/llm/engines.md', 'hotspots'],
  [join(REPO, 'docs/llm/delivery.md'), 'docs/llm/delivery.md', 'affected'],
  [join(REPO, 'docs/en/llm/delivery.md'), 'docs/en/llm/delivery.md', 'affected'],
]) {
  check(`${label} documents ${needle}`, has(file, needle));
}
check('docs/llm/delivery.md documents retire', has(join(REPO, 'docs/llm/delivery.md'), 'retire'));
check('docs/en/llm/delivery.md documents retire', has(join(REPO, 'docs/en/llm/delivery.md'), 'retire'));

// ── 10b. Semantic facts (P2-18) ───────────────────────────────────────────
// The checks above keep paths, counts and tool tables honest. They cannot
// notice that a fact disappeared from one language's paragraph, or that the
// read-only action list drifted away from the sandbox classification. Each
// item below is checked in the relevant language files, and each negative
// control uses the old copy so the assertion itself can fail.
const flat = (text) => text.replace(/`/g, '').replace(/\s+/g, ' ').toLowerCase();
const missingFacts = (text, facts) => {
  const hay = flat(text);
  return facts.filter((fact) => !hay.includes(flat(fact)));
};
const requireFacts = (label, file, facts) => {
  const missing = missingFacts(read(file), facts);
  check(label, missing.length === 0, missing.join('; '));
};
const factNegative = (label, stale, facts) => {
  check(label, missingFacts(stale, facts).length > 0, 'the stale copy still matched');
};

// P2-18 (1): the panel follows the conversation; it is not pinned to one cwd.
requireFacts('panel docs (zh): the panel follows the conversation',
  join(REPO, 'docs/user/panel.md'), ['项目跟随会话', '绑定项目优先']);
requireFacts('panel docs (en): the panel follows the conversation',
  join(REPO, 'docs/en/user/panel.md'), ['The project follows the conversation', 'bound project first']);
factNegative('panel-follow negative control still fails on the old copy',
  '项目选择器固定为工作目录', ['项目跟随会话', '绑定项目优先']);

// P2-18 (2): DESIGN's route count is derived from src/host, not typed by hand.
const hostFiles = readdirSync(join(ROOT, 'src/host')).filter((name) => name.endsWith('.ts'));
const hostSource = hostFiles.map((name) => read(join(ROOT, 'src/host', name))).join('\n');
const routeCount = new Set([...hostSource.matchAll(/['"](\/api\/cad\/[A-Za-z0-9_/-]+)['"]/g)].map((m) => m[1])).size;
const helperCount = [...hostSource.matchAll(/(?:latestFileRoute|partRoute|runFileRoute)\(\s*['"]\/api\/cad\//g)].length;
const designSource = read(join(REPO, 'DESIGN.md'));
const designRouteCount = Number(designSource.match(/当前\s+(\d+)\s+条/)?.[1]);
const designHelperCount = Number(designSource.match(/helper 注册的 (\d+) 条/)?.[1]);
check('DESIGN route count matches src/host', designRouteCount === routeCount, `${designRouteCount} vs ${routeCount}`);
check('DESIGN helper route count matches src/host', designHelperCount === helperCount, `${designHelperCount} vs ${helperCount}`);
const staleDesign = designSource
  .replace(`当前 ${routeCount} 条`, `当前 ${routeCount - 1} 条`)
  .replace(`helper 注册的 ${helperCount} 条`, `helper 注册的 ${helperCount - 1} 条`);
check('DESIGN route-count negative control still fails on the old count',
  Number(staleDesign.match(/当前\s+(\d+)\s+条/)?.[1]) !== routeCount
  || Number(staleDesign.match(/helper 注册的 (\d+) 条/)?.[1]) !== helperCount,
  'mutated counts still matched');

// P2-18 (3): the catalogue's LOD contract, not just the word "visual".
const lodZh = ['显示强制 visual', '默认 fit', 'list / get 不接受 lod'];
const lodEn = ['display is forced to visual', 'fit is the default', 'list/get reject lod'];
requireFacts('library docs (zh): display is visual and import defaults fit',
  join(REPO, 'docs/llm/library.md'), lodZh);
requireFacts('library docs (en): display is visual and import defaults fit',
  join(REPO, 'docs/en/llm/library.md'), lodEn);
factNegative('library LOD negative control still fails on the old copy',
  '显示强制 fit；默认 visual；list/get 接受 lod', lodZh);

// P2-18 (4): every host-state action the sandbox allows in Read Only must be
// named in the Read Only paragraph. Derive the set from the classifier so a
// newly added host action cannot stay undocumented.
const { cadActionMutation } = await import('../src/host/sandbox-policy.ts');
const hostActions = [];
for (const [surface, actions] of Object.entries(ledger.surfaces ?? {})) {
  for (const action of actions) {
    if (cadActionMutation(surface, action, action, {}) === 'host') hostActions.push({ surface, action });
  }
}
const readOnlySegment = (file) => {
  const line = read(file).split(/\r?\n/).find((text) => /纯读 action|pure reads/.test(text)) ?? '';
  const start = line.indexOf('cad_session bind');
  return start >= 0 ? line.slice(start) : line;
};
const missingHostActions = (segment) => hostActions.filter(({ surface, action }) =>
  !(segment.includes(surface) && segment.includes(action)));
check('the Read Only host-action probe found actions', hostActions.length > 0,
  hostActions.map(({ surface, action }) => `${surface}.${action}`).join(', '));
for (const [label, file] of [
  ['docs/llm/README.md', join(REPO, 'docs/llm/README.md')],
  ['docs/en/llm/README.md', join(REPO, 'docs/en/llm/README.md')],
]) {
  const missing = missingHostActions(readOnlySegment(file));
  check(`${label} lists every host-state action allowed in Read Only`, missing.length === 0,
    missing.map(({ surface, action }) => `${surface}.${action}`).join(', '));
}
factNegative('read-only action-list negative control still fails when an action is removed',
  readOnlySegment(join(REPO, 'docs/llm/README.md')).replace('cad_session bind', ''), ['cad_session', 'bind']);

// Facts added after the 2027-01-01 audit; each was a real one-sided drift.
requireFacts('assembly docs (zh): the kickoff BOM gate is documented',
  join(REPO, 'docs/llm/assembly.md'), ['BOM gate', 'DSH_CAD_BRIEF_GATE']);
requireFacts('assembly docs (en): the kickoff BOM gate is documented',
  join(REPO, 'docs/en/llm/assembly.md'), ['BOM gate', 'DSH_CAD_BRIEF_GATE']);
factNegative('BOM-gate negative control still fails when the switch is absent',
  'BOM gate without the emergency switch', ['BOM gate', 'DSH_CAD_BRIEF_GATE']);

const evaluatorFacts = ['evaluator the part\'s process declares', 'cnc', 'turning', 'sheet2d', 'edm'];
requireFacts('delivery docs (zh): the process-declared evaluator is the rule',
  join(REPO, 'docs/llm/delivery.md'), evaluatorFacts);
requireFacts('delivery docs (en): the process-declared evaluator is the rule',
  join(REPO, 'docs/en/llm/delivery.md'), evaluatorFacts);
factNegative('process-evaluator negative control still fails on printability-only copy',
  'Run cad_check printability on every part before declaring the design done', evaluatorFacts);

const gearFacts = ['metrics.gears', 'scanJointPairs'];
requireFacts('engines docs (zh): motion gear and scanJointPairs are documented',
  join(REPO, 'docs/llm/engines.md'), gearFacts);
requireFacts('engines docs (en): motion gear and scanJointPairs are documented',
  join(REPO, 'docs/en/llm/engines.md'), gearFacts);
factNegative('motion-gear negative control still fails when scanJointPairs is absent',
  'Motion supports gear joints via metrics.gears', gearFacts);

const singleReadme = (hasMd, hasEn, files) => hasMd && !hasEn && !files.includes('README.en.md');
check('the package has a single README.md (not the old README.en pair)',
  singleReadme(existsSync(join(ROOT, 'README.md')), existsSync(join(ROOT, 'README.en.md')), pkg.files ?? []),
  'README.en.md or its package.json entry came back');
check('package README negative control still fails on the old pair',
  !singleReadme(true, true, ['README.md', 'README.en.md']));

// A Chinese-language file with an English body makes the "中文" link a lie.
// The five files below predate this gate and are tracked as translation debt;
// new files fail. Remove an entry only after its body is actually translated.
const knownEnglishBody = new Set([
  'conventions.md', 'modeling.md', 'manufacturing.md', 'traps.md', 'verify.md',
]);
const cjkRatio = (text) => ((text.match(/[\u3400-\u9fff]/g) ?? []).length / Math.max(1, text.length));
for (const name of readdirSync(join(REPO, 'docs/llm')).filter((file) => file.endsWith('.md'))) {
  const ratio = cjkRatio(read(join(REPO, 'docs/llm', name)));
  if (knownEnglishBody.has(name)) {
    if (ratio < 0.02) console.log(`  WARN  docs/llm/${name} still has an English body (known translation debt; ${(ratio * 100).toFixed(1)}% CJK)`);
    continue;
  }
  check(`docs/llm/${name} has a Chinese body`, ratio >= 0.02, `${(ratio * 100).toFixed(1)}% CJK`);
}
check('language-ratio negative control still fails on English-only text',
  cjkRatio('English only prose with no Chinese characters') < 0.02);

// ── 11. Local Markdown links resolve ──────────────────────────────────────
const linkFiles = [
  'README.md', 'README.en.md', 'HARNESS.md', 'HARNESS.en.md', 'DESIGN.md', 'docs/README.md',
  'docs/user/README.md', 'docs/user/install.md', 'docs/user/preview.md', 'docs/user/configuration.md',
  'docs/user/limits.md', 'docs/user/what-is-yingzao.md', 'docs/user/workflow.md',
  'docs/user/panel.md', 'docs/user/verification.md', 'docs/user/troubleshooting.md', 'docs/user/advanced.md',
  'docs/en/user/README.md', 'docs/en/user/install.md', 'docs/en/user/preview.md',
  'docs/en/user/configuration.md', 'docs/en/user/limits.md', 'docs/en/user/what-is-yingzao.md',
  'docs/en/user/workflow.md', 'docs/en/user/panel.md', 'docs/en/user/verification.md', 'docs/en/user/troubleshooting.md',
  'docs/en/user/advanced.md',
  'docs/llm/README.md', 'docs/llm/cadquery.md', 'docs/llm/assembly.md', 'docs/llm/engines.md',
  'docs/llm/delivery.md', 'docs/llm/library.md', 'docs/llm/verify.md',
  'docs/en/llm/README.md', 'docs/en/llm/cadquery.md', 'docs/en/llm/assembly.md',
  'docs/en/llm/engines.md', 'docs/en/llm/delivery.md', 'docs/en/llm/library.md', 'docs/en/llm/verify.md',
  'docs/dev/README.md', 'docs/dev/RELEASE-NOTES-0.2.2-preview.1.md',
];
const broken = [];
for (const rel of linkFiles) {
  const file = join(REPO, rel);
  if (!existsSync(file)) { broken.push(`${rel} (missing)`); continue; }
  const text = read(file);
  for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    let target = match[1].replace(/^<|>$/g, '');
    if (target.startsWith('http') || target.startsWith('#') || target.startsWith('mailto:')) continue;
    target = target.split('#')[0];
    if (!target) continue;
    const resolved = resolve(dirname(file), target);
    if (!existsSync(resolved)) broken.push(`${rel} -> ${match[1]}`);
  }
}
check('local Markdown links resolve', broken.length === 0, broken.slice(0, 8).join('; '));

// ── 12. Skill doc pointers resolve, and the shipped Agent reference is current ──
// A pointer is only honest if the file exists at the place the skill's base
// directory resolves it to. The shipped copy is what an `npm i` user reads:
// `docs/llm` at the repository root is generated into the package by
// `scripts/ship-docs.mjs`, so a stale copy silently ships old rules.
const skillFiles = readdirSync(join(ROOT, 'skills'))
  .map((name) => join(ROOT, 'skills', name, 'SKILL.md'))
  .filter((file) => existsSync(file));
const dangling = [];
for (const file of skillFiles) {
  for (const match of read(file).matchAll(/(?:\.\.\/)+docs\/[A-Za-z0-9._/-]+\.md/g)) {
    if (!existsSync(resolve(dirname(file), match[0]))) {
      dangling.push(`${relative(REPO, file)} -> ${match[0]}`);
    }
  }
}
check('every skill doc pointer resolves from the skill directory', dangling.length === 0, dangling.slice(0, 6).join('; '));

const shipped = spawnSync(process.execPath, [join(ROOT, 'scripts/ship-docs.mjs'), '--check'], { encoding: 'utf8' });
check('the shipped Agent reference matches docs/llm', shipped.status === 0, `${(shipped.stderr ?? '').trim()}`.slice(0, 200));

console.log(`\naccept-docs-consistency: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
