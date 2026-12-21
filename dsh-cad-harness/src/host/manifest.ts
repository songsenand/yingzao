// Assembly manifest: the BOM + executable-ICD artifact (schema v0.1, see
// docs/archive/ASSEMBLY-SCHEMA-PROPOSAL.md). The readable JSON is a MATERIALIZED
// VIEW: the authoritative history is assembly/changes/, sealed by
// assembly/assembly.seal, and the only writer is writeAssemblyContract
// (cad_assembly / dsh-cad-contract). Readers still consume this JSON, but a
// direct edit no longer matches the seal and is refused. Every consumer
// (engine checks, panel, LLM scripts) goes through this module or reads the
// JSON directly — with the sealed-reader guard.
//
// Conventions (adjudicated 2026-09-28):
// - node.id: English kebab-case, immutable (version graph references it)
// - node.name / datum names: human-facing, may be Chinese
// - interface endpoints are ADDRESSES "<childId>.<datumName>" resolved against
//   the node that owns the interface — never array indices
// - interfaces live on the node whose DIRECT children they connect; a node's
//   external (port) interfaces appear in its parent's interfaces list
// - mm / z-up everywhere

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STANDARD_SPRINGS, STANDARD_SPRING_IDS } from './standard-parts.ts';
import { readSeal, sealPathFor, sha256Text } from './assembly-seal.ts';

// ---------- types ----------

export type InterfaceType = '贴合' | '间隙' | '紧固' | '转动副' | '滑动副' | '弹簧' | '卡扣' | '流道';
export type Quantity = '距离' | '直径' | '同轴度' | '角度' | '预紧力' | '弹簧力' | '插入力';
export type Severity = 'hard' | 'intent';
export type VerdictLayer = 'L0' | 'L1' | 'L2';

/**
 * The general elastic-behaviour declaration. Deliberately NOT a "spring product":
 * the same envelope carries an axial spring, a torsion spring, a flexure, a snap
 * fit or a pad; the operator dispatches on `behavior`. `params` stays the legacy
 * numeric bag (`freeLengthMm`, `stiffnessNPerMm`, ...) so old manifests keep
 * working; when both are present, `elastic` is authoritative.
 */
export type ElasticBehavior = 'axial-spring' | 'torsion-spring' | 'flexure-beam' | 'snap-fit' | 'pad';
export type ElasticDirection = 'compression' | 'tension';
export type ElasticSource = 'catalog' | 'measured' | 'estimated' | 'declared';

export interface ElasticInterfaceSpec {
  /** Default: axial-spring. Unimplemented behaviours are skipped by name, never guessed. */
  behavior?: ElasticBehavior;
  /** Optional seed-catalog id; fills only fields not declared explicitly. */
  standardId?: string;
  /** Compression vs tension. Omitted = the sign is reported but not enforced. */
  direction?: ElasticDirection;
  /** Free (unloaded) length along the a→b line, mm. */
  freeLengthMm?: number;
  /** Axial rate, N/mm. */
  stiffnessNPerMm?: number;
  /** Solid height (coils touching), mm. Omit if unknown — the check says so. */
  solidHeightMm?: number;
  /** Outer diameter, mm; only used for a slenderness ATTENTION, never a hard fail. */
  outerDiameterMm?: number;
  /** Guided compression spring: suppresses the slenderness attention. */
  guided?: boolean;
  /** User-declared acceptance threshold, N. The venue does not invent this. */
  forceBudgetN?: number;
  /** User-declared travel requirement, mm. */
  requiredTravelMm?: number;
  /** User-declared maximum travel, mm (tension springs have no solid height). */
  maxTravelMm?: number;
  /** Display-band half-width on k, percent. 0/absent = point force, no band. */
  stiffnessTolerancePct?: number;
  /** snap-fit: number of elastic lobes (1 = single cantilever). */
  lobeCount?: number;
  /** snap-fit: width of one lobe at its root, mm. */
  lobeWidthMm?: number;
  /** snap-fit: wall thickness of the lobe, mm. */
  lobeThicknessMm?: number;
  /** snap-fit: root-to-bead lever arm, mm. */
  leverArmMm?: number;
  /** snap-fit: radial interference at the bead/undercut, mm. */
  radialInterferenceMm?: number;
  /** snap-fit: Young's modulus, MPa (beam force; strain does not need it). */
  youngModulusMPa?: number;
  /** snap-fit: lead/insertion face angle from the insertion axis, degrees. */
  leadAngleDeg?: number;
  /** snap-fit: coefficient of friction on the lead face. */
  frictionCoeff?: number;
  /** snap-fit: same wedge model for the retention face; default = leadAngleDeg. */
  retentionAngleDeg?: number;
  /** snap-fit: user-declared allowable root strain, percent. */
  maxStrainPct?: number;
  /** snap-fit: user-declared required retention load, N. */
  retentionLoadN?: number;
  /** Where k / E came from; reported, not judged. */
  source?: ElasticSource;
}

export interface ManifestInterface {
  id: string;                       // stable, unique within the manifest
  a: string;                        // "<childId>.<datumName>"
  b: string;
  type: InterfaceType;
  nominal?: { quantity: Quantity; value: number };
  tolerance?: { min: number; max: number };
  severity: Severity;               // hard = engine error; intent = flag for human
  layer?: VerdictLayer;             // defaults derived from type
  check?: string;                   // operator name; defaults derived from type
  params?: Record<string, number>;  // legacy numeric bag: spring freeLength/stiffness; flow inlet/outlet
  /**
   * Declared external evidence: the run that proved the half this engine cannot
   * decide (motion travel, spring behaviour). `params.runId` is the legacy alias.
   */
  evidence?: { runId: string; note?: string };
  /** General elastic-behaviour declaration; takes precedence over `params`. */
  elastic?: ElasticInterfaceSpec;
  note?: string;                    // design intent — human- and LLM-readable
}

export interface ManifestDatumDecl {
  name: string;
  kind: 'point' | 'axis' | 'plane' | 'cylinder';
}

export interface PartPose {
  /**
   * Name of a datum in the version's datums.json that anchors the rotation
   * axis: axis/cylinder → its dir through its point, plane → its normal
   * through its point, point → needs `axis` too. The datum itself rotates with
   * the part (a rotation about the axis fixes that axis, so it stays exact).
   */
  datum?: string;
  /** Axis direction in the part's local frame; required only for a point datum. */
  axis?: [number, number, number];
  /** Rotation about the axis, degrees, right-hand rule. */
  angleDeg: number;
}

export interface PartTransform {
  translate?: [number, number, number];
  rotate?: [number, number, number]; // degrees XYZ, matching Manifold rotate
  /**
   * THE ASSEMBLY POSE. Applied in the part's LOCAL frame, first (rightmost) —
   *
   *   world = translate ∘ rotate(euler) ∘ pose
   *
   * This exists because a meshing angle is not a placement: microscope3's gear
   * needed −40.1° to engage its rack, but writing that as a whole-part `rotate`
   * also dragged the D-flat on the shaft end and every datum with it. A pose is
   * a rotation about a named feature axis, and the datums follow the part.
   */
  pose?: PartPose;
}

/**
 * A DECLARED feature, not a modelling instruction. The checker verifies the
 * version's mesh against it; it never generates geometry from it. Keeping this
 * check-only avoids a second CAD kernel and a second modelling path.
 */
export interface HolePatternFeature {
  kind: 'hole-pattern';
  /** Hole axis in the part's own file frame; normalised by the checker. */
  axis: [number, number, number];
  /** A point on the pattern axis (e.g. the flange-face centre), part frame, mm. */
  centerMm: [number, number, number];
  /** Bolt-circle diameter, mm. */
  pcdMm: number;
  /** Expected number of holes. */
  count: number;
  /** Nominal hole diameter, mm. */
  diameterMm: number;
  /** Allowed deviation for diameter / radius / axis, mm. Default 0.2. */
  toleranceMm?: number;
  /** Require every matched hole to be through. */
  through?: boolean;
  note?: string;
}
export type ManifestFeature = HolePatternFeature;

/**
 * One declared insertion path (2026-12-10). Straight, along one of the part's
 * OWN datums, judged at the manifest's assembled pose. See
 * docs/dev/INSERT-PATH-SPEC.md: it promises only that this part can travel
 * `travelMm` in from that side without intersecting the other pinned parts,
 * and nothing about twist, order optimality, tolerances or flex.
 */
export interface ManifestInsertion {
  /**
   * Datum name in THIS part's version datums.json (kind axis or cylinder).
   * Exactly one of `along` / `axis` is required. Prefer `along`: it follows the
   * part's own frame. `axis` is the fallback for a part whose version has no
   * axis/cylinder datum (a REAL path, not a waiver).
   */
  along?: string;
  /** World-space direction (assembly frame) when `along` is not available. */
  axis?: [number, number, number];
  /** World-space point on the axis; required for `twistDeg` when using `axis`. */
  point?: [number, number, number];
  /** From outside to the assembled pose, mm; must reach past the part's extent. */
  travelMm: number;
  /** Entry side relative to the datum's dir; absent = either side. */
  from?: '+' | '-';
  /**
   * Bayonet/twist-lock: rotate about the same datum axis by this many degrees
   * (right-handed) BEFORE the straight pull. The rotation sweep is checked for
   * collisions, then the twisted pose is swept. Absent = straight path.
   */
  twistDeg?: number;
  /**
   * Pre-travel along the same datum axis before the twist/pull. Positive =
   * outward (pull to unseat), negative = inward (push to unload). The unseated
   * pose itself must be collision-free.
   */
  unseatMm?: number;
  /**
   * Two-phase path: move by `distanceMm` along this direction FIRST, then sweep
   * along the main `along`/`axis`. For a radial detent/plunger that must be
   * pulled out sideways before the part can be withdrawn axially. Mutually
   * exclusive with `unseatMm` (both are pre-travel). The retract pose itself
   * must be collision-free, and the main sweep starts from it.
   */
  retract?: {
    along?: string;
    axis?: [number, number, number];
    distanceMm: number;
    note?: string;
  };
  /**
   * A declared elastic snap: transient interference during the twist OR the
   * straight pull up to this volume. Strain is NOT verified; the start and the
   * final (locked/cleared) pose must still be clear, and over-cap is a warning
   * (never a silent pass).
   */
  snapFit?: { maxVolumeMm3: number; by: 'user' | 'assumed'; note?: string };
  /**
   * Configuration moves that open the path: rotate one endpoint of a joint
   * before sweeping. Each pose is validated (no interference) before the path
   * is judged. v1: one pose per part, rotation only.
   */
  openedBy?: { joint: string; part: string; angleDeg: number; note?: string }[];
  /**
   * A seat that is meant to interfere (press/thermal). Only declared
   * interference is tolerated, only inside `bandMm`, only up to `maxVolumeMm3`;
   * exceeding the volume is a warning, not a pass. See INSERT-PATH-SPEC §4.
   */
  pressFit?: {
    kind: 'press' | 'thermal';
    bandMm: number;
    maxVolumeMm3: number;
    by?: 'user' | 'assumed';
    note?: string;
  };
  /**
   * Who asserted this path. Absent = `assumed` (the audit lists assumed/agent
   * paths, so a machine guess never reads as a user decision).
   */
  by?: 'user' | 'agent' | 'assumed';
  note?: string;
}

