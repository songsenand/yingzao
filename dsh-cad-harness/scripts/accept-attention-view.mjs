// Acceptance for the attention expiry rule (2026-12-04, U27 slice 1c).
//
// The user's rule: attention has a lifetime, but not a clock — it dies when the
// record stops being current, when the part is retired, or when the human spent
// it. That rule is one pure function so it can be pinned down here instead of
// only being observable by clicking around a panel.
//
//   node scripts/accept-attention-view.mjs
import { liveAttentionPins, pinsOfTurn, shouldOpenPanel } from '../src/client/attention-view.ts';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

const pin = (key, partId, project, kind, id, seq) => ({
  key, partId, project, kind, id, at: '2026-12-04T00:00:00.000Z', ...(seq === undefined ? {} : { seq }),
});
const part = (id, versions, runs = [], retiredAt) => ({ id, versions, runs, ...(retiredAt ? { retiredAt } : {}) });

const PROJECT = '/work/ToyMarker';
const parts = [
  part('p001', [{ id: 'v002' }, { id: 'v001' }]),
  part('p002', [{ id: 'v009' }], [], '2026-12-03T00:00:00.000Z'),
  part('p003', [{ id: 'v010' }], [{ id: 'r044' }]),
];
const ids = (rows) => rows.map((row) => row.key).join(',');

// ── the happy path ─────────────────────────────────────────────────────────
const head = await liveAttentionPins([pin('version:v002', 'p001', PROJECT, 'version', 'v002')], [], PROJECT, parts);
check(ids(head) === 'version:v002', 'a pin on the head is live', ids(head));

// ── superseded the moment a newer version lands ────────────────────────────
const stale = await liveAttentionPins([pin('version:v001', 'p001', PROJECT, 'version', 'v001')], [], PROJECT, parts);
check(stale.length === 0, 'a pin on a superseded version is expired (no job ran)', ids(stale));

// ── retired parts and spent rows ───────────────────────────────────────────
check(liveAttentionPins([pin('version:v009', 'p002', PROJECT, 'version', 'v009')], [], PROJECT, parts).length === 0,
  'a retired part expires its pins');
check(liveAttentionPins([pin('version:v002', 'p001', PROJECT, 'version', 'v002')], ['version:v002'], PROJECT, parts).length === 0,
  'a spent record is no longer live');

// ── scope ──────────────────────────────────────────────────────────────────
check(liveAttentionPins([pin('version:v002', 'p001', '/work/other', 'version', 'v002')], [], PROJECT, parts).length === 0,
  'a pin from another project is not shown here');
check(liveAttentionPins([pin('version:v002', 'p001', PROJECT, 'version', 'v002')], [], '', parts).length === 0,
  'no project on screen shows nothing');

// ── runs are records too ───────────────────────────────────────────────────
const runLive = liveAttentionPins([pin('run:r044', 'p003', PROJECT, 'run', 'r044')], [], PROJECT, parts);
check(ids(runLive) === 'run:r044', 'a run the part still carries is live', ids(runLive));
const gone = liveAttentionPins([pin('run:r999', 'p003', PROJECT, 'run', 'r999')], [], PROJECT, parts);
check(gone.length === 0, 'a run the part no longer has expires');

// ── order and unknown parts ────────────────────────────────────────────────
const two = liveAttentionPins(
  [pin('version:v010', 'p003', PROJECT, 'version', 'v010'), pin('version:v002', 'p001', PROJECT, 'version', 'v002')],
  [], PROJECT, parts,
);
check(ids(two) === 'version:v010,version:v002', 'newest-first order is preserved', ids(two));
check(liveAttentionPins([pin('version:v001', 'p999', PROJECT, 'version', 'v001')], [], PROJECT, parts).length === 0,
  'a pin whose part is gone expires');

// ── delivery is a terminal stage ───────────────────────────────────────────
check(liveAttentionPins([pin('version:v002', 'p001', PROJECT, 'version', 'v002')], [], PROJECT, parts, ['v002']).length === 0,
  'a delivered version stops being attention');
check(liveAttentionPins([pin('version:v002', 'p001', PROJECT, 'version', 'v002')], [], PROJECT, parts, ['v999']).length === 1,
  'another version\'s delivery does not expire this pin');

// ── the turn window (what the chat tail shows) ─────────────────────────────
const turnPins = [
  pin('version:v010', 'p003', PROJECT, 'version', 'v010', 41),
  pin('version:v002', 'p001', PROJECT, 'version', 'v002', 17),
  pin('version:v003', 'p003', PROJECT, 'version', 'v003', 60),
];
const inTurn = pinsOfTurn(turnPins, 40, 50);
check(ids(inTurn) === 'version:v010', 'only pins whose seq falls inside the turn', ids(inTurn));
check(pinsOfTurn(turnPins, 40, undefined).length === 2, 'an open turn (no end event) keeps later pins',
  String(pinsOfTurn(turnPins, 40, undefined).length));
check(pinsOfTurn(turnPins, undefined, 50).length === 0, 'a turn with no start event shows nothing');
check(pinsOfTurn([pin('version:v002', 'p001', PROJECT, 'version', 'v002')], 0, 99).length === 0,
  'a pin without a seq belongs to no turn (older pins stay in the inbox)');

// ── auto-open: fresh invitations only ──────────────────────────────────────
const NOW = Date.parse('2026-12-04T10:00:00.000Z');
const fresh = { ...pin('version:v002', 'p001', PROJECT, 'version', 'v002'), at: '2026-12-04T09:59:00.000Z' };
const old = { ...pin('version:v002', 'p001', PROJECT, 'version', 'v002'), at: '2026-12-04T09:40:00.000Z' };
check(shouldOpenPanel(fresh, [], NOW), 'a fresh invitation may open the panel');
check(!shouldOpenPanel(old, [], NOW), 'an old invitation waits in the inbox instead of stealing a fresh page');
check(!shouldOpenPanel(fresh, ['version:v002'], NOW), 'a spent pin never opens the panel');
check(!shouldOpenPanel({ ...fresh, kind: 'run' }, [], NOW), 'a run pin does not auto-open (a playback waits in the turn strip)');
check(!shouldOpenPanel({ ...fresh, at: 'not-a-date' }, [], NOW), 'a pin with no parseable time does not auto-open');

console.log(failures === 0 ? '\nOK' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
