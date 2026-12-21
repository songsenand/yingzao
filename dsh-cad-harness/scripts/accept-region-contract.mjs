#!/usr/bin/env node
// UI-01 region contract gate.
//
// The visible-region table in VIEWPORT-CHROME §11.7 is the written contract.
// Every row must have a stable data-region-id marker in the client, every
// marker must be represented in the table, and the section may only use the
// three-layer vocabulary. This is a static check; the DOM presence/order of the
// primary regions is asserted by the `regions` UI scenario.

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const REPO = resolve(ROOT, '..');
const DOC = join(REPO, 'docs/dev/VIEWPORT-CHROME.md');
const CLIENT = join(ROOT, 'src/client');

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
function read(path) {
  try { return readFileSync(path, 'utf8'); } catch { return ''; }
}

const doc = read(DOC);
const sectionStart = doc.indexOf('### 11.7 区域层级与可见区域清单');
const sectionEnd = doc.indexOf('**控件入口归属：**', sectionStart);
const section = sectionStart >= 0 && sectionEnd > sectionStart
  ? doc.slice(sectionStart, sectionEnd)
  : '';

const rows = [];
for (const raw of section.split(/\r?\n/)) {
  const line = raw.trim();
  if (!/^\|\s*`[a-z0-9.-]+`/.test(line)) continue;
  const cells = line.split('|').map((c) => c.trim());
  if (cells.length < 12) continue;
  rows.push({
    id: cells[1].replace(/^`|`$/g, ''),
    name: cells[2],
    layer: cells[3],
    mount: cells[4],
    trigger: cells[5],
    visibility: cells[6],
    duty: cells[7],
    input: cells[8],
    permission: cells[9],
    size: cells[10],
  });
}
const docIds = rows.map((row) => row.id);
const docSet = new Set(docIds);

check('VIEWPORT-CHROME §11.7 has the region table', rows.length >= 20, `${rows.length} rows`);
check('region ids are unique', docIds.length === docSet.size, `${docIds.length} rows, ${docSet.size} unique`);

const layers = new Set(['常驻区域', '子区域', '受控层']);
const badLayers = rows.filter((row) => !layers.has(row.layer)).map((row) => `${row.id}:${row.layer}`);
check('every row uses one of the three layers', badLayers.length === 0, badLayers.join(', '));
const missingFields = rows.filter((row) => !row.name || !row.mount || !row.duty || !row.input || !row.permission || !row.size)
  .map((row) => row.id);
check('every row states name / mount / duty / input / permission / size', missingFields.length === 0, missingFields.join(', '));
const badPermissions = rows.filter((row) => !/^(内容|引导|无)/.test(row.permission))
  .map((row) => `${row.id}:${row.permission}`);
check('every row states a 内容 / 引导 / 无 permission', badPermissions.length === 0, badPermissions.join(', '));

// Code is the second half of the contract: a stable id exists as a literal.
const markerSource = [];
for (const name of readdirSync(CLIENT)) {
  if (!/\.(tsx?|jsx?)$/.test(name)) continue;
  const text = read(join(CLIENT, name));
  for (const match of text.matchAll(/['"]data-region-id['"]\s*:\s*['"]([^'"]+)['"]/g)) {
    markerSource.push({ id: match[1], file: name });
  }
  for (const match of text.matchAll(/data-region-id=["']([^"']+)["']/g)) {
    markerSource.push({ id: match[1], file: name });
  }
}
const codeSet = new Set(markerSource.map((m) => m.id));
const missingInCode = [...docSet].filter((id) => !codeSet.has(id));
const unregistered = [...codeSet].filter((id) => !docSet.has(id));
check('every documented region has a data-region-id in the client', missingInCode.length === 0, missingInCode.join(', '));
check('every client data-region-id is documented', unregistered.length === 0, unregistered.join(', '));

const allowedLayers = new Set(['layer.nav', 'layer.file', 'layer.shot']);
const extraLayers = [...codeSet].filter((id) => id.startsWith('layer.') && !allowedLayers.has(id));
check('controlled layers stay on the explicit whitelist', extraLayers.length === 0, extraLayers.join(', '));
for (const id of ['layer.nav', 'layer.file', 'layer.shot']) {
  check(`controlled layer is registered: ${id}`, docSet.has(id) && codeSet.has(id));
}

// The old floating forms must not come back.
const allClient = readdirSync(CLIENT)
  .filter((name) => /\.(tsx?|jsx?)$/.test(name))
  .map((name) => read(join(CLIENT, name)))
  .join('\n');
for (const marker of ['data-attention-inbox', 'data-audit-overlay']) {
  check(`removed floating marker stays gone: ${marker}`, !allClient.includes(marker));
}

console.log(`\nregion contract: ${passed} passed, ${failed} failed; ${rows.length} documented regions, ${codeSet.size} client ids`);
process.exit(failed ? 1 : 0);
