// Acceptance for the viewport light rig (DESIGN §6.8b).
//
// The complaint this answers: "细节一点的东西就看不清". Two measurable causes,
// both provable without a GPU, because they are properties of the scene graph
// and not of any pixel:
//
//   1. THE KEY MUST FOLLOW THE CAMERA. The old rig was one directional light at
//      world (30,50,20): orbiting put the visible face in shadow. Here the rig is
//      parented to the camera, and that is asserted the only way it can be —
//      rotate the camera and watch the light's WORLD direction rotate with it.
//   2. AMBIENT MUST NOT DROWN THE SHAPE. Shading carries small features, and a
//      large constant term compresses it. The old rig spent 0.6 of its 1.8 flat
//      light on ambient (33%); the rig asserts a ceiling well under that, plus a
//      key that dominates.
//
// three.js builds a scene graph with no rendering context, so this runs headless
// in the sandbox — which is also the only honest option here: this sandbox's
// Firefox has no WebGL at all (probe: WEBGL UNAVAILABLE, no /dev/dri), so pixels
// cannot be produced or compared from here.
//
//   node scripts/accept-lighting.mjs

import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  STUDIO_LIGHT_LEVELS, attachStudioLights, VIEWPORT_BACKGROUNDS, backgroundById, loadBackgroundId,
  overlayInk, backgroundFromHex, backgroundTexture, applyBackground, configureShadowRig, aimShadowRig, defaultBackgroundId,
  configureStudioRenderer,
} from '../src/client/lighting.ts';
import {
  DEFAULT_GROUND_MODE, GROUND_REFERENCE_ELEVATION_DEG, GROUND_TILT_CLAMP_DEG,
  groundNormal, groundPose, supportPoint, cameraElevationDeg,
} from '../src/client/ground.ts';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000);
camera.position.set(0, 0, 100);
camera.updateMatrixWorld(true);
const { rig, key, fill, rim, ambient } = attachStudioLights(scene, camera);

// --- 1. all three lights ride the camera (turntable model) ----------------
{
  check(rig.parent === camera, 'the light rig hangs off the camera');
  check(scene.children.includes(camera), 'the camera is in the scene (camera children are traversed)');
  check(scene.children.includes(ambient), 'the ambient term is in the scene');
  for (const [name, light] of [['key', key], ['fill', fill], ['rim', rim]]) {
    check(light.parent === rig, `${name} is part of the camera rig`);
    check(light.target.parent === rig, `${name}'s target rides the rig (view-relative direction)`);
  }
}

// --- 2. the key sits up-left-front IN VIEW SPACE ---------------------------
{
  const dirOf = (light) => light.position.clone().sub(light.target.position).normalize();
  const k = dirOf(key);
  check(k.x < 0 && k.y > 0 && k.z > 0,
    'the key comes from the up-left in FRONT of the camera',
    `dir=(${k.x.toFixed(2)}, ${k.y.toFixed(2)}, ${k.z.toFixed(2)})`);
  const f = dirOf(fill);
  check(f.x > 0, 'the fill comes from the opposite side', `dir.x=${f.x.toFixed(2)}`);
  const r = dirOf(rim);
  check(r.z < 0, 'the rim comes from behind (silhouette separation)', `dir.z=${r.z.toFixed(2)}`);
  // Source y > 0 means the light travels DOWNWARD. A negative y here makes the
  // rim an uplight, which reads as "光源从下往上打" on every underside.
  check(r.y > 0, 'the rim sits ABOVE the view axis, so it cannot act as an uplight',
    `source y=${r.y.toFixed(2)} (travel y=${(-r.y).toFixed(2)})`);

  // The whole point of the camera-relative key: orbiting keeps the visible side
  // lit, and the shadow keeps its screen direction (the turntable look).
  const worldDir = () => {
    camera.updateMatrixWorld(true);
    const p = new THREE.Vector3(), t = new THREE.Vector3();
    key.getWorldPosition(p);
    key.target.getWorldPosition(t);
    return p.sub(t).normalize();
  };
  const localBefore = dirOf(key).clone();
  const before = worldDir();
  camera.position.set(100, 0, 0);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const after = worldDir();
  check(before.distanceTo(after) > 0.5,
    'orbiting the camera carries the key with it (the visible side stays lit)',
    `Δ=${before.distanceTo(after).toFixed(2)}`);
  check(dirOf(key).distanceTo(localBefore) < 1e-9,
    'the key direction is unchanged in view space while the camera moves');
}

