// Facade-side value trims for the C3 context-governance work.
//
// WHY HERE, NOT IN THE LEGACY BODY: the legacy tools keep their full contracts.
// The ~90 acceptance scripts and any direct caller still see every pair; only
// the model-facing surface is shortened. That is the difference between trimming
// a reply and silently changing a tool's contract.
//
// The first cut is `cad_assembly.validate`: an assembly of N parts produces
// N·(N-1)/2 pairs, which is 120 pairs for 16 parts and 861k characters across the
// five sessions measured in P0. The default reply keeps the decision pairs (all
// interference, the tightest gaps) and a summary; `includePairs:true` returns the
// full list for a witness.
export interface AssemblyPairView {
  partA: string;
  partB: string;
  intersectionVolume: number;
  minDistance: number;
  status: 'ok' | 'interference' | 'too_tight' | string;
}

export interface AssemblyValidateView {
  overallStatus?: unknown;
  judgement?: unknown;
  judgedBy?: Record<string, unknown>;
  parts?: unknown[];
  pairs?: AssemblyPairView[];
  [key: string]: unknown;
}

export interface AssemblyTrimOptions {
  /** Return every pair instead of the worst `maxPairs`. */
  includePairs?: boolean;
  /** Worst pairs to keep by default (1..50; default 8). */
  maxPairs?: number;
}

const DEFAULT_PAIRS = 8;
const MAX_PAIRS = 50;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function rank(pair: AssemblyPairView): number {
  return pair.status === 'interference' ? 0 : pair.status === 'too_tight' ? 1 : 2;
}

/**
 * Shorten a `validate_assembly` reply.
 *
 * @param value - the legacy tool's full value.
 * @param args - the surface op arguments (`includePairs`, `maxPairs`).
 */
