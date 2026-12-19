#!/usr/bin/env node
// User-facing terminology and the shared viewport action vocabulary.
//
// The UI already has a raw-Chinese-literal gate (`accept-ui-i18n`). This one
// catches the other drift: the same object/action under two namespaces, the
// old 更多 disclosure coming back, or a viewport action missing its shared id.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { en, zh } from '../src/client/i18n.ts';
import { BASE_VIEWPORT_ACTIONS, VIEWPORT_ACTIONS } from '../src/client/viewport-actions.ts';

let passed = 0;
let failed = 0;
function check(name, condition, detail = '') {
  if (condition) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

check('canonical machine page name (zh)', zh['ui.nav.machineEntry'] === '整机演示' && zh['ui.tab.contract'] === '契约和装配');
check('canonical simulation page name (zh)', zh['ui.nav.machineSim'] === '功能仿真' && zh['ui.tab.replay'] === '功能仿真');
check('canonical machine page name (en)', en['ui.nav.machineEntry'] === 'Machine demo' && en['ui.tab.contract'] === 'Contract & assembly');
check('canonical simulation page name (en)', en['ui.nav.machineSim'] === 'Functional simulation' && en['ui.tab.replay'] === 'Functional simulation');
const legacyZh = Object.entries(zh).filter(([, v]) => v.includes('整机预览')).map(([k]) => k);
const legacyEn = Object.entries(en).filter(([, v]) => /machine preview/i.test(v)).map(([k]) => k);
check('no retired 整机预览 copy in the current dictionary', legacyZh.length === 0, legacyZh.join(', '));
check('no retired Machine preview copy in the current dictionary', legacyEn.length === 0, legacyEn.join(', '));

check('base viewport actions are the shared capture pair',
  BASE_VIEWPORT_ACTIONS.length === 2 && BASE_VIEWPORT_ACTIONS[0] === 'shot.send' && BASE_VIEWPORT_ACTIONS[1] === 'shot.save');
for (const id of ['shot.send', 'shot.save', 'export.gif', 'export.webm', 'analysis']) {
  const spec = VIEWPORT_ACTIONS[id];
  check(`action registry has ${id}`,
    Boolean(spec && zh[spec.labelKey] && zh[spec.titleKey] && en[spec.labelKey] && en[spec.titleKey]));
}

const retired = [
  'playback.more', 'playback.saveShot', 'playback.saveShotTitle',
  'playback.exportGif', 'playback.exportVideo', 'playback.exporting', 'playback.shot',
  'ui.tool.screenshot', 'ui.tool.shotTitle', 'bench.shot',
  'ui.machine.backToPreview', 'ui.machine.backToPreviewTitle',
  'ui.machine.assemblyHint', 'ui.nav.machineAssembly',
];
for (const key of retired) {
  check(`retired key is gone: ${key}`, !(key in zh) && !(key in en));
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const client = join(root, 'src', 'client');
const required = ['playback.ts', 'panel.ts', 'bench-view.tsx'];
for (const file of required) {
  const text = readFileSync(join(client, file), 'utf8');
  check(`${file} uses the shared tool rail`, text.includes('ViewportToolRail'));
  check(`${file} has no old generic 更多 marker`, !text.includes('data-playback-more'));
}
const rail = readFileSync(join(client, 'viewport-rail.tsx'), 'utf8');
check('right rail uses the shared dismissal hook', rail.includes('usePopoverDismiss'));
check('viewport contract and terminology docs exist',
  existsSync(join(root, '..', 'docs', 'dev', 'VIEWPORT-CHROME.md'))
  && existsSync(join(root, '..', 'docs', 'dev', 'TERMINOLOGY.md')));

console.log(`\naccept-terminology: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
