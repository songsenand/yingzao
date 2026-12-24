// Evidence Core v1 (E0): the shape every delivery gate will share.
//
// A gate does not ask "is there a run of kind X for the version set?" any more.
// It derives OBLIGATIONS from the project declarations, indexes the immutable
// runs as WITNESSES, and asks one resolver what each obligation's current state
// is. The old version-set predicates stay in the gates until each is migrated;
// this module is the one place new coverage rules are added.
//
// Everything here is a DERIVED read model. No evidence state is hand-written:
// obligations come from the manifest / claims, witnesses are runs, and a
// resolution is recomputed. A future slice persists only the witness's own
// dependency fingerprint at commit time; it never persists "covered".

import type { AssemblyManifest } from '../manifest.ts';
import type { RunEntry } from '../runs.ts';
import type { VerifyClaim } from '../verify/types.ts';
import type { EvidenceWaiver } from './waivers.ts';

export type EvidenceStatus =
  | 'covered'       // a fresh, qualifying witness exists
  | 'inconclusive'  // a fresh witness exists but its verdict is a warning/check
  | 'failed'        // a fresh witness exists and contradicts the obligation
  | 'stale'         // witnesses exist, but their inputs are no longer current
  | 'missing'       // no witness for this obligation
  | 'handoff'       // declared as not geometrically verifiable; a human/other tool owns it
  | 'waived';       // an explicit, attributed waiver accepts the gap

/**
 * How a witness's sourceVersionIds must cover the obligation's versions.
 *  - all:   every required version is cited; extra current/stock versions are allowed
 *  - exact: the cited set must equal the required set (an explicit claim scope)
 *  - any:   at least one required version is cited (a mechanism claim's exercised subset)
 *  - partial: at least one but not every required version is cited (a functional
 *             simulation; it proves the exercised subassembly, not the whole machine)
 */
export type EvidenceVersionMode = 'all' | 'exact' | 'any' | 'partial';

export interface EvidenceObligation {
  id: string;
  kind: 'claim' | 'interface';
  source: 'claims' | 'manifest';
  target: string;
  required: boolean;
  /** Run kinds that can witness this obligation. */
  checkKinds: string[];
  /** Versions this obligation is about. Empty means it is not version-scoped. */
  versionIds: string[];
  versionMode: EvidenceVersionMode;
  /** Present for claim obligations. */
  claimKind?: string;
  /** 1-based index in claims.json (the same C:N the plan prints). */
  claimIndex?: number;
  /** Present for interface obligations. */
  interfaceId?: string;
  interfaceCheck?: string;
  /** A motion-clearance obligation also cites a specific motion run. */
  motionRunId?: string;
  /** Require a PASS witness (the delivery audit's motion claim does not accept a check). */
  requiresPass?: boolean;
  /** A claim may name its witness run explicitly. */
  citedRunId?: string;
  /** Declared as not verifiable by this harness; a human/other tool owns it. */
  handoff?: { reason: string };
  /** Set when agreement.scope narrowed this obligation out of the required set. */
  scopeNote?: string;
}

/** The agreement's declared evidence scope, carried into the read model without
 *  yet deriving obligations from its labels (the domain-vs-part semantics is a
 *  separate decision). */
export interface EvidenceAgreementScope {
  inEvidence: string[];
  notPromised: string[];
  profiles: { process: string; profile: string; source: string; note?: string }[];
}