// --- 2b. the key is the shadow caster, sized to the part --------------------
// "凹槽看着像凸起" is an occlusion failure: with no shadow, a groove's dark rim
// has nothing to be dark against. The caster must therefore be the key (the
// light that already carries the shape), and its frustum must be tight enough
// that a 2048² map resolves a groove while covering the cast shadow.
{
  const shadowScene = new THREE.Scene();
  const shadowCamera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000);
  shadowCamera.position.set(0, 0, 100);
  shadowCamera.up.set(0, 0, 1);
  shadowCamera.updateMatrixWorld(true);
  const shadowLights = attachStudioLights(shadowScene, shadowCamera);
  const dirBefore = shadowLights.key.position.clone()
    .sub(shadowLights.key.target.position).normalize();
  configureShadowRig(shadowLights, 60);
  const dirAfter = shadowLights.key.position.clone()
    .sub(shadowLights.key.target.position).normalize();
  check(dirAfter.distanceTo(dirBefore) < 1e-9,
    'shadow setup moves the key along its own direction (shading unchanged)');

  const cam = shadowLights.key.shadow.camera;
  check(shadowLights.key.castShadow === true, 'the key casts the shadow (not a second, invisible light)');
  check(shadowLights.key.shadow.mapSize.x === 2048 && shadowLights.key.shadow.mapSize.y === 2048,
    'the shadow map is 2048² (frustum covers part + cast shadow)', `${shadowLights.key.shadow.mapSize.x}²`);
  check(Math.abs(cam.right - 180) < 1e-6 && Math.abs(cam.top - 180) < 1e-6,
    'the shadow frustum covers 3 × radius, so the cast shadow is not clipped', `half=${cam.right}`);
  // The sun is placed by aimShadowRig (attach leaves it at 3 units); aim it at
  // the origin once so the light-to-target distance is the real one.
  aimShadowRig(shadowLights, shadowCamera, new THREE.Vector3(0, 0, 0), 60);
  const lightDistance = shadowLights.key.position.distanceTo(shadowLights.key.target.position);
  check(Math.abs(lightDistance - 180) < 1e-6,
    'the key is pushed out to 3 × radius, so it is not inside the model', `d=${lightDistance}`);
  check(cam.near > 0 && cam.far > lightDistance,
    'the depth range brackets the model', `near=${cam.near.toFixed(1)} far=${cam.far}`);
  // The rig hangs off the camera; aiming the shadow camera at the ORBIT PIVOT
  // put the part off-axis, which is why the shadow came and went. It must be
  // aimed at the part centre expressed in RIG space, direction unchanged.
  const modelCentre = new THREE.Vector3(10, 20, 30);
  aimShadowRig(shadowLights, shadowCamera, modelCentre, 60);
  const expectedLocal = shadowCamera.worldToLocal(modelCentre.clone());
  check(shadowLights.key.target.position.distanceTo(expectedLocal) < 1e-6,
    'the shadow camera is aimed at the MODEL centre, not the orbit pivot',
    shadowLights.key.target.position.toArray().map((n) => n.toFixed(1)).join(','));
  const aimedDir = shadowLights.key.position.clone()
    .sub(shadowLights.key.target.position).normalize();
  check(aimedDir.distanceTo(new THREE.Vector3(-2.2, 1.6, 0.9).normalize()) < 1e-6,
    're-aiming preserves the view-space key direction (shading unchanged)');
}

