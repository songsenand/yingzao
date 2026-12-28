// Local focus: the automatic section page.
//
// Why this module exists (experiments/20261224_local_focus_experiment_report.md):
// the agent's failure to find a local feature was almost never "the renderer
// cannot show it" — it was "the station was chosen by a fixed 9-layer grid and
// the target was between layers / at an end". The adopted scheme lets the
// caller name 1–3 parts, an axis and an anchor; the viewer computes the station
// from those parts' world bounding boxes (or takes a known station directly as
// stationMm; see tools.ts) and returns ONE page that shows the cut, where the
// cut is in the whole assembly, the legend and a 3×3 cell grid.
//
// This file owns two things, both pure (no store, no worker, no OpenSCAD):
//   1. the anchor → station arithmetic (§6.4 of the report), so the choice is
//      testable without a mesh;
//   2. the page raster (PNG) — section polygons plus locator panels, axis
//      ruler, legend, header and cell grid drawn into a pixel buffer.
//
// Deliberately NOT here: finding parts (the caller resolves the manifest and
// the worker's STL paths) and cutting meshes (section_parts in the Python
// worker). The page never draws a target marker, area or answer cell: those
// must not reach the model, and this module has no access to them anyway.

import { deflateSync } from 'node:zlib';

export type SectionAxis = 'x' | 'y' | 'z';
export type SectionAnchor = 'center' | 'low' | 'high';
export type SectionPageKind = 'auto' | 'exact' | 'fixed';
export const SECTION_CELLS = ['A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'C1', 'C2', 'C3'] as const;
export type SectionCell = (typeof SECTION_CELLS)[number];
export type Rgb = readonly [number, number, number];

export interface SectionAnchorBox {
  id: string;
  min: readonly number[];
  max: readonly number[];
}

export interface SectionAnchorResult {
  stationMm: number;
  /** Merged extent of the selected parts along the axis. */
  L: number;
  U: number;
  span: number;
  warnings: { code: string; message: string }[];
}

const AXIS_INDEX: Record<SectionAxis, number> = { x: 0, y: 1, z: 2 };
const UV_AXES: Record<SectionAxis, readonly [0 | 1 | 2, 0 | 1 | 2]> = {
  x: [1, 2], // y → z
  y: [0, 2], // x → z
  z: [0, 1], // x → y
};

/**
 * §6.4: the station a caller's (parts, axis, anchor) selection resolves to.
 *
 * center: the overlap interval's midpoint when the selected parts overlap,
 * otherwise the union midpoint. low/high: the merged extent inset by 5% of
 * its span, so the cut is inside the parts and not exactly on the end face.
 * A span below 0.1 mm is degenerate: all three anchors collapse to the centre
 * and a warning is returned (an empty section must be explainable).
 */
export function anchorStation(
  boxes: readonly SectionAnchorBox[],
  partIds: readonly string[],
  axis: SectionAxis,
  anchor: SectionAnchor,
): SectionAnchorResult {
  const idx = AXIS_INDEX[axis];
  const wanted = new Set(partIds);
  const selected = boxes.filter((b) => wanted.has(b.id));
  if (selected.length === 0) {
    throw new Error('anchorStation: no selected part has a bounding box');
  }
  const L = Math.min(...selected.map((b) => b.min[idx]!));
  const U = Math.max(...selected.map((b) => b.max[idx]!));
  const span = U - L;
  const overlapLo = Math.max(...selected.map((b) => b.min[idx]!));
  const overlapHi = Math.min(...selected.map((b) => b.max[idx]!));
  const center = overlapLo <= overlapHi ? (overlapLo + overlapHi) / 2 : (L + U) / 2;
  const warnings: { code: string; message: string }[] = [];
  let stationMm: number;
  if (span < 0.1) {
    stationMm = center;
    warnings.push({
      code: 'degenerate_span',
      message: `selected parts span only ${span.toFixed(3)} mm along ${axis.toUpperCase()}; anchor collapsed to the centre`,
    });
  } else if (anchor === 'center') {
    stationMm = center;
  } else if (anchor === 'low') {
    stationMm = L + 0.05 * span;
  } else {
    stationMm = U - 0.05 * span;
  }
  return { stationMm, L, U, span, warnings };
}

/** The report's explicit fallback: fixed layers at 10%, 20%, … 90% of the extent. */
export function fixedSliceStation(
  bbox: { min: readonly number[]; max: readonly number[] },
  axis: SectionAxis,
  layer: number,
): number {
  if (!Number.isInteger(layer) || layer < 1 || layer > 9) {
    throw new Error('fixedSliceStation: layer must be an integer 1..9');
  }
  const idx = AXIS_INDEX[axis];
  const lo = bbox.min[idx]!;
  const hi = bbox.max[idx]!;
  return lo + ((hi - lo) * layer) / 10;
}

export function isSectionCell(value: string): value is SectionCell {
  return (SECTION_CELLS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// PNG encoder — same hand-built chunks as fluid-render.ts (no extra dependency)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 4)] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (1 + width * 4) + 1);
  }
  const idat = deflateSync(raw, { level: 6 });
  const parts = [sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', new Uint8Array(idat)), pngChunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

// ---------------------------------------------------------------------------
// Raster
// ---------------------------------------------------------------------------

interface Pt { readonly x: number; readonly y: number }

class Raster {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;

  constructor(width: number, height: number, background: Rgb) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      this.data[i * 4] = background[0];
      this.data[i * 4 + 1] = background[1];
      this.data[i * 4 + 2] = background[2];
      this.data[i * 4 + 3] = 255;
    }
  }

  private blend(x: number, y: number, color: Rgb, alpha: number): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y * this.width + x) * 4;
    const a = Math.max(0, Math.min(1, alpha));
    if (a >= 1) {
      this.data[i] = color[0];
      this.data[i + 1] = color[1];
      this.data[i + 2] = color[2];
      this.data[i + 3] = 255;
      return;
    }
    this.data[i] = Math.round(this.data[i]! * (1 - a) + color[0] * a);
    this.data[i + 1] = Math.round(this.data[i + 1]! * (1 - a) + color[1] * a);
    this.data[i + 2] = Math.round(this.data[i + 2]! * (1 - a) + color[2] * a);
    this.data[i + 3] = 255;
  }

  fillRect(x: number, y: number, w: number, h: number, color: Rgb, alpha = 1): void {
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.width, Math.round(x + w));
    const y1 = Math.min(this.height, Math.round(y + h));
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) this.blend(xx, yy, color, alpha);
  }

  line(x0: number, y0: number, x1: number, y1: number, color: Rgb, width = 1, alpha = 1): void {
    let xa = Math.round(x0);
    let ya = Math.round(y0);
    const xb = Math.round(x1);
    const yb = Math.round(y1);
    const dx = Math.abs(xb - xa);
    const dy = Math.abs(yb - ya);
    const sx = xa < xb ? 1 : -1;
    const sy = ya < yb ? 1 : -1;
    let err = dx - dy;
    const half = Math.max(0, Math.floor((width - 1) / 2));
    for (;;) {
      for (let oy = -half; oy <= half; oy++) for (let ox = -half; ox <= half; ox++) {
        if (width % 2 === 0 && ox === half) continue;
        if (width % 2 === 0 && oy === half) continue;
        this.blend(xa + ox, ya + oy, color, alpha);
      }
      if (xa === xb && ya === yb) break;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; xa += sx; }
      if (e2 < dx) { err += dx; ya += sy; }
    }
  }

  strokeRect(x: number, y: number, w: number, h: number, color: Rgb, width = 1, alpha = 1): void {
    this.line(x, y, x + w, y, color, width, alpha);
    this.line(x + w, y, x + w, y + h, color, width, alpha);
    this.line(x + w, y + h, x, y + h, color, width, alpha);
    this.line(x, y + h, x, y, color, width, alpha);
  }

  /**
   * Fill the union of rings with the even-odd rule (so a hole is a hole).
   * Rings are already in page pixels. Each part is drawn into its own call:
   * a part's holes must not erase whatever an earlier part drew underneath.
   */
  fillEvenOdd(rings: readonly (readonly Pt[])[], color: Rgb, alpha = 1): void {
    interface Edge { x0: number; y0: number; x1: number; y1: number }
    const edges: Edge[] = [];
    let minY = Infinity;
    let maxY = -Infinity;
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]!;
        const b = ring[(i + 1) % ring.length]!;
        if (a.y === b.y) continue;
        edges.push({ x0: a.x, y0: a.y, x1: b.x, y1: b.y });
        minY = Math.min(minY, a.y, b.y);
        maxY = Math.max(maxY, a.y, b.y);
      }
    }
    if (edges.length === 0) return;
    const yStart = Math.max(0, Math.ceil(minY - 0.5));
    const yEnd = Math.min(this.height - 1, Math.floor(maxY - 0.5));
    const xs: number[] = [];
    for (let y = yStart; y <= yEnd; y++) {
      const yc = y + 0.5;
      xs.length = 0;
      for (const e of edges) {
        if ((e.y0 <= yc && e.y1 > yc) || (e.y1 <= yc && e.y0 > yc)) {
          xs.push(e.x0 + ((yc - e.y0) * (e.x1 - e.x0)) / (e.y1 - e.y0));
        }
      }
      if (xs.length < 2) continue;
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        let xa = Math.max(0, Math.round(xs[k]!));
        let xb = Math.min(this.width - 1, Math.round(xs[k + 1]!) - 1);
        for (; xa <= xb; xa++) this.blend(xa, y, color, alpha);
      }
    }
  }

  // ---- 5×7 bitmap font (ASCII uppercase; ids are never translated) ----------

  text(value: string, x: number, y: number, scale: number, color: Rgb, alpha = 1): void {
    const s = value.toUpperCase();
    let cx = Math.round(x);
    for (const ch of s) {
      const glyph = FONT[ch] ?? FONT['?']!;
      for (let row = 0; row < 7; row++) {
        const bits = glyph[row]!;
        for (let col = 0; col < 5; col++) {
          if (bits[col] !== '1') continue;
          this.fillRect(cx + col * scale, Math.round(y) + row * scale, scale, scale, color, alpha);
        }
      }
      cx += 6 * scale;
    }
  }

  textWidth(value: string, scale: number): number {
    return value.length === 0 ? 0 : (value.length * 6 - 1) * scale;
  }
}

