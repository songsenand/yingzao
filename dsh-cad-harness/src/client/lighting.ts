// Viewport lighting: one camera-relative studio rig for every 3D surface.
//
// WHY THIS EXISTS. Both viewports used to run `AmbientLight(0.6)` plus a single
// `DirectionalLight(1.2)` fixed at world (30,50,20). Two things follow from
// that, and both read to a human as "细节看不清":
//
//   1. The key was WORLD-fixed. Orbiting to inspect the far side of a boss put
//      the visible face in shadow, with only the ambient flood left on it — the
//      shape you were looking at was the shape that was not lit.
//   2. Ambient contributed a third of the flat light (0.6 of 1.8). Shading is
//      what carries small features — a rib, a fillet, the inside of a pocket —
//      and a large constant term compresses exactly that signal, so everything
//      collapsed toward one tone.
//
// The rig below is the standard fix: three directional lights hung off the
// CAMERA (key up-left-front, fill opposite, rim from behind), so the visible
// side is always keyed and orbiting keeps the shading informative; plus a low
// hemisphere term for readability of unlit faces and a bright rim to separate
// the silhouette from the near-white background.
//
// Light and target both ride the rig, so each direction is fixed in VIEW space
// and does not depend on where the model sits in world space (the viewport
// frames parts wherever they were authored).

import * as THREE from 'three';
import { BACKDROP, SCENE } from './tokens.ts';
import { t as tr } from './i18n.ts';

/** The rig, exposed for tuning and for the structural acceptance test. */
export interface StudioLights {
  rig: THREE.Group;
  key: THREE.DirectionalLight;
  fill: THREE.DirectionalLight;
  rim: THREE.DirectionalLight;
  ambient: THREE.HemisphereLight;
}

/** Key/fill/rim intensities, in the order they are created. */
export const STUDIO_LIGHT_LEVELS = { key: 2.6, fill: 0.38, rim: 0.85, ambient: 0.22 } as const;

/**
 * The key's VIEW-SPACE direction (from the model toward the light).
 *
 * The light rides the camera, so the visible side is always keyed; the strong
 * lateral component is what makes a step cast its shadow ACROSS a groove
 * instead of hiding it behind the step. This is the "turntable" look: ground,
 * camera and light stay rigidly related, and the part appears to turn under a
 * fixed studio lamp.
 */
export const KEY_DIRECTION = [-2.2, 1.6, 0.9] as const;
const KEY_DIR = new THREE.Vector3(...KEY_DIRECTION).normalize();

/**
 * Turn the key into the scene's shadow caster.
 *
 * WHY THE KEY, AND WHY THE DISTANCE CHANGES. The rig's light positions are
 * view-space offsets tuned for lighting *direction* — a couple of world units
 * from the target. That is fine for a directional light (only the direction
 * matters) but useless for a shadow camera: a light 2 units from a 60 mm part
 * sits inside it, and the depth range collapses. So the key is pushed out along
 * its own direction to a distance proportional to the part, keeping the
 * direction (and therefore the shading) identical while giving the shadow
 * camera a workable frustum.
 *
 * THE FRUSTUM COVERS THE PART *AND ITS CAST SHADOW*. A key coming from ~28°
 * above the floor throws a shadow roughly 2× the part's height sideways; a
 * frustum sized only to the part clipped that shadow into the broken strips in
 * the gear screenshots. `3r` covers part + shadow; `far` has to clear the light
 * distance (3r) plus the part's depth.
 */
export function configureShadowRig(lights: StudioLights, radius: number): void {
  const r = Math.max(radius, 1);
  const key = lights.key;
  key.position.copy(key.target.position).addScaledVector(KEY_DIR, r * 3);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  const cam = key.shadow.camera as THREE.OrthographicCamera;
  const half = r * 3;
  cam.left = -half;
  cam.right = half;
  cam.top = half;
  cam.bottom = -half;
  cam.near = r * 0.1;
  cam.far = r * 7;
  cam.updateProjectionMatrix();
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = r * 0.01;
}