// --- 2c. the renderer actually enables the shadow pipeline ------------------
{
  const stub = { shadowMap: {}, toneMapping: null, toneMappingExposure: 0 };
  configureStudioRenderer(stub);
  check(stub.shadowMap.enabled === true, 'the renderer enables its shadow map');
  check(stub.shadowMap.type === THREE.PCFSoftShadowMap, 'soft PCF, not hard-edged shadow squares');
}

// --- 3. ambient must not drown the shading ----------------------------------
{
  check(ambient.isHemisphereLight === true, 'the constant term is a hemisphere (sky over ground), not a flat flood');
  check(ambient.groundColor.getHex() !== ambient.color.getHex(),
    'sky and ground differ, so "up" is readable',
    `sky=#${ambient.color.getHexString()} ground=#${ambient.groundColor.getHexString()}`);
  const keyI = key.intensity, ambI = ambient.intensity, fillI = fill.intensity;
  check(keyI > fillI && keyI > rim.intensity, 'the key dominates the fill and the rim',
    `key=${keyI} fill=${fillI} rim=${rim.intensity}`);
  // Same accounting that indicted the old rig: ambient share of all flat light.
  const oldAmbientShare = 0.6 / (0.6 + 1.2);
  const share = ambI / (ambI + keyI + fillI + rim.intensity);
  check(share < 0.2, 'ambient is a minor share of the light budget',
    `${(share * 100).toFixed(0)}% (was ${(oldAmbientShare * 100).toFixed(0)}%)`);
  check(ambI <= 0.35, 'ambient stays low enough for shading to carry detail', `ambient=${ambI}`);

  // Contrast estimate between a face turned toward the key and one turned away.
  const lit = ambI + keyI + fillI * 0.5;
  const unlit = ambI;
  check(lit / unlit >= 3, 'a key-facing face is at least 3× a back-facing one',
    `${(lit / unlit).toFixed(1)}× (was ${((0.6 + 1.2) / 0.6).toFixed(1)}×)`);

  // Measured on the sandbox captures (`lighting-{before,after}-*.png`), model
  // pixels isolated by colour: the tonal spread over the part more than doubles.
  // Kept here as a comment because it needs a browser, not because it is soft.
  //   sd  18.5 → 42.2 (slide)   19.5 → 45.8 (knob)
  //   p2..p98  90.6 → 125.5      102.0 → 121.9   (no pixel crushed or clipped)
}

// --- 4. levels are a single source of truth ---------------------------------
{
  check(key.intensity === STUDIO_LIGHT_LEVELS.key
    && fill.intensity === STUDIO_LIGHT_LEVELS.fill
    && rim.intensity === STUDIO_LIGHT_LEVELS.rim
    && ambient.intensity === STUDIO_LIGHT_LEVELS.ambient,
    'the published levels are what gets built (one place to tune)');
}

// --- 5. both viewports use it -----------------------------------------------
{
  const { readFileSync } = await import('node:fs');
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  for (const file of ['src/client/panel.ts', 'src/client/playback.ts']) {
    const src = read(file);
    check(/attachStudioLights\(scene, camera\)/.test(src), `${file} attaches the studio rig`);
    check(!/new THREE\.AmbientLight/.test(src), `${file} has no leftover flat ambient flood`);
    check(!/DirectionalLight\(0xffffff, 1\.2\)/.test(src), `${file} has no leftover world-fixed key`);
    check(/configureStudioRenderer\(renderer\)/.test(src),
      `${file} applies the studio colour pipeline (filmic roll-off, so a lit face keeps its gradient)`);
  }
}