const FONT: Record<string, readonly string[]> = {
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  'A': ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  'B': ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  'C': ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  'D': ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  'E': ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  'F': ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  'G': ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  'H': ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  'I': ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  'J': ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  'K': ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  'L': ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  'M': ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  'N': ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  'O': ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  'P': ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  'Q': ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  'R': ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  'S': ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  'T': ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  'U': ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  'V': ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  'W': ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
  'X': ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  'Y': ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  'Z': ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ',': ['00000', '00000', '00000', '00000', '01100', '00100', '01000'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '_': ['00000', '00000', '00000', '00000', '00000', '00000', '11111'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '|': ['00100', '00100', '00100', '00100', '00100', '00100', '00100'],
  '=': ['00000', '00000', '11111', '00000', '11111', '00000', '00000'],
  '(': ['00010', '00100', '01000', '01000', '01000', '00100', '00010'],
  ')': ['01000', '00100', '00010', '00010', '00010', '00100', '01000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '>': ['01000', '00100', '00010', '00001', '00010', '00100', '01000'],
  '<': ['00010', '00100', '01000', '10000', '01000', '00100', '00010'],
  '%': ['11001', '11010', '00010', '00100', '01000', '01011', '10011'],
  '#': ['01010', '01010', '11111', '01010', '11111', '01010', '01010'],
  '[': ['01110', '01000', '01000', '01000', '01000', '01000', '01110'],
  ']': ['01110', '00010', '00010', '00010', '00010', '00010', '01110'],
  '*': ['00000', '10101', '01110', '11111', '01110', '10101', '00000'],
  '?': ['01110', '10001', '00001', '00010', '00100', '00000', '00100'],
};

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export interface SectionShell {
  exterior: readonly (readonly [number, number])[];
  holes: readonly (readonly (readonly [number, number])[])[];
}

export interface SectionPagePart {
  id: string;
  color: Rgb;
  bboxMin: readonly number[];
  bboxMax: readonly number[];
  shells: readonly SectionShell[];
}

export interface SectionPageInput {
  project: string;
  /** The parts the caller selected for the anchor (1–3 ids). */
  parts: readonly string[];
  axis: SectionAxis;
  /** Required for an AUTO page; absent on an EXACT or FIXED page. */
  anchor?: SectionAnchor;
  /** Station rule that produced the page. Defaults to 'auto' (back-compat). */
  kind?: SectionPageKind;
  /** Fixed-slice label, e.g. "Y5" (required when kind is 'fixed'). */
  sliceLabel?: string;
  /**
   * When set, the main view is exactly this cell of the original 3×3 grid,
   * enlarged 3×, with no 3×3 grid of its own. The locator/ruler/legend stay
   * full-assembly so a wrong cell or station is still visible.
   */
  cell?: SectionCell;
  stationMm: number;
  bbox: { min: readonly number[]; max: readonly number[] };
  /** Every placed geometry part: bbox for the locator/legend, shells for the cut. */
  partsData: readonly SectionPagePart[];
  warnings?: readonly { code: string; message: string }[];
}

export const SECTION_PAGE_WIDTH = 1200;
export const SECTION_PAGE_HEIGHT = 1716;
const HEADER_H = 86;
const MAIN_SIZE = 1200;
const FOOTER_H = 430;
const INK: Rgb = [20, 20, 20];
const HEADER_INK: Rgb = [255, 255, 255];
const SUB_INK: Rgb = [210, 215, 225];

function domainFor(
  bbox: { min: readonly number[]; max: readonly number[] },
  axis: SectionAxis,
): { u0: number; u1: number; v0: number; v1: number } {
  const [iu, iv] = UV_AXES[axis];
  const u0 = bbox.min[iu]!;
  const u1 = bbox.max[iu]!;
  const v0 = bbox.min[iv]!;
  const v1 = bbox.max[iv]!;
  const side = Math.max(u1 - u0, v1 - v0, 1e-6) * 1.08;
  const cu = (u0 + u1) / 2;
  const cv = (v0 + v1) / 2;
  return { u0: cu - side / 2, u1: cu + side / 2, v0: cv - side / 2, v1: cv + side / 2 };
}

/** The square view domain of one named 3×3 cell, using the same mapping as the grid. */
export function sectionCellDomain(
  bbox: { min: readonly number[]; max: readonly number[] },
  axis: SectionAxis,
  cell: SectionCell,
): { u0: number; u1: number; v0: number; v1: number } {
  const base = domainFor(bbox, axis);
  const row = 'ABC'.indexOf(cell[0]);
  const col = Number(cell[1]) - 1;
  const du = (base.u1 - base.u0) / 3;
  const dv = (base.v1 - base.v0) / 3;
  return {
    u0: base.u0 + col * du,
    u1: base.u0 + (col + 1) * du,
    v0: base.v1 - (row + 1) * dv,
    v1: base.v1 - row * dv,
  };
}

function partColor(raw: unknown): Rgb {
  // Manifest nodes used to carry a #rrggbb colour; current ones may not. Fall
  // back to a stable palette so two parts never share a colour by accident.
  if (typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw)) {
    return [parseInt(raw.slice(1, 3), 16), parseInt(raw.slice(3, 5), 16), parseInt(raw.slice(5, 7), 16)];
  }
  return [128, 128, 128];
}

const PALETTE: readonly Rgb[] = [
  [0x4e, 0x79, 0xa7], [0xec, 0x6b, 0x5f], [0x59, 0xa1, 0x4f], [0xf2, 0x8e, 0x2b],
  [0x9c, 0x6d, 0xb0], [0x7f, 0x7f, 0x7f], [0xe1, 0x57, 0x59], [0x76, 0xb7, 0xb2],
  [0xff, 0x9d, 0xa7], [0xbc, 0xbd, 0x22], [0x17, 0xbe, 0xcf], [0xed, 0xc9, 0x48],
];

export function fallbackPartColor(index: number): Rgb {
  return PALETTE[index % PALETTE.length]!;
}

export function colorFromManifest(raw: unknown, index = 0): Rgb {
  if (typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw)) return partColor(raw);
  return fallbackPartColor(index);
}

function ringToPixels(
  ring: readonly (readonly [number, number])[],
  map: (u: number, v: number) => Pt,
): Pt[] {
  return ring.map(([u, v]) => map(u, v));
}

interface PanelSpec { key: 'top' | 'front' | 'side'; iu: number; iv: number; labelU: string; labelV: string }
const PANELS: Record<'top' | 'front' | 'side', PanelSpec> = {
  top: { key: 'top', iu: 0, iv: 1, labelU: 'X', labelV: 'Y' },
  front: { key: 'front', iu: 0, iv: 2, labelU: 'X', labelV: 'Z' },
  side: { key: 'side', iu: 1, iv: 2, labelU: 'Y', labelV: 'Z' },
};

function panelsFor(axis: SectionAxis): readonly PanelSpec[] {
  if (axis === 'x') return [PANELS.top, PANELS.front];
  if (axis === 'y') return [PANELS.top, PANELS.side];
  return [PANELS.front, PANELS.side];
}

function drawLocator(
  r: Raster,
  x0: number,
  y0: number,
  panelSize: number,
  panels: readonly PanelSpec[],
  input: SectionPageInput,
): void {
  const gap = 30;
  r.fillRect(x0, y0, panels.length * panelSize + (panels.length + 1) * gap, panelSize + 60, [250, 250, 250]);
  panels.forEach((panel, pi) => {
    const px = x0 + gap + pi * (panelSize + gap);
    const py = y0 + 30;
    const u0 = input.bbox.min[panel.iu]!;
    const u1 = input.bbox.max[panel.iu]!;
    const v0 = input.bbox.min[panel.iv]!;
    const v1 = input.bbox.max[panel.iv]!;
    const span = Math.max(u1 - u0, v1 - v0, 1e-6) * 1.12;
    const cu = (u0 + u1) / 2;
    const cv = (v0 + v1) / 2;
    const du0 = cu - span / 2;
    const dv1 = cv + span / 2;
    const pp = (u: number, v: number): Pt => ({
      x: px + ((u - du0) / span) * panelSize,
      y: py + ((dv1 - v) / span) * panelSize,
    });
    r.strokeRect(px, py, panelSize, panelSize, [120, 120, 120], 1);
    for (const part of input.partsData) {
      const a = pp(part.bboxMin[panel.iu]!, part.bboxMax[panel.iv]!);
      const b = pp(part.bboxMax[panel.iu]!, part.bboxMin[panel.iv]!);
      r.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y, part.color, 1, 0.75);
    }
    const cutIdx = AXIS_INDEX[input.axis];
    if (cutIdx === panel.iu) {
      const a = pp(input.stationMm, dv1 - span);
      const b = pp(input.stationMm, dv1);
      r.line(a.x, a.y, b.x, b.y, [200, 20, 20], 2);
    } else if (cutIdx === panel.iv) {
      const a = pp(du0, input.stationMm);
      const b = pp(du0 + span, input.stationMm);
      r.line(a.x, a.y, b.x, b.y, [200, 20, 20], 2);
    }
    r.text(panel.key, px + 6, py + 4, 2, INK);
    r.text(panel.labelU, px + panelSize - 18, py + panelSize - 14, 1, [100, 100, 100]);
    r.text(panel.labelV, px + 6, py + 24, 1, [100, 100, 100]);
  });
}