/**
 * The EXCEPTION to "every part has a path". Only the four kinds below are
 * legal, each with a precondition checked by the reader; `by` must be a human
 * decision. A part with geometry does NOT get a waiver just because the agent
 * could not find a path.
 */
export interface ManifestInsertionWaiver {
  kind: 'no-geometry' | 'printed-in-place' | 'subassembly' | 'no-solid';
  by: 'user';
  reason: string;
  note?: string;
}

/**
 * Declared operator accessibility (MOT-01, 2026-12-21). One entry describes a
 * manual control and the hand/forearm clearance gauge needed to operate it.
 *
 * This is a DECLARED geometric criterion, not an anatomical hand model:
 *   grip     = the cylinder the hand wraps around (radius/length, world axis);
 *   hand     = a coaxial annular clearance around the grip (radial thickness +
 *              axial length), minus the grip itself;
 *   forearm  = a straight corridor of the declared radius from the grip outward
 *              along `direction` to beyond the assembled envelope, minus the grip;
 *   sweep    = the control's declared motion (revolute degrees or prismatic mm).
 *
 * The check samples the sweep; the controlled part moves with it and all other
 * parts stay in their assembled poses. A collision is a hard failure; missing
 * geometry/datum is `skipped`, never a pass. It is a NECESSARY condition: no
 * finger articulation, grip force, friction, comfort, or operator-size spread.
 */
export interface ManifestOperatorAccess {
  id: string;
  /** Part node id whose geometry moves through the sweep. */
  part: string;
  grip: {
    /** Datum name in the part version's datums.json (point, axis or cylinder). */
    datum: string;
    /** Optional world axis; required when the datum is a point. */
    axis?: [number, number, number];
    /** Outer radius of the handle/grip, mm. */
    radiusMm: number;
    /** Full axial length of the grip, mm. */
    lengthMm: number;
    /** Optional shift of the grip centre along its axis from the datum point, mm. */
    offsetMm?: number;
  };
  hand: {
    /** Radial clearance around the grip needed by the hand, mm. */
    radialClearanceMm: number;
    /** Axial extent of the hand clearance around the grip, mm. */
    lengthMm: number;
  };
  forearm: {
    /** World direction from the grip out toward the operator/outside. */
    direction: [number, number, number];
    /** Cross-section radius of the forearm/access corridor, mm. */
    radiusMm: number;
  };
  sweep: {
    type: 'revolute' | 'prismatic';
    /** World point on the axis (revolute) / start point (prismatic), mm. */
    anchorMm: [number, number, number];
    /** World axis direction. */
    axis: [number, number, number];
    /** Start parameter: degrees for revolute, mm for prismatic. */
    from: number;
    /** End parameter: degrees for revolute, mm for prismatic. */
    to: number;
  };
  /** Sampled poses over the sweep; default 36, minimum 24, maximum 240. */
  samples?: number;
  note?: string;
}

/** Where a declared size limit comes from. `none` = "there really is no box". */
export const BRIEF_LIMIT_SOURCES = ['space', 'mating', 'user-spec', 'none'] as const;
/** The three extent fields. Size, not position — see ManifestBriefLimits. */
export const BRIEF_LIMIT_AXES = ['maxX', 'maxY', 'maxZ'] as const;

/**
 * The EXTERNAL size limit declared at kickoff (2026-12-02; re-shaped the same
 * day from coordinates to SIZES).
 *
 * Sizes, not coordinates, because that is what the user can answer: "it must fit
 * in a 600 mm drawer" is an extent, while `x:[-300,300]` also silently fixes a
 * placement the user never chose (and the assembly origin is the model's own
 * choice). A box with an invented origin is a premise that looks precise and is
 * wrong.
 *
 * `maxX/maxY/maxZ` are per-axis OPTIONAL: knowing only "height <= 400" is a real
 * answer, and forcing a number for the other axes invites a fake one. Omit an
 * axis = that axis is unconstrained. `source:"none"` means there is no limit at
 * all, and then `note` is required — a blank is not a decision.
 */
export interface ManifestBriefLimits {
  maxX?: number;
  maxY?: number;
  maxZ?: number;
  /**
   * Provenance of the number (space / mating / user-spec), or `none`.
   * OPTIONAL since 2026-12-02: the first real project wrote maxX/maxY/maxZ + by +
   * note and omitted it, and `by` already says whether a human decided. Only
   * `none` is load-bearing — it is what distinguishes "no limit" from "forgot".
   */
  source?: (typeof BRIEF_LIMIT_SOURCES)[number];
  /** `user` = the user said it; `assumed` = the agent defaulted it (audit prints those). */
  by: 'user' | 'assumed';
  /** Required when source is "none": why there is no box. */
  note?: string;
}

export interface ManifestBrief {
  processes: string[];
  processesBy?: 'user' | 'assumed';
  verify: string[];
  verifyBy?: 'user' | 'assumed';
  buyVsMake: { item: string; decision: 'buy' | 'make'; by?: 'user' | 'assumed'; note?: string }[];
  assumptions?: { text: string; by?: 'user' | 'assumed' }[];
  limits?: ManifestBriefLimits;
}

export interface BriefLimitProblem {
  /** e.g. "note" or "x" — the field inside brief.limits. */
  field: string;
  /** What the field must be, in one sentence. */
  rule: string;
  got: string;
}

/**
 * Everything wrong with a declared `brief.limits`, as field-addressed problems.
 * Empty array = valid. Shared by the write path and the pre-work gate so both
 * reject the same shapes.
 */
export function briefLimitProblems(limits: unknown): BriefLimitProblem[] {
  const problems: BriefLimitProblem[] = [];
  if (!isObj(limits)) {
    return [{ field: '', rule: 'an object {source, by} plus maxX/maxY/maxZ or a note', got: got(limits) }];
  }
  const source = limits.source;
  if (source !== undefined && !BRIEF_LIMIT_SOURCES.includes(source as (typeof BRIEF_LIMIT_SOURCES)[number])) {
    problems.push({ field: 'source', rule: `one of ${BRIEF_LIMIT_SOURCES.join(' | ')} (or omit it)`, got: got(source) });
  }
  if (limits.by !== 'user' && limits.by !== 'assumed') {
    problems.push({ field: 'by', rule: '"user" or "assumed"', got: got(limits.by) });
  }
  const declaredAxes = BRIEF_LIMIT_AXES.filter((axis) => limits[axis] !== undefined);
  for (const axis of declaredAxes) {
    const value = limits[axis];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      problems.push({ field: axis, rule: 'an extent in mm: one positive number', got: got(value) });
    } else if (value <= 0) {
      problems.push({ field: axis, rule: 'a POSITIVE extent in mm', got: String(value) });
    }
  }
  const note = typeof limits.note === 'string' ? limits.note.trim() : '';
  if (source === 'none') {
    if (!note) {
      problems.push({ field: 'note', rule: 'one line saying why there is no size limit (source:"none" is a decision, not a blank)', got: got(limits.note) });
    }
    if (declaredAxes.length > 0) {
      problems.push({ field: declaredAxes[0], rule: 'no extents when source is "none" (a limit and no limit cannot both be true)', got: got(limits[declaredAxes[0]]) });
    }
  } else if (source !== undefined && BRIEF_LIMIT_SOURCES.includes(source as (typeof BRIEF_LIMIT_SOURCES)[number])) {
    if (declaredAxes.length === 0) {
      problems.push({ field: '', rule: 'at least one of maxX/maxY/maxZ (or source:"none" with a note)', got: 'none declared' });
    }
  }
  return problems;
}

export interface ManifestNode {
  id: string;
  name: string;
  kind: 'part' | 'assembly';
  version?: string;                 // part: version id in the version store
  /**
   * Where the part came from.
   *
   * `stock` = a purchased/existing part. With a `version` it has geometry and is
   * checked exactly like an imported part (it can be an interface endpoint);
   * without one it is BOM-only, skipped by the geometric checks, and its
   * influence must be folded into the datums of the parts around it. `imported`
   * is a separate value only to say where the mesh came from; both imported and
   * versioned-stock parts are checked. Anything without a `version` is BOM-only.
   */
  source?: 'generated' | 'imported' | 'stock';
  /**
   * Appearance ownership (schema 2026-10-30). `purchased` and `reference` parts are
   * never judged: you cannot change a bought screw, and vendor geometry kept for
   * fit checking must still occlude. Omitted -> source=stock means purchased,
   * anything else means printed (the checker reports `roleAssumed`).
   */
  role?: 'printed' | 'purchased' | 'reference';
  /**
   * Functional group (功能区). A PARTITION OF PARTS, not a spatial region: at most
   * one group per part, and a small part may have none. A group's envelope is the
   * union of its members' bboxes; budgets attach to groups (assembly/budget.json),
   * never to parts — a per-part budget is what makes a design rigid.
   */
  group?: string;
  material?: string;
  /**
   * Kickoff alignment (root only). Written BEFORE modelling; the pre-work gate
   * refuses design/evidence tools until the three agreed items and `limits` are
   * present. See ManifestBrief and src/host/brief-gate.ts.
   */
  brief?: ManifestBrief;
  /**
   * Manufacturing process for this part, or the default for an assembly's children.
   * `source: user` is a settled decision; `source: agent` is a recommendation that
   * still needs user confirmation. The delivery plan treats an unconfirmed agent
   * recommendation as unobserved — it never becomes the process behind a verdict.
   */
  process?: {
    id: string;
    source: 'user' | 'policy' | 'agent';
    rationale?: string;
    confirmedBy?: string;
    confirmedAt?: string;
  };
  qty?: number;
  stockRef?: string;                // source=stock: identification of the physical part
  transform?: PartTransform;        // placement in the parent frame (v1: parts only)
  datums?: ManifestDatumDecl[];     // documentation index; truth lives in datums.json
  /** Check-only feature declarations (v1: hole-pattern). Never a modelling instruction. */
  features?: ManifestFeature[];
  /** Check-only insertion paths (v1: one straight segment along a datum or a world axis). */
  insertions?: ManifestInsertion[];
  /** The exceptional declaration for a part that has no assembly step at all. */
  insertionWaived?: ManifestInsertionWaiver;
  /**
   * Group membership (v1: assembled onto another part BEFORE the group enters).
   * The member moves with this host during insertion/removal and is covered by
   * the host's path; it cannot declare its own top-level insertion. Transitive:
   * the root host is the one that travels. See `groups.ts`.
   */
  attachedTo?: string;
  /**
   * Optional EXPLICIT installation order for THIS assembly level: direct-child
   * ids in assembly order (first installed first). Lists only children that
   * are assembly steps (a part or subassembly unit with an insertion path);
   * attachedTo members, printInPlace parts and waived parts are not steps and
   * are not listed. Absent: the check reports a geometry-valid order derived
   * from its removal sequence with source:"check". Present: the check verifies
   * that it covers the steps exactly once and agrees with the blocked-until
   * order constraints, and reports it with source:"declared".
   */
  assemblySequence?: string[];
  children?: ManifestNode[];
  interfaces?: ManifestInterface[];
}

