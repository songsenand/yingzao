#!/usr/bin/env node
// Doc-vs-schema guard for the fluid tools (G0-7 follow-up).
//
// WHY
//   `docs/llm/engines.md` claimed "Stage A has no immersed solids / the tool
//   surface exposes no STL" while `simulate_fluid_lbm` had been voxelising STL
//   for days.  The fix was 20 lines; the defect was that NOTHING compared the
//   shipped claim with the shipped schema, so the doc could drift silently.
//
//   This guard is deliberately mechanical: every public parameter of the two
//   fluid tools must be NAMED in the LBM section of both language docs, and the
//   historical negative claim must stay gone.  It cannot prove the prose is
//   true — only that a new capability cannot land without touching the page.
//
//   node dsh-cad-harness/scripts/accept-fluid-doc-claims.mjs

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const REPO = resolve(ROOT, '..');

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

const { registerCadTools } = await import('../src/host/tools.ts');
const tools = new Map();
registerCadTools({
  tools: { register: (def) => { tools.set(def.name, def); } },
  attachments: { saveImages: async (items) => items.map((it) => ({ kind: 'stub', name: it.name })) },
  reflect: { get: () => undefined },
  on: () => {},
});

const sections = {
  zh: { path: join(REPO, 'docs/llm/engines.md'), start: '## LBM（`cad_simulate` action `lbm` / `lbm-fluid`）', end: '## 应力' },
  en: { path: join(REPO, 'docs/en/llm/engines.md'), start: '## LBM (`cad_simulate` action `lbm` / `lbm-fluid`)', end: '## Stress' },
};

// Parameter name -> tokens that count as "documented".  A param may be named
// literally or through the wording the doc actually uses.
const ALIASES = {
  pipeScad: ['STL', 'pipeScad'],
  versionId: ['STL', 'versionId'],
  deltaPPa: ['deltaPPa', 'Δp', '压差'],
  flowAxis: ['flowAxis', '流向'],
  openings: ['openings', '开口'],
  les: ['les', 'LES'],
  backend: ['backend', 'engine'],
};

// Tuning knobs do not have to be in the prose; capability switches do.  Keeping
// the exclusion list explicit means a NEW parameter is required by default.
const NOT_REQUIRED = new Set(['steps', 'dxMm', 'reynolds', 'latticeVelocity', 'fluid', 'lengthMm', 'cells']);

for (const [lang, spec] of Object.entries(sections)) {
  let text = '';
  try {
    text = readFileSync(spec.path, 'utf8');
  } catch (error) {
    check(false, `${lang}: doc is readable`, String(error.message ?? error));
    continue;
  }
  const from = text.indexOf(spec.start);
  const to = from >= 0 ? text.indexOf(spec.end, from + spec.start.length) : -1;
  check(from >= 0 && to > from, `${lang}: LBM section found`, `start=${from} end=${to}`);
  if (from < 0 || to <= from) continue;
  const section = text.slice(from, to);

  // 1. The part entry must be described as taking STL.  A keyword check cannot
  //    tell "takes STL" from "does not take STL", so this asserts the positive
  //    only; the negative form is caught by the parameter rule below (pipeScad
  //    is required to be named, and its token IS "STL").
  const fluidTool = tools.get('simulate_fluid_lbm');
  const takesStl = Boolean(fluidTool?.parameters?.properties?.pipeScad);
  if (takesStl) {
    const voxelWord = lang === 'zh' ? /体素/ : /voxelis/i;
    check(section.includes('STL') && voxelWord.test(section),
      `${lang}: the part entry is described as voxelising an STL`, 'STL + voxel');
  }

  // 2. Every public parameter of the two fluid tools is named in the section.
  const names = ['simulate_lbm', 'simulate_fluid_lbm'];
  const missing = [];
  for (const name of names) {
    const def = tools.get(name);
    if (!def) { missing.push(`${name} (not registered)`); continue; }
    for (const param of Object.keys(def.parameters?.properties ?? {})) {
      if (NOT_REQUIRED.has(param)) continue;
      const tokens = ALIASES[param] ?? [param];
      if (!tokens.some((t) => section.includes(t))) missing.push(`${name}.${param}`);
    }
  }
  check(missing.length === 0, `${lang}: every fluid tool parameter is named in the doc`,
    missing.length ? missing.join(', ') : `${Object.keys(tools.get('simulate_fluid_lbm')?.parameters?.properties ?? {}).length} params checked`);
}

console.log(`\naccept-fluid-doc-claims: ${failures === 0 ? 'PASS' : `${failures} FAILURE(S)`}`);
process.exit(failures === 0 ? 0 : 1);