function drawRuler(
  r: Raster,
  x0: number,
  y0: number,
  width: number,
  height: number,
  input: SectionPageInput,
): void {
  const axisIdx = AXIS_INDEX[input.axis];
  const lo = input.bbox.min[axisIdx]!;
  const hi = input.bbox.max[axisIdx]!;
  const span = Math.max(hi - lo, 1e-6);
  const pad = span * 0.08;
  const d0 = lo - pad;
  const d1 = hi + pad;
  const xa = x0 + 40;
  const xb = x0 + width - 40;
  const yLine = y0 + 34;
  const xOf = (station: number) => xa + ((station - d0) / (d1 - d0)) * (xb - xa);
  r.text('AXIS ' + input.axis.toUpperCase() + ' STATION MM', x0 + 4, y0 + 4, 1, [80, 80, 80]);
  r.line(xa, yLine, xb, yLine, [80, 80, 80], 2);
  for (let i = 1; i <= 9; i++) {
    const station = lo + (span * i) / 10;
    const x = xOf(station);
    r.line(x, yLine - 5, x, yLine + 5, [80, 80, 80], 1);
  }
  const x = xOf(input.stationMm);
  r.line(x, yLine - 14, x, yLine + 14, [200, 20, 20], 2);
  const stationLabel = (input.kind === 'fixed'
    ? (input.sliceLabel ?? 'FIXED')
    : input.kind === 'exact' ? 'EXACT' : 'AUTO') + ' ' + input.stationMm.toFixed(2);
  const labelX = Math.max(x0 + 4, Math.min(xb - r.textWidth(stationLabel, 1), x + 6));
  r.text(stationLabel, labelX, yLine - 26, 1, [200, 20, 20]);
}