export interface ManufacturingPolicy {
  /** User-approved set of available/acceptable processes. */
  allowed: { id: string; note?: string; minQty?: number }[];
  /** Who approved the set (a name or a document like PROMPT.md). */
  approvedBy?: string;
  approvedAt?: string;
  /** Who approved the per-part assignment summary (the M:mix row). */
  mixApprovedBy?: string;
  mixApprovedAt?: string;
  /** Preferred order; advisory. */
  preference?: string[];
  /** Default true: the agent may assign a part's process from `allowed`. */
  delegate?: boolean;
}

export interface ManifestClaim {
  kind: 'strength' | 'motion' | 'retention' | 'assembly' | 'manufacturability' | 'appearance' | 'review' | 'flow';
  statement: string;
}

export interface AssemblyManifest {
  schemaVersion: 1;
  name: string;
  unit: 'mm';
  up: 'z';
  root: ManifestNode;
  /**
   * Declared manual controls and the hand/forearm clearance needed to operate
   * them. Checked geometrically by `check_assembly`; separate from mechanism
   * motion evidence (`simulate_motion`). Optional: a machine with no manual
   * controls declares nothing.
   */
  operatorAccess?: ManifestOperatorAccess[];
  /**
   * Pairs printed already assembled (pin in sleeve, hinge). They are not
   * assembly steps: never removed to clear another part. gapMinMm is the
   * process minimum the printed pair must keep.
   */
  printInPlace?: { a: string; b: string; gapMinMm: number; note?: string }[];
  /** Project-level manufacturing policy (one user decision, N delegated parts). */
  manufacturing?: ManufacturingPolicy;
  /**
   * Declared delivery claims, stored WITH the contract so every audit after a
   * write sees the same claim set. Before this field the audit's
   * `no-claims-declared` info was unfixable through the writer: the claims
   * existed only as a per-call argument, so the next audit forgot them.
   */
  claims?: ManifestClaim[];
  /**
   * Content hash of the file this document was parsed from (8 hex chars).
   *
   * An ICD needs a revision identity: "which contract did this check audit?"
   * used to be answerable only as "the file at that path at that time", so two
   * edits at the same path were indistinguishable and a re-check silently
   * replaced the old verdict. Not part of the schema — it is attached by the
   * loader from the exact bytes it parsed.
   */
  manifestHash?: string;
  /**
   * Sealed-contract identity, attached by the loader from assembly.seal.
   * `unlocked` = a legacy contract written before the sealed writer; readers
   * accept it with a warning, but the next write creates the first record.
   */
  contractRevision?: number;
  contractHash?: string;
  contractStatus?: 'sealed' | 'unlocked';
}

/** An interface together with the path of the node that owns it. */
export interface OwnedInterface {
  ownerPath: string[];              // node ids from root to the owning node
  iface: ManifestInterface;
}

// ---------- IO ----------

export function defaultManifestPath(dataRoot: string): string {
  return join(dataRoot, 'assembly', 'assembly.json');
}

/** Where a manifest relative path is looked for, in order. */
export interface ManifestSearchRoots {
  /** The session workspace (the project cwd the agent can actually write to). */
  workspace: string;
  /** The plugin data root (`$DSH_HOME/cad/<key>`) — where corpora used to live. */
  dataRoot: string;
}

export interface ResolvedManifest {
  /** Absolute path the manifest was read from (or the one that was searched for). */
  path: string;
  /** Which root won. `workspace-default` = nothing existed, this is where to write it. */
  origin: 'absolute' | 'workspace' | 'data-root' | 'workspace-default';
  /** Every candidate that was tried, in order — echoed into errors and reports. */
  searched: string[];
}

export const DEFAULT_MANIFEST_REL = 'assembly/assembly.json';

const exists = async (path: string): Promise<boolean> => {
  try { await access(path); return true; } catch { return false; }
};

/**
 * Resolve `manifestPath` to a readable manifest.
 *
 * WHY THE WORKSPACE COMES FIRST. The manifest is a file the AGENT authors, and
 * the default DSH sandbox lets an agent write only inside its session workspace.
 * Resolving relative paths against the plugin data root (outside the workspace)
 * therefore made `check_assembly` unusable without escalating the whole session
 * to `danger-full-access` — observed on the microscope2 run, where the agent had
 * to reverse-engineer the hashed data-root name and escalate three times just to
 * place its own manifest. The workspace is both writable and the place a human
 * looks for the design's source of truth; the data root stays as a fallback so
 * corpora written before this existed keep working.
 *
 * Pure path arithmetic plus one existence probe per candidate; it never creates
 * anything.
 */
export async function resolveAssemblyManifestPath(
  manifestPath: string | undefined,
  roots: ManifestSearchRoots,
): Promise<ResolvedManifest> {
  const requested = manifestPath?.trim();
  if (requested && isAbsolute(requested)) {
    return { path: requested, origin: 'absolute', searched: [requested] };
  }
  const rel = requested || DEFAULT_MANIFEST_REL;
  const workspace = join(roots.workspace, rel);
  const dataRoot = join(roots.dataRoot, rel);
  if (await exists(workspace)) return { path: workspace, origin: 'workspace', searched: [workspace, dataRoot] };
  if (await exists(dataRoot)) return { path: dataRoot, origin: 'data-root', searched: [workspace, dataRoot] };
  if (requested) {
    // An explicitly named manifest that exists nowhere: say where it looked,
    // instead of letting readFile report a bare ENOENT on an undocumented path.
    throw new Error(`no assembly manifest at ${workspace} or ${dataRoot}`);
  }
  return { path: workspace, origin: 'workspace-default', searched: [workspace, dataRoot] };
}

export async function loadAssemblyManifest(path: string): Promise<AssemblyManifest> {
  let raw: unknown;
  let text: string;
  try {
    text = await readFile(path, 'utf8');
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(
      `assembly manifest is not readable JSON: ${(e as Error).message}\n` +
        `  file: ${path}\n${manifestShapeHelp()}`,
    );
  }
  const issues = validateManifest(raw);
  if (issues.length > 0) {
    throw new Error(`${formatManifestIssues(issues)}\n  file: ${path}\n${manifestShapeHelp()}`);
  }
  const manifest = raw as AssemblyManifest;
  // Hash the bytes we actually parsed (not a re-read): "which revision" must not
  // be a race with whoever edits the file next.
  manifest.manifestHash = createHash('sha256').update(text).digest('hex').slice(0, 8);
  // A sealed contract must match its binary seal. A direct edit is not a
  // contract change: refuse it here, so every caller sees the same error.
  const seal = await readSeal(sealPathFor(path));
  if (seal) {
    const actual = sha256Text(text);
    if (actual !== seal.payloadSha256) {
      throw new Error(
        `contract-tampered: ${path} does not match assembly.seal ` +
        `(seal ${seal.payloadSha256.slice(0, 19)}…, file ${actual.slice(0, 19)}…). ` +
        'Direct edits are not a contract change. Run `dsh-cad-contract rebuild` to restore the last recorded revision, ' +
        'or use cad_assembly write with the current revision.',
      );
    }
    manifest.contractRevision = seal.revision;
    manifest.contractHash = seal.payloadSha256;
    manifest.contractStatus = 'sealed';
  } else {
    manifest.contractStatus = 'unlocked';
  }
  return manifest;
}

export async function saveAssemblyManifest(path: string, manifest: AssemblyManifest): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(manifest, null, 2));
}

// ---------- validation ----------
//
// WHY THIS RETURNS ISSUES, NOT A STRING. The old validator returned prose like
// "root must be an assembly node". That sentence is true and useless: it does
// not say which field carries the discriminator, what value is legal, or what a
// legal document looks like. A real run spent 16 probe runs and ~10 rounds
// guessing `type` vs `kind`, where `interfaces` lives, and the endpoint
// separator — every guess rejected by a different sentence. The tool KNOWS the
// contract (it is the thing validating it), so the contract has to come back
// with the rejection: a path, the expected shape, what was found, and a hint
// for the mistakes we have actually seen. The published contract is
// schemas/assembly-manifest.schema.json; the minimal example below is the
// short form, because a skill cannot carry the whole schema and an error
// message must not require one.

/** One structural problem, addressed by its JSON-pointer-like path. */
export interface ManifestIssue {
  /** e.g. "/root/kind", "/root/children/2/version", "/root/interfaces/0/a" */
  path: string;
  expected: string;
  got: string;
  hint?: string;
}

type Json = Record<string, unknown>;

/** The shortest document that passes validateManifest — carried in every error. */
export const MANIFEST_EXAMPLE = {
  schemaVersion: 1,
  name: 'example',
  unit: 'mm',
  up: 'z',
  root: {
    id: 'machine',
    kind: 'assembly',
    children: [
      { id: 'base', name: '底座', kind: 'part', version: 'v001' },
      {
        id: 'beam', name: '横梁', kind: 'part', version: 'v002',
        transform: { translate: [0, 0, 50] },
      },
    ],
    interfaces: [
      { id: 'I1', a: 'base.V轴', b: 'beam.刀口', type: '转动副', severity: 'hard', check: 'coaxial' },
    ],
  },
};

const OPERATORS = ['distance', 'diameter-match', 'coaxial', 'motion-clearance', 'spring-preload', 'spring-behaviour', 'snap-fit'];
const IFACE_TYPES = ['贴合', '间隙', '紧固', '转动副', '滑动副', '弹簧', '卡扣', '流道'];
const NODE_KINDS = ['assembly', 'part'];
const DATUM_KINDS = ['point', 'axis', 'plane', 'cylinder'];

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const got = (v: unknown): string => {
  if (v === undefined) return 'undefined (missing)';
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number' || typeof v === 'boolean' || v === null) return String(v);
  return Array.isArray(v) ? `array(${v.length})` : `object(${Object.keys(v as Json).join(',') || 'empty'})`;
};

/** Locate the published schema from either src/host/ or the bundled lib/. */
export function manifestSchemaPath(): string | null {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    for (let dir = here, i = 0; i < 4; i++, dir = dirname(dir)) {
      const candidate = join(dir, 'schemas', 'assembly-manifest.schema.json');
      if (existsSync(candidate)) return candidate;
      if (dir === dirname(dir)) break;
    }
  } catch { /* not a file URL (some test runners) — the example still carries the shape */ }
  return null;
}

/** The short form of the contract, appended to every validation error. */
export function manifestShapeHelp(): string {
  const schema = manifestSchemaPath();
  return [
    'minimal valid manifest:',
    JSON.stringify(MANIFEST_EXAMPLE, null, 2),
    'endpoint syntax: "<direct child id>.<datum name>"  e.g. "base.V轴"  (a dot, NOT ":" or "/")',
    'node discriminator: `kind` ("assembly" | "part"), NOT `type`',
    'interfaces live on the node whose DIRECT children they connect: root.interfaces',
    schema ? `full schema: ${schema}` : 'full schema: schemas/assembly-manifest.schema.json',
  ].join('\n');
}

/** Render issues as a numbered, path-addressed error body. */
export function formatManifestIssues(issues: readonly ManifestIssue[]): string {
  const lines = [`invalid assembly manifest — ${issues.length} problem(s):`];
  issues.forEach((p, i) => {
    lines.push(`  ${i + 1}. ${p.path || '/'}: expected ${p.expected}, got ${p.got}`);
    if (p.hint) lines.push(`     hint: ${p.hint}`);
  });
  return lines.join('\n');
}

