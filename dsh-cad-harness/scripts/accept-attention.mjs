// Acceptance for the per-session attention store (2026-12-04, U27 slice 1a).
//
// The store is deliberately dumb: pins + spent keys, no notion of "current".
// What this guards is the parts the panel relies on: one row per record,
// newest-first, sessions isolated, a corrupt file never taking the panel down,
// and an idempotent spend.
//
//   node scripts/accept-attention.mjs
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

const home = await mkdtemp(join(tmpdir(), 'cad-attention-'));
process.env.DSH_HOME = home;
const { attentionPath, pinAttention, readAttention, spendAttention } = await import('../src/host/attention.ts');

const S1 = 'sess-1';
const S2 = 'sub/agent 2';

// ── empty state + path shape ───────────────────────────────────────────────
const path1 = attentionPath(S1);
check(path1.startsWith(join(home, 'cad', 'sessions')), 'the file lives beside the project bindings', path1);
check(path1.endsWith('.attention.json'), 'the file is namespaced per feature', path1);
check(attentionPath(S2).includes('sub_agent_2'), 'session ids are sanitized like the binding file', attentionPath(S2));
const empty = await readAttention(S1);
check(empty.pins.length === 0 && empty.spent.length === 0, 'a missing file reads as the empty state');

// ── pin / re-pin ───────────────────────────────────────────────────────────
const first = await pinAttention(S1, {
  partId: 'p003', project: '/work/ToyMarker', kind: 'version', id: 'v010', note: '看这个倒角',
});
check(first.key === 'version:v010', 'the key names the record, not the part', first.key);
check(/^\d{4}-\d{2}-\d{2}T/.test(first.at), 'the pin carries an ISO timestamp', first.at);

const again = await pinAttention(S1, {
  partId: 'p003', project: '/work/ToyMarker', kind: 'version', id: 'v010', note: '换个说法',
});
let state = await readAttention(S1);
check(state.pins.length === 1, 're-pinning the same record refreshes instead of stacking', String(state.pins.length));
check(state.pins[0].note === '换个说法' && state.pins[0].at === again.at, 'the re-pin carries the new note');

// ── same part, next version: both kept (the old one expires by rule) ───────
await new Promise((resolve) => setTimeout(resolve, 5));
await pinAttention(S1, { partId: 'p003', project: '/work/ToyMarker', kind: 'version', id: 'v011' });
state = await readAttention(S1);
check(state.pins.length === 2, 'a newer record of the same part is a second row', String(state.pins.length));
check(state.pins[0].id === 'v011', 'newest first', state.pins.map((p) => p.id).join(','));
check(state.pins.some((p) => p.id === 'v010'), 'the older record stays addressable as history');

// A run is a record too: the panel's "记录" is version | run.
await pinAttention(S1, { partId: 'p003', project: '/work/ToyMarker', kind: 'run', id: 'r044', note: '这次检查失败' });
state = await readAttention(S1);
check(state.pins.some((p) => p.key === 'run:r044'), 'a validation run can be pinned', state.pins.map((p) => p.key).join(','));

// ── sessions are isolated ──────────────────────────────────────────────────
await pinAttention(S2, { partId: 'p001', project: '/other', kind: 'version', id: 'v001' });
check((await readAttention(S1)).pins.length === 3, 'another session\'s pin does not leak into this one');
check((await readAttention(S2)).pins.length === 1, 'the other session keeps its own pin');

// ── spend is idempotent ────────────────────────────────────────────────────
let spent = await spendAttention(S1, 'version:v011');
check(spent.includes('version:v011'), 'spending records the key');
spent = await spendAttention(S1, 'version:v011');
check(spent.filter((k) => k === 'version:v011').length === 1, 'spending twice adds no duplicate', String(spent.length));
const afterSpend = await readAttention(S1);
check(afterSpend.spent.includes('version:v011'), 'the spent list survives a re-read');
check(afterSpend.pins.length === 3, 'spending does not delete the pin (history stays addressable)');

// ── corrupt files are tolerated ────────────────────────────────────────────
const corrupt = attentionPath('broken');
await mkdir(dirname(corrupt), { recursive: true });
await writeFile(corrupt, '{ not json', 'utf8');
check((await readAttention('broken')).pins.length === 0, 'corrupt JSON reads as empty, not a crash');
await pinAttention('broken', { partId: 'p1', project: '/p', kind: 'version', id: 'v1' });
check((await readAttention('broken')).pins.length === 1, 'the next pin rewrites the file');

// Malformed rows are dropped, valid ones kept.
const mixed = attentionPath('mixed');
await mkdir(dirname(mixed), { recursive: true });
await writeFile(mixed, JSON.stringify({
  pins: [
    { key: 'version:v1', partId: 'p1', project: '/p', kind: 'version', id: 'v1', at: '2026-12-04T00:00:00.000Z' },
    { key: 'nonsense', kind: 'version' },
  ],
  spent: ['version:v1', 42],
}), 'utf8');
const mixedState = await readAttention('mixed');
check(mixedState.pins.length === 1, 'a malformed pin row is dropped', String(mixedState.pins.length));
check(mixedState.spent.length === 1, 'a non-string spent entry is dropped', String(mixedState.spent.length));

// The document on disk is plain JSON with both fields.
const doc = JSON.parse(await readFile(attentionPath(S1), 'utf8'));
check(Array.isArray(doc.pins) && Array.isArray(doc.spent), 'the file is {pins, spent}');

await rm(home, { recursive: true, force: true });
console.log(failures === 0 ? '\nOK' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