function drawLegend(
  r: Raster,
  x0: number,
  y0: number,
  input: SectionPageInput,
): void {
  const cols = 4;
  const colW = 145;
  const rowH = 19;
  const scale = 1;
  const entries = input.partsData;
  entries.forEach((part, i) => {
    const col = Math.floor(i / Math.ceil(entries.length / cols));
    const row = i % Math.ceil(entries.length / cols);
    const x = x0 + col * colW;
    const y = y0 + row * rowH;
    r.fillRect(x, y + 3, 11, 11, part.color);
    r.strokeRect(x, y + 3, 11, 11, [80, 80, 80], 1);
    r.text(part.id, x + 15, y + 4, scale, INK);
  });
}

/**
 * Draw the complete section page (AUTO, exact known station, fixed-slice
 * fallback, or an enlarged ROI cell). Returns PNG bytes plus the size/checks
 * the tool echoes.
 */
export function renderSectionPage(input: SectionPageInput): {
  png: Uint8Array;
  width: number;
  height: number;
  sectionEmpty: boolean;
  cells: string[];
} {
  const width = SECTION_PAGE_WIDTH;
  const height = SECTION_PAGE_HEIGHT;
  const r = new Raster(width, height, [248, 248, 248]);
  const kind = input.kind ?? 'auto';
  const focusCell = input.cell;

  // ---- header -------------------------------------------------------------
  r.fillRect(0, 0, width, HEADER_H, [28, 34, 44]);
  const baseTitle = kind === 'fixed'
    ? `FIXED SLICE ${input.sliceLabel ?? '?'}`
    : kind === 'exact'
      ? 'EXACT SECTION'
      : `AUTO SECTION | ANCHOR=${input.anchor ?? '?'}`;
  const title = focusCell
    ? `${input.project} | ROI ${focusCell} | ${baseTitle} | AXIS ${input.axis}`
    : kind === 'fixed' || kind === 'exact'
      ? `${input.project} | ${baseTitle} | AXIS ${input.axis}`
      : `${input.project} | AUTO SECTION | ANCHOR=${input.anchor} | AXIS ${input.axis}`;
  r.text(title.length <= 96 ? title : title.slice(0, 96), 18, 8, 2, HEADER_INK);
  const partsLine = (kind === 'fixed'
    ? `PARTS: ALL ${input.partsData.length}`
    : `PARTS: ${input.parts.join(', ')}`)
    + ` | STATION ${input.stationMm.toFixed(2)} MM | `
    + `SECTIONS ${input.partsData.filter((p) => p.shells.length > 0).length}/${input.partsData.length}`
    + (focusCell ? ` | CELL ${focusCell}` : '');
  r.text(partsLine.length <= 190 ? partsLine : partsLine.slice(0, 190), 18, 32, 1, HEADER_INK);
  const [uAxis, vAxis] = UV_AXES[input.axis].map((i) => 'XYZ'[i]!);
  const mainDomain = focusCell ? sectionCellDomain(input.bbox, input.axis, focusCell) : domainFor(input.bbox, input.axis);
  const note = focusCell
    ? `ROI ${focusCell} | 3X ZOOM OF 3X3 CELL | VIEW SPAN ${(mainDomain.u1 - mainDomain.u0).toFixed(2)} MM | `
      + `WHITE GAP = NO MATERIAL | U=${uAxis} -> V=${vAxis} UP`
    : `WHITE GAP = NO MATERIAL | 3X3 CELLS A1..C3 (ROWS TOP->BOTTOM, COLS LEFT->RIGHT) | `
      + `U=${uAxis} -> V=${vAxis} UP`;
  r.text(note, 18, 58, 1, SUB_INK);

  // ---- main section -------------------------------------------------------
  const mainTop = HEADER_H;
  r.fillRect(0, mainTop, MAIN_SIZE, MAIN_SIZE, [255, 255, 255]);
  const domain = mainDomain;
  const map = (u: number, v: number): Pt => ({
    x: ((u - domain.u0) / (domain.u1 - domain.u0)) * MAIN_SIZE,
    y: mainTop + ((domain.v1 - v) / (domain.v1 - domain.v0)) * MAIN_SIZE,
  });
  let sectionEmpty = true;
  for (const part of input.partsData) {
    if (part.shells.length === 0) continue;
    sectionEmpty = false;
    const rings: Pt[][] = [];
    for (const shell of part.shells) {
      if (shell.exterior.length >= 3) rings.push(ringToPixels(shell.exterior, map));
      for (const hole of shell.holes) if (hole.length >= 3) rings.push(ringToPixels(hole, map));
    }
    if (rings.length === 0) continue;
    r.fillEvenOdd(rings, part.color);
    // A thin dark rim keeps two adjacent parts of similar colour readable.
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]!;
        const b = ring[(i + 1) % ring.length]!;
        r.line(a.x, a.y, b.x, b.y, [20, 20, 20], 1, 0.45);
      }
    }
  }
  if (focusCell) {
    const tag = `ROI ${focusCell}`;
    r.fillRect(4, mainTop + 4, r.textWidth(tag, 2) + 16, 26, [255, 255, 255], 0.85);
    r.text(tag, 12, mainTop + 8, 2, INK);
  } else {
    // 3×3 cell grid and labels (a coarse locator; never a precision claim).
    for (const k of [1, 2]) {
      const x = Math.round((k / 3) * MAIN_SIZE);
      const y = mainTop + Math.round((k / 3) * MAIN_SIZE);
      r.line(x, mainTop, x, mainTop + MAIN_SIZE, [30, 30, 30], 2, 0.45);
      r.line(0, y, MAIN_SIZE, y, [30, 30, 30], 2, 0.45);
    }
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const label = 'ABC'[row]! + String(col + 1);
        const cx0 = Math.round((col / 3) * MAIN_SIZE) + 4;
        const cy0 = mainTop + Math.round((row / 3) * MAIN_SIZE) + 4;
        const tw = (label.length * 6 - 1) * 2;
        r.fillRect(cx0, cy0, tw + 16, 22, [255, 255, 255], 0.82);
        r.text(label, cx0 + 8, cy0 + 4, 2, INK);
      }
    }
  }

  // ---- footer: locator, ruler, legend ------------------------------------
  const footerTop = mainTop + MAIN_SIZE + 14;
  const panels = panelsFor(input.axis);
  const panelSize = 240;
  const locWidth = panels.length * panelSize + (panels.length + 1) * 30;
  drawLocator(r, 10, footerTop, panelSize, panels, input);
  drawRuler(r, 10 + locWidth + 20, footerTop, width - locWidth - 50, 64, input);
  drawLegend(r, 10 + locWidth + 30, footerTop + 78, input);

  return {
    png: encodeRgbaPng(width, height, r.data),
    width,
    height,
    sectionEmpty,
    cells: focusCell ? [] : [...SECTION_CELLS],
  };
}
