// Appearance ownership, first step: declared exposure vs measured visibility.
//
// WHY THIS IS NOT A PART LABEL. "Appearance part" vs "structural part" is not a
// property of a part: a shell has cosmetic faces and internal ribs, and adding a
// cover flips a bracket from exterior to internal. A sticky label would be wrong
// for mixed parts, go stale silently when the assembly changes, and — worst —
// hand out an exemption: mark it internal and the ugliest surfaces stop being
// judged.
//
// So the declaration lives on a FUNCTIONAL GROUP (stable across part churn, and
// already the unit of the envelope budget) and the measurement lives on the
// geometry (visibility is already computed). The two are compared here; a
// mismatch is REPORTED, never silently acted on. P0 changes no verdict.
//
// The declaration is a hypothesis; the measurement is the check.

export type Exposure = 'exterior' | 'mixed' | 'internal';

export interface ExposureGroupDecl {
  id: string;
  /** Raw value from budget.json `groups[].exposure`; omitted = mixed. */
  exposure?: unknown;
}

export interface ExposurePart {
  id: string;
  group?: string;
}

export interface ExposureFinding {
  part: string;
  visibleSharpMm?: number;
  hiddenSharpMm?: number;
}

export interface ExposureConflict {
  group: string;
  declared: Exposure;
  kind: 'exterior-hidden' | 'internal-visible';
  visibleShare: number;
  detail: string;
}

export interface ExposureGroupReport {
  id: string;
  declared: Exposure;
  /** Present when the declared value was not one of the three, so it is not silently dropped. */
  declaredRaw?: string;
  parts: string[];
  measured: {
    judgedParts: number;
    unmeasuredParts: string[];
    visibleSharpMm: number;
    hiddenSharpMm: number;
    /** visible / (visible + hidden); null when no judged member carried a length. */
    visibleShare: number | null;
  } | null;
  conflict?: Pick<ExposureConflict, 'kind' | 'visibleShare' | 'detail'>;
}

export interface ExposureReport {
  declaredGroups: number;
  groups: ExposureGroupReport[];
  conflicts: ExposureConflict[];
  thresholds: { exteriorHiddenBelow: number; internalVisibleAbove: number };
  note: string;
}

/**
 * Thresholds are CONTINUED from the visibility bands in APPEARANCE-PLAN §4
 * (>=0.50 hard, 0.25-0.50 soft, <0.25 count only, =0 excluded). They are
 * declared values, not calibrated ones — the doc says so.
 */
export const EXPOSURE_THRESHOLDS = { exteriorHiddenBelow: 0.25, internalVisibleAbove: 0.5 } as const;

function normalize(raw: unknown): { exposure: Exposure; declaredRaw?: string } {
  if (raw === undefined || raw === null || String(raw).trim() === '') return { exposure: 'mixed' };
  const value = String(raw).trim().toLowerCase();
  if (value === 'exterior' || value === 'mixed' || value === 'internal') return { exposure: value };
  return { exposure: 'mixed', declaredRaw: String(raw) };
}

const pct = (share: number) => `${Math.round(share * 100)}%`;
const round = (value: number) => Math.round(value * 1000) / 1000;

/**
 * Compare each declared group with the visibility the run actually measured.
 *
 * - `exterior` but almost nothing visible -> the group is covered by something
 *   else; either the declaration or the assembly is wrong.
 * - `internal` but a large share visible -> the cover/closure does not hide it.
 * - `mixed` (and omitted) never conflicts: both are judged, nothing is exempted.
 */
export function reconcileExposure(
  groups: readonly ExposureGroupDecl[],
  parts: readonly ExposurePart[],
  findings: readonly ExposureFinding[],
): ExposureReport {
  const byPart = new Map<string, ExposureFinding>();
  for (const finding of findings) byPart.set(String(finding.part), finding);

  const reports: ExposureGroupReport[] = [];
  const conflicts: ExposureConflict[] = [];
  let declaredGroups = 0;

  for (const group of groups) {
    const id = String(group.id ?? '').trim();
    if (!id) continue;
    const normalized = normalize(group.exposure);
    if (group.exposure !== undefined && group.exposure !== null && String(group.exposure).trim() !== '') {
      declaredGroups++;
    }

    const members = parts.filter((part) => part.group === id).map((part) => String(part.id));
    const judged = members.map((part) => byPart.get(part)).filter((f): f is ExposureFinding => Boolean(f));
    const unmeasuredParts = members.filter((part) => !byPart.has(part));

    let measured: ExposureGroupReport['measured'] = null;
    if (judged.length > 0) {
      const visibleSharpMm = round(judged.reduce((sum, f) => sum + (Number(f.visibleSharpMm) || 0), 0));
      const hiddenSharpMm = round(judged.reduce((sum, f) => sum + (Number(f.hiddenSharpMm) || 0), 0));
      const total = visibleSharpMm + hiddenSharpMm;
      measured = {
        judgedParts: judged.length,
        unmeasuredParts,
        visibleSharpMm,
        hiddenSharpMm,
        visibleShare: total > 0 ? round(visibleSharpMm / total) : null,
      };
    }

    const report: ExposureGroupReport = {
      id,
      declared: normalized.exposure,
      ...(normalized.declaredRaw ? { declaredRaw: normalized.declaredRaw } : {}),
      parts: members,
      measured,
    };

    const share = measured?.visibleShare ?? null;
    if (share !== null && normalized.exposure === 'exterior' && share < EXPOSURE_THRESHOLDS.exteriorHiddenBelow) {
      report.conflict = {
        kind: 'exterior-hidden',
        visibleShare: share,
        detail: `declared exterior but only ${pct(share)} of its judged sharp-edge length is visible — ` +
          'the group is covered by something else, or the declaration is wrong',
      };
    } else if (share !== null && normalized.exposure === 'internal' && share > EXPOSURE_THRESHOLDS.internalVisibleAbove) {
      report.conflict = {
        kind: 'internal-visible',
        visibleShare: share,
        detail: `declared internal but ${pct(share)} of its judged sharp-edge length is visible — ` +
          'the closure does not hide it, or the declaration is wrong',
      };
    }
    if (report.conflict) {
      conflicts.push({ group: id, declared: normalized.exposure, ...report.conflict });
    }
    reports.push(report);
  }

  return {
    declaredGroups,
    groups: reports,
    conflicts,
    thresholds: { ...EXPOSURE_THRESHOLDS },
    note: 'declared exposure is a hypothesis; visible share is measured per judged member of the group. ' +
      'A conflict is reported, never judged (P0). Omitted exposure = mixed = both are judged. ' +
      'exposure is ATTRIBUTION, not an exemption: no value removes a group from any criterion (Q4, 2026-12-02).',
  };
}
