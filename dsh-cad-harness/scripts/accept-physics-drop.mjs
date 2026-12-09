// Acceptance: a DROP is answered against a DECLARED ground.
//
// WHY. The player used to invent its floor from the lowest sampled pose, which
// answers the wrong question: "where did it end up" instead of "what happens when
// it lands". The physics tool now takes `ground` (a plane at z with friction and
// restitution) and reports the drop: impact time, impact speed, bounces, rest.
//
// The oracle is analytic, so this can be tight instead of "looks plausible":
// a body released from rest falls h = z0 − halfExtent − groundZ in
//   t = sqrt(2h/g)          and arrives at v = sqrt(2gh)
// (g = 9810 mm/s², z-up). A bounce must exist when restitution is declared, and
// NO drop report may be invented when no ground was declared.
//
// It also pins a unit bug that made every drop 2.4× too slow: rapier's default
// `normalized_max_linear_velocity` is 400, which in a MILLIMETRE world is 400mm/s
// — free fall hit a terminal velocity after three steps. The impact speed here is
// ~1300mm/s, so it fails loudly if that cap ever comes back.
//
//   node scripts/accept-physics-drop.mjs
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const workspace = await mkdtemp(join(tmpdir(), 'cad-phys-drop-'));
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

const G = 9810;                 // mm/s², z-up
const SIDE = 20;                // the cube below
const HALF = SIDE / 2;          // its half extent
const Z0 = 100;                 // release height of its CENTRE
const GROUND_Z = 0;
const dropHeight = Z0 - HALF - GROUND_Z;   // 90mm
const expectTime = Math.sqrt((2 * dropHeight) / G);
const expectSpeed = Math.sqrt(2 * G * dropHeight);

const scene = (extra = {}) => ({
  durationSec: 1.5,
  parts: [{ name: 'cube', bodyType: 'dynamic', position: [0, 0, Z0], scadCode: `cube([${SIDE},${SIDE},${SIDE}], center=true);` }],
  joints: [],
  ...extra,
});

// ---------- 1. with a declared ground ----------
const drop = await call('simulate_physics', scene({
  gravity: [0, 0, -G],
  ground: { z: GROUND_Z, friction: 0.7, restitution: 0.4 },
}));
const d = drop?.drop;
check('1  the run reports a drop block', Boolean(d), d ? JSON.stringify(d) : 'missing');
if (d) {
  check('1a it landed', d.landed === true, `landed=${d.landed}`);
  check('1b the drop height is the geometric one', Math.abs(d.dropHeightMm - dropHeight) <= 1.5,
    `${d.dropHeightMm}mm vs ${dropHeight}mm`);
  const tErr = Math.abs(d.impactTimeSec - expectTime) / expectTime;
  check('1c impact time matches sqrt(2h/g) within 15%', tErr <= 0.15,
    `${d.impactTimeSec}s vs ${expectTime.toFixed(4)}s (${(tErr * 100).toFixed(1)}%)`);
  const vErr = Math.abs(d.impactSpeedMmPerSec - expectSpeed) / expectSpeed;
  check('1d impact speed matches sqrt(2gh) within 15%', vErr <= 0.15,
    `${d.impactSpeedMmPerSec}mm/s vs ${expectSpeed.toFixed(0)}mm/s (${(vErr * 100).toFixed(1)}%)`);
  // The old unit bug capped free fall at 400mm/s; 90mm of fall must exceed it by
  // a wide margin or the solver is running a different physics from the maths.
  check('1e the impact is NOT clamped at rapier\'s 400 unit ceiling',
    d.impactSpeedMmPerSec > 800, `${d.impactSpeedMmPerSec}mm/s`);
  check('1f a declared restitution produces a bounce',
    d.bounceCount >= 1 && d.maxBounceHeightMm > 0.5,
    `${d.bounceCount} bounce(s), ${d.maxBounceHeightMm}mm`);
  check('1g it comes to rest after landing',
    typeof d.restTimeSec === 'number' && d.restTimeSec > d.impactTimeSec,
    `rest ${d.restTimeSec}s vs impact ${d.impactTimeSec}s`);
  check('1h the declared floor is echoed', d.groundZ === GROUND_Z, String(d.groundZ));
}

// ---------- 2. without a ground: no invented floor ----------
const free = await call('simulate_physics', scene({ gravity: [0, 0, -G] }));
check('2  a run with no declared ground reports no drop block',
  free?.drop === undefined, JSON.stringify(free?.drop ?? null));
check('2b …and says nothing about landing', !/"landed"/.test(JSON.stringify(free ?? {})),
  'no impact/landed keys');

// ---------- 3. restitution 0 does not bounce ----------
const dead = await call('simulate_physics', scene({
  gravity: [0, 0, -G], ground: { z: GROUND_Z, friction: 0.9, restitution: 0 },
}));
check('3  restitution 0 lands without bouncing',
  dead?.drop?.bounceCount === 0, JSON.stringify(dead?.drop ?? null));

console.log(fail ? `\nFAILED (${fail})` : '\nOK');
process.exit(fail ? 1 : 0);
