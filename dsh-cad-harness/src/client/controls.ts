// Button primitives: one stylesheet, because an inline style cannot be hovered.
//
// WHY THIS FILE EXISTS. Every button in the panel is a `style={{ … }}` object,
// and an inline style has no `:hover`, `:active` or `:focus-visible`. The panel
// therefore had exactly two looks per button — normal, and `[data-*]` selected —
// with nothing in between. The "按钮都太丑" report is mostly that missing middle,
// not the palette: a control that does not respond when the pointer is on it
// reads as a printed rectangle rather than as a control.
//
// The other half is that the same six declarations were hand-copied into ten
// chips (radius 6, font 11, line-height 16, 1px line, chip plate), each slightly
// different — `2px 7px` here, `2px 5px` there — which is why the viewport's
// chips do not line up with the corner pills.
//
// DESIGN NOTES
//   * Colour comes from the theme layer only (`var(--cad-*)`, see tokens.ts);
//     this file adds no literals, and `accept-tokens.mjs` enforces that.
//   * Sizes are fixed heights with `box-sizing: border-box`, so toggling a state
//     cannot resize a control (the old reason the border had to stay 1.5px).
//   * A tool's own hue, not "danger red", marks the selected state: the old
//     `T.dangerSoft` plate made 标注 and 剖切 both look like errors.
//
// WHAT IS NOT HERE: layout. A button knows its size and its states, not where it
// sits; the call site still owns `position`/`top`/`right`.

import type * as React from 'react';

