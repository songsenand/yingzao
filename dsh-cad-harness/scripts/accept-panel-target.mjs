// Acceptance for the attention → panel hand-off (2026-12-04).
//
// The user's report: the prompt appeared, the panel opened, nothing was
// selected. The params channel alone cannot promise the body sees the open, so
// the target is ALSO queued here until a mounted panel consumes it. This pins
// the queue's contract: one target, newest wins, consumable exactly once.
//
//   node scripts/accept-panel-target.mjs
import { requestPanelTarget, shouldApplyPanelTarget, subscribePanelTarget, takePanelTarget } from '../src/client/panel-target.ts';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

check(takePanelTarget() === null, 'an empty queue returns nothing');

const first = requestPanelTarget({ project: '/p', partId: 'p001' });
check(first.token > 0 && first.project === '/p', 'a request carries project + part', JSON.stringify(first));
const taken = takePanelTarget();
check(taken?.partId === 'p001', 'the queue hands the target over');
check(takePanelTarget() === null, 'a target is consumed exactly once');

const a = requestPanelTarget({ project: '/p', partId: 'p001', versionId: 'v001' });
const b = requestPanelTarget({ project: '/p', partId: 'p002', versionId: 'v009' });
check(b.token === a.token + 1, 'tokens are monotonic', `${a.token} → ${b.token}`);
check(takePanelTarget()?.partId === 'p002', 'newest wins (one slot, not a history)');

let heard = 0;
let last = null;
const off = subscribePanelTarget((target) => { heard += 1; last = target; });
requestPanelTarget({ project: '/p', partId: 'p003' });
check(heard === 1 && last?.partId === 'p003', 'a mounted panel hears the request immediately', String(heard));
takePanelTarget();
off();
requestPanelTarget({ project: '/p', partId: 'p004' });
check(heard === 1, 'an unsubscribed panel hears nothing more', String(heard));
check(takePanelTarget()?.partId === 'p004', 'and the request still queues for a later mount');

// ── does a target win the view? ────────────────────────────────────────────
check(shouldApplyPanelTarget({ visible: false, source: 'user', same: false }),
  'a hidden panel yields to the invitation, even over a handmade selection');
check(shouldApplyPanelTarget({ visible: true, source: 'user', same: true }),
  'a visible panel already showing the target accepts it (no-op)');
check(shouldApplyPanelTarget({ visible: true, source: 'agent', same: false }),
  'a visible panel showing an agent selection yields');
check(!shouldApplyPanelTarget({ visible: true, source: 'user', same: false }),
  'a VISIBLE handmade selection is not overwritten (the notice stays)');

console.log(failures === 0 ? '\nOK' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