function checkTransform(t: unknown, ptr: string, issues: ManifestIssue[]): void {
  if (t === undefined) return;
  if (!isObj(t)) {
    issues.push({ path: ptr, expected: 'an object {translate?, rotate?, pose?}', got: got(t) });
    return;
  }
  for (const key of ['translate', 'rotate'] as const) {
    const v = t[key];
    if (v === undefined) continue;
    if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      issues.push({ path: `${ptr}/${key}`, expected: 'an array of 3 finite numbers (mm / degrees)', got: got(v) });
    }
  }
  const pose = t.pose;
  if (pose !== undefined) {
    if (!isObj(pose)) {
      issues.push({ path: `${ptr}/pose`, expected: 'an object {datum?, axis?, angleDeg}', got: got(pose) });
    } else if (typeof pose.angleDeg !== 'number' || !Number.isFinite(pose.angleDeg)) {
      issues.push({ path: `${ptr}/pose/angleDeg`, expected: 'a finite number of degrees', got: got(pose.angleDeg) });
    }
  }
}

const ELASTIC_BEHAVIORS = ['axial-spring', 'torsion-spring', 'flexure-beam', 'snap-fit', 'pad'] as const;
const ELASTIC_DIRECTIONS = ['compression', 'tension'] as const;
const ELASTIC_SOURCES = ['catalog', 'measured', 'estimated', 'declared'] as const;
const ELASTIC_KEYS = new Set([
  'behavior', 'direction', 'freeLengthMm', 'stiffnessNPerMm', 'solidHeightMm', 'outerDiameterMm',
  'guided', 'forceBudgetN', 'requiredTravelMm', 'maxTravelMm', 'stiffnessTolerancePct', 'source',
  'lobeCount', 'lobeWidthMm', 'lobeThicknessMm', 'leverArmMm', 'radialInterferenceMm', 'youngModulusMPa',
  'leadAngleDeg', 'frictionCoeff', 'retentionAngleDeg', 'maxStrainPct', 'retentionLoadN', 'standardId',
]);

function checkElastic(value: unknown, ptr: string, issues: ManifestIssue[]): void {
  if (value === undefined) return;
  if (!isObj(value)) {
    issues.push({ path: ptr, expected: 'an object with elastic fields (behavior, freeLengthMm, stiffnessNPerMm, ...)', got: got(value) });
    return;
  }
  for (const key of Object.keys(value)) {
    if (!ELASTIC_KEYS.has(key)) {
      issues.push({ path: `${ptr}/${key}`, expected: `one of ${[...ELASTIC_KEYS].join(', ')}`, got: got(value[key]), hint: 'unknown elastic keys are rejected so a typo cannot silently disable a check' });
    }
  }
  const enumField = (key: string, allowed: readonly string[]) => {
    const v = value[key];
    if (v !== undefined && !allowed.includes(v as string)) {
      issues.push({ path: `${ptr}/${key}`, expected: `one of ${allowed.join(' | ')}`, got: got(v) });
    }
  };
  enumField('behavior', ELASTIC_BEHAVIORS);
  enumField('direction', ELASTIC_DIRECTIONS);
  enumField('source', ELASTIC_SOURCES);
  if (value.standardId !== undefined) {
    if (typeof value.standardId !== 'string' || !value.standardId) {
      issues.push({ path: `${ptr}/standardId`, expected: 'a non-empty catalog id', got: got(value.standardId) });
    } else if (!STANDARD_SPRINGS[value.standardId]) {
      issues.push({
        path: `${ptr}/standardId`,
        expected: `one of ${STANDARD_SPRING_IDS.join(', ')}`,
        got: got(value.standardId),
        hint: 'the seed catalog is deliberately small; add a catalog entry or declare the spring fields explicitly',
      });
    } else if (value.behavior === 'snap-fit') {
      issues.push({ path: `${ptr}/standardId`, expected: 'not used with behavior "snap-fit"', got: got(value.standardId) });
    }
  }
  if (value.guided !== undefined && typeof value.guided !== 'boolean') {
    issues.push({ path: `${ptr}/guided`, expected: 'a boolean', got: got(value.guided) });
  }
  const positive = (key: string) => {
    const v = value[key];
    if (v === undefined) return;
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      issues.push({ path: `${ptr}/${key}`, expected: 'a positive finite number', got: got(v) });
    }
  };
  for (const key of ['freeLengthMm', 'stiffnessNPerMm', 'solidHeightMm', 'outerDiameterMm', 'forceBudgetN', 'requiredTravelMm', 'maxTravelMm', 'lobeWidthMm', 'lobeThicknessMm', 'leverArmMm', 'radialInterferenceMm', 'youngModulusMPa', 'maxStrainPct', 'retentionLoadN']) {
    positive(key);
  }
  const tol = value.stiffnessTolerancePct;
  if (tol !== undefined && (typeof tol !== 'number' || !Number.isFinite(tol) || tol < 0 || tol > 100)) {
    issues.push({ path: `${ptr}/stiffnessTolerancePct`, expected: 'a finite number in [0, 100]', got: got(tol) });
  }
  if (value.lobeCount !== undefined && (!Number.isInteger(value.lobeCount) || (value.lobeCount as number) < 1)) {
    issues.push({ path: `${ptr}/lobeCount`, expected: 'a positive integer', got: got(value.lobeCount) });
  }
  for (const key of ['leadAngleDeg', 'retentionAngleDeg']) {
    const v = value[key];
    if (v !== undefined && (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v >= 90)) {
      issues.push({ path: `${ptr}/${key}`, expected: 'a finite number in [0, 90)', got: got(v) });
    }
  }
  if (value.frictionCoeff !== undefined && (typeof value.frictionCoeff !== 'number' || !Number.isFinite(value.frictionCoeff) || value.frictionCoeff < 0)) {
    issues.push({ path: `${ptr}/frictionCoeff`, expected: 'a non-negative finite number', got: got(value.frictionCoeff) });
  }
  // A declared snap-fit needs the beam geometry; missing inputs would otherwise
  // silently become a skip (`unknown`) in the operator. The operator still
  // reports missing inputs for legacy manifests that never declared a behavior.
  if (value.behavior === 'snap-fit') {
    for (const key of ['lobeCount', 'lobeWidthMm', 'lobeThicknessMm', 'leverArmMm', 'radialInterferenceMm', 'youngModulusMPa']) {
      if (value[key] === undefined) {
        issues.push({ path: `${ptr}/${key}`, expected: `required when behavior is "snap-fit"`, got: 'undefined (missing)' });
      }
    }
  }
  if (typeof value.freeLengthMm === 'number' && typeof value.solidHeightMm === 'number'
    && value.solidHeightMm >= value.freeLengthMm) {
    issues.push({
      path: `${ptr}/solidHeightMm`, expected: '< freeLengthMm', got: got(value.solidHeightMm),
      hint: 'a spring longer at solid height than free is not a spring; fix the numbers or drop solidHeightMm',
    });
  }
  if (typeof value.requiredTravelMm === 'number' && typeof value.maxTravelMm === 'number'
    && value.requiredTravelMm > value.maxTravelMm) {
    issues.push({
      path: `${ptr}/requiredTravelMm`, expected: '<= maxTravelMm', got: got(value.requiredTravelMm),
      hint: 'the declared requirement exceeds the declared travel; one of them is wrong',
    });
  }
}

function checkInterfaces(node: Json, childIds: Map<string, Set<string>>, nodePtr: string, issues: ManifestIssue[]): void {
  const list = node.interfaces;
  if (list === undefined) return;
  if (!Array.isArray(list)) {
    issues.push({ path: `${nodePtr}/interfaces`, expected: 'an array of interface objects', got: got(list) });
    return;
  }
  const ids = new Set<string>();
  const allChildIds = new Set([...childIds.values()].flatMap((set) => [...set]));
  list.forEach((iface: unknown, i: number) => {
    const ptr = `${nodePtr}/interfaces/${i}`;
    if (!isObj(iface)) {
      issues.push({ path: ptr, expected: 'an interface object {id, a, b, type, severity}', got: got(iface) });
      return;
    }
    if (typeof iface.id !== 'string' || !iface.id) {
      issues.push({ path: `${ptr}/id`, expected: 'a unique string, e.g. "I1"', got: got(iface.id) });
    } else if (ids.has(iface.id)) {
      issues.push({ path: `${ptr}/id`, expected: 'a unique id within this node', got: got(iface.id) });
    } else ids.add(iface.id);
    for (const end of ['a', 'b'] as const) {
      const value = iface[end];
      const p = `${ptr}/${end}`;
      if (typeof value !== 'string' || !value) {
        issues.push({ path: p, expected: '"<direct child id>.<datum name>", e.g. "base.V轴"', got: got(value) });
        continue;
      }
      if (!value.includes('.')) {
        const hint = value.includes(':')
          ? `use a dot, not ":": "${value.replace(':', '.')}"`
          : value.includes('/')
            ? `use a dot, not "/": "${value.replace('/', '.')}"`
            : 'the separator is "." — child id, then the datum name that version declares';
        issues.push({ path: p, expected: '"<direct child id>.<datum name>", e.g. "base.V轴"', got: got(value), hint });
        continue;
      }
      const childId = value.slice(0, value.indexOf('.'));
      if (!allChildIds.has(childId)) {
        const isSelf = childId === node.id;
        issues.push({
          path: p,
          expected: `a direct child of "${node.id}" (children: ${[...allChildIds].join(', ') || 'none'})`,
          got: got(value),
          hint: isSelf
            ? 'endpoints are relative to the owning node; name the child, not the owner'
            : 'the part before the dot must be a DIRECT child id of this node',
        });
      }
    }
    // `type` is the FIT kind and drives the default operator. Many authors write
    // the operator here instead ("coaxial"); that is tolerated when `check` says
    // the same thing explicitly, because the checker never needs `type` then.
    // Without `check`, `type` must be a fit kind or there is no operator to run.
    if (iface.type === undefined) {
      if (iface.check === undefined) {
        issues.push({ path: `${ptr}/type`, expected: `one of ${IFACE_TYPES.join(' | ')} (or set \`check\`)`, got: 'undefined (missing)' });
      }
    } else if (!IFACE_TYPES.includes(iface.type as string)
      && !(iface.check !== undefined && OPERATORS.includes(iface.check as string))) {
      issues.push({
        path: `${ptr}/type`,
        expected: `one of ${IFACE_TYPES.join(' | ')} (or set \`check\` to an operator)`,
        got: got(iface.type),
        hint: '`type` is the fit kind; the evaluated operator is `check`',
      });
    }
    if (iface.severity === undefined) {
      issues.push({ path: `${ptr}/severity`, expected: '"hard" (engine error) or "intent" (human flag)', got: 'undefined (missing)' });
    } else if (iface.severity !== 'hard' && iface.severity !== 'intent') {
      issues.push({ path: `${ptr}/severity`, expected: '"hard" or "intent"', got: got(iface.severity) });
    }
    // An unknown operator is NOT a structural error: the checker answers it as
    // `skipped` with the operator named ("L0 check \"teleport\" is unknown"), which
    // is the useful outcome and the one the parity fixture exercises. Only the
    // shape is validated here.
    if (iface.check !== undefined && typeof iface.check !== 'string') {
      issues.push({ path: `${ptr}/check`, expected: `a string operator, normally one of ${OPERATORS.join(' | ')}`, got: got(iface.check) });
    }
    const nominal = iface.nominal;
    if (nominal !== undefined && !isObj(nominal)) {
      issues.push({ path: `${ptr}/nominal`, expected: 'an object {quantity, value}', got: got(nominal) });
    }
    const tolerance = iface.tolerance;
    if (tolerance !== undefined) {
      if (!isObj(tolerance) || typeof tolerance.min !== 'number' || typeof tolerance.max !== 'number') {
        issues.push({ path: `${ptr}/tolerance`, expected: 'an object {min: number, max: number}', got: got(tolerance) });
      }
    }
    checkElastic(iface.elastic, `${ptr}/elastic`, issues);
  });
}

