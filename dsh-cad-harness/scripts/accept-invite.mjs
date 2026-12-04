// Acceptance for `cad_deliver invite` (2026-12-04, U27 slice 1b).
//
// The action's whole value is that the panel can trust what it receives: the
// version exists, the part is not retired, the project is the bound one, and
// the pin is written for THIS session. Each of those is a refusal here.
//
//   node scripts/accept-invite.mjs
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

const home = await mkdtemp(join(tmpdir(), 'cad-invite-home-'));
const project = await mkdtemp(join(tmpdir(), 'cad-invite-proj-'));
process.env.DSH_HOME = home;

const SESSION = 'invite-session';
const data = join(project, 'cad-data');
await mkdir(join(data, 'parts'), { recursive: true });
await mkdir(join(data, 'versions'), { recursive: true });
await writeFile(join(data, 'parts', 'manifest.json'), JSON.stringify({
  schemaVersion: 1,
  parts: [
    { id: 'p001', name: '凳面', nameSource: 'agent', createdAt: '2026-12-01T00:00:00Z', lastActiveAt: '2026-12-02T00:00:00Z', versionIds: ['v001', 'v002'] },
    { id: 'p002', name: '退役件', nameSource: 'agent', createdAt: '2026-12-01T00:00:00Z', lastActiveAt: '2026-12-02T00:00:00Z', versionIds: ['v009'], retiredAt: '2026-12-03T00:00:00Z' },
    { id: 'p003', name: '无版本件', nameSource: 'agent', createdAt: '2026-12-01T00:00:00Z', lastActiveAt: '2026-12-02T00:00:00Z', versionIds: [] },
  ],
}), 'utf8');
await writeFile(join(data, 'manifest.json'), JSON.stringify({
  versions: [
    { id: 'v001', partId: 'p001', timestamp: '2026-12-02T00:00:00Z', status: 'draft', userIntent: '凳面', parentVersion: null },
    { id: 'v002', partId: 'p001', timestamp: '2026-12-03T00:00:00Z', status: 'draft', userIntent: '凳面 改', parentVersion: 'v001' },
    { id: 'v009', partId: 'p002', timestamp: '2026-12-02T00:00:00Z', status: 'draft', userIntent: '退役件', parentVersion: null },
  ],
}), 'utf8');

// The session is bound to this project, exactly like a real CAD call would leave it.
const sessions = join(home, 'cad', 'sessions');
await mkdir(sessions, { recursive: true });
await writeFile(join(sessions, `${SESSION}.json`), JSON.stringify({
  schemaVersion: 1, sessionId: SESSION, projectRoot: project, boundAt: '2026-12-04T00:00:00Z',
}), 'utf8');

const { createInviteTool } = await import('../src/host/deliver-attention.ts');
const { readAttention, attentionPath } = await import('../src/host/attention.ts');
const tool = createInviteTool({});
const exec = { agent: { session: { header: { id: SESSION, cwd: project }, seq: 42 } } };

// ── the happy path ─────────────────────────────────────────────────────────
const value = await tool.execute({ versionId: 'v002', note: '  看这个倒角  ' }, exec);
check(value.versionId === 'v002' && value.partId === 'p001', 'the reply names the record and its part', JSON.stringify({ v: value.versionId, p: value.partId }));
check(value.partName === '凳面', 'the reply carries the human name', value.partName);
check(value.project === project, 'the reply carries the resolved corpus root', value.project);
check(value.key === 'version:v002', 'the pin key names the record', value.key);
check((await readAttention(SESSION)).pins[0].seq === 42, 'the pin records the session seq (turn mapping)',
  String((await readAttention(SESSION)).pins[0].seq));
check(value.note === '看这个倒角', 'the note is trimmed', JSON.stringify(value.note));
check(/attention raised on 凳面 v002/.test(value.effect) && /do not claim they looked/.test(value.effect),
  'the effect tells the model it is a proposal, not a look');

const state = await readAttention(SESSION);
check(state.pins.length === 1 && state.pins[0].id === 'v002', 'the pin lands in this session\'s store', String(state.pins.length));
check(state.pins[0].project === project && state.pins[0].partId === 'p001', 'the stored pin is addressable');
check(attentionPath(SESSION).startsWith(join(home, 'cad', 'sessions')), 'the store is per session under $DSH_HOME');

// Re-inviting the same record refreshes, it does not stack.
await tool.execute({ versionId: 'v002', note: '换个说法' }, exec);
const again = await readAttention(SESSION);
check(again.pins.length === 1 && again.pins[0].note === '换个说法', 'a second invite on the same version refreshes the note', String(again.pins.length));

// A different version of the same part is a second row (history stays openable).
await tool.execute({ versionId: 'v001' }, exec);
check((await readAttention(SESSION)).pins.length === 2, 'a second version of the same part is a second row');

// ── refusals ───────────────────────────────────────────────────────────────
const refuses = async (args, pattern, label, runExec = exec) => {
  try {
    await tool.execute(args, runExec);
    check(false, label, 'it did not throw');
  } catch (error) {
    check(pattern.test(String(error?.message ?? error)), label, String(error?.message ?? error).slice(0, 120));
  }
};
await refuses({}, /missing required property "versionId"/, 'a missing versionId is refused');
await refuses({ versionId: 'p001' }, /not a version id/, 'a part id is refused (attention points at a version)');
await refuses({ versionId: 'r044' }, /not a version id/, 'a run id is refused');
await refuses({ versionId: 'v999' }, /unknown version "v999"/, 'an unknown version is refused');
await refuses({ versionId: 'v009' }, /is retired/, 'a retired part is refused (attention on history is spent on arrival)');
await refuses({ versionId: 'v001' }, /needs a session/, 'a call without a session is refused', { agent: { session: { header: { cwd: project } } } });

// ── the note is bounded ────────────────────────────────────────────────────
const long = await tool.execute({ versionId: 'v002', note: 'x'.repeat(500) }, exec);
check(long.note.length === 200, 'the note is capped at 200 chars', String(long.note.length));

// The file on disk is the store's document, not a second format.
const doc = JSON.parse(await readFile(attentionPath(SESSION), 'utf8'));
check(Array.isArray(doc.pins) && Array.isArray(doc.spent), 'the invite writes the store document');

await rm(home, { recursive: true, force: true });
await rm(project, { recursive: true, force: true });
console.log(failures === 0 ? '\nOK' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