export function trimValidateAssembly(value: unknown, args: Record<string, unknown> = {}): unknown {
  const full = asRecord(value) as AssemblyValidateView | null;
  if (!full) return value;
  if (args.includePairs === true) return value;

  const pairs = Array.isArray(full.pairs) ? full.pairs : [];
  const requested = Number(args.maxPairs);
  const cap = Number.isFinite(requested) && requested > 0
    ? Math.min(Math.floor(requested), MAX_PAIRS)
    : DEFAULT_PAIRS;

  // Nothing to trim: return the legacy value untouched. A small assembly must
  // not grow a summary it does not need (that would make the trim a tax).
  if (pairs.length <= cap) return value;

  // Worst first: every interference (largest volume first), then the tightest
  // gaps, then clearances. A stable secondary key keeps equal-status rows in a
  // predictable order so the reply is readable and testable.
  const sorted = [...pairs].sort((a, b) => {
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    if (rank(a) === 0) {
      return (b.intersectionVolume - a.intersectionVolume) || (a.minDistance - b.minDistance);
    }
    return a.minDistance - b.minDistance;
  });
  const shown = sorted.slice(0, cap);

  const interference = pairs.filter((p) => p.status === 'interference').length;
  const tooTight = pairs.filter((p) => p.status === 'too_tight').length;
  const worstClearanceMm = pairs.reduce((min, p) => Math.min(min, p.minDistance), Number.POSITIVE_INFINITY);
  const maxIntersectionMm3 = pairs.reduce((max, p) => Math.max(max, p.intersectionVolume), 0);
  const judgedBy = full.judgedBy ?? {};
  const clearanceThresholdMm = typeof judgedBy.clearanceThresholdMm === 'number'
    ? judgedBy.clearanceThresholdMm
    : undefined;
  const interferenceEpsilonMm3 = typeof judgedBy.interferenceEpsilonMm3 === 'number'
    ? judgedBy.interferenceEpsilonMm3
    : undefined;
  const omitted = pairs.length - shown.length;

  return {
    ...full,
    pairs: shown,
    pairSummary: {
      pairCount: pairs.length,
      interference,
      tooTight,
      ok: pairs.length - interference - tooTight,
      worstClearanceMm: Number.isFinite(worstClearanceMm) ? worstClearanceMm : undefined,
      maxIntersectionMm3,
      ...(clearanceThresholdMm === undefined ? {} : { clearanceThresholdMm }),
      ...(interferenceEpsilonMm3 === undefined ? {} : { interferenceEpsilonMm3 }),
      shown: shown.length,
      omitted,
    },
    pairsOmitted: omitted,
    ...(omitted > 0
      ? {
        note: `${omitted} pair(s) omitted from the default reply; call ` +
          'cad_assembly({action:"validate", args:{parts:[...], includePairs:true}}) for all ' +
          `${pairs.length}.`,
      }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// cad_simulate.motion
// ---------------------------------------------------------------------------

export interface MotionEventView {
  step?: number;
  timeSec: number;
  partA: string;
  partB: string;
  volumeMm3: number;
  label?: string;
  jointPair?: boolean;
  overlapBboxMm?: [number, number, number, number, number, number];
  [key: string]: unknown;
}

export interface MotionValidateView {
  interferenceEvents?: MotionEventView[];
  gears?: unknown[];
  jointExemptions?: { resolved?: boolean; maxVolumeMm3?: number; [key: string]: unknown }[];
  initialJointGaps?: { gapMm?: number; [key: string]: unknown }[];
  excludedJointPairs?: unknown[];
  jointViolations?: unknown[];
  geometrySuspects?: unknown[];
  [key: string]: unknown;
}

export interface MotionTrimOptions {
  /** Return the full event/detail lists instead of the capped default. */
  includeEvents?: boolean;
  /** Items kept per list by default (1..50; default 8). */
  maxEvents?: number;
}

const DEFAULT_MOTION_ITEMS = 8;
const MAX_MOTION_ITEMS = 50;

function capArray(
  value: unknown,
  cap: number,
): { kept: unknown[] | undefined; omitted: number } {
  if (!Array.isArray(value)) return { kept: undefined, omitted: 0 };
  return { kept: value.slice(0, cap), omitted: Math.max(0, value.length - cap) };
}

/**
 * Shorten a `simulate_motion` reply.
 *
 * The full `interferenceEvents` timeline is what makes a run expensive: a
 * 40-body mechanism at 24+ poses can produce hundreds of rows, while the
 * decision is "which pair, when, how big". The default keeps the first
 * `maxEvents` events (the onset), one `worstEvent`, and capped detail lists;
 * `includeEvents:true` returns the legacy value unchanged.
 */
export function trimSimulateMotion(value: unknown, args: Record<string, unknown> = {}): unknown {
  const full = asRecord(value) as MotionValidateView | null;
  if (!full) return value;
  if (args.includeEvents === true) return value;

  const requested = Number(args.maxEvents);
  const cap = Number.isFinite(requested) && requested > 0
    ? Math.min(Math.floor(requested), MAX_MOTION_ITEMS)
    : DEFAULT_MOTION_ITEMS;

  const events = Array.isArray(full.interferenceEvents) ? full.interferenceEvents : [];
  const lists = [
    events,
    full.gears,
    full.jointExemptions,
    full.initialJointGaps,
    full.excludedJointPairs,
    full.jointViolations,
    full.geometrySuspects,
  ];
  // Nothing to trim: keep the legacy value exactly. A short run must not grow a
  // summary and a note it does not need.
  if (!lists.some((list) => Array.isArray(list) && list.length > cap)) return value;

  const out: Record<string, unknown> = { ...full };
  let omittedAny = false;

  if (events.length > cap) {
    const kept = events.slice(0, cap);
    out.interferenceEvents = kept;
    out.interferenceEventsOmitted = events.length - kept.length;
    omittedAny = true;
    const worst = events.reduce((max, event) =>
      (Number(event.volumeMm3) || 0) > (Number(max.volumeMm3) || 0) ? event : max, events[0]!);
    const times = events.map((event) => Number(event.timeSec)).filter((t) => Number.isFinite(t));
    out.interferenceSummary = {
      pairCount: new Set(events.map((event) => `${event.partA}\u0000${event.partB}`)).size,
      firstSec: times.length ? Math.min(...times) : undefined,
      lastSec: times.length ? Math.max(...times) : undefined,
      worstEvent: worst,
    };
  }

  // Gear couplings and joint exemptions are per-pair tables, not timelines; the
  // unresolved exemptions come first because they gate the run.
  if (Array.isArray(full.gears) && full.gears.length > cap) {
    out.gears = full.gears.slice(0, cap);
    out.gearsOmitted = full.gears.length - cap;
    omittedAny = true;
  }
  if (Array.isArray(full.jointExemptions) && full.jointExemptions.length > cap) {
    const sorted = [...full.jointExemptions].sort((a, b) =>
      Number(a.resolved === false ? 0 : 1) - Number(b.resolved === false ? 0 : 1)
      || (Number(b.maxVolumeMm3) || 0) - (Number(a.maxVolumeMm3) || 0));
    out.jointExemptions = sorted.slice(0, cap);
    out.jointExemptionsOmitted = sorted.length - cap;
    omittedAny = true;
  }
  if (Array.isArray(full.initialJointGaps) && full.initialJointGaps.length > cap) {
    const sorted = [...full.initialJointGaps].sort((a, b) => (Number(b.gapMm) || 0) - (Number(a.gapMm) || 0));
    out.initialJointGaps = sorted.slice(0, cap);
    out.initialJointGapsOmitted = sorted.length - cap;
    omittedAny = true;
  }
  for (const [key, label] of [
    ['excludedJointPairs', 'excludedJointPairs'],
    ['jointViolations', 'jointViolations'],
    ['geometrySuspects', 'geometrySuspects'],
  ] as const) {
    if (!Array.isArray(full[key]) || full[key].length <= cap) continue;
    out[key] = full[key].slice(0, cap);
    out[`${label}Omitted`] = full[key].length - cap;
    omittedAny = true;
  }

  if (omittedAny) {
    out.note = `Event/detail lists are capped at ${cap}; call ` +
      'cad_simulate({action:"motion", args:{..., includeEvents:true}}) for the full timeline and details.';
  }
  return out;
}

// ---------------------------------------------------------------------------
// cad_assembly.check
// ---------------------------------------------------------------------------

export interface AssemblyCheckView {
  hardViolations?: unknown[];
  intentFlags?: unknown[];
  skipped?: unknown[];
  features?: unknown[];
  undeclared?: { partA: string; partB: string; minDistance: number; intersectionVolume: number; [key: string]: unknown }[];
  [key: string]: unknown;
}

export interface AssemblyCheckTrimOptions {
  /** Return every violation/skip/undeclared row instead of the capped default. */
  includeDetails?: boolean;
  /** Rows kept per list by default (1..100; default 20). */
  maxItems?: number;
}

const DEFAULT_CHECK_ITEMS = 20;
const MAX_CHECK_ITEMS = 100;

/**
 * Shorten a `check_assembly` reply.
 *
 * `undeclared` is the discovery pass: every near-touching pair in the whole
 * assembly. It is evidence to look at, not a verdict list, and it is the field
 * that grows with part count. The default sorts it closest-first and keeps
 * `maxItems`; the violation/skip lists keep their manifest order. The summary,
 * `judgement` and `judgedBy` are untouched.
 */
export function trimAssemblyCheck(value: unknown, args: Record<string, unknown> = {}): unknown {
  const full = asRecord(value) as AssemblyCheckView | null;
  if (!full) return value;
  if (args.includeDetails === true) return value;

  const requested = Number(args.maxItems);
  const cap = Number.isFinite(requested) && requested > 0
    ? Math.min(Math.floor(requested), MAX_CHECK_ITEMS)
    : DEFAULT_CHECK_ITEMS;

  const keys = ['hardViolations', 'intentFlags', 'skipped', 'features'] as const;
  const anyOver = keys.some((key) => Array.isArray(full[key]) && full[key].length > cap)
    || (Array.isArray(full.undeclared) && full.undeclared.length > cap);
  // Nothing to trim: keep the legacy value exactly.
  if (!anyOver) return value;

  const out: Record<string, unknown> = { ...full };
  let omittedAny = false;
  for (const key of keys) {
    if (!Array.isArray(full[key]) || full[key].length <= cap) continue;
    out[key] = full[key].slice(0, cap);
    out[`${key}Omitted`] = full[key].length - cap;
    omittedAny = true;
  }

  if (Array.isArray(full.undeclared) && full.undeclared.length > cap) {
    const sorted = [...full.undeclared].sort((a, b) =>
      (Number(a.minDistance) || 0) - (Number(b.minDistance) || 0)
      || (Number(b.intersectionVolume) || 0) - (Number(a.intersectionVolume) || 0));
    out.undeclared = sorted.slice(0, cap);
    out.undeclaredOmitted = sorted.length - cap;
    omittedAny = true;
    const distances = full.undeclared.map((pair) => Number(pair.minDistance)).filter((n) => Number.isFinite(n));
    out.undeclaredSummary = {
      count: full.undeclared.length,
      closestMm: distances.length ? Math.min(...distances) : undefined,
      maxIntersectionMm3: full.undeclared.reduce((max, pair) => Math.max(max, Number(pair.intersectionVolume) || 0), 0),
    };
  }

  if (omittedAny) {
    out.note = `Lists are capped at ${cap}; call ` +
      'cad_assembly({action:"check", args:{..., includeDetails:true}}) for every violation, skip and undeclared pair.';
  }
  return out;
}

// ---------------------------------------------------------------------------
// cad_deliver.audit
// ---------------------------------------------------------------------------

export interface DeliveryAuditView {
  verdict?: string;
  judgement?: string;
  findings?: { severity: string; code: string; detail: string; [key: string]: unknown }[];
  runs?: Record<string, unknown>;
  versions?: Record<string, unknown>;
  parts?: Record<string, unknown>;
  contract?: Record<string, unknown>;
  visual?: Record<string, unknown>;
  unregistered?: Record<string, unknown>;
  brief?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface DeliveryAuditTrimOptions {
  /** Return every finding and run list instead of the capped default. */
  includeDetails?: boolean;
  /** Items kept per list by default (1..100; default 10). */
  maxItems?: number;
}

const DEFAULT_AUDIT_ITEMS = 10;
const MAX_AUDIT_ITEMS = 100;

/**
 * Shorten a `delivery_audit` reply.
 *
 * The audit's decision is `findings`; its evidence is the run/version lists.
 * A 65-run corpus produced 4.1k chars of `runs.failing` and 3.5k of
 * `runs.stale` in a 20k reply. The default keeps EVERY `blocked` finding
 * (a blocker is never hidden) and caps the rest + the evidence lists; the full
 * audit is one `includeDetails:true` away.
 */
export function trimDeliveryAudit(value: unknown, args: Record<string, unknown> = {}): unknown {
  const full = asRecord(value) as DeliveryAuditView | null;
  if (!full) return value;
  if (args.includeDetails === true) return value;

  const requested = Number(args.maxItems);
  const cap = Number.isFinite(requested) && requested > 0
    ? Math.min(Math.floor(requested), MAX_AUDIT_ITEMS)
    : DEFAULT_AUDIT_ITEMS;

  const findings = Array.isArray(full.findings) ? full.findings : [];
  const nonBlocked = findings.filter((finding) => finding.severity !== 'blocked');
  const nestedLists: [string, string, string][] = [
    ['runs', 'failing', 'failingOmitted'],
    ['runs', 'stale', 'staleOmitted'],
    ['runs', 'retired', 'retiredOmitted'],
    ['runs', 'duplicateGroups', 'duplicateGroupsOmitted'],
    ['versions', 'neverCited', 'neverCitedOmitted'],
    ['versions', 'currentUncited', 'currentUncitedOmitted'],
    ['versions', 'supersededUncited', 'supersededUncitedOmitted'],
    ['parts', 'newestNeverValidated', 'newestNeverValidatedOmitted'],
    ['contract', 'staleNodes', 'staleNodesOmitted'],
    ['contract', 'retiredNodes', 'retiredNodesOmitted'],
    ['visual', 'missing', 'missingOmitted'],
    ['visual', 'stale', 'staleOmitted'],
    ['unregistered', 'files', 'filesOmitted'],
    ['unregistered', 'exempt', 'exemptOmitted'],
    ['unregistered', 'missingExempt', 'missingExemptOmitted'],
    ['brief', 'assumed', 'assumedOmitted'],
  ];
  const over = (parentKey: string, listKey: string): boolean => {
    const parent = full[parentKey];
    if (!parent || typeof parent !== 'object') return false;
    const list = (parent as Record<string, unknown>)[listKey];
    return Array.isArray(list) && list.length > cap;
  };
  const anyOver = nonBlocked.length > cap
    || nestedLists.some(([parent, list]) => over(parent, list));
  // Nothing to trim: keep the legacy value exactly (no counts/summary tax).
  if (!anyOver) return value;

  const out: Record<string, unknown> = { ...full };
  let omittedAny = false;

  if (nonBlocked.length > cap) {
    const kept: typeof findings = [];
    let keptNonBlocked = 0;
    let omitted = 0;
    for (const finding of findings) {
      if (finding.severity === 'blocked') {
        kept.push(finding);
      } else if (keptNonBlocked < cap) {
        kept.push(finding);
        keptNonBlocked++;
      } else {
        omitted++;
      }
    }
    out.findings = kept;
    out.findingsOmitted = omitted;
    out.findingCounts = {
      blocked: findings.filter((finding) => finding.severity === 'blocked').length,
      warn: findings.filter((finding) => finding.severity === 'warn').length,
      info: findings.filter((finding) => finding.severity === 'info').length,
    };
    omittedAny = true;
  }

  for (const [parentKey, listKey, omittedKey] of nestedLists) {
    const parent = full[parentKey];
    if (!parent || typeof parent !== 'object') continue;
    const list = (parent as Record<string, unknown>)[listKey];
    if (!Array.isArray(list) || list.length <= cap) continue;
    out[parentKey] = {
      ...(out[parentKey] as Record<string, unknown>),
      [listKey]: list.slice(0, cap),
      [omittedKey]: list.length - cap,
    };
    omittedAny = true;
  }

  if (omittedAny) {
    out.note = `Lists are capped at ${cap}; call ` +
      'cad_deliver({action:"audit", args:{..., includeDetails:true}}) for every finding and evidence list.';
  }
  return out;
}

// ---------------------------------------------------------------------------
// cad_deliver.plan
// ---------------------------------------------------------------------------

export interface PlanRowView {
  id?: string;
  target?: string;
  status?: string;
  check?: string;
  why?: string;
  next?: string;
  [key: string]: unknown;
}

export interface DeliveryPlanView {
  planVerdict?: string;
  corpusVerdict?: string;
  summary?: Record<string, number>;
  rows?: PlanRowView[];
  [key: string]: unknown;
}

export interface DeliveryPlanTrimOptions {
  /** Return every row, including pass/exempt, instead of the grouped default. */
  includeDetails?: boolean;
  /** Example rows kept per (status, check) group (1..10; default 2). */
  maxExamples?: number;
}

const DEFAULT_PLAN_EXAMPLES = 2;
const MAX_PLAN_EXAMPLES = 10;
const PLAN_STATUS_ORDER: Record<string, number> = {
  fail: 0, blocked: 1, unobserved: 2, warn: 3, pass: 4, exempt: 5,
};

/**
 * Shorten a `deliver`/plan reply to the rows that need attention.
 *
 * Raw-row truncation hides whole check categories: a real 75-row plan had 25
 * coaxial, 16 printability, 16 review, 8 distance and 2 motion rows; the first
 * 20 in manifest order covered only printability/review. The default therefore
 * keeps every hard row (fail/blocked), groups unobserved/warn by (status, check)
 * with a count and a few examples, and leaves the full board to
 * `includeDetails:true`. Every check category stays visible; the reply stays
 * small.
 */
export function trimDeliveryPlan(value: unknown, args: Record<string, unknown> = {}): unknown {
  const full = asRecord(value) as DeliveryPlanView | null;
  if (!full) return value;
  if (args.includeDetails === true) return value;

  const rows = Array.isArray(full.rows) ? full.rows : [];
  const requested = Number(args.maxExamples ?? args.maxRows);
  const examplesPerGroup = Number.isFinite(requested) && requested > 0
    ? Math.min(Math.floor(requested), MAX_PLAN_EXAMPLES)
    : DEFAULT_PLAN_EXAMPLES;

  const hard = rows
    .filter((row) => row.status === 'fail' || row.status === 'blocked')
    .sort((a, b) => (PLAN_STATUS_ORDER[a.status ?? ''] ?? 9) - (PLAN_STATUS_ORDER[b.status ?? ''] ?? 9));

  const groupMap = new Map<string, PlanRowView[]>();
  for (const row of rows) {
    if (row.status !== 'unobserved' && row.status !== 'warn') continue;
    const key = `${row.status}\u0000${row.check ?? 'unknown'}`;
    const list = groupMap.get(key);
    if (list) list.push(row);
    else groupMap.set(key, [row]);
  }
  const groups = [...groupMap.values()]
    .map((groupRows) => ({
      status: groupRows[0]!.status ?? 'unknown',
      check: groupRows[0]!.check ?? 'unknown',
      rows: groupRows,
    }))
    .sort((a, b) =>
      (PLAN_STATUS_ORDER[a.status] ?? 9) - (PLAN_STATUS_ORDER[b.status] ?? 9)
      || b.rows.length - a.rows.length
      || a.check.localeCompare(b.check));

  const hasPassOrExempt = rows.some((row) => row.status === 'pass' || row.status === 'exempt');
  // A gap-only hard plan is already the default shape; leave it exact.
  if (groups.length === 0 && !hasPassOrExempt) return value;

  const exampleRows: PlanRowView[] = [];
  const rowGroups = groups.map((group) => {
    const examples = group.rows.slice(0, examplesPerGroup);
    exampleRows.push(...examples);
    const nexts = [...new Set(group.rows
      .map((row) => row.next)
      .filter((next): next is string => typeof next === 'string' && next.length > 0))];
    return {
      status: group.status,
      check: group.check,
      count: group.rows.length,
      ...(nexts.length === 1 ? { nextTemplate: nexts[0] } : {}),
      exampleIds: examples
        .map((row) => row.id ?? row.target)
        .filter((id): id is string => typeof id === 'string'),
    };
  });

  const shownRows = [...hard, ...exampleRows];
  const omitted = rows.length - shownRows.length;
  const count = (status: string) => rows.filter((row) => row.status === status).length;
  const rowCounts = {
    total: rows.length,
    pass: count('pass'),
    warn: count('warn'),
    fail: count('fail'),
    blocked: count('blocked'),
    unobserved: count('unobserved'),
    exempt: count('exempt'),
    groups: rowGroups.length,
    shown: shownRows.length,
    omitted,
  };

  return {
    ...full,
    rows: shownRows,
    rowGroups,
    rowCounts,
    rowsOmitted: omitted,
    ...(omitted > 0
      ? {
        note: `${omitted} row(s) omitted; attention is grouped by check in rowGroups. Call ` +
          'cad_deliver({action:"plan", args:{..., includeDetails:true}}) for all ' +
          `${rows.length}.`,
      }
      : {}),
  };
}
