// Acceptance for "pin the run that just finished" (2026-12-05).
//
// The user's report: after a fluid run finished, the playback was hard to find,
// and the agent's description of where it lives was wrong twice ("运行 → 整体及
// 仿真 → r023", "运行 → r007"). The fix is a pin on the RUN: a clickable row
// under the turn that opens the playback. This checks the host half — which
// part the pin names, what it writes, and the two cases that must NOT pin.
//
//   node scripts/accept-run-attention.mjs
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

// DSH_HOME decides where the session binding and the attention document live;
// it must be set before the modules that read it at import time.
const home = await mkdtemp(join(tmpdir(), 'cad-run-attention-'));
process.env.DSH_HOME = home;
const { pinRunAttention } = await import('../src/host/run-attention.ts');
const { bindSessionToProject } = await import('../src/host/project.ts');
const { readAttention } = await import('../src/host/attention.ts');
const { liveAttentionPins } = await import('../src/client/attention-view.ts');

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
// A real corpus: v001 belongs to p001, r007 is the fluid run that cites it.
const project = join(REPO, 'examples', 'pitcher-pump-304');
const exec = { agent: { session: { header: { id: 'sess-run-pin' }, seq: 4242 } } };
await bindSessionToProject(exec, project);

// ── the pin ────────────────────────────────────────────────────────────────
const ok = await pinRunAttention(exec, ['v001'], 'r007', '流体回放');
check(ok === true, 'a finished run is pinned for this conversation');
const pins = (await readAttention('sess-run-pin')).pins;
check(pins.length === 1, 'exactly one pin is written', String(pins.length));
check(pins[0]?.kind === 'run' && pins[0]?.id === 'r007', 'the pin is on the run, not on the version');
check(pins[0]?.partId === 'p001', 'the pin names the part that owns the first cited version', String(pins[0]?.partId));
check(pins[0]?.project === project, 'the pin carries the resolved corpus root');
check(pins[0]?.seq === 4242, 'the pin carries the session seq, so the chat can place it under the turn', String(pins[0]?.seq));
check(pins[0]?.note === '流体回放', 'the note says which playback it is', String(pins[0]?.note));

// A part-less run pin is still a run pin: the inline-SCAD physics scene has no
// version to name, and the run is still the thing to open.
check(await pinRunAttention(exec, [], 'r050', '物理回放') === true,
  'an inline-scene run pins without a part');
const all = (await readAttention('sess-run-pin')).pins;
const bare = all.find((pin) => pin.id === 'r050');
check(bare?.kind === 'run' && bare?.partId === undefined, 'the part-less pin carries no partId');
check(liveAttentionPins([bare], [], project, []).length === 1,
  'a part-less run pin is live from the project match alone (no part tree needed)');

// ── the case that must stay silent ─────────────────────────────────────────
check(await pinRunAttention({}, ['v001'], 'r009', 'x') === false,
  'no session → no pin, and the run still stands');
check(!(await readAttention('sess-run-pin')).pins.some((pin) => pin.id === 'r009'),
  'the refusal wrote nothing');

await rm(home, { recursive: true, force: true });
console.log(`\n${failures === 0 ? 'OK' : `${failures} FAILURE(S)`}`);
process.exit(failures === 0 ? 0 : 1);
