// Human-facing names for runs — ONE source for the host and the panel.
//
// WHY this module exists: every run title used to be `kind · v014+v025+v026`
// (`provenanceLabel(ids)` = `ids.join('+')`). It is precise and unreadable: in
// microscope5 fifteen motion runs about the SAME mechanism (齿轮轴 + 调焦滑座 +
// 弯臂) differ only in version numbers, so the browse list cannot answer
// "which one is the focus-mechanism run?" — the question a human actually has.
//
// The version ids are not lost: they stay on `RunProduct.sourceVersionIds` (and
// in the tooltip/evidence table). What the title carries is the thing a human
// scans for: WHAT the run is about.
//
// Two rules, because one part and many parts are different questions:
//   * many parts  -> `机构运动 · 弯臂 + 调焦滑座 + 齿轮轴`   (versions are noise)
//   * one part    -> `刚体物理 · 整机 v051`                  (the revision matters)
// Kinds with no real parts (fluid's synthetic `wall`, a manifest check) return
// null so the caller keeps whatever title it committed.

import type { RunKind } from './types.ts';

/** Chinese labels for run kinds. The panel and the host author titles from this. */
export const RUN_KIND_LABEL: Record<RunKind, string> = {
  assembly: '装配间隙',
  'assembly-check': '清单检查',
  physics: '刚体物理',
  retention: '保持性',
  motion: '机构运动',
  fluid: '流体仿真',
  printability: '制造筛查',
  sheet2d: '2D 切割筛查',
  turning: '车削筛查',
  machinability: '可加工性筛查',
  edm: 'EDM 可达性',
  stress: '应力分析',
  analyze: '风险图',
  appearance: '外观检查',
};

/**
 * A native <select> sizes its popup to the LONGEST option. A run title that
 * lists thirty parts therefore turns the simulation-run menu into a wall of
 * names that runs off the screen — the id and coverage the human picks by are
 * buried in the middle. Keep the identity and clip the description.
 */
export const RUN_OPTION_MAX_CHARS = 48;

/** Clip one line to `maxChars` code points, marking the cut with an ellipsis. */
export function clipLabel(text: string, maxChars: number): string {
  const chars = Array.from(text);
  if (!Number.isFinite(maxChars) || chars.length <= maxChars) return text;
  if (maxChars <= 1) return '…';
  return `${chars.slice(0, maxChars - 1).join('').trimEnd()}…`;
}

/**
 * One option for the run <select>: `r323 · 机构运动 · battery + … · 整机 12/12`.
 * The total is bounded by `maxChars`; the id and coverage are never cut.
 */
export function runOptionLabel(
  id: string,
  title: string,
  coverage: string,
  maxChars: number = RUN_OPTION_MAX_CHARS,
): string {
  const prefix = `${id} · `;
  const suffix = coverage ? ` · ${coverage}` : '';
  const room = maxChars - prefix.length - suffix.length;
  return `${prefix}${clipLabel(title, Math.max(1, room))}${suffix}`;
}

/** The synthetic geometry name a fluid run stores for its pipe wall. */
const NON_PART_NAMES = new Set(['wall']);

/**
 * What a run is about, in words — or null when the run has no user-named parts.
 *
 * @param kind - run kind, for its label
 * @param parts - the geometry names stored on the run (user-chosen part names)
 * @param sourceVersionIds - the versions it cited; only used for a single part
 * @returns e.g. `机构运动 · 弯臂 + 调焦滑座 + 齿轮轴`, or null
 */
export function runSubject(
  kind: RunKind,
  parts: readonly string[],
  sourceVersionIds: readonly string[],
): string | null {
  const names = [...new Set(parts.filter((p) => typeof p === 'string' && p.trim() && !NON_PART_NAMES.has(p)))];
  if (names.length === 0) return null;
  const head = `${RUN_KIND_LABEL[kind]} · ${names.join(' + ')}`;
  // One part: which revision was posed is part of the answer.
  return names.length === 1 && sourceVersionIds.length === 1 ? `${head} ${sourceVersionIds[0]}` : head;
}