function checkFeatures(value: unknown, ptr: string, issues: ManifestIssue[]): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    issues.push({ path: ptr, expected: 'an array of feature declarations', got: got(value) });
    return;
  }
  value.forEach((raw, i) => {
    const p = `${ptr}[${i}]`;
    if (!isObj(raw)) {
      issues.push({ path: p, expected: 'a feature object', got: got(raw) });
      return;
    }
    if (raw.kind !== 'hole-pattern') {
      issues.push({ path: `${p}/kind`, expected: '"hole-pattern" (the only feature kind in v1)', got: got(raw.kind) });
      return;
    }
    const vec3 = (v: unknown, key: string, nonZero = false): void => {
      if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) {
        issues.push({ path: `${p}/${key}`, expected: 'an array of 3 finite numbers (mm)', got: got(v) });
      } else if (nonZero && Math.hypot(v[0] as number, v[1] as number, v[2] as number) < 1e-9) {
        issues.push({ path: `${p}/${key}`, expected: 'a non-zero direction', got: got(v) });
      }
    };
    vec3(raw.axis, 'axis', true);
    vec3(raw.centerMm, 'centerMm');
    for (const key of ['pcdMm', 'diameterMm'] as const) {
      const v = raw[key];
      if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
        issues.push({ path: `${p}/${key}`, expected: 'a finite number > 0 (mm)', got: got(v) });
      }
    }
    if (typeof raw.count !== 'number' || !Number.isInteger(raw.count) || raw.count < 1) {
      issues.push({ path: `${p}/count`, expected: 'a positive integer', got: got(raw.count) });
    }
    if (raw.toleranceMm !== undefined && (typeof raw.toleranceMm !== 'number' || !Number.isFinite(raw.toleranceMm) || raw.toleranceMm < 0)) {
      issues.push({ path: `${p}/toleranceMm`, expected: 'a finite number >= 0 (mm)', got: got(raw.toleranceMm) });
    }
    if (raw.through !== undefined && typeof raw.through !== 'boolean') {
      issues.push({ path: `${p}/through`, expected: 'a boolean', got: got(raw.through) });
    }
    if (raw.note !== undefined && typeof raw.note !== 'string') {
      issues.push({ path: `${p}/note`, expected: 'a string', got: got(raw.note) });
    }
    if (raw.twistDeg !== undefined) {
      if (typeof raw.twistDeg !== 'number' || !Number.isFinite(raw.twistDeg)) {
        issues.push({ path: `${p}/twistDeg`, expected: 'a finite number (degrees)', got: got(raw.twistDeg) });
      } else if (raw.twistDeg === 0) {
        issues.push({ path: `${p}/twistDeg`, expected: 'a non-zero rotation (omit the field for a straight path)', got: '0' });
      }
    }
    if (raw.unseatMm !== undefined) {
      if (typeof raw.unseatMm !== 'number' || !Number.isFinite(raw.unseatMm)) {
        issues.push({ path: `${p}/unseatMm`, expected: 'a finite number (mm)', got: got(raw.unseatMm) });
      } else if (raw.unseatMm === 0) {
        issues.push({ path: `${p}/unseatMm`, expected: 'a non-zero pre-travel (omit the field for none)', got: '0' });
      }
    }
    if (raw.snapFit !== undefined) {
      const sf = raw.snapFit;
      const sp = `${p}/snapFit`;
      if (!isObj(sf)) {
        issues.push({ path: sp, expected: 'a snapFit object {maxVolumeMm3}', got: got(sf) });
      } else {
        const v = sf.maxVolumeMm3;
        if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
          issues.push({ path: `${sp}/maxVolumeMm3`, expected: 'a finite number > 0', got: got(v) });
        }
        if (sf.by !== 'user' && sf.by !== 'assumed') {
          issues.push({
            path: `${sp}/by`,
            expected: '"user" or "assumed" (required: a snap cap is a process decision, not an engine default)',
            got: got(sf.by),
          });
        }
        if (sf.note !== undefined && typeof sf.note !== 'string') {
          issues.push({ path: `${sp}/note`, expected: 'a string', got: got(sf.note) });
        }
      }
    }
    if (raw.openedBy !== undefined) {
      const list = raw.openedBy;
      const op = `${p}/openedBy`;
      if (!Array.isArray(list)) {
        issues.push({ path: op, expected: 'an array of {joint, part, angleDeg}', got: got(list) });
      } else {
        list.forEach((entry: unknown, k: number) => {
          const ep = `${op}[${k}]`;
          if (!isObj(entry)) {
            issues.push({ path: ep, expected: 'a pose object {joint, part, angleDeg}', got: got(entry) });
            return;
          }
          if (typeof entry.joint !== 'string' || !entry.joint.trim()) {
            issues.push({ path: `${ep}/joint`, expected: 'an interface id in this manifest', got: got(entry.joint) });
          }
          if (typeof entry.part !== 'string' || !entry.part.trim()) {
            issues.push({ path: `${ep}/part`, expected: 'the endpoint part that moves', got: got(entry.part) });
          }
          if (typeof entry.angleDeg !== 'number' || !Number.isFinite(entry.angleDeg)) {
            issues.push({ path: `${ep}/angleDeg`, expected: 'a finite number (degrees)', got: got(entry.angleDeg) });
          }
          if (entry.note !== undefined && typeof entry.note !== 'string') {
            issues.push({ path: `${ep}/note`, expected: 'a string', got: got(entry.note) });
          }
        });
      }
    }
    if (raw.pressFit !== undefined) {
      const pf = raw.pressFit;
      const pp = `${p}/pressFit`;
      if (!isObj(pf)) {
        issues.push({ path: pp, expected: 'a pressFit object {kind, bandMm, maxVolumeMm3}', got: got(pf) });
      } else {
        if (pf.kind !== 'press' && pf.kind !== 'thermal') {
          issues.push({ path: `${pp}/kind`, expected: '"press" or "thermal"', got: got(pf.kind) });
        }
        for (const key of ['bandMm', 'maxVolumeMm3'] as const) {
          const v = pf[key];
          if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
            issues.push({ path: `${pp}/${key}`, expected: 'a finite number > 0', got: got(v) });
          }
        }
        if (pf.by !== undefined && pf.by !== 'user' && pf.by !== 'assumed') {
          issues.push({ path: `${pp}/by`, expected: '"user", "assumed" or absent', got: got(pf.by) });
        }
        if (pf.note !== undefined && typeof pf.note !== 'string') {
          issues.push({ path: `${pp}/note`, expected: 'a string', got: got(pf.note) });
        }
      }
    }
  });
}

function checkVec3(v: unknown): boolean {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
}

