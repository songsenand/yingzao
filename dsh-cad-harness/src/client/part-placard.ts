// Shared bench placard face. The contract bench and the assembly demo both draw
// the SAME placard in the WebGL scene (DOM labels would be missing from shots);
// when 装配 is clicked the assembly scene must start with the bench's labels in
// exactly the same places, so the texture code lives here instead of in
// bench-view alone.

import * as THREE from 'three';
import type { BenchTone } from './contract-bench';
import { SCENE } from './tokens.ts';

export interface PlacardText {
  name: string;
  tone: BenchTone;
  /** At most one count drawn on the placard (e.g. "2✗"); '' = none. */
  badge?: string;
}

const TONE_INK: Record<BenchTone, string> = {
  ok: SCENE.benchOk,
  bad: SCENE.benchBad,
  warn: SCENE.benchWarn,
  none: SCENE.benchNone,
};

const PLATE_BG = SCENE.benchPlate;
const PLATE_INK = SCENE.benchInk;
const PLATE_EDGE = SCENE.benchEdge;

/** The placard plane size in bench display millimetres. */
export const PLACARD_W = 96;
export const PLACARD_H = PLACARD_W * 0.42;
/** mm above the ground: no z-fight with the grid. */
export const PLACARD_LIFT = 0.5;

/** Wrap a long name into at most two lines — a placard, not a paragraph. */
function wrapName(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const ch of text) {
    if (out.length === 2) break;
    if (line && ctx.measureText(line + ch).width > maxW) {
      out.push(line);
      line = ch;
    } else line += ch;
  }
  if (out.length < 2 && line) out.push(line);
  if (out.join('').length < text.length) {
    const last = out[out.length - 1] ?? '';
    out[out.length - 1] = `${last.slice(0, Math.max(0, last.length - 1))}…`;
  }
  return out;
}

/**
 * The placard's face: a light plate, a state-coloured left bar, the name.
 * ONE type size for every label on the bench (not fitted per name): shrink-to-fit
 * is what made neighbouring placards look like different signs.
 */
export function placardTexture(p: PlacardText): THREE.CanvasTexture {
  const W = 512, H = 215;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const ink = TONE_INK[p.tone];

  ctx.clearRect(0, 0, W, H);
  const r = 18;
  ctx.beginPath();
  ctx.moveTo(r, 4); ctx.lineTo(W - r, 4); ctx.quadraticCurveTo(W - 4, 4, W - 4, r);
  ctx.lineTo(W - 4, H - r); ctx.quadraticCurveTo(W - 4, H - 4, W - r, H - 4);
  ctx.lineTo(r, H - 4); ctx.quadraticCurveTo(4, H - 4, 4, H - r);
  ctx.lineTo(4, r); ctx.quadraticCurveTo(4, 4, r, 4);
  ctx.closePath();
  ctx.fillStyle = PLATE_BG; ctx.fill();
  ctx.lineWidth = 6; ctx.strokeStyle = p.tone === 'none' ? PLATE_EDGE : ink; ctx.stroke();
  ctx.fillStyle = ink;
  ctx.fillRect(12, 16, 38, H - 32);

  // Same size for every name; long names wrap to a second line, then ellipsis.
  const badgeW = p.badge ? 104 : 0;
  const nameX = 66;
  const nameMax = W - nameX - badgeW - 14;
  ctx.font = `600 86px "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`;
  const lines = wrapName(ctx, p.name, nameMax);
  ctx.fillStyle = PLATE_INK;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const lineH = 86 * 1.1;
  const top = H / 2 - ((Math.max(lines.length, 1) - 1) * lineH) / 2;
  lines.forEach((line, i) => ctx.fillText(line, nameX, top + i * lineH));

  if (p.badge) {
    ctx.font = `700 74px "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`;
    ctx.textAlign = 'right';
    ctx.fillStyle = ink;
    ctx.fillText(p.badge, W - 18, H / 2);
    ctx.textAlign = 'left';
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
