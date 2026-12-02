// Appearance repair loop, measurement half (2026-12-02).
//
// WHY THIS EXISTS. `check_appearance` could tell you WHERE the visible sharp
// edges are, but not whether an edit made things better. The expensive part of
// "fixing" appearance was not adding a fillet — it was re-running the check and
// having no baseline, so the agent relied on "looks better" and often rewrote
// the part again. This module compares two appearance runs and reports the
// delta, so a fix is a number, not a feeling.
//
// WHAT IT DOES NOT DO. It does not match individual edge clusters across
// versions: a fillet moves and splits clusters, so an identity match would lie.
// It compares per-part totals and keeps the coarse signal (improved / regressed
// / added / removed). Geometry is never touched; the run that computed the
// numbers is the evidence.

export interface AppearanceFindingLike {
  part?: string;
  version?: string;
  visibleSharpMm?: number;
  hiddenSharpMm?: number;
  clusters?: number;
  visibleClusters?: number;
}

export interface AppearanceReportLike {
  judgement?: {
    visibleSharpMm?: number;
    visibleSharpPerKmm2?: number;
    hiddenShare?: number;
    findings?: AppearanceFindingLike[];
  };
}

export interface PartDelta {
  part: string;
  versionBefore: string | null;
  versionAfter: string | null;
  beforeMm: number | null;
  afterMm: number | null;
  /** after - before; null when the part exists on only one side. */
  deltaMm: number | null;
}

export interface AppearanceDelta {
  baselineRunId: string;
  baseline: {
    visibleSharpMm: number | null;
    visibleSharpPerKmm2: number | null;
    hiddenShare: number | null;
    parts: number;
  };
  current: {
    visibleSharpMm: number | null;
    visibleSharpPerKmm2: number | null;
    hiddenShare: number | null;
    parts: number;
  };
  overall: {
    visibleSharpMm: { before: number | null; after: number | null; delta: number | null };
  };
  perPart: PartDelta[];
  improved: string[];
  regressed: string[];
  added: string[];
  removed: string[];
  epsilonMm: number;
  note: string;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;
const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? round1(value) : null;

function partMap(report: AppearanceReportLike): Map<string, AppearanceFindingLike> {
  const map = new Map<string, AppearanceFindingLike>();
  for (const finding of report.judgement?.findings ?? []) {
    const part = String(finding?.part ?? '').trim();
    if (part) map.set(part, finding);
  }
  return map;
}

const sumVisible = (findings: Iterable<AppearanceFindingLike>): number => {
  let total = 0;
  for (const finding of findings) total += Number(finding?.visibleSharpMm) || 0;
  return round1(total);
};

/**
 * Compare a current appearance report with a baseline run.
 *
 * `epsilonMm` is the dead band: a change smaller than it is not called
 * improved/regressed (measurement noise, rounding). It is declared in the
 * report, not hidden.
 */
export function computeAppearanceDelta(
  baselineRunId: string,
  baseline: AppearanceReportLike,
  current: AppearanceReportLike,
  epsilonMm = 0.5,
): AppearanceDelta {
  const beforeParts = partMap(baseline);
  const afterParts = partMap(current);
  const names = [...new Set([...beforeParts.keys(), ...afterParts.keys()])].sort();

  const perPart: PartDelta[] = [];
  const improved: string[] = [];
  const regressed: string[] = [];
  const added: string[] = [];
  const removed: string[] = [];

  for (const part of names) {
    const before = beforeParts.get(part);
    const after = afterParts.get(part);
    const beforeMm = before ? finite(before.visibleSharpMm) : null;
    const afterMm = after ? finite(after.visibleSharpMm) : null;
    const deltaMm = beforeMm !== null && afterMm !== null ? round1(afterMm - beforeMm) : null;
    if (before && !after) removed.push(part);
    else if (!before && after) added.push(part);
    else if (deltaMm !== null) {
      if (deltaMm <= -epsilonMm) improved.push(part);
      else if (deltaMm >= epsilonMm) regressed.push(part);
    }
    perPart.push({
      part,
      versionBefore: before?.version ? String(before.version) : null,
      versionAfter: after?.version ? String(after.version) : null,
      beforeMm,
      afterMm,
      deltaMm,
    });
  }
  perPart.sort((a, b) => Math.abs(b.deltaMm ?? 0) - Math.abs(a.deltaMm ?? 0) || a.part.localeCompare(b.part));

  const beforeOverall = finite(baseline.judgement?.visibleSharpMm)
    ?? (beforeParts.size > 0 ? sumVisible(beforeParts.values()) : null);
  const afterOverall = finite(current.judgement?.visibleSharpMm)
    ?? (afterParts.size > 0 ? sumVisible(afterParts.values()) : null);
  const overallDelta = beforeOverall !== null && afterOverall !== null
    ? round1(afterOverall - beforeOverall)
    : null;

  return {
    baselineRunId,
    baseline: {
      visibleSharpMm: beforeOverall,
      visibleSharpPerKmm2: finite(baseline.judgement?.visibleSharpPerKmm2),
      hiddenShare: finite(baseline.judgement?.hiddenShare),
      parts: beforeParts.size,
    },
    current: {
      visibleSharpMm: afterOverall,
      visibleSharpPerKmm2: finite(current.judgement?.visibleSharpPerKmm2),
      hiddenShare: finite(current.judgement?.hiddenShare),
      parts: afterParts.size,
    },
    overall: { visibleSharpMm: { before: beforeOverall, after: afterOverall, delta: overallDelta } },
    perPart,
    improved,
    regressed,
    added,
    removed,
    epsilonMm,
    note: 'per-part totals are compared, not individual edge clusters: a fillet moves and splits clusters, ' +
      'so cluster identity across versions would lie. A delta inside ±epsilonMm is reported as unchanged. ' +
      'No geometry is changed by this comparison.',
  };
}