export interface EvidenceContext {
  projectRoot: string;
  /** Fabricated versions currently in the assembly (what claims usually assert). */
  fabricatedVersionIds: string[];
  /** Every version cited by the assembly, including stock/purchased geometry. */
  assemblyVersionIds: string[];
  /** Assembly versions declared stock/purchased/reference (not fabricated). */
  stockVersionIds?: string[];
  /** Part nodes with no version — BOM-only, no geometry to check. */
  bomOnlyPartIds?: string[];
  /** Versions per part id (for agreement.scope part labels). */
  partVersionIds?: Record<string, string[]>;
  /** Declared process id per version (assembly default inherited). */
  processByVersion?: Record<string, string>;
  /** Versions a part has since replaced (and versions of retired parts). */
  supersededVersionIds: string[];
  /** ISO timestamps of every version in the store. */
  versionTimes: Record<string, string>;
  manifestHash?: string;
  contractHash?: string;
  claimsHash?: string;
  /** Current checker implementation fingerprints, keyed by run kind. */
  checkers?: Record<string, { version?: string; hash?: string }>;
  /** Read-only agreement scope declaration, when agreement.json is valid. */
  agreementScope?: EvidenceAgreementScope;
  agreementRevision?: number;
  agreementHash?: string;
}

/** The dependency inputs a witness says its result rests on. Normalized so a
 *  run written before `witness` existed and a new run expose the same shape. */
export interface EvidenceDependency {
  versions: string[];
  profiles?: { id: string; hash?: string; source?: string }[];
  checker: { kind: string; version?: string; hash?: string };
  manifest?: { revision?: string; hash?: string; contractHash?: string; contractRevision?: number };
  agreement?: { revision?: number };
  requestHash?: string;
  options?: Record<string, unknown>;
}

export interface EvidenceWitness {
  runId: string;
  kind: string;
  status: string;
  judgement?: string;
  timestamp: string;
  versionIds: string[];
  subject?: string;
  summary?: string;
  retired: boolean;
  /** Dependency premise, normalized from a persisted run witness or from the
   *  legacy fields (sourceVersionIds + run kind). */
  dependsOn: EvidenceDependency;
  /** Caller-declared obligation intent from run.witness.proves, if any. */
  declaredProves?: string[];
  /** Cited versions that are no longer current. */
  staleVersionIds: string[];
  /** Profile ids whose recorded content hash no longer matches the current profile. */
  staleProfileIds?: string[];
  /** Non-profile premise ids (checker/manifest/contract/agreement/versions) that changed. */
  stalePremiseIds?: string[];
  /** Filled by the resolver for the obligations this witness was selected for. */
  proves: string[];
}

export interface EvidenceResolutionBase {
  /** A current assembly-check (or claim) witness was selected, before its report result was read. */
  fresh: boolean;
  /** The selected witness, or for a non-fresh interface the candidates newest-first. */
  witnessIds: string[];
  why?: string;
}

export interface EvidenceResolution {
  obligationId: string;
  status: EvidenceStatus;
  /** Witnesses selected for this resolution (normally one; an interface may add its motion run). */
  witnessIds: string[];
  why: string;
  /** Stable code for adapters that need to preserve an existing gate's wording. */
  code?: string;
  next?: string;
  /** A candidate existed but a cited version has no usable timestamp. */
  unverifiable?: boolean;
  /** Interface only: the base assembly-check selection, before the report result. */
  base?: EvidenceResolutionBase;
  /** Evidence-exceptions entry that waived this obligation, when one matched. */
  waiverId?: string;
}

export interface EvidenceIndex {
  schemaVersion: 1;
  generatedAt: string;
  context: EvidenceContext;
  obligations: EvidenceObligation[];
  witnesses: EvidenceWitness[];
  resolutions: EvidenceResolution[];
  summary: Record<EvidenceStatus | 'total', number>;
}

export interface EvidenceInput {
  context: EvidenceContext;
  assembly: AssemblyManifest | null;
  claims: VerifyClaim[];
  runs: RunEntry[];
  readReport?: (runId: string) => Promise<unknown>;
  /** Caller-supplied obligations for a gate with its own declared scope policy.
   *  When present they replace the declaration-derived set; the resolver is still
   *  the same. The delivery audit uses this for its any-newest claim semantics. */
  obligations?: EvidenceObligation[];
  /** Active evidence-exceptions entries usable as structured waivers. */
  waivers?: EvidenceWaiver[];
}

export type { EvidenceWaiver } from './waivers.ts';