/**
 * Keep the shadow camera aimed at the MODEL, not at the orbit pivot.
 *
 * The lighting rig hangs off the camera, so its target was the camera itself.
 * Off-axis, the part centre then sat ~1.6r to the side of the shadow camera's
 * axis — half the part, and half its shadow, fell outside the frustum. That is
 * why the same light produced a shadow on one side of the turntable and none on
 * the other. This re-aims the key at the part's world centre every frame while
 * preserving the view-space direction (shading is unchanged).
 */
export function aimShadowRig(
  lights: StudioLights,
  camera: THREE.Camera,
  centerWorld: THREE.Vector3,
  radius: number,
): void {
  const local = centerWorld.clone();
  camera.worldToLocal(local);
  lights.key.target.position.copy(local);
  lights.key.position.copy(local).addScaledVector(KEY_DIR, Math.max(radius, 1) * 3);
}

/**
 * Colour pipeline for these viewports.
 *
 * A key this strong clips a straight-lit face to flat white, and a clipped face
 * carries no shading at all — which is the thing we are trying to keep. Filmic
 * tone mapping rolls the highlight off instead, so the bright side keeps its
 * gradient. (The background is a clear colour, so it is not tone-mapped: the
 * part gains contrast against it rather than sharing its compression.)
 *
 * @param renderer - the viewport's renderer.
 */
export function configureStudioRenderer(renderer: THREE.WebGLRenderer): void {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  // Shadows are part of "can I read the shape", not decoration: a groove with
  // no occlusion is the crater illusion (a hollow reads as a bump). Soft PCF is
  // the cheapest filter that still behaves at the viewport's 380 px width.
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
}

/**
 * Hang the studio rig on a camera and add a little ambient to the scene.
 *
 * @param scene - the scene being rendered (receives the ambient; also receives
 *   the camera when it has no parent yet, so camera children are traversed).
 * @param camera - the orbiting camera; the rig moves with it.
 * @returns the rig, for tests and for live tweaking.
 */
export function attachStudioLights(scene: THREE.Scene, camera: THREE.Camera): StudioLights {
  const rig = new THREE.Group();
  rig.name = 'studio-lights';

  const directional = (
    intensity: number,
    position: [number, number, number],
    name: string,
  ): THREE.DirectionalLight => {
    const light = new THREE.DirectionalLight(0xffffff, intensity);
    light.name = name;
    light.position.set(...position);
    // The target must be in the graph for its world matrix to update; keeping it
    // inside the rig is what makes the direction view-relative.
    rig.add(light, light.target);
    return light;
  };

  // ALL THREE RIDE THE CAMERA (the turntable model): ground, camera and light
  // stay rigidly related, so the visible side is always keyed and the shadow
  // keeps a fixed screen direction while the part appears to turn. Only the key
  // casts; fill and rim are shading-only.
  const key = directional(STUDIO_LIGHT_LEVELS.key, [...KEY_DIRECTION], 'key');
  const fill = directional(STUDIO_LIGHT_LEVELS.fill, [2.2, 0.7, 1.1], 'fill');
  // RIM MUST SIT ABOVE THE VIEW AXIS. Its travel direction is `target −
  // position`: a NEGATIVE y would make it travel UPWARD, lighting undersides —
  // the "光源好像从下往斜上打" report. From above-behind, it only kisses the
  // silhouette.
  const rim = directional(STUDIO_LIGHT_LEVELS.rim, [0.2, 1.2, -2.0], 'rim');

  camera.add(rig);
  if (!camera.parent) scene.add(camera);

  // Sky slightly brighter than ground: a vertical gradient reads as "up" and
  // keeps faces the key misses legible without flattening them.
  const ambient = new THREE.HemisphereLight(0xffffff, 0x8c98a6, STUDIO_LIGHT_LEVELS.ambient);
  ambient.name = 'ambient';
  scene.add(ambient);

  return { rig, key, fill, rim, ambient };
}