/** The stylesheet. Every colour is a `--cad-*` reference (no literals). */
export const CONTROLS_CSS = [
  '.cad-btn{',
  'box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;',
  'margin:0;padding:0 8px;flex:none;white-space:nowrap;',
  'font-family:inherit;font-size:11.5px;line-height:16px;font-weight:500;letter-spacing:.01em;',
  'border:1px solid var(--cad-line);border-radius:6px;',
  'background:var(--cad-plate);color:var(--cad-ink);',
  'cursor:pointer;user-select:none;-webkit-user-select:none;',
  'transition:background-color 120ms ease,border-color 120ms ease,color 120ms ease,box-shadow 120ms ease;',
  '}',

  // ── variants ──────────────────────────────────────────────────────────────
  '.cad-btn--chip{background:var(--cad-chip);box-shadow:var(--cad-shadowSm)}',
  '.cad-btn--ghost{background:transparent;border-color:transparent;color:var(--cad-soft)}',
  '.cad-btn--quiet{background:transparent;border-color:var(--cad-edge);color:var(--cad-soft)}',
  '.cad-btn--primary{background:var(--cad-accentSolid);border-color:var(--cad-accentSolid);color:var(--cad-white)}',
  // A band link. `--btn-ink` lets a call site pick the tone (muted vs warning)
  // without an inline colour, so hover still applies and the paint assertion
  // stays clean.
  '.cad-btn--link{height:auto;padding:0;border:0;background:none;font-size:11px;',
  'line-height:16px;color:var(--btn-ink,var(--cad-muted));text-decoration:underline dotted;',
  'text-underline-offset:2px;border-radius:0;box-shadow:none}',
  // A menu row: no plate of its own, so the popover shows one column of text
  // rather than a stack of boxes. Only hover/selection paint it.
  // Semantic actions. They exist so a red/blue button does not have to smuggle
  // its colours through an inline style (which is how it loses hover).
  '.cad-btn--danger{background:var(--cad-warnSoft);border-color:var(--cad-dangerInk);color:var(--cad-dangerInk)}',
  '.cad-btn--info{background:var(--cad-infoSoft);border-color:var(--cad-info);color:var(--cad-infoInk)}',
  // `align-items:stretch` is load-bearing: the base `.cad-btn` centres its
  // children, and a COLUMN row (the evidence table: two lines) centres them on the
  // CROSS axis too — `justify-content` only moves the main axis, so every title
  // came out visually centred in a full-width row (2026-12-09, user screenshot).
  '.cad-btn--row{width:100%;height:auto;justify-content:flex-start;text-align:left;',
  'align-items:stretch;border:0;border-bottom:1px solid var(--cad-divider);',
  'border-radius:0;background:transparent;',
  'padding:5px 6px;gap:2px;font-weight:400;color:var(--cad-ink)}',
  '.cad-btn--menu{justify-content:flex-start;text-align:left;background:transparent;',
  'border-color:transparent;color:var(--cad-ink);gap:6px;font-weight:400}',

  // ── pointer states ────────────────────────────────────────────────────────
  '.cad-btn--chip:hover{background:var(--cad-chipStrong);border-color:var(--cad-accentLine)}',
  '.cad-btn--solid:hover,.cad-btn--quiet:hover{background:var(--cad-ground);border-color:var(--cad-accentLine)}',
  '.cad-btn--ghost:hover{background:var(--cad-ground);color:var(--cad-ink)}',
  // A muted row is history: dimmer ink until the pointer says otherwise. Declared
  // BEFORE the hover rule on purpose — equal specificity, order decides, so
  // hovering a muted row brings it back to ink.
  '.cad-btn--link:hover{color:var(--cad-ink);text-decoration-style:solid;background:none}',
  '.cad-btn--menu[data-muted="1"]{color:var(--cad-muted)}',
  '.cad-btn--row[data-muted="1"]{color:var(--cad-muted)}',
  '.cad-btn--menu:hover{background:var(--cad-ground);border-color:transparent;color:var(--cad-ink)}',
  '.cad-btn--row:hover{background:var(--cad-ground);border-color:transparent}',
  '.cad-btn--danger:hover{background:var(--cad-dangerSoft);border-color:var(--cad-dangerInk)}',
  '.cad-btn--info:hover{background:var(--cad-infoSoft);border-color:var(--cad-infoInk)}',
  '.cad-btn--primary:hover{filter:brightness(1.06)}',
  '.cad-btn:active{background:var(--cad-sunk)}',
  '.cad-btn--chip:active{background:var(--cad-chipMenu)}',
  '.cad-btn--primary:active{filter:brightness(.94)}',
  '.cad-btn:focus-visible{outline:2px solid var(--cad-accent);outline-offset:1px}',
  '.cad-btn[disabled],.cad-btn[aria-disabled="true"]{cursor:default;opacity:.55;pointer-events:none}',

  // ── selected ──────────────────────────────────────────────────────────────
  // A tool marks itself with ITS OWN hue (`--btn-accent`), not a generic red, so
  // 标注/测量/剖切 stay distinguishable while they are on.
  // `:not(.cad-btn--primary)`: a filled primary action has no "selected" look —
  // letting `data-on` repaint it produced a white pill with a blue outline.
  '.cad-btn[data-on="1"]:not(.cad-btn--primary){',
  'border-color:var(--btn-accent,var(--cad-active));',
  'color:var(--btn-accent,var(--cad-active));',
  'background:var(--cad-activeSoft);',
  '}',
  '.cad-btn[data-on="1"]:not(.cad-btn--primary):hover{background:var(--cad-accentSoft)}',
  // A real tint of the tool's hue where `color-mix` exists; the flat
  // `activeSoft` above is the fallback, so an older engine still shows a state.
  '@supports (background:color-mix(in srgb,red 10%,white)){',
  '.cad-btn[data-on="1"]:not(.cad-btn--primary){background:color-mix(in srgb,var(--btn-accent,var(--cad-active)) 12%,var(--cad-plate))}',
  '.cad-btn[data-on="1"]:not(.cad-btn--primary):hover{background:color-mix(in srgb,var(--btn-accent,var(--cad-active)) 18%,var(--cad-plate))}',
  '}',

  // ── sizes ─────────────────────────────────────────────────────────────────
  '.cad-btn--xxs{height:18px;padding:0 5px;font-size:10px}',
  '.cad-btn--xs{height:22px;padding:0 7px;font-size:11px}',
  '.cad-btn--sm{height:25px;padding:0 5px}',
  '.cad-btn--md{height:30px;padding:0 11px;font-size:12px;line-height:18px}',
  // The viewport tool strip is a fixed grid: every chip is one width so the
  // column cannot reflow when a label or a count changes (320px docks fit five).
  // `pointer-events` is re-enabled on the CHIP, not the strip: the strip sits
  // under the picking overlay and must stay transparent to drags, while its
  // chips stay clickable (that asymmetry is why this is a class, not inline).
  '.cad-btn--strip{width:66px;padding:0 4px;overflow:hidden;pointer-events:auto}',
  '.cad-btn--quiet+.cad-btn--quiet{border-left-color:transparent}',

  // A selected ROW is a tint, never an outline: the generic `[data-on]` rule
  // draws an accent border, which on a full-width row looks like a broken cell.
  // Same specificity as that rule, declared later on purpose.
  '.cad-btn.cad-btn--row[data-on="1"]{background:var(--cad-activeSoft);border-color:transparent;color:var(--cad-ink)}',
  '.cad-btn.cad-btn--row[data-on="1"]:hover{background:var(--cad-activeSoft)}',

  // ── the section tab strip ─────────────────────────────────────────────────
  // Declared AFTER the sizes on purpose: a tab is 24px, one less than `sm`, and
  // equal-specificity rules resolve by order.
  '.cad-btn--tab{height:24px;padding:0 4px;font-size:11.5px;',
  'background:var(--cad-ground);border-color:var(--cad-edge);color:var(--cad-soft)}',
  '.cad-btn--tab:hover{background:var(--cad-plate);border-color:var(--cad-line);color:var(--cad-ink)}',
  '.cad-btn.cad-btn--tab[data-on="1"]{',
  'background:var(--cad-accentSoft);border-color:var(--cad-active);',
  'color:var(--cad-accentInk);font-weight:600}',
  '.cad-btn.cad-btn--tab[data-on="1"]:hover{background:var(--cad-accentSoft)}',

  // Motion is decorative here; the state is already carried by colour.
  '@media (prefers-reduced-motion:reduce){.cad-btn{transition:none}}',
].join('\n');

