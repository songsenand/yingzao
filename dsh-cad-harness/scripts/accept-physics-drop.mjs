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
const MAX_DROP_MM = 200;        // the tool's own hard cap

const failure = async (promise) => {
  try { await promise; return ''; } catch (error) { return String(error?.message ?? error); }
};

// ---------- 1. the mechanics, inside the cap ----------
// A 20mm cube released with its centre 20mm up: the lowest surface is 10mm above
// the ground, i.e. a 10mm drop — the assembly's own height (20mm) is the cap, and
// 10mm is inside it. h = 10mm → t = 45ms, v = 443mm/s (analytic oracle below).
const H = 10;
const expectTime = Math.sqrt((2 * H) / G);
const expectSpeed = Math.sqrt(2 * G * H);
const drop = await call('simulate_physics', {
  gravity: [0, 0, -G],
  ground: { z: 0, friction: 0.7, restitution: 0.4 },
  parts: [{ name: 'cube', bodyType: 'dynamic', position: [0, 0, 20], scadCode: `cube([${SIDE},${SIDE},${SIDE}], center=true);` }],
  joints: [],
});
const d = drop?.drop;
check('1  the run reports a drop block', Boolean(d), d ? JSON.stringify(d) : 'missing');
if (d) {
  check('1a it landed', d.landed === true, `landed=${d.landed}`);
  check('1b the drop height is the geometric one', Math.abs(d.dropHeightMm - H) <= 0.5,
    `${d.dropHeightMm}mm vs ${H}mm`);
  const tErr = Math.abs(d.impactTimeSec - expectTime) / expectTime;
  check('1c impact time matches sqrt(2h/g) within 15%', tErr <= 0.15,
    `${d.impactTimeSec}s vs ${expectTime.toFixed(4)}s (${(tErr * 100).toFixed(1)}%)`);
  const vErr = Math.abs(d.impactSpeedMmPerSec - expectSpeed) / expectSpeed;
  check('1d impact speed matches sqrt(2gh) within 15%', vErr <= 0.15,
    `${d.impactSpeedMmPerSec}mm/s vs ${expectSpeed.toFixed(0)}mm/s (${(vErr * 100).toFixed(1)}%)`);
  check('1e a declared restitution produces a bounce',
    d.bounceCount >= 1 && d.maxBounceHeightMm > 0.5,
    `${d.bounceCount} bounce(s), ${d.maxBounceHeightMm}mm`);
  check('1f it comes to rest after landing',
    typeof d.restTimeSec === 'number' && d.restTimeSec > d.impactTimeSec,
    `rest ${d.restTimeSec}s vs impact ${d.impactTimeSec}s`);
  check('1g the declared floor is echoed', d.groundZ === 0, String(d.groundZ));
}

// ---------- 1h. a drop does NOT judge a connection ----------
// Landing and stability are impact questions; "does this come apart" is not, and
// mixing them lets a drop's numbers be read as "it survived the shock". The
// combination is refused, and the refusal names the tool that does answer it.
const mixed = await failure(call('simulate_physics', {
  gravity: [0, 0, -G], ground: { z: 0 },
  parts: [
    { name: 'cube', bodyType: 'dynamic', position: [0, 0, 20], scadCode: `cube([${SIDE},${SIDE},${SIDE}], center=true);` },
    { name: 'post', bodyType: 'fixed', position: [40, 0, 0], scadCode: 'cube([10,10,40], center=true);' },
  ],
  joints: [{ type: 'contact', bodyA: 'cube', bodyB: 'post', anchorWorld: [0, 0, 0], seatMm: 1 }],
}));
check('1h ground + a contact joint is REFUSED', /does not judge a connection/.test(mixed),
  mixed.split('\n')[0] ?? '');
check('1i …and the refusal points at fitSweep', /fitSweep/.test(mixed), mixed.split('\n').slice(-2, -1)[0] ?? '');

// ---------- 2. the height cap ----------
// Releasing 90mm above the ground on a 20mm cube is REFUSED: a drop may be at most
// the assembly's own height, and never more than 200mm. Both bounds keep the step
// count tied to the question (a landing), not to a fall from orbit.
const tooHigh = await failure(call('simulate_physics', {
  gravity: [0, 0, -G], ground: { z: 0 },
  parts: [{ name: 'cube', bodyType: 'dynamic', position: [0, 0, 100], scadCode: `cube([${SIDE},${SIDE},${SIDE}], center=true);` }],
  joints: [],
}));
check('2  a 90mm release on a 20mm assembly is REFUSED',
  /exceeds the cap/.test(tooHigh), tooHigh.split('\n').slice(0, 2).join(' '));
check('2b …and the message names the bound and the actual cap',
  /assembly height/.test(tooHigh) && /cap is 20\.0mm/.test(tooHigh),
  tooHigh.split('\n').slice(-2, -1)[0] ?? '');