// ---------------------------------------------------------------- backgrounds
//
// The ground the model sits on is part of "can I see it", not decoration. The
// part is a light blue (SCENE.part with the studio rig on it), so these presets
// span VALUE rather than hue: a pale ground for drawings and screenshots, a warm
// one that flatters the cool part, and two dark ones where a lit part gains the
// most separation. Mid-greys were left out on purpose — they sit closest to the
// part's own value, which is exactly the contrast problem being fixed.

/** One selectable viewport ground. */
export interface ViewportBackground {
  id: string;
  label: string;
  /** Fallback clear colour, used only when a gradient texture cannot be built. */
  hex: string;
  /**
   * Vertical two-stop backdrop: `[top, bottom]`.
   *
   * WHY NOT A FLAT CLEAR COLOUR. A single value gives the eye no depth cue and
   * no sense of "where the part sits"; the silhouette is then the only thing
   * separating model from background, which is exactly what reads as "flat".
   * A gentle top-light / bottom-dark falloff is what a studio backdrop does.
   * The stops are per ground rather than computed from `hex` so each preset
   * keeps its intended value range (paper must stay printable, midnight must
   * stay dark enough for the lit part to separate).
   */
  gradient: readonly [string, string];
  /** Ink for the DOM overlays drawn on top of it (triad, scale bar). */
  ink: 'dark' | 'light';
}

export const VIEWPORT_BACKGROUNDS: readonly ViewportBackground[] = [
  { id: 'paper', label: tr('ui.bg.paper'), hex: SCENE.groundPaper, gradient: BACKDROP.paper, ink: 'dark' },
  { id: 'warm', label: tr('ui.bg.warm'), hex: SCENE.groundWarm, gradient: BACKDROP.warm, ink: 'dark' },
  { id: 'graphite', label: tr('ui.bg.graphite'), hex: SCENE.groundGraphite, gradient: BACKDROP.graphite, ink: 'light' },
  { id: 'midnight', label: tr('ui.bg.midnight'), hex: SCENE.groundMidnight, gradient: BACKDROP.midnight, ink: 'light' },
];

/**
 * Synthesize a ground for a bare hex (playback/compare scenes carry a hex, not
 * a preset id). Keeps the gradient rule in one place instead of re-deriving it
 * at every call site that used to do `new THREE.Color(hex)`.
 */
export function backgroundFromHex(hex: string): ViewportBackground {
  const base = new THREE.Color(hex);
  const top = base.clone().lerp(new THREE.Color(BACKDROP.lightenTo), 0.06);
  const bottom = base.clone().lerp(new THREE.Color(BACKDROP.darkenTo), 0.12);
  return {
    id: `hex:${hex}`,
    label: hex,
    hex,
    gradient: [`#${top.getHexString()}`, `#${bottom.getHexString()}`],
    ink: relativeLuminance(hex) < 0.4 ? 'light' : 'dark',
  };
}

/** WCAG relative luminance, enough to choose overlay ink for a custom ground. */
function relativeLuminance(hex: string): number {
  const c = new THREE.Color(hex);
  const channel = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
}

const TEXTURE_CACHE = new Map<string, THREE.CanvasTexture>();

/**
 * The two stops of a ground's backdrop, scaled around its base colour.
 *
 * `strength` 0 = flat base colour, 1 = the authored stops, >1 = extrapolated
 * (the user's "渐变差距再大一点" slider). Scaling around `hex` rather than
 * hard-coding a second pair keeps every ground's value range intact: paper
 * stays printable at 0, midnight stays dark at 2.
 */
export function gradientStops(bg: ViewportBackground, strength = 1): [string, string] {
  const base = new THREE.Color(bg.hex);
  const top = base.clone().lerp(new THREE.Color(bg.gradient[0]), strength);
  const bottom = base.clone().lerp(new THREE.Color(bg.gradient[1]), strength);
  return [`#${top.getHexString()}`, `#${bottom.getHexString()}`];
}