function checkInsertions(value: unknown, ptr: string, issues: ManifestIssue[], allowAlong = true): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    issues.push({ path: ptr, expected: 'an array of insertion-path declarations', got: got(value) });
    return;
  }
  if (value.length === 0) {
    issues.push({
      path: ptr,
      expected: 'at least one insertion path (an empty array is not a path)',
      got: '[]',
      hint: 'omit the field while the contract is a draft, or declare one path / insertionWaived',
    });
    return;
  }
  if (value.length > 1) {
    issues.push({
      path: ptr,
      expected: 'one path per part',
      got: `${value.length} paths`,
      hint: 'search alternatives with plan_paths, then write the chosen one; a part with several declarations cannot be judged (a blocked alternative would fail the run)',
    });
  }
  value.forEach((raw, i) => {
    const p = `${ptr}[${i}]`;
    if (!isObj(raw)) {
      issues.push({ path: p, expected: 'an insertion object {along|axis, travelMm}', got: got(raw) });
      return;
    }
    const along = typeof raw.along === 'string' ? raw.along : '';
    const hasAlong = Boolean(along.trim());
    const hasAxis = raw.axis !== undefined;
    if (hasAlong && !allowAlong) {
      issues.push({
        path: `${p}/along`,
        expected: 'an assembly has no datum; use axis (world direction) for a subassembly path',
        got: got(along),
      });
    }
    if (hasAlong && hasAxis) {
      issues.push({
        path: p,
        expected: 'exactly one of along / axis',
        got: 'both',
        hint: 'along is the part-local datum; axis is the world-space fallback for a version without an axis datum',
      });
    } else if (!hasAlong && !hasAxis) {
      issues.push({
        path: p,
        expected: 'one of along (part-local datum) or axis (world-space direction)',
        got: 'neither',
        hint: 'use along when datums.json has an axis/cylinder; otherwise declare axis (and point for a twist)',
      });
    }
    if (hasAlong) {
      if (along.includes('.')) {
        issues.push({
          path: `${p}/along`,
          expected: 'a datum name on THIS part, not a cross-part address',
          got: got(along),
          hint: 'write "销轴", not "pin_py.销轴": the part is the node carrying the declaration',
        });
      }
    }
    if (hasAxis) {
      if (!checkVec3(raw.axis)) {
        issues.push({ path: `${p}/axis`, expected: 'an array of 3 finite numbers (world direction)', got: got(raw.axis) });
      } else if (Math.hypot(...(raw.axis as number[])) < 1e-9) {
        issues.push({ path: `${p}/axis`, expected: 'a non-zero direction', got: got(raw.axis) });
      }
    }
    if (raw.point !== undefined && !checkVec3(raw.point)) {
      issues.push({ path: `${p}/point`, expected: 'an array of 3 finite numbers (world point)', got: got(raw.point) });
    }
    if (typeof raw.travelMm !== 'number' || !Number.isFinite(raw.travelMm) || raw.travelMm <= 0) {
      issues.push({ path: `${p}/travelMm`, expected: 'a finite number > 0 (mm)', got: got(raw.travelMm) });
    }
    if (raw.from !== undefined && raw.from !== '+' && raw.from !== '-') {
      issues.push({ path: `${p}/from`, expected: '"+", "-" or absent', got: got(raw.from) });
    }
    if (raw.by !== undefined && raw.by !== 'user' && raw.by !== 'agent' && raw.by !== 'assumed') {
      issues.push({ path: `${p}/by`, expected: '"user", "agent", "assumed" or absent', got: got(raw.by) });
    }
    // A twist about a world axis needs a point (a part-local datum supplies one).
    if (raw.twistDeg !== undefined && hasAxis && !hasAlong && raw.point === undefined) {
      issues.push({
        path: `${p}/point`,
        expected: 'a world point on the axis when twistDeg is used with axis',
        got: 'undefined',
        hint: 'add point, or use along so the datum supplies the axis point',
      });
    }
    if (raw.note !== undefined && typeof raw.note !== 'string') {
      issues.push({ path: `${p}/note`, expected: 'a string', got: got(raw.note) });
    } else if (hasAxis && !hasAlong && (typeof raw.note !== 'string' || !raw.note.trim())) {
      issues.push({
        path: `${p}/note`,
        expected: 'a note explaining why this version has no axis/cylinder datum (a world axis is an exception to part-local)',
        got: got(raw.note),
      });
    }
    if (raw.twistDeg !== undefined) {
      if (typeof raw.twistDeg !== 'number' || !Number.isFinite(raw.twistDeg)) {
        issues.push({ path: `${p}/twistDeg`, expected: 'a finite number (degrees)', got: got(raw.twistDeg) });
      } else if (raw.twistDeg === 0) {
        issues.push({ path: `${p}/twistDeg`, expected: 'a non-zero rotation (omit the field for a straight path)', got: '0' });
      }
    }
    if (raw.unseatMm !== undefined) {
      if (typeof raw.unseatMm !== 'number' || !Number.isFinite(raw.unseatMm)) {
        issues.push({ path: `${p}/unseatMm`, expected: 'a finite number (mm)', got: got(raw.unseatMm) });
      } else if (raw.unseatMm === 0) {
        issues.push({ path: `${p}/unseatMm`, expected: 'a non-zero pre-travel (omit the field for none)', got: '0' });
      }
    }
    if (raw.retract !== undefined) {
      const rt = raw.retract;
      const rp = `${p}/retract`;
      if (!isObj(rt)) {
        issues.push({ path: rp, expected: 'a retract object {along|axis, distanceMm}', got: got(rt) });
      } else {
        if ((rt.along === undefined) === (rt.axis === undefined)) {
          issues.push({ path: rp, expected: 'exactly one of along / axis', got: 'neither or both' });
        }
        if (rt.along !== undefined && (typeof rt.along !== 'string' || !rt.along.trim())) {
          issues.push({ path: `${rp}/along`, expected: 'a datum name on this part', got: got(rt.along) });
        }
        if (rt.axis !== undefined) {
          if (!checkVec3(rt.axis)) {
            issues.push({ path: `${rp}/axis`, expected: 'an array of 3 finite numbers', got: got(rt.axis) });
          } else {
            const ax = rt.axis as number[];
            if (Math.hypot(ax[0]!, ax[1]!, ax[2]!) === 0) {
              issues.push({ path: `${rp}/axis`, expected: 'a non-zero direction', got: got(rt.axis) });
            }
          }
        }
        if (typeof rt.distanceMm !== 'number' || !Number.isFinite(rt.distanceMm) || rt.distanceMm <= 0) {
          issues.push({ path: `${rp}/distanceMm`, expected: 'a finite number > 0 (mm)', got: got(rt.distanceMm) });
        }
        if (rt.axis !== undefined && (typeof rt.note !== 'string' || !rt.note.trim())) {
          issues.push({ path: `${rp}/note`, expected: 'a note saying why this axis has no datum', got: got(rt.note) });
        }
        if (rt.note !== undefined && typeof rt.note !== 'string') {
          issues.push({ path: `${rp}/note`, expected: 'a string', got: got(rt.note) });
        }
        if (raw.unseatMm !== undefined) {
          issues.push({ path: rp, expected: 'retract and unseatMm are mutually exclusive (both are pre-travel)', got: 'both' });
        }
      }
    }
    if (raw.snapFit !== undefined) {
      const sf = raw.snapFit;
      const sp = `${p}/snapFit`;
      if (!isObj(sf)) {
        issues.push({ path: sp, expected: 'a snapFit object {maxVolumeMm3}', got: got(sf) });
      } else {
        const v = sf.maxVolumeMm3;
        if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
          issues.push({ path: `${sp}/maxVolumeMm3`, expected: 'a finite number > 0', got: got(v) });
        }
        if (sf.by !== 'user' && sf.by !== 'assumed') {
          issues.push({
            path: `${sp}/by`,
            expected: '"user" or "assumed" (required: a snap cap is a process decision, not an engine default)',
            got: got(sf.by),
          });
        }
        if (sf.note !== undefined && typeof sf.note !== 'string') {
          issues.push({ path: `${sp}/note`, expected: 'a string', got: got(sf.note) });
        }
      }
    }
    if (raw.openedBy !== undefined) {
      const list = raw.openedBy;
      const op = `${p}/openedBy`;
      if (!Array.isArray(list)) {
        issues.push({ path: op, expected: 'an array of {joint, part, angleDeg}', got: got(list) });
      } else {
        list.forEach((entry: unknown, k: number) => {
          const ep = `${op}[${k}]`;
          if (!isObj(entry)) {
            issues.push({ path: ep, expected: 'a pose object {joint, part, angleDeg}', got: got(entry) });
            return;
          }
          if (typeof entry.joint !== 'string' || !entry.joint.trim()) {
            issues.push({ path: `${ep}/joint`, expected: 'an interface id in this manifest', got: got(entry.joint) });
          }
          if (typeof entry.part !== 'string' || !entry.part.trim()) {
            issues.push({ path: `${ep}/part`, expected: 'the endpoint part that moves', got: got(entry.part) });
          }
          if (typeof entry.angleDeg !== 'number' || !Number.isFinite(entry.angleDeg)) {
            issues.push({ path: `${ep}/angleDeg`, expected: 'a finite number (degrees)', got: got(entry.angleDeg) });
          }
          if (entry.note !== undefined && typeof entry.note !== 'string') {
            issues.push({ path: `${ep}/note`, expected: 'a string', got: got(entry.note) });
          }
        });
      }
    }
    if (raw.pressFit !== undefined) {
      const pf = raw.pressFit;
      const pp = `${p}/pressFit`;
      if (!isObj(pf)) {
        issues.push({ path: pp, expected: 'a pressFit object {kind, bandMm, maxVolumeMm3}', got: got(pf) });
      } else {
        if (pf.kind !== 'press' && pf.kind !== 'thermal') {
          issues.push({ path: `${pp}/kind`, expected: '"press" or "thermal"', got: got(pf.kind) });
        }
        for (const key of ['bandMm', 'maxVolumeMm3'] as const) {
          const v = pf[key];
          if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
            issues.push({ path: `${pp}/${key}`, expected: 'a finite number > 0', got: got(v) });
          }
        }
        if (pf.by !== undefined && pf.by !== 'user' && pf.by !== 'assumed') {
          issues.push({ path: `${pp}/by`, expected: '"user", "assumed" or absent', got: got(pf.by) });
        }
        if (pf.note !== undefined && typeof pf.note !== 'string') {
          issues.push({ path: `${pp}/note`, expected: 'a string', got: got(pf.note) });
        }
      }
    }
  });
}

function checkInsertionWaiver(value: unknown, ptr: string, issues: ManifestIssue[]): void {
  const kinds = ['no-geometry', 'printed-in-place', 'subassembly', 'no-solid'] as const;
  if (!isObj(value)) {
    issues.push({ path: ptr, expected: 'an object {kind, by:"user", reason}', got: got(value) });
    return;
  }
  if (!kinds.includes(value.kind as typeof kinds[number])) {
    issues.push({ path: `${ptr}/kind`, expected: kinds.map((k) => `"${k}"`).join(' | '), got: got(value.kind) });
  }
  if (value.by !== 'user') {
    issues.push({
      path: `${ptr}/by`,
      expected: '"user" (an exemption is a human decision, not an agent default)',
      got: got(value.by),
    });
  }
  if (typeof value.reason !== 'string' || !value.reason.trim()) {
    issues.push({ path: `${ptr}/reason`, expected: 'a non-empty reason', got: got(value.reason) });
  }
  if (value.note !== undefined && typeof value.note !== 'string') {
    issues.push({ path: `${ptr}/note`, expected: 'a string', got: got(value.note) });
  }
}

