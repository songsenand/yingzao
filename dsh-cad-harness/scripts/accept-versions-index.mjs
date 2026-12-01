#!/usr/bin/env node
// C2 acceptance: the project index is a projection, not a second truth.
//
// It checks the two properties that make `cad_inspect versions` safe to add:
//   1. one row per PART (zero-version parts included), with counts from the
//      version manifest — never from `parts[].versionIds`;
//   2. no verdict vocabulary and no extra state: the index is computed on every
//      call, carries only ids/names/counts/status, and writes nothing.
//
// The pure function is tested with deliberately WRONG `versionIds` sentinels;
// the registration check proves the op is actually wired with no arguments.

import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'cad-versions-index-'));
process.env.DSH_HOME = home;
process.env.DSH_CAD_PYTHON = 'off';

const { buildVersionsIndex, renderVersionsIndex } = await import('../src/host/versions-index.ts');
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  PASS ${name}`);
  else { failed++; console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};

// Four parts: one with a bogus versionIds sentinel, one with an empty
// versionIds but two real versions, one with no versions, one retired.
const parts = [
  { id: 'p001', name: 'base', nameSource: 'agent', createdAt: 't', lastActiveAt: 't4', versionIds: ['v999'] },
  { id: 'p002', name: 'turret', nameSource: 'agent', createdAt: 't', lastActiveAt: 't3', versionIds: [] },
  { id: 'p003', name: 'snowflake', nameSource: 'agent', createdAt: 't', lastActiveAt: 't2', versionIds: [] },
  { id: 'p004', name: 'old', nameSource: 'agent', createdAt: 't', lastActiveAt: 't1', versionIds: [], retiredAt: 't0', retiredReason: 'test' },
];

const version = (id, partId, status, timestamp) => ({
  id, partId, status, timestamp,
  userIntent: 'test', parentVersion: null,
});
const versions = [
  version('v001', 'p001', 'draft', '2026-01-01T00:00:00Z'),
  version('v002', 'p002', 'approved', '2026-01-02T00:00:00Z'),
  version('v003', 'p002', 'draft', '2026-01-03T00:00:00Z'),
  version('v004', 'p004', 'rejected', '2026-01-04T00:00:00Z'),
  version('v005', undefined, 'draft', '2026-01-05T00:00:00Z'), // no partId
  version('v006', 'p999', 'draft', '2026-01-06T00:00:00Z'),    // orphan partId
];

const index = buildVersionsIndex(parts, versions);
const byName = Object.fromEntries(index.parts.map((row) => [row.name, row]));

check('one row per part (zero-version parts included)',
  index.parts.length === parts.length, `${index.parts.length} vs ${parts.length}`);
check('totals.parts equals the part count', index.totals.parts === parts.length, String(index.totals.parts));
check('totals.versions equals the version manifest length', index.totals.versions === versions.length, String(index.totals.versions));
check('unattributable versions are declared, not hidden',
  index.totals.unclassifiedVersions === 2, String(index.totals.unclassifiedVersions));

check('bogus parts[].versionIds is ignored',
  byName.base.versions === 1 && byName.base.latest === 'v001',
  JSON.stringify(byName.base));
check('an empty versionIds does not suppress real version rows',
  byName.turret.versions === 2 && byName.turret.latest === 'v003',
  JSON.stringify(byName.turret));
check('the latest status comes from the latest version row',
  byName.turret.status === 'draft', String(byName.turret.status));
check('a part with no versions has no latest/status and count 0',
  byName.snowflake.latest === undefined && byName.snowflake.versions === 0 && byName.snowflake.status === undefined,
  JSON.stringify(byName.snowflake));
check('a retired part is marked and still counted',
  byName.old.retired === true && byName.old.versions === 1 && byName.old.status === 'rejected',
  JSON.stringify(byName.old));

const rendered = renderVersionsIndex(index);
const lines = rendered.split('\n');
check('render has one data line per part (plus summary and column header)',
  lines.length === parts.length + 2, `${lines.length} lines for ${parts.length} parts`);
check('render states the totals',
  rendered.includes(`${parts.length} parts`) && rendered.includes(`${versions.length} versions`) &&
  rendered.includes('2 unclassified'), rendered.split('\n')[0]);
check('render does not use verdict vocabulary',
  !/\bverdict\b/i.test(rendered) && !/\bblocked\b/i.test(rendered) && !/\bpass\b/i.test(rendered),
  rendered);
check('render marks the zero-version part and the retired part',
  /snowflake\s+—\s+—\s+0/.test(rendered) && /old\s+v004\s+rejected\s+1\s+\(retired\)/.test(rendered),
  rendered);

// The status column is omitted when every latest version is draft: 20 copies
// of "draft" are noise, and the index is a reading surface, not a report.
const allDraft = buildVersionsIndex(
  [{ id: 'p1', name: 'only', nameSource: 'agent', createdAt: 't', lastActiveAt: 't', versionIds: [] }],
  [version('v001', 'p1', 'draft', '2026-01-01T00:00:00Z')],
);
const draftRender = renderVersionsIndex(allDraft);
check('a constant draft status column is omitted',
  !/status/i.test(draftRender) && !/\bdraft\b/i.test(draftRender), draftRender);

// Registration: the op must be wired with no required args and must sit on
// cad_inspect. This is the same metadata the surface builder reads.
const { registerCadTools } = await import('../src/host/tools.ts');
const tools = new Map();
const ctx = {
  tools: { register: (definition) => { tools.set(definition.name, definition); return () => {}; } },
  connection: { fetch: { register: () => (() => {}) } },
  attachments: { saveImages: async () => [] },
  reflect: { get: () => undefined },
  on: () => () => {},
  effect: (fn) => { try { fn(); } catch { /* ignore registration effects */ } },
  logger: { debug() {}, info() {}, warn() {}, error() {} },
};
registerCadTools(ctx);
const tool = tools.get('list_versions');
check('list_versions is registered', Boolean(tool));
check('list_versions declares cad_inspect.versions',
  tool?.surface?.id === 'cad_inspect' && tool?.surface?.action === 'versions',
  JSON.stringify(tool?.surface));
const params = tool?.parameters ?? {};
const required = Array.isArray(params.required) ? params.required : [];
check('list_versions takes no arguments',
  required.length === 0 && Object.keys(params.properties ?? {}).length === 0,
  JSON.stringify(params));
const surfaceRendered = typeof tool?.surface?.render === 'function' ? tool.surface.render(index) : '';
check('the surface metadata carries the compact renderer',
  surfaceRendered === rendered && !surfaceRendered.trim().startsWith('{'),
  surfaceRendered.slice(0, 120));

// Integration: call the REGISTERED tool against a real (temp) project. The pure
// function above proves the math; this proves the binding → projectStores →
// manifest path a live session uses, and that the compact renderer is attached
// to the tool the surface delegates to.
const projectRoot = join(home, 'fixture-project');
mkdirSync(join(projectRoot, 'cad-data', 'parts'), { recursive: true });
writeFileSync(join(projectRoot, 'cad-data', 'parts', 'manifest.json'), JSON.stringify({
  schemaVersion: 1,
  parts: [
    { id: 'p001', name: 'base', nameSource: 'agent', createdAt: 't', lastActiveAt: 't2', versionIds: ['v999'] },
    { id: 'p002', name: 'empty', nameSource: 'agent', createdAt: 't', lastActiveAt: 't1', versionIds: [] },
  ],
}, null, 2));
writeFileSync(join(projectRoot, 'cad-data', 'manifest.json'), JSON.stringify({
  versions: [
    { id: 'v001', timestamp: '2026-01-01T00:00:00Z', userIntent: 'fixture', parentVersion: null, partId: 'p001', status: 'draft' },
  ],
}, null, 2));
mkdirSync(join(home, 'cad', 'sessions'), { recursive: true });
writeFileSync(join(home, 'cad', 'sessions', 'test.json'), JSON.stringify({
  schemaVersion: 1, sessionId: 'test', projectRoot, boundAt: new Date().toISOString(),
}, null, 2));
const filesBefore = readdirSync(join(projectRoot, 'cad-data'), { recursive: true }).sort();
const live = await tool.execute({}, { agent: { session: { header: { id: 'test', cwd: projectRoot } } } });
const filesAfter = readdirSync(join(projectRoot, 'cad-data'), { recursive: true }).sort();
check('the live read writes nothing to the project',
  JSON.stringify(filesBefore) === JSON.stringify(filesAfter),
  `${JSON.stringify(filesBefore)} -> ${JSON.stringify(filesAfter)}`);
check('the registered tool reads a live (temp) project',
  live?.parts?.length === 2 && live.totals.parts === 2 && live.totals.versions === 1,
  JSON.stringify(live?.totals));
check('the live read is one row per part and includes the empty one',
  live.parts.find((row) => row.name === 'empty')?.latest === undefined &&
  live.parts.find((row) => row.name === 'base')?.versions === 1,
  JSON.stringify(live.parts));
const liveText = tool.output.render({}, live)[0].text;
check('the live reply is the compact table, not JSON',
  liveText.startsWith('2 parts') && !liveText.trim().startsWith('{'), liveText.slice(0, 120));

rmSync(home, { recursive: true, force: true });
console.log(failed ? `\naccept-versions-index: ${failed} FAILURE(S)` : '\naccept-versions-index: PASS');
process.exit(failed ? 1 : 0);