/**
 * Build (and cache) the gradient texture for one ground.
 *
 * A 2×256 canvas is enough: the background is a full-screen quad, so a vertical
 * ramp needs no horizontal resolution. `SRGBColorSpace` matters twice — it makes
 * three treat the pixels as sRGB, and it sets `toneMapped = false` for the
 * background (see WebGLBackground), so the authored stops are what the user sees
 * instead of being compressed by the scene's ACES curve.
 *
 * Returns null where there is no DOM (node acceptance tests build scenes too);
 * callers fall back to the clear colour.
 */
export function backgroundTexture(bg: ViewportBackground, strength = 1): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const key = `${bg.id}|${strength.toFixed(2)}`;
  const cached = TEXTURE_CACHE.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = 2;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const [top, bottom] = gradientStops(bg, strength);
  const paint = ctx.createLinearGradient(0, 0, 0, canvas.height);
  paint.addColorStop(0, top);
  paint.addColorStop(1, bottom);
  ctx.fillStyle = paint;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  TEXTURE_CACHE.set(key, texture);
  return texture;
}

/** Paint a ground onto a scene (gradient when a DOM exists, else its hex). */
export function applyBackground(scene: THREE.Scene, bg: ViewportBackground, strength = 1): void {
  scene.background = backgroundTexture(bg, strength) ?? new THREE.Color(bg.hex);
}

export const DEFAULT_BACKGROUND_ID = 'paper';
/**
 * The ground a NEW session starts on, per host theme.
 *
 * The panel sits inside the host chrome: on a pale shell a pale viewport reads
 * as one surface (and a dark one punches a hole); on the dark shell the reverse.
 * So the default is theme-dependent, while an explicit choice — the user picked
 * 石墨 — always wins and survives theme switches.
 */
export const BACKGROUND_BY_THEME = { light: 'paper', dark: 'midnight' } as const;

/** The default ground for a theme (`dark` = host's dark palette is active). */
export function defaultBackgroundId(dark: boolean): string {
  return dark ? BACKGROUND_BY_THEME.dark : BACKGROUND_BY_THEME.light;
}

/** localStorage key for the choice; the panel persists it like `cad.bodyH`. */
export const BACKGROUND_STORAGE_KEY = 'cad.viewportBg';

/** Look one preset up by id, falling back to the default (never throws). */
export function backgroundById(id: string | null | undefined): ViewportBackground {
  return VIEWPORT_BACKGROUNDS.find((b) => b.id === id)
    ?? VIEWPORT_BACKGROUNDS.find((b) => b.id === DEFAULT_BACKGROUND_ID)
    ?? VIEWPORT_BACKGROUNDS[0]!;
}

/**
 * Read the remembered choice. `null` means "no explicit choice" — the caller
 * resolves that against the live theme, so a theme switch moves an untouched
 * viewport with the shell instead of leaving it mismatched.
 */
export function loadBackgroundId(): string | null {
  try {
    const raw = localStorage.getItem(BACKGROUND_STORAGE_KEY);
    return raw && VIEWPORT_BACKGROUNDS.some((b) => b.id === raw) ? raw : null;
  } catch {
    return null;
  }
}

/** Remember an explicit choice. */
export function saveBackgroundId(id: string): void {
  try { localStorage.setItem(BACKGROUND_STORAGE_KEY, id); } catch { /* private mode, say */ }
}

/** Forget the explicit choice, returning the viewport to the theme default. */
export function clearBackgroundId(): void {
  try { localStorage.removeItem(BACKGROUND_STORAGE_KEY); } catch { /* private mode */ }
}

/**
 * Overlay ink for one ground.
 *
 * The scale bar and the readout are DOM, drawn over the canvas: on a dark ground
 * the old fixed dark ink disappears. The halo is the opposite end, so the
 * text stays legible wherever it lands on the model.
 */
export function overlayInk(bg: ViewportBackground): { color: string; halo: string } {
  return bg.ink === 'light'
    ? { color: SCENE.inkOnDark, halo: SCENE.haloOnDark }
    : { color: SCENE.inkOnLight, halo: SCENE.haloOnLight };
}