function checkNode(node: unknown, ptr: string, isRoot: boolean, ids: Set<string>, issues: ManifestIssue[]): void {
  if (!isObj(node)) {
    issues.push({ path: ptr, expected: 'an assembly node object', got: got(node) });
    return;
  }
  if (typeof node.id !== 'string' || !node.id) {
    issues.push({ path: `${ptr}/id`, expected: 'a stable non-empty node id, e.g. "base"', got: got(node.id) });
  } else if (ids.has(node.id)) {
    issues.push({ path: `${ptr}/id`, expected: 'a node id unique across the whole tree', got: got(node.id) });
  } else ids.add(node.id);

  if (node.kind === undefined) {
    const hint = node.type !== undefined
      ? 'the discriminator is `kind`, not `type`: {"kind": "assembly" | "part"}'
      : 'every node needs kind: "assembly" (has children) or "part" (has version)';
    issues.push({
      path: `${ptr}/kind`,
      expected: isRoot ? '"assembly" (the root)' : '"assembly" | "part"',
      got: 'undefined (missing)',
      hint,
    });
  } else if (isRoot && node.kind !== 'assembly') {
    issues.push({
      path: `${ptr}/kind`,
      expected: '"assembly" (the root is the assembly, not a part)',
      got: got(node.kind),
      hint: 'put the parts under root.children and the contracts under root.interfaces',
    });
  } else if (!NODE_KINDS.includes(node.kind as string)) {
    issues.push({ path: `${ptr}/kind`, expected: '"assembly" | "part"', got: got(node.kind) });
  }

  if (!isRoot && node.kind === 'part') {
    if (node.version !== undefined && typeof node.version !== 'string') {
      issues.push({ path: `${ptr}/version`, expected: 'a version id like "v001"', got: got(node.version) });
    } else if (node.version === undefined && node.source !== 'stock') {
      issues.push({
        path: `${ptr}/version`,
        expected: 'a version id like "v001" (or source:"stock" for a purchased part with no geometry)',
        got: 'undefined (missing)',
      });
    }
  }

  if (node.children !== undefined && !Array.isArray(node.children)) {
    issues.push({ path: `${ptr}/children`, expected: 'an array of child nodes', got: got(node.children) });
    return;
  }
  if (node.kind === 'assembly' && !Array.isArray(node.children)) {
    issues.push({ path: `${ptr}/children`, expected: 'an array of child nodes (may be empty)', got: 'undefined (missing)' });
  }

  checkTransform(node.transform, `${ptr}/transform`, issues);
  if (node.features !== undefined) {
    if (node.kind !== 'part') {
      issues.push({ path: `${ptr}/features`, expected: 'a part node (features describe a part version)', got: `kind "${got(node.kind)}"` });
    } else {
      checkFeatures(node.features, `${ptr}/features`, issues);
    }
  }

  if (node.assemblySequence !== undefined) {
    if (node.kind !== 'assembly') {
      issues.push({
        path: `${ptr}/assemblySequence`,
        expected: 'an assembly node (the explicit installation order belongs to a level)',
        got: `kind "${got(node.kind)}"`,
      });
    } else if (!Array.isArray(node.assemblySequence)) {
      issues.push({ path: `${ptr}/assemblySequence`, expected: 'an array of direct-child ids in installation order', got: got(node.assemblySequence) });
    } else {
      const direct = new Set<string>((Array.isArray(node.children) ? node.children : [])
        .map((c: any) => c?.id).filter((id: unknown): id is string => typeof id === 'string'));
      const seen = new Set<string>();
      node.assemblySequence.forEach((id: unknown, i: number) => {
        if (typeof id !== 'string' || !id.trim()) {
          issues.push({ path: `${ptr}/assemblySequence/${i}`, expected: 'a direct-child node id', got: got(id) });
        } else if (seen.has(id)) {
          issues.push({ path: `${ptr}/assemblySequence/${i}`, expected: 'each installation step listed once', got: `duplicate "${id}"` });
        } else {
          seen.add(id);
          if (!direct.has(id)) {
            issues.push({
              path: `${ptr}/assemblySequence/${i}`,
              expected: `a direct child of "${node.id}"`, got: `"${id}"`,
              hint: 'the installation order is per level: a subassembly unit is one step here, and its own children are ordered on that unit',
            });
          }
        }
      });
    }
  }

  if (node.insertions !== undefined) {
    if (isRoot) {
      issues.push({
        path: `${ptr}/insertions`,
        expected: 'a part or a direct-child assembly node (the root is the world frame, it is not inserted)',
        got: 'root insertions',
      });
    } else if (node.kind !== 'part' && node.kind !== 'assembly') {
      issues.push({
        path: `${ptr}/insertions`,
        expected: 'a part node, or a direct-child assembly node used as a subassembly unit',
        got: `kind "${got(node.kind)}"`,
      });
    } else {
      // An attached member may carry an EMPTY insertions array (a contract
      // writer that always emits the key). It means "no path", which is exactly
      // what membership requires; only a non-empty path is a conflict.
      if (!(node.attachedTo !== undefined && Array.isArray(node.insertions) && node.insertions.length === 0)) {
        checkInsertions(node.insertions, `${ptr}/insertions`, issues, node.kind === 'part');
      }
    }
  }

  if (node.insertionWaived !== undefined) {
    if (node.kind !== 'part') {
      issues.push({
        path: `${ptr}/insertionWaived`,
        expected: 'a part node (only a part can be exempt from an assembly step)',
        got: `kind "${got(node.kind)}"`,
      });
    } else {
      checkInsertionWaiver(node.insertionWaived, `${ptr}/insertionWaived`, issues);
    }
  }
  if (node.insertions !== undefined && node.insertionWaived !== undefined) {
    issues.push({
      path: `${ptr}/insertionWaived`,
      expected: 'either insertions or insertionWaived, not both',
      got: 'both',
      hint: 'a part that travels has a path; a part that is not an assembly step has a waiver',
    });
  }
  if (node.attachedTo !== undefined) {
    if (node.kind !== 'part') {
      issues.push({
        path: `${ptr}/attachedTo`,
        expected: 'a part node (a group member is a part assembled onto another part)',
        got: `kind "${got(node.kind)}"`,
      });
    } else if (typeof node.attachedTo !== 'string' || !node.attachedTo.trim()) {
      issues.push({ path: `${ptr}/attachedTo`, expected: 'the id of another part in this manifest', got: got(node.attachedTo) });
    } else if (node.attachedTo === node.id) {
      issues.push({ path: `${ptr}/attachedTo`, expected: 'another part (not itself)', got: got(node.attachedTo) });
    }
    if ((Array.isArray(node.insertions) && node.insertions.length > 0) || node.insertionWaived !== undefined) {
      issues.push({
        path: `${ptr}/attachedTo`,
        expected: 'a group member has no top-level path (it moves with its host)',
        got: 'attachedTo together with a path/waiver',
        hint: 'put the path on the root host; remove insertions/insertionWaived from this member (an empty insertions array is fine)',
      });
    }
  }

  if (node.datums !== undefined) {
    if (!Array.isArray(node.datums)) {
      issues.push({ path: `${ptr}/datums`, expected: 'an array of {name, kind} declarations', got: got(node.datums) });
    } else {
      node.datums.forEach((d: unknown, i: number) => {
        if (!isObj(d) || typeof d.name !== 'string' || !DATUM_KINDS.includes(d.kind as string)) {
          issues.push({ path: `${ptr}/datums/${i}`, expected: `{name: string, kind: ${DATUM_KINDS.join(' | ')}}`, got: got(d) });
        }
      });
    }
  }

  if (node.brief !== undefined) {
    if (!isObj(node.brief)) {
      issues.push({ path: `${ptr}/brief`, expected: 'a kickoff brief object', got: got(node.brief) });
    } else if (node.brief.limits !== undefined) {
      // Only `limits` is checked here (read AND write): it is new data, so a
      // read-path rejection cannot strand a historical file. The three agreed
      // items are enforced on the WRITE path instead (assertBriefComplete) —
      // a stricter load would make old partial briefs unreadable.
      for (const p of briefLimitProblems(node.brief.limits)) {
        issues.push({
          path: `${ptr}/brief/limits${p.field ? `/${p.field}` : ''}`,
          expected: p.rule,
          got: p.got,
        });
      }
    }
  }

  const childIds = new Map<string, Set<string>>();
  if (Array.isArray(node.children)) {
    const direct = new Set<string>();
    for (const child of node.children) {
      if (isObj(child) && typeof child.id === 'string' && child.id) direct.add(child.id);
    }
    childIds.set(ptr, direct);
  }
  checkInterfaces(node, childIds, ptr, issues);

  if (Array.isArray(node.children)) {
    node.children.forEach((child: unknown, i: number) => checkNode(child, `${ptr}/children/${i}`, false, ids, issues));
  }
}

/**
 * Structural checks only — no geometry. Returns path-addressed issues;
 * an empty list means the manifest is well-formed.
 */
/** A part in a printInPlace pair is not an assembly step: it cannot also declare a path. */
function checkPrintedPartsHaveNoInsertion(printInPlace: unknown, root: Json, issues: ManifestIssue[]): void {
  if (!Array.isArray(printInPlace)) return;
  const withPath = new Map<string, Json>();
  const walk = (n: Json) => {
    if (!isObj(n)) return;
    if (n.kind === 'part' && typeof n.id === 'string' && n.insertions !== undefined) withPath.set(n.id, n);
    for (const c of Array.isArray(n.children) ? n.children : []) walk(c);
  };
  walk(root);
  printInPlace.forEach((pair, i) => {
    if (!isObj(pair)) return;
    for (const key of ['a', 'b'] as const) {
      const id = pair[key];
      if (typeof id === 'string' && withPath.has(id)) {
        issues.push({
          path: `/printInPlace/${i}/${key}`,
          expected: `a part that is not an assembly step (remove insertions from "${id}")`,
          got: 'the part also declares insertions',
          hint: 'printed-in-place parts are covered automatically; a path would contradict the declaration',
        });
      }
    }
  });
}

/** Part id → node/pointer, for graph-like checks (attachedTo). */
function collectPartNodes(root: Json): Map<string, { node: Json; ptr: string }> {
  const out = new Map<string, { node: Json; ptr: string }>();
  const walk = (n: Json, ptr: string) => {
    if (!isObj(n)) return;
    if (n.kind === 'part' && typeof n.id === 'string') out.set(n.id, { node: n, ptr });
    const children = Array.isArray(n.children) ? n.children : [];
    children.forEach((c, i) => walk(c as Json, `${ptr}/children/${i}`));
  };
  walk(root, '/root');
  return out;
}

/**
 * `attachedTo` is a directed graph over part ids. It must point at a real part,
 * not itself, and have no cycle (the root host is the part that travels).
 * A printInPlace pair is already one printed piece; attaching it would
 * double-count it in a group.
 */
function checkAttachedTo(root: Json, printInPlace: unknown, issues: ManifestIssue[]): void {
  const parts = collectPartNodes(root);
  const printed = new Set<string>();
  if (Array.isArray(printInPlace)) {
    for (const pair of printInPlace) {
      if (!isObj(pair)) continue;
      for (const key of ['a', 'b'] as const) if (typeof pair[key] === 'string') printed.add(pair[key] as string);
    }
  }
  for (const [id, { node, ptr }] of parts) {
    const target = node.attachedTo;
    if (target === undefined) continue;
    if (typeof target !== 'string' || !target.trim()) continue; // checkNode already named it
    if (!parts.has(target)) {
      issues.push({
        path: `${ptr}/attachedTo`,
        expected: 'the id of another part in this manifest',
        got: target,
        hint: 'a group member attaches to a PART; an assembly node cannot be a host',
      });
      continue;
    }
    const depthOf = (p: string) => (p.match(/\/children\//g) ?? []).length;
    const targetPtr = parts.get(target)!.ptr;
    if (depthOf(ptr) > 1 || depthOf(targetPtr) > 1) {
      issues.push({
        path: `${ptr}/attachedTo`,
        expected: 'a root-level part group (v1 does not compose nested-assembly transforms)',
        got: `member depth ${depthOf(ptr)}, host depth ${depthOf(targetPtr)}`,
        hint: 'flatten the group to the root for now; nested assemblies need assemblyStage',
      });
    }
    if (printed.has(id) || printed.has(target)) {
      issues.push({
        path: `${ptr}/attachedTo`,
        expected: 'a part that is not in printInPlace (a printed pair is already one piece)',
        got: `${id} -> ${target}`,
        hint: 'remove the printInPlace pair or the attachedTo; do not model the same pair twice',
      });
    }
    const seen = new Set<string>([id]);
    let cur: string | undefined = target;
    while (cur !== undefined) {
      if (seen.has(cur)) {
        issues.push({
          path: `${ptr}/attachedTo`,
          expected: 'an acyclic group (the root host is the part that travels)',
          got: `cycle through "${cur}"`,
          hint: 'pick one host and attach the other parts to it; do not make a ring',
        });
        break;
      }
      seen.add(cur);
      cur = parts.get(cur)?.node.attachedTo as string | undefined;
    }
  }
}

/**
 * Subassembly units (v1): a DIRECT child assembly of the root may declare an
 * `insertions` path (axis only) and is swept as one union of its descendants.
 * A nested assembly is a container, not a second unit; its parts are covered by
 * the root unit and may not declare their own top-level paths. This keeps the
 * check's "one moving unit at the root" model while still allowing arbitrary
 * nesting inside the unit's mesh.
 */
function checkAssemblyUnits(root: Json, issues: ManifestIssue[]): void {
  const walk = (node: Json, ptr: string): void => {
    if (!isObj(node)) return;
    if (node.kind === 'assembly' && node.transform && isObj(node.transform) && node.transform.pose !== undefined) {
      issues.push({
        path: `${ptr}/transform/pose`,
        expected: 'a part pose (an assembly node has no version datum to pose about)',
        got: 'pose on an assembly node',
      });
    }
    for (const [i, child] of (Array.isArray(node.children) ? node.children : []).entries()) {
      walk(child as Json, `${ptr}/children/${i}`);
    }
  };
  walk(root, '/root');
}

export function validateManifest(m: unknown): ManifestIssue[] {
  const issues: ManifestIssue[] = [];
  if (!isObj(m)) {
    issues.push({ path: '/', expected: 'a manifest object', got: got(m) });
    return issues;
  }
  if (m.schemaVersion !== 1) {
    issues.push({ path: '/schemaVersion', expected: '1', got: got(m.schemaVersion) });
  }
  if (m.root === undefined) {
    issues.push({
      path: '/root',
      expected: 'the root node: {id, kind: "assembly", children: [...]}',
      got: 'undefined (missing)',
    });
    return issues;
  }
  if (!isObj(m.root)) {
    issues.push({ path: '/root', expected: 'an assembly node object', got: got(m.root) });
    return issues;
  }
  checkNode(m.root, '/root', true, new Set(), issues);
  checkOperatorAccess(m.operatorAccess, '/operatorAccess', m.root as unknown as ManifestNode, issues);
  checkPrintInPlace(m.printInPlace, '/printInPlace', collectPartIds(m.root), issues);
  checkPrintedPartsHaveNoInsertion(m.printInPlace, m.root, issues);
  checkAttachedTo(m.root, m.printInPlace, issues);
  checkAssemblyUnits(m.root, issues);
  return issues;
}

/** Part ids anywhere in the tree (print-in-place pairs name parts, not nodes). */
function collectPartIds(node: Json): Set<string> {
  const out = new Set<string>();
  const walk = (n: Json) => {
    if (!isObj(n)) return;
    if (n.kind === 'part' && typeof n.id === 'string') out.add(n.id);
    for (const child of Array.isArray(n.children) ? n.children : []) walk(child);
  };
  walk(node);
  return out;
}

function checkPrintInPlace(value: unknown, ptr: string, partIds: Set<string>, issues: ManifestIssue[]): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    issues.push({ path: ptr, expected: 'an array of {a, b, gapMinMm}', got: got(value) });
    return;
  }
  const seen = new Set<string>();
  value.forEach((entry: unknown, i: number) => {
    const ep = `${ptr}/${i}`;
    if (!isObj(entry)) {
      issues.push({ path: ep, expected: 'a pair {a, b, gapMinMm}', got: got(entry) });
      return;
    }
    for (const key of ['a', 'b'] as const) {
      const id = entry[key];
      if (typeof id !== 'string' || !id) {
        issues.push({ path: `${ep}/${key}`, expected: 'a part id in this manifest', got: got(id) });
      } else if (!partIds.has(id)) {
        issues.push({ path: `${ep}/${key}`, expected: 'a part id in this manifest', got: id });
      }
    }
    if (typeof entry.a === 'string' && typeof entry.b === 'string') {
      if (entry.a === entry.b) {
        issues.push({ path: ep, expected: 'two DIFFERENT parts', got: `${entry.a} = ${entry.b}` });
      } else {
        const key = [entry.a, entry.b].sort().join('|');
        if (seen.has(key)) issues.push({ path: ep, expected: 'one declaration per pair', got: key });
        else seen.add(key);
      }
    }
    const gap = entry.gapMinMm;
    if (typeof gap !== 'number' || !Number.isFinite(gap) || gap <= 0) {
      issues.push({ path: `${ep}/gapMinMm`, expected: 'a finite number > 0', got: got(gap) });
    }
    if (entry.note !== undefined && typeof entry.note !== 'string') {
      issues.push({ path: `${ep}/note`, expected: 'a string', got: got(entry.note) });
    }
  });
}

