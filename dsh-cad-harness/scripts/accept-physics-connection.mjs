// Acceptance: a DECLARED CONNECTION answers "does this come apart?".
//
// WHY. An ideal rapier joint has infinite strength and zero clearance, so it can
// never open — reporting "the joint held" is a tautology and says nothing about a
// printed fit. The honest model is a `contact` joint: no constraint, the two
// bodies are held only by their own geometry and friction (a pin in a bore, a
// plate resting on a plate). That is exactly the 万向节 question (Ø8.0 pin in a
// Ø8.14 blind bore, no glue): it looks assembled, but under gravity the block
// slides off its 4.2mm-deep seat.
//
//   node scripts/accept-physics-connection.mjs
//
// Two directions are pinned down, because one of them alone can be passed by a
// metric that never measures anything:
//   * HELD   — a block resting on a fixed plate must NOT be reported as opened;
//   * OPENED — a block hanging on a horizontal pin must be reported as opened,
//              at a time, with the separation and the drop that goes with it.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const workspace = await mkdtemp(join(tmpdir(), 'cad-phys-conn-'));
const { registerCadTools } = await import('../src/host/tools.ts');
const tools = new Map();
const ctx = {
  tools: { register: (def) => { tools.set(def.name, def); } },
  attachments: { saveImages: async (items) => items.map((it) => ({ kind: 'stub', name: it.name })) },
  reflect: { get: () => undefined },
  on: () => {},
};
registerCadTools(ctx);
const exec = { agent: { session: { header: { cwd: workspace } } } };
const call = async (name, args) => {
  const def = tools.get(name);
  if (!def) throw new Error(`tool ${name} not registered`);
  return def.execute(args, exec);
};

let fail = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) fail++;
};
const G = 9810;

// ---------- 1. HELD: a block resting on a fixed plate ----------
const held = await call('simulate_physics', {
  durationSec: 1.0,
  gravity: [0, 0, -G],
  parts: [
    { name: 'plate', bodyType: 'fixed', position: [0, 0, -2], scadCode: 'cube([40,40,4], center=true);' },
    { name: 'block', bodyType: 'dynamic', position: [0, 0, 2], scadCode: 'cube([20,20,4], center=true);' },
  ],
  joints: [{
    type: 'contact', bodyA: 'block', bodyB: 'plate',
    anchorWorld: [0, 0, 0], seatMm: 0.5,
  }],
});
const hc = held?.connections?.[0];
check('1  a contact connection is reported', Boolean(hc), JSON.stringify(hc ?? null));
check('1a a block resting on a plate is reported as HELD (no openedAtSec)',
  hc && hc.openedAtSec === undefined, JSON.stringify(hc ?? null));
check('1b …and the separation stays under the seat',
  (hc?.maxSeparationMm ?? 99) < 0.5, String(hc?.maxSeparationMm));

// ---------- 2. OPENED: a block hanging on a vertical pin, 4.2mm engagement ----------
// This is the 万向节 fit in miniature: a Ø8 pin entering a Ø8.2 BLIND socket only
// 4.2mm deep. No glue, no constraint — gravity pulls the block down and it drops
// off the pin. (A pin through a deeper THROUGH hole would hold: it acts as a
// hinge, which is why the depth is the whole question.)
const opened = await call('simulate_physics', {
  durationSec: 1.2,
  gravity: [0, 0, -G],
  parts: [
    { name: 'pin', bodyType: 'fixed', position: [0, 0, 20.8], rotation: [0, 0, 0], scadCode: 'cylinder(d=8, h=30, center=true);' },
    {
      name: 'block', bodyType: 'dynamic', position: [0, 0, 0],
      scadCode: 'difference() { cube([20,20,20], center=true); translate([0,0,5.9]) cylinder(d=8.2, h=4.2, center=true); }',
    },
  ],
  joints: [{
    type: 'contact', bodyA: 'block', bodyB: 'pin',
    anchorWorld: [0, 0, 5.8], seatMm: 0.3,
  }],
});
const oc = opened?.connections?.[0];
check('2  the pin/socket fit is reported as a connection', Boolean(oc), JSON.stringify(oc ?? null));
check('2a it is reported as OPENED, at a time',
  typeof oc?.openedAtSec === 'number' && oc.openedAtSec > 0,
  JSON.stringify(oc ?? null));
// The seat is 4.2mm deep: a separation beyond that means the block really left
// the pin, not that the anchors drifted a little.
check('2b …with a separation beyond the seat depth',
  (oc?.maxSeparationMm ?? 0) > 4.2, String(oc?.maxSeparationMm));
// No glue, a 4.2mm seat, gravity: it must leave almost immediately. A late
// "opened" would mean the metric is watching the wrong thing.
check('2c …leaving early (4.2mm seat, no glue, gravity)',
  (oc?.openedAtSec ?? 9) < 0.1, `${oc?.openedAtSec}s`);

// ---------- 2b. TURN IT OVER instead of dropping it ----------
// Six short runs with gravity along ±X/±Y/±Z: the hand test. Much cheaper than a
// drop (no ground, no impact, coarse step) and each direction is its own claim.
const swept = await call('simulate_physics', {
  durationSec: 0.6,
  gravity: [0, 0, -G],
  fitSweep: true,
  fitSweepSec: 0.4,
  parts: [
    { name: 'pin', bodyType: 'fixed', position: [0, 0, 20.8], scadCode: 'cylinder(d=8, h=30, center=true);' },
    {
      name: 'block', bodyType: 'dynamic', position: [0, 0, 0],
      scadCode: 'difference() { cube([20,20,20], center=true); translate([0,0,5.9]) cylinder(d=8.2, h=4.2, center=true); }',
    },
  ],
  joints: [{ type: 'contact', bodyA: 'block', bodyB: 'pin', anchorWorld: [0, 0, 5.8], seatMm: 0.3 }],
});
const fs = swept?.fitSweep;
check('2b the sweep covered all six directions', fs?.directions?.length === 6, String(fs?.directions?.length));
check('2c gravity +Z is one of them (turning it over is the point)',
  Boolean(fs?.directions?.some((d) => d.gravity[2] > 0)), JSON.stringify(fs?.directions?.map((d) => d.gravity)));
check('2d the socket comes apart when turned over', (fs?.failing ?? []).some((f) => /block~pin/.test(f.joint)),
  JSON.stringify(fs?.failing ?? null));
check('2e …and the run says so in its verdict',
  swept?.overallStatus === 'check' && /需胶水或改设计|装配会散/.test(String(swept?.summary ?? '')),
  `${swept?.overallStatus} · ${swept?.summary ?? ''}`);

// ---------- 3. no `contact` joint ⇒ no connections block ----------
const quiet = await call('simulate_physics', {
  durationSec: 0.4, gravity: [0, 0, -G],
  parts: [{ name: 'box', bodyType: 'dynamic', position: [0, 0, 10], scadCode: 'cube([10,10,10], center=true);' }],
});
check('3  a run with no contact connection reports nothing to report',
  quiet?.connections === undefined, JSON.stringify(quiet?.connections ?? null));

console.log(fail ? `\nFAILED (${fail})` : '\nOK');
process.exit(fail ? 1 : 0);