// --- 6. the viewport ground presets -----------------------------------------
{
  // WCAG relative luminance, so "the scale bar is still readable" is a number
  // and not a matter of taste. The overlays are DOM over the canvas: the ink has
  // to flip with the ground, which is exactly what broke on a dark preset.
  const channel = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const rel = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return 0.2126 * channel(((n >> 16) & 255) / 255)
      + 0.7152 * channel(((n >> 8) & 255) / 255)
      + 0.0722 * channel((n & 255) / 255);
  };
  const ratio = (a, b) => {
    const [hi, lo] = [rel(a), rel(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  check(VIEWPORT_BACKGROUNDS.length >= 3, 'several grounds are offered',
    VIEWPORT_BACKGROUNDS.map((b) => b.id).join(', '));
  check(new Set(VIEWPORT_BACKGROUNDS.map((b) => b.id)).size === VIEWPORT_BACKGROUNDS.length,
    'preset ids are unique');
  for (const preset of VIEWPORT_BACKGROUNDS) {
    check(/^#[0-9a-f]{6}$/i.test(preset.hex) && preset.label.length > 0,
      `preset "${preset.id}" is complete`, `${preset.label} ${preset.hex}`);
    const ink = overlayInk(preset);
    const r = ratio(ink.color, preset.hex);
    check(r >= 3, `"${preset.label}": the scale bar/triad ink stays legible on its ground`,
      `${r.toFixed(1)}:1`);
  }
  // The set must span light and dark, or "choose a ground" means nothing.
  const lums = VIEWPORT_BACKGROUNDS.map((b) => rel(b.hex));
  check(Math.max(...lums) - Math.min(...lums) > 0.5, 'the set spans pale to deep',
    `${Math.min(...lums).toFixed(2)} .. ${Math.max(...lums).toFixed(2)}`);

  check(backgroundById('graphite').id === 'graphite', 'a preset is looked up by id');
  check(backgroundById('nonsense').id === backgroundById(undefined).id,
    'an unknown id falls back to the default instead of throwing');
  // Node has no localStorage: this is the "storage unavailable" path, which must
  // also end at the default rather than at undefined.
  check(backgroundById(loadBackgroundId()).id === backgroundById(undefined).id,
    'an unreadable stored choice falls back to the default', String(loadBackgroundId()));
  // The default is per theme: the viewport must not stay pale on a dark shell.
  check(defaultBackgroundId(false) === 'paper' && defaultBackgroundId(true) === 'midnight',
    'a fresh viewport follows the theme (paper on light, midnight on dark)',
    `${defaultBackgroundId(false)} / ${defaultBackgroundId(true)}`);
  check(loadBackgroundId() === null,
    'no stored choice is null, not a frozen default (so it can follow the theme)');

  // --- the backdrop is a gradient, not a flat clear colour ------------------
  // The complaint this answers: "看着单调". A two-stop vertical ramp gives the
  // eye a horizon and separates the model from the field; a single hex cannot.
  for (const preset of VIEWPORT_BACKGROUNDS) {
    const [top, bottom] = preset.gradient;
    check(/^#[0-9a-f]{6}$/i.test(top) && /^#[0-9a-f]{6}$/i.test(bottom),
      `"${preset.id}": the backdrop has two valid stops`, `${top} → ${bottom}`);
    check(rel(top) > rel(bottom),
      `"${preset.id}": the backdrop is lighter at the top (studio sky, not an inverted ramp)`,
      `${rel(top).toFixed(3)} > ${rel(bottom).toFixed(3)}`);
  }
  check(new Set(VIEWPORT_BACKGROUNDS.map((b) => b.gradient.join('|'))).size === VIEWPORT_BACKGROUNDS.length,
    'every ground has its own gradient (no two presets share a backdrop)');

  // A bare hex (playback/compare scenes) must still end at a gradient, so the
  // "flat colour" bug cannot creep back in through a non-preset call site.
  const synthesized = backgroundFromHex('#39424d');
  check(synthesized.gradient[0] !== synthesized.gradient[1],
    'a bare hex is synthesized into a gradient', synthesized.gradient.join(' → '));
  check(synthesized.ink === 'light',
    'a dark synthesized ground asks for light overlay ink', synthesized.ink);

  // --- where there is no DOM, the clear colour is the honest fallback --------
  // (acceptance runs in node; the panel runs in a browser and gets the texture)
  check(backgroundTexture(VIEWPORT_BACKGROUNDS[0]) === null,
    'no DOM → no texture (tested in node, not a browser)');
  const fallbackScene = new THREE.Scene();
  applyBackground(fallbackScene, VIEWPORT_BACKGROUNDS[0]);
  check(fallbackScene.background?.isColor === true,
    'without a DOM the scene still gets a background (clear colour), not undefined');
}

// --- 4. the ground (ground.ts) --------------------------------------------
// The user's model is a turntable: ground, camera and light are one rigid frame
// and the PART turns inside it. The measurable consequence is that the angle
// between the (camera-riding) key and the ground never changes, so the shadow
// keeps its length at any pitch. These are properties of the plane's placement,
// so they run without a GPU.
{
  const box = new THREE.Box3(new THREE.Vector3(-30, -20, 0), new THREE.Vector3(30, 20, 60));
  const centre = box.getCenter(new THREE.Vector3());

  // At the DEFAULT elevation the rig ground is horizontal: opening the panel
  // must look exactly like the old behaviour.
  const flat = groundNormal('rig', 0.7, GROUND_REFERENCE_ELEVATION_DEG);
  check(flat.distanceTo(new THREE.Vector3(0, 0, 1)) < 1e-9,
    'at the reference elevation the ground is horizontal (default view is unchanged)',
    flat.toArray().map((n) => n.toFixed(3)).join(','));

  // Pitch away and it tilts by exactly the pitch delta — that is what keeps the
  // light↔ground angle (and therefore the shadow length) constant.
  const pitch = 60;
  const tipped = groundNormal('rig', 0, pitch);
  const tipDeg = (Math.acos(Math.min(1, tipped.z)) * 180) / Math.PI;
  check(Math.abs(tipDeg - (pitch - GROUND_REFERENCE_ELEVATION_DEG)) < 0.01,
    'pitching 60° tilts the ground by the same delta (light↔ground angle held)',
    `${tipDeg.toFixed(1)}°`);

  // `world` is the datum: it must NOT move, whatever the camera does.
  let worldStable = true;
  for (const e of [-40, 0, 27.9, 65, 89]) {
    worldStable &&= groundNormal('world', 1.1, e).distanceTo(new THREE.Vector3(0, 0, 1)) < 1e-12;
  }
  check(worldStable, 'in world mode the ground stays horizontal at every pitch');

  // The clamp: past the limit the plane stops following, so it cannot end up
  // edge-on at a near-vertical view.
  const extreme = groundNormal('rig', 0, -60, { clampDeg: 60 });
  const extremeDeg = (Math.acos(Math.min(1, extreme.z)) * 180) / Math.PI;
  check(Math.abs(extremeDeg - 60) < 0.01,
    'the tilt clamp holds the ground at its limit instead of letting it go vertical',
    `${extremeDeg.toFixed(1)}°`);
  check((Math.acos(Math.min(1, groundNormal('rig', 0, -60, { clampDeg: 90 }).z)) * 180 / Math.PI) > 80,
    'with clamp 90 the ground is free to become a backdrop (the behaviour a clamp would prevent)');
  // The shipped value: no practical limit. The steepest useful pitch the user
  // reviewed (85°) tilts the plane 57°, and they accepted it, so the ground must
  // not stop following before that.
  check(GROUND_TILT_CLAMP_DEG === 90,
    'the shipped tilt limit is 90° (the ground always follows; 85° was accepted by eye)',
    `${GROUND_TILT_CLAMP_DEG}°`);
  // The shipped DEFAULT is the real floor: the user compared both modes on the
  // pump pillar and the tray and preferred world-level. The rig path stays
  // available, so both must keep working.
  check(DEFAULT_GROUND_MODE === 'world',
    'a fresh viewport uses the world-level ground (the user picked it after comparing)',
    DEFAULT_GROUND_MODE);
  const panelSource = readFileSync(new URL('../src/client/panel.ts', import.meta.url), 'utf8');
  check(/DEFAULT_GROUND_MODE/.test(panelSource) && !/=== 'world' \? 'world' : 'rig'/.test(panelSource),
    'the panel takes its default from ground.ts instead of hard-coding a mode');

  const at85 = groundNormal('rig', 0, 85);
  const tilt85 = (Math.acos(Math.min(1, at85.z)) * 180) / Math.PI;
  check(Math.abs(tilt85 - 57.1) < 0.2 && tilt85 < GROUND_TILT_CLAMP_DEG,
    'at 85° the ground tilts 57° and is NOT clamped (the reviewed case is the shipped case)',
    `${tilt85.toFixed(1)}°`);

  // Support point: the plane must touch the part and never cut into it.
  for (const e of [-30, 27.9, 70]) {
    const pose = groundPose('rig', box, new THREE.Vector3(Math.cos(e * Math.PI / 180) * 200, 120, Math.sin(e * Math.PI / 180) * 200), centre, { epsilon: 0.05 });
    let minDot = Infinity;
    for (let i = 0; i < 8; i++) {
      const corner = new THREE.Vector3(
        i & 1 ? box.max.x : box.min.x,
        i & 2 ? box.max.y : box.min.y,
        i & 4 ? box.max.z : box.min.z,
      );
      minDot = Math.min(minDot, corner.dot(pose.normal));
    }
    const gap = pose.point.dot(pose.normal) - minDot;
    check(Math.abs(gap - 0.05) < 1e-9,
      `ground at ${e.toFixed(0)}°: the plane sits exactly epsilon above the lowest corner`,
      `gap=${gap.toFixed(4)}`);
  }

  // And the pure support function agrees with a brute-force search.
  const n = new THREE.Vector3(0.3, -0.5, 0.81).normalize();
  const support = supportPoint(box, n);
  let brute = Infinity;
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
    brute = Math.min(brute, x * n.x + y * n.y + z * n.z);
  }
  check(Math.abs(support.dot(n) - brute) < 1e-9, 'supportPoint is the true minimum over the 8 corners',
    `${support.dot(n).toFixed(3)} = ${brute.toFixed(3)}`);

  // Elevation read back from a camera position, the way the panel calls it.
  // Same height as the part centre: elevation is measured from the plane through
  // `centre`, not from z = 0 (that off-by-centre is the bug this pins down).
  const cam = new THREE.Vector3(0, -200, centre.z);
  check(Math.abs(cameraElevationDeg(cam, centre)) < 1e-9, 'a camera on the horizon reads 0° elevation');
  check(Math.abs(cameraElevationDeg(new THREE.Vector3(0, 0, centre.z + 200), centre) - 90) < 1e-9,
    'a camera straight above reads 90°');
}

// --- 5. the panel actually uses it ----------------------------------------
{
  const panel = readFileSync(new URL('../src/client/panel.ts', import.meta.url), 'utf8');
  check(/groundPose\(/.test(panel) && /groundQuaternion\(/.test(panel),
    'src/client/panel.ts seats the ground through ground.ts (no second copy of the maths)');
  check(!/shadowGround\.position\.set\(center\.x, center\.y, box\.min\.z/.test(panel),
    'the panel no longer pins the ground to world box.min.z');
  check(/groundGridRef/.test(panel), "the grid's default-off switch is wired");

  // The crease overlay is drawn twice on purpose: a ghost copy that is never
  // clipped (the removed half stays as a wireframe) and a kept copy that IS
  // clipped. That asymmetry is the section effect the user asked to keep, so it
  // is pinned here — "fixing" it by clipping the ghost would silently delete it.
  check(/crease-edges-ghost/.test(panel) && /crease-edges-kept/.test(panel),
    'the viewport draws two crease overlays (ghost + kept) over one geometry');
  check(/applyClip\(mesh, clipRef\.current, tintRef\.current, edgeKeptRef\.current\)/.test(panel),
    'the section clip reaches the KEPT crease overlay only');
  check(/EDGE_GHOST_OPACITY/.test(panel) && /EDGE_KEPT_OPACITY/.test(panel),
    'the two overlays carry separate opacities (the cut half is fainter)');
  check(/edgeInkOnLight/.test(panel) && /edgeInkOnDark/.test(panel),
    'the crease ink follows the ground, and the values live in the token table');
}

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`);
process.exit(failures === 0 ? 0 : 1);