/**
 * Shape and reference validation for `operatorAccess[]`. Datum existence is a
 * store question (a version's datums.json), answered by the writer and by
 * `check_assembly`; here we require the declaration to be complete enough to
 * judge, so no hand size / direction / sweep can be silently defaulted.
 */
function checkOperatorAccess(value: unknown, ptr: string, root: ManifestNode, issues: ManifestIssue[]): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    issues.push({ path: ptr, expected: 'an array of declared manual controls', got: got(value) });
    return;
  }
  const ids = new Set<string>();
  const vec3 = (v: unknown, key: string, nonZero = false): void => {
    if (!checkVec3(v)) {
      issues.push({ path: key, expected: 'an array of 3 finite numbers', got: got(v) });
    } else if (nonZero && Math.hypot(...(v as number[])) < 1e-9) {
      issues.push({ path: key, expected: 'a non-zero direction', got: got(v) });
    }
  };
  const positive = (v: unknown, key: string): void => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      issues.push({ path: key, expected: 'a finite number > 0', got: got(v) });
    }
  };
  value.forEach((raw, i) => {
    const p = `${ptr}/${i}`;
    if (!isObj(raw)) {
      issues.push({ path: p, expected: 'a control object {id, part, grip, hand, forearm, sweep}', got: got(raw) });
      return;
    }
    if (typeof raw.id !== 'string' || !raw.id.trim()) {
      issues.push({ path: `${p}/id`, expected: 'a unique non-empty string', got: got(raw.id) });
    } else if (ids.has(raw.id)) {
      issues.push({ path: `${p}/id`, expected: 'a unique id across operatorAccess', got: got(raw.id) });
    } else ids.add(raw.id);
    if (typeof raw.part !== 'string' || !raw.part.trim()) {
      issues.push({ path: `${p}/part`, expected: 'the id of a part node in this manifest', got: got(raw.part) });
    } else {
      const node = findNode(root, raw.part);
      if (!node) {
        issues.push({ path: `${p}/part`, expected: 'a part node id in this manifest', got: got(raw.part) });
      } else if (node.kind !== 'part') {
        issues.push({
          path: `${p}/part`,
          expected: 'a part node (v1 sweeps one part; an assembly control is not implemented)',
          got: got(raw.part),
        });
      }
    }
    const grip = raw.grip;
    if (!isObj(grip)) {
      issues.push({ path: `${p}/grip`, expected: 'an object {datum, radiusMm, lengthMm}', got: got(grip) });
    } else {
      if (typeof grip.datum !== 'string' || !grip.datum.trim()) {
        issues.push({ path: `${p}/grip/datum`, expected: 'a datum name in the part version', got: got(grip.datum) });
      }
      if (grip.axis !== undefined) vec3(grip.axis, `${p}/grip/axis`, true);
      positive(grip.radiusMm, `${p}/grip/radiusMm`);
      positive(grip.lengthMm, `${p}/grip/lengthMm`);
      if (grip.offsetMm !== undefined && (typeof grip.offsetMm !== 'number' || !Number.isFinite(grip.offsetMm))) {
        issues.push({ path: `${p}/grip/offsetMm`, expected: 'a finite number (mm)', got: got(grip.offsetMm) });
      }
    }
    const hand = raw.hand;
    if (!isObj(hand)) {
      issues.push({ path: `${p}/hand`, expected: 'an object {radialClearanceMm, lengthMm}', got: got(hand) });
    } else {
      positive(hand.radialClearanceMm, `${p}/hand/radialClearanceMm`);
      positive(hand.lengthMm, `${p}/hand/lengthMm`);
    }
    const forearm = raw.forearm;
    if (!isObj(forearm)) {
      issues.push({ path: `${p}/forearm`, expected: 'an object {direction, radiusMm}', got: got(forearm) });
    } else {
      vec3(forearm.direction, `${p}/forearm/direction`, true);
      positive(forearm.radiusMm, `${p}/forearm/radiusMm`);
    }
    const sweep = raw.sweep;
    if (!isObj(sweep)) {
      issues.push({ path: `${p}/sweep`, expected: 'an object {type, anchorMm, axis, from, to}', got: got(sweep) });
    } else {
      if (sweep.type !== 'revolute' && sweep.type !== 'prismatic') {
        issues.push({ path: `${p}/sweep/type`, expected: '"revolute" or "prismatic"', got: got(sweep.type) });
      }
      vec3(sweep.anchorMm, `${p}/sweep/anchorMm`);
      vec3(sweep.axis, `${p}/sweep/axis`, true);
      if (typeof sweep.from !== 'number' || !Number.isFinite(sweep.from)) {
        issues.push({ path: `${p}/sweep/from`, expected: 'a finite number (degrees or mm)', got: got(sweep.from) });
      }
      if (typeof sweep.to !== 'number' || !Number.isFinite(sweep.to)) {
        issues.push({ path: `${p}/sweep/to`, expected: 'a finite number (degrees or mm)', got: got(sweep.to) });
      }
      if (typeof sweep.from === 'number' && typeof sweep.to === 'number' && sweep.from === sweep.to) {
        issues.push({ path: `${p}/sweep`, expected: 'from and to must differ (no sweep = nothing tested)', got: `${sweep.from} = ${sweep.to}` });
      }
    }
    if (raw.samples !== undefined) {
      if (typeof raw.samples !== 'number' || !Number.isInteger(raw.samples) || raw.samples < 24 || raw.samples > 240) {
        issues.push({ path: `${p}/samples`, expected: 'an integer 24..240 (sampled poses over the sweep)', got: got(raw.samples) });
      }
    }
    if (raw.note !== undefined && typeof raw.note !== 'string') {
      issues.push({ path: `${p}/note`, expected: 'a string', got: got(raw.note) });
    }
  });
}

// ---------- traversal ----------

/** All interfaces in the tree, each tagged with its owner path. */
export function allInterfaces(node: ManifestNode): OwnedInterface[] {
  const out: OwnedInterface[] = [];
  const walk = (n: ManifestNode, path: string[]) => {
    for (const iface of n.interfaces ?? []) out.push({ ownerPath: path, iface });
    for (const child of n.children ?? []) walk(child, [...path, child.id]);
  };
  walk(node, [node.id]);
  return out;
}

export interface FlatPart {
  id: string;
  node: ManifestNode;
  /** Node ids from root to this part (inclusive). */
  path: string[];
  transform: PartTransform | undefined;
}

/**
 * All part leaves in the tree. v1 composes only translate along the path
 * (hierarchy transforms land with v2); rotate is taken from the leaf.
 */
export function flattenParts(root: ManifestNode): FlatPart[] {
  const parts: FlatPart[] = [];
  const sum = (a: [number, number, number] | undefined, b: [number, number, number] | undefined) =>
    b === undefined ? a : a === undefined ? b : [a[0] + b[0], a[1] + b[1], a[2] + b[2]] as [number, number, number];
  const walk = (n: ManifestNode, path: string[], acc: PartTransform | undefined) => {
    if (n.kind === 'part') {
      parts.push({
        id: n.id, node: n, path,
        // pose is leaf-only, like rotate: an assembly pose is a property of the
        // part's own feature axis, not something a parent accumulates.
        transform: acc?.translate === undefined && n.transform?.rotate === undefined && n.transform?.pose === undefined
          ? n.transform
          : {
              translate: sum(acc?.translate, n.transform?.translate),
              rotate: n.transform?.rotate ?? acc?.rotate,
              pose: n.transform?.pose,
            },
      });
      return;
    }
    for (const child of n.children ?? []) walk(child, [...path, child.id], acc);
  };
  walk(root, [root.id], undefined);
  return parts;
}

/** Find a node by id anywhere in the tree. */
export function findNode(root: ManifestNode, id: string): ManifestNode | undefined {
  if (root.id === id) return root;
  for (const child of root.children ?? []) {
    const hit = findNode(child, id);
    if (hit) return hit;
  }
  return undefined;
}