// The 200mm ceiling needs a tall FALLING assembly to be the binding limit: a
// 200mm-tall dynamic post next to the cube sets the assembly height to 200mm, so a
// 200mm release is allowed and 210mm is not. (A fixed fixture is environment, not
// part of the assembly — it must not decide the drop height.)
const tallPart = (z) => [
  { name: 'post', bodyType: 'dynamic', position: [100, 0, z + 100], scadCode: 'cube([10,10,200], center=true);' },
  { name: 'cube', bodyType: 'dynamic', position: [0, 0, z], scadCode: `cube([${SIDE},${SIDE},${SIDE}], center=true);` },
];
const atCap = await call('simulate_physics', { gravity: [0, 0, -G], ground: { z: 0 }, parts: tallPart(HALF + MAX_DROP_MM), joints: [] });
check('2c a 200mm release on a tall assembly is allowed',
  atCap?.drop?.landed === true && Math.abs(atCap.drop.dropHeightMm - MAX_DROP_MM) <= 0.5,
  JSON.stringify(atCap?.drop ?? null));
const overCap = await failure(call('simulate_physics', {
  gravity: [0, 0, -G], ground: { z: 0 }, parts: tallPart(HALF + MAX_DROP_MM + 10), joints: [],
}));
check('2d …and 210mm is refused', /exceeds the cap/.test(overCap), overCap.split('\n')[0] ?? '');

// ---------- 3. the velocity ceiling ----------
// rapier's default `normalized_max_linear_velocity` is 400 — 400 m/s in a metre
// world, but 400mm/s here, which used to pin every free fall after three steps.
// A 200mm drop arrives at ~1980mm/s; anything near 400 means the clamp is back.
check('3  the 200mm impact is NOT clamped at rapier\'s 400 unit ceiling',
  (atCap?.drop?.impactSpeedMmPerSec ?? 0) > 1500, `${atCap?.drop?.impactSpeedMmPerSec}mm/s`);

// ---------- 4. no ground ⇒ no invented floor ----------
const free = await call('simulate_physics', {
  gravity: [0, 0, -G],
  parts: [{ name: 'cube', bodyType: 'dynamic', position: [0, 0, 20], scadCode: `cube([${SIDE},${SIDE},${SIDE}], center=true);` }],
  joints: [],
});
check('4  a run with no declared ground reports no drop block',
  free?.drop === undefined, JSON.stringify(free?.drop ?? null));

// ---------- 4b. stability: the COM must be over what is under it ----------
// A wide, flat plate lands squarely: its centre of mass sits well inside its own
// footprint, so the margin is positive and nothing tips.
const plate = await call('simulate_physics', {
  gravity: [0, 0, -G], ground: { z: 0, friction: 0.8, restitution: 0.1 },
  // bottom at 10mm = the assembly's own height, i.e. exactly the cap
  parts: [{ name: 'plate', bodyType: 'dynamic', position: [0, 0, 15], scadCode: 'cube([100,100,10], center=true);' }],
  joints: [],
});
const pd = plate?.drop;
check('4b a wide plate lands with the COM inside its support',
  pd?.comOutsideSupportAtImpact === false && (pd?.supportMarginAtImpactMm ?? -1) > 10,
  JSON.stringify({ margin: pd?.supportMarginAtImpactMm, outside: pd?.comOutsideSupportAtImpact }));

// A 10×10×100 post dropped at 30° about Y lands on ONE EDGE: its centre of mass
// is outside the line of contact, which is the definition of "it must fall over".
const tilted = await call('simulate_physics', {
  gravity: [0, 0, -G], ground: { z: 0, friction: 0.8, restitution: 0.1 },
  parts: [{
    name: 'post', bodyType: 'dynamic', position: [0, 0, 60], rotation: [0, 30, 0],
    scadCode: 'cube([10,10,100], center=true);',
  }],
  joints: [],
});
const td = tilted?.drop;
check('4c a post dropped on one edge reports the COM outside its support',
  td?.comOutsideSupportAtImpact === true && (td?.supportMarginAtImpactMm ?? 1) < 0,
  JSON.stringify({ margin: td?.supportMarginAtImpactMm, outside: td?.comOutsideSupportAtImpact }));
check('4d …and it really does topple',
  tilted?.fellOver?.post === true, JSON.stringify(tilted?.fellOver ?? null));

// ---------- 5. restitution 0 does not bounce ----------
const dead = await call('simulate_physics', {
  gravity: [0, 0, -G], ground: { z: 0, friction: 0.9, restitution: 0 },
  parts: [{ name: 'cube', bodyType: 'dynamic', position: [0, 0, 20], scadCode: `cube([${SIDE},${SIDE},${SIDE}], center=true);` }],
  joints: [],
});
check('5  restitution 0 lands without bouncing',
  dead?.drop?.bounceCount === 0, JSON.stringify(dead?.drop ?? null));

console.log(fail ? `\nFAILED (${fail})` : '\nOK');
process.exit(fail ? 1 : 0);