const STYLE_ID = 'cad-controls';

let styleElement: HTMLStyleElement | null = null;
let installs = 0;

/**
 * Install the button stylesheet once (idempotent, reference-counted).
 *
 * Same contract as `installCadTheme`: the last disposer removes the element, and
 * a hot reload that reuses the element refreshes its text, so a stale rule can
 * never survive an HMR cycle.
 */
export function installControlStyles(): () => void {
  if (typeof document === 'undefined') return () => {};
  installs++;
  const existing = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (existing) {
    existing.textContent = CONTROLS_CSS;
    styleElement = existing;
  } else {
    const el = document.createElement('style');
    el.id = STYLE_ID;
    el.textContent = CONTROLS_CSS;
    document.head.appendChild(el);
    styleElement = el;
  }
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    installs = Math.max(0, installs - 1);
    if (installs === 0) {
      styleElement?.remove();
      styleElement = null;
    }
  };
}

/**
 * Which shape a button takes. `solid` is the panel's default plate; `menu` is a
 * full-width ROW inside a popover (swatch + label), left aligned, transparent
 * until hovered or selected — the shape the background picker and the attention
 * strip used to hand-paint with inline styles (and therefore without hover).
 */
export type BtnVariant =
  | 'solid' | 'chip' | 'ghost' | 'quiet' | 'primary' | 'tab' | 'menu'
  /** A consequential action (approve a rollback): amber plate, danger ink. */
  | 'danger'
  /** An informational action (open the item behind a note): cyan plate. */
  | 'info'
  /**
   * A full-width list ROW (the evidence table): two lines, a divider under it,
   * no plate of its own. Its selection is a tint, not an outline — an accent
   * border on a full-width row reads as a table cell being wrong.
   */
  | 'row'
  /**
   * An inline LINK inside a fixed-height band (待阅 / 托盘 are footnotes there).
   * It has no box at all: `btnClass` deliberately omits the size step, because
   * every size sets a height, and a link that is 22px tall would grow the band
   * and shrink the viewport by exactly that much.
   */
  | 'link';

/**
 * Height step. `sm` is the 25px viewport chip, `xs` the 22px corner pill, `md`
 * the 30px dialog action. `xxs` is the 18px in-strip button (the attention
 * bar): it exists so a strip that is a fixed row of a fixed-height panel does
 * not grow by 4px the moment an agent asks for attention.
 */
export type BtnSize = 'xxs' | 'xs' | 'sm' | 'md';

/** What one button needs to know about itself. */
export interface BtnSpec {
  variant?: BtnVariant;
  size?: BtnSize;
  /** Selected/toggled on. Rendered as `data-on` (a CSS attribute, not a style). */
  on?: boolean;
  /** The hue of the selected state — a `T.*` token, e.g. `T.clip` for 剖切. */
  accent?: string;
  /** The fixed-width viewport strip chip. */
  strip?: boolean;
}

/**
 * The class list for one button.
 *
 * `on` and `accent` are emitted as attributes/properties so the CSS can own the
 * whole state machine; nothing about an active button is decided in React.
 */
export function btnClass(spec: BtnSpec = {}): string {
  const classes = ['cad-btn', `cad-btn--${spec.variant ?? 'solid'}`];
  // A link is text and a row owns its own height: the size steps only set
  // height/padding, and both would push the fixed-height band (or the row's
  // second line) around.
  if (spec.variant !== 'link' && spec.variant !== 'row') classes.push(`cad-btn--${spec.size ?? 'sm'}`);
  if (spec.strip) classes.push('cad-btn--strip');
  return classes.join(' ');
}

/**
 * The inline part: only what CSS cannot know (the tool's hue) plus the
 * attributes that drive the state.
 *
 * Returns `className` as well, so a call site migrates with one spread:
 * `{ ...btn(spec), onClick }` instead of `{ style: chipStyle(on) }`.
 */
export function btn(
  spec: BtnSpec = {},
  extra: React.CSSProperties = {},
): { className: string; style: React.CSSProperties; 'data-on'?: string } {
  return {
    className: btnClass(spec),
    style: { ...(spec.accent ? ({ '--btn-accent': spec.accent } as React.CSSProperties) : {}), ...extra },
    ...(spec.on ? { 'data-on': '1' as const } : {}),
  };
}
