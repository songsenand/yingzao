// M1 tools: generate_part (compile + version + multiview render to the model).

import { defineTool } from '@deepseek-ai/dsh-tools';
import type { Context } from '@deepseek-ai/cordis';
import { compileAndRender, compileStlOnly, openscadBinaryPathSync, OPENSCAD_MISSING_FIX, renderScadPng } from './compile.ts';
import { cadqueryPackStatus } from './cadquery-pack.ts';
import { datumDriftForPart, datumNames, listVersions, readManifest, readVersionDatums, readVersionDatumPoints, readVersionEntry, readVersionSource, saveVersion, unionDatumSets, versionExists, writeVersionDatums } from './version.ts';
import {
  attachVersion, createUniquePart, derivePartName, ensurePart, findPartById, findPartByName,
  isPartRetired, listActiveParts, listParts, partRoleOf, renamePart, retirePart, setPartRole, unretirePart,
  PART_ROLES, type PartEntry, type PartRole,
} from './parts.ts';
import { buildProductsWire } from './products.ts';
import { cascadeRetireContract } from './retire.ts';
import { storeFor } from './store.ts';
import { contentDisposition, downloadName } from '../shared/download-name.ts';
import { assertPartName, validatePartName } from '../shared/part-name.ts';
import { revertVersion as revertVersionHelper } from './version.ts';
import { buildVersionsIndex, renderVersionsIndex } from './versions-index.ts';
import { trimAssemblyCheck, trimDeliveryAudit, trimDeliveryPlan, trimSimulateMotion, trimValidateAssembly } from './surface-trim.ts';
import { enqueueReviews, readQueue, setReviewStatus } from './review-queue.ts';
import { beginRun, latestRun, listRuns, readRun, retireRun, runFilePath, safeArtifactName, unretireRun, type RunKind, type RunStatus } from './runs.ts';
import { validateAssembly, type AssemblyPartInput } from './assembly.ts';
import { validateVersionGeometry } from './geometry-validate.ts';
import { weldToSolid } from './solidify.ts';
import { writeAssemblyContract, type ContractWriteInput } from './assembly-contract.ts';
import { withFileLock } from './file-lock.ts';
import { defaultLibraryPartName, libraryDatums, libraryRoot, librarySpecDetail, libraryVisualModelPath, listLibrarySpecs, readLibraryCatalog, resolveLibraryModel, type LibraryRef } from './library.ts';
import { displayStlPath, libraryVisualStlPath, versionModelStlPath } from './display-geometry.ts';
import { persistDeliveryAudit } from './delivery-audit.ts';
import { loadPurchaseContext, purchaseByNode, purchaseCommand, purchaseCounts } from './purchase-approvals.ts';
import { assemblyFrameDir, renderAssemblyViews } from './assembly-render.ts';
import { applyAffine, formatSnapFitChecks, loadPartWorld, partWorldAffine, rotateVec, type InterfaceCheckResult } from './assembly-check.ts';
// `Json` gives an interface the index signature the output schema's free-form objects
// require (`additionalProperties: true` infers `Record<string, JsonValue>`); without it a
// typed interface is not assignable and the tool fails to register. Authority: inspect.ts.
import type { Json } from './inspect.ts';
import { flattenParts, loadAssemblyManifest, resolveAssemblyManifestPath } from './manifest.ts';
import { processCapability } from './process-catalog.ts';
import { buildAssemblyStl, buildProjectZip, planProjectExport } from './project-export.ts';
import { registerUsageObserver, usageReport } from './usage.ts';
import { projectStores, projectStoresFor, requestStores, ensureProjectDir, takeBindingNotice, projectInfoFor, createProjectMarker, bindSessionToProject, liveCwdOf, sessionIdOf, setProjectKernel, resolveProjectCwd, readSessionBindingRecord, projectsHome, safeSessionId, type ProjectStores } from './project.ts';
import { assertAgreementForNewPart, buildAgreementReport, generateTargetsNewPart, writeAgreement } from './agreement.ts';
import { pinRunAttention } from './run-attention.ts';
import { discoverWorkspaces, workspaceRootOf } from './workspaces.ts';
import { checkPrintability, measureVersion, renderStlViews, renderVersionFrame, scanAttention, type AttentionFieldSamples, type RenderPartRequest, type SectionCut } from './inspect.ts';
import { analyzeSheet2d, type SheetSection } from './sheet2d.ts';
import { analyzeTurning, maxRadiusAboutCentre } from './turning.ts';
import { analyzeCncAccess } from './cnc-access.ts';
import { analyzeEdmAccess } from './edm-access.ts';
import { attachAppearance, appearancePath } from './appearance.ts';
import { reconcileExposure } from './appearance-exposure.ts';
import { computeAppearanceDelta, type AppearanceReportLike } from './appearance-delta.ts';
import { resolveWorkspaceFile } from './unregistered.ts';
import {
  disclosureLists, evaluableRules, measuredResolutionMm, profileHash, violatesRule,
} from './process-profile.ts';
import { resolveProcessProfiles } from './process-profiles.ts';

export { resolveProcessProfiles };
import { connectedBodies, parseBinaryStl, boundingBox as boundingBoxOf, boundingBoxCentre, isWatertight, rebaseMesh, shellCount, writeBinaryStl } from './mesh.ts';
import { suspectParts, formatSuspects, transformedAabb, SUSPECT_RULE, type SceneSolid } from './geometry-sanity.ts';
import { runPhysics, renderKeyframes, type PhysicsPartInput, type PhysicsReport } from './physics.ts';
import { assertAssembledAtStart, rebasedBodyPosition, runMotion, type MotionJointInput, type MotionPartInput } from './motion.ts';
import { eulerMatrix } from './assembly-check.ts';
import { runFluid, deriveFluidPreset } from './fluid.ts';
import { FluidJobRegistry } from './fluid-jobs.ts';
import { canExecute, planCheckRerun, type CheckKind } from './check-rerun.ts';
import { checkManifestFeatures } from './features.ts';
import { affectedChecks, auditDelivery } from './delivery-audit.ts';
import { revertPartVersion } from './revert.ts';
import { deliveryAuditValue } from './deliver-audit-value.ts';
import { selectAttachedViews } from './render-attachments.ts';
import { recordVisualReview, REQUIRED_REVIEW_VIEWS, type VisualReviewImage } from './visual-review.ts';
import { asJudgement } from '../shared/judgement.ts';
import { classifyError } from '../shared/error-envelope.ts';
import { budgetPathFor } from './budget-bootstrap.ts';
import { budgetVerdict } from './appearance-budget.ts';
import { runSubject } from '../shared/labels.ts';
import { preflightSummary, routePreflightPart, type PreflightStep } from './preflight.ts';
import { deliveryRevision, writeDeliveryReceipt } from './delivery-state.ts';
import { buildDeliveryPlan } from './deliver-plan.ts';
import { exportVersionBytes, VersionExportError } from './version-export.ts';
import {
  annotateDownloadName, auditExport, auditExportForVersion, buildExportManifest, buildUnverifiedReadme, newExportId, writeExportRecord,
} from './export-gate.ts';
import { withDeadline } from './deadline.ts';
import { loadVerifyProject } from './verify/project.ts';
import { argError } from './arg-error.ts';
import { withOutputContract } from './tool-contract.ts';
import { guardCadToolDefinition } from './sandbox-policy.ts';
import { cadPathWritable } from './sandbox-context.ts';
import type { SurfaceMeta } from './surface.ts';
import { withOriginSession } from './provenance.ts';
import { nextLookFor } from './next-look.ts';
import { analyzeVersion, withPeakActions, type BandNorm, type SuspectLike } from './analyze.ts';
import { renderFluidSnapshot, gridBounds } from './fluid-render.ts';
import { createHash, randomUUID } from 'node:crypto';
import { registerPythonTools } from './python-tools.ts';
import {
  anchorStation, colorFromManifest, fixedSliceStation, isSectionCell, renderSectionPage,
  type SectionAnchor, type SectionAxis, type SectionCell, type SectionPageKind,
  type SectionPagePart,
} from './section-page.ts';
import { renderAssemblyScene } from './assembly-scene.ts';
import { compactViewPose, viewPoseFrom, type ViewPoseInput, type ViewPose } from '../shared/view-pose.ts';
import { rememberLegacyRoute } from './legacy-route.ts';
import { pythonRuntimeStatus } from './python-runtime.ts';
import { readBackendConfig } from './backend.ts';
import { readFluidProfile } from './fluid-profile.ts';
import { effectiveKernelForSession } from './kernel-context.ts';
import { cancelJob, getJob, listJobs, openJobStore, startCompileJob } from './jobs.ts';
import { resetPythonWorker, ensurePythonWorker, workerScratchDir } from './python-worker.ts';
import { geometrySuspectLayer, jsonSafe, readStressField, resolveStressMaterial, solveStress, stressAttention, stressDelivery, type GeometrySuspect } from './stress.ts';
import { scanStressHotspots } from './stress-hotspots.ts';
import { deriveAssemblySupports, MIN_LOAD_BEARING_WALL_MM, ThinWallError } from './support-seats.ts';
import { thinWallBlockMessage, validateDesignException } from './design-exceptions.ts';
import { buildMeshBvh } from './measure.ts';
import { Ray, Vector3, DoubleSide } from 'three';
import {
  deriveNameFromFile, importGeometry, normalizeDatums, datumDirectionWarnings, type DatumInput, type Unit,
} from './import.ts';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, relative } from 'node:path';

interface GeneratePartArgs {
  /** OpenSCAD source; exactly one of scadCode/code. */
  scadCode?: string;
  /** CadQuery authoring script; exactly one of scadCode/code. */
  code?: string;
  userIntent: string;
  parentVersion?: string;
  part?: string;
  /** Alias for `part` (create_part calls its field `name`); prefer `part`. */
  name?: string;
  /** Force a NEW part even if a same-name part exists (default false: iterate). */
  newPart?: boolean;
  /** Subset of ["top","front","side","iso"] to attach; default all four. */
  views?: string[];
  /** CadQuery only: also write model.step and record its BRepCheck provenance. */
  step?: boolean;
  /** Compile + check, never save. */
  dryRun?: boolean;
  /** Compile + check, save only when watertight and a single body. */
  preflight?: boolean;
}

interface PhysicsToolArgs {
  parts: {
    name: string; scadCode: string; bodyType: string; position: number[]; rotation?: number[];
    density?: number; friction?: number; initialAngularVelocity?: number[];
  }[];
  joints?: {
    type?: string; bodyA: string; bodyB: string;
    anchorA?: number[]; anchorB?: number[];
    /** World-space joint point; the tool derives both local anchors. */
    anchorWorld?: number[];
    /** Same local axis in both bodies (only correct for parallel frames). */
    axis?: number[];
    /** Per-body local axes; the pair for a rotated body. */
    axisA?: number[];
    axisB?: number[];
    /** World-space hinge/slide direction, resolved to each body's local frame. */
    axisWorld?: number[];
    limits?: number[];
    staticFriction?: number;
    /** `gear` type only: turns of B per turn of A, about each body's own axis (signed). */
    ratio?: number;
    /** Torque-limited velocity motor (revolute only). */
    motor?: { targetVelocityRadPerSec: number; maxTorqueNm: number; damping?: number };
  }[];
  durationSec?: number;
  /** Integration step, s. Default 1/60 — too coarse for fast sliding contact. */
  timestepSec?: number;
  gravity?: number[];
  /** Tilt gravity by this many degrees about tiltAboutAxis (default [0,1,0]) — the slope scenario without hand-computing a gravity vector. Ignored when gravity is given explicitly. */
  tiltDeg?: number;
  /**
   * A DECLARED ground plane. Without it, free bodies fall forever and a drop
   * test is unanswerable; with it the run reports impact time, impact speed,
   * bounces and when it comes to rest.
   */
  ground?: { z?: number; friction?: number; restitution?: number };
  /**
   * Turn the assembly over instead of dropping it: six short runs with gravity
   * along ±X/±Y/±Z, reporting which declared `contact` connection opens in which
   * direction. The hand test, at a fraction of a drop's cost (no ground, no
   * impact, coarse step). Only meaningful with `contact` joints — an ideal joint
   * cannot open.
   */
  fitSweep?: boolean;
  /** Seconds per direction for `fitSweep`. Default 0.4. */
  fitSweepSec?: number;
  tiltAboutAxis?: number[];
  /** Default false: jointed parts do not collide (bearing clearance is design intent). */
  jointContacts?: boolean;
  /** Solver iterations per step (default 4). Raise for stiff chains / thin contact. */
  solverIterations?: number;
  /** CCD substeps per step (default 1). Raise so a fast thin part cannot tunnel. */
  ccdSubsteps?: number;
}

interface GeneratePartResult {
  versionId?: string;
  /** False for dryRun and for a preflight refusal; true when a version was written. */
  saved: boolean;
  dryRun?: boolean;
  preflight?: {
    ok: boolean;
    watertight: boolean;
    bodies: number;
    minWallMm?: number;
    minWallAtMm?: number[];
    thresholdMm: number;
  };
  success: boolean;
  /** Part this version was filed under (the panel's browse axis). */
  part: string;
  errors: string[];
  warnings: string[];
  durationMs: number;
  views: string[];
  /** Bounding-box size in mm — the renders carry no scale reference. */
  sizeMm?: number[];
  bboxMin?: number[];
  bboxMax?: number[];
  /** Mesh truth at generation time — false means every later check is on sand. */
  watertight?: boolean;
  triangles?: number;
  shells?: number;
  /** Engine that produced this version. */
  kernel?: 'openscad' | 'cadquery';
  /** True when model.step was written. */
  step?: boolean;
  /** Machine-readable failure class from the provider, when known. */
  errorCode?: string;
  /** One actionable fix for that failure. */
  fix?: string;
}

/** Render refs stashed by execute() for finalizeContent to emit as image blocks. */
const pendingRenderRefs = new Map<string, { view: string; ref: unknown }[]>();

/** Section-page refs stashed by execute() for finalizeContent, keyed by requestId. */
interface PendingSectionImage { ref: unknown; file: string; }
const pendingSectionRefs = new Map<string, PendingSectionImage>();

interface SectionWarning { code: string; message: string }

/** A structured failure the section tools return as {status:'error', error, warnings}. */
class SectionRequestError extends Error {
  readonly code: string;
  readonly warnings: SectionWarning[];

  constructor(code: string, message: string, warnings: SectionWarning[] = []) {
    super(message);
    this.name = 'SectionRequestError';
    this.code = code;
    this.warnings = warnings;
  }
}

/** Whole-assembly still refs stashed by execute() for finalizeContent. */
interface PendingAssemblyImage { ref: unknown; file: string; label: string; }
const pendingAssemblyRefs = new Map<string, PendingAssemblyImage>();

/** The one ViewPose parameter shape shared by render_part, render_assembly and review_visual. */
const VIEW_POSE_PARAMETER = {
  type: 'object',
  description: 'Camera pose from a viewport screenshot: world Z-up mm. eye/target/up are the camera basis; fovDeg defaults to 45, projection to persp, aspect to 1.',
  additionalProperties: false,
  properties: {
    frame: { type: 'string', description: 'Must be "world-z-up" when present.' },
    unit: { type: 'string', description: 'Must be "mm" when present.' },
    eye: { type: 'array', required: true, items: { type: 'number' }, description: 'Camera position [x,y,z] in world mm.' },
    target: { type: 'array', required: true, items: { type: 'number' }, description: 'Look-at point [x,y,z] in world mm.' },
    up: { type: 'array', required: true, items: { type: 'number' }, description: 'Camera up direction (includes roll).' },
    fovDeg: { type: 'number', description: 'Vertical field of view in degrees (default 45).' },
    projection: { type: 'string', description: 'persp | ortho (default persp).' },
    aspect: { type: 'number', description: 'Viewport width/height (default 1); sets the output width.' },
  },
} as const;

/** Free plane / axis section shared by render_part and render_assembly. */
const SECTION_PARAMETER = {
  type: 'object',
  description: 'Optional cross-section cut. Give a free plane {normal, pointMm, keep} or an axis with fraction (0..1 of the bbox) or atMm (absolute mm; atMm wins). plane wins over axis.',
  additionalProperties: false,
  properties: {
    axis: { type: 'string', description: 'x | y | z' },
    fraction: { type: 'number', description: 'Cut plane position as 0..1 fraction of the bounding box along the axis. Optional when atMm is given.' },
    atMm: { type: 'number', description: 'Cut plane position as an absolute mm coordinate along the axis (e.g. 18 for y=18mm); wins over fraction.' },
    plane: {
      type: 'object',
      description: 'Free world plane; keep is the half-space on the normal side (positive) or the opposite side (negative).',
      additionalProperties: false,
      properties: {
        normal: { type: 'array', required: true, items: { type: 'number' }, description: 'Plane normal [x,y,z]; need not be unit.' },
        pointMm: { type: 'array', required: true, items: { type: 'number' }, description: 'A point on the plane [x,y,z], world mm.' },
        keep: { type: 'string', required: true, description: 'positive | negative.' },
      },
    },
  },
} as const;

/**
 * The one sentence that turns "look at my simulation" into a place the user can
 * click. Every simulate_* run writes trajectory.json (or frames) into `runs/<id>/`,
 * and the panel's playback view renders exactly those files — same artifact, two
 * consumers (src/client/playback.ts). Exporting a GIF invents a second channel
 * that the panel cannot pause, scrub or annotate.
 */
const PLAYBACK_HINT = (runId: string, artifact = 'trajectory.json') =>
  `面板「仿真」→ ${runId} → 回放（读 runs/${runId}/${artifact}；可暂停/拖动。整机页「回放」页与导航「仿真」段都能到；本轮尾巴上还有「去看看」）`;

/** Versions a simulate_* call was computed on, in declaration order. */
const citedVersions = (parts: readonly { versionId?: string }[] | undefined): string[] =>
  (parts ?? []).map((p) => p.versionId).filter((v): v is string => typeof v === 'string' && v.length > 0);

let physicsResultForFinalize: { refs: { view: string; ref: unknown }[]; overall: string } | null = null;
let finalizeOnce: { versionId: string; label: string; file: string; refs: { view: string; ref: unknown }[] } | null = null;
let motionRefsForFinalize: { refs: { view: string; ref: unknown }[] } | null = null;
let fluidRefsForFinalize: { refs: { view: string; ref: unknown }[] } | null = null;
let assemblyRefsForFinalize: { refs: { view: string; ref: unknown }[]; views: number; runId: string; thresholdMm: number } | null = null;
/** Visual-review images waiting for finalizeContent, keyed by the tool's reviewId. */
const visualReviewRefs = new Map<string, { refs: { view: string; ref: unknown }[]; versions: string[] }>();

/**
 * Collect every model-facing tool name this plugin registers.
 *
 * The preset tool scope (`tool-scope.ts`) needs the complete list to hide, and
 * collecting it at the registration site means a newly added CAD tool cannot
 * silently leak into a coding session's catalog. `cadToolNames()` exposes the
 * same list to the acceptance script.
 */
const registeredCadTools: string[] = [];

/** Names of every CAD tool registered so far, in registration order. */
/** Payloads of the worker's closest-point ops (`python/cad_worker/worker.py`). */
interface MeshMeshSolve {
  distanceMm: number;
  pointA: [number, number, number];
  pointB: [number, number, number];
  method: string;
  watertightA: boolean;
  watertightB: boolean;
}
interface MeshSphereSolve {
  distanceMm: number;
  meshPoint: [number, number, number];
  spherePoint: [number, number, number];
  method: string;
  intersected: boolean;
  watertight: boolean;
}
/** Payload of the worker's `connectivity` op. */
interface ConnectivitySolve {
  count: number;
  bodies: { min: number[]; max: number[] }[];
  /**
   * Sealed cavities: shells whose signed volume is NEGATIVE. A cavity's outward
   * normal (outward from the material) points into the void, so the divergence
   * theorem returns a negative volume for it and a positive one for a separate
   * body. That sign is the only thing that tells "trapped powder" from "two
   * floating fragments".
   */
  voids?: { volumeMm3: number; center: number[]; min: number[]; max: number[] }[];
  watertight: boolean;
  triangles: number;
}
/** Payload of the worker's `merge_solids` op. */
interface MergeSolve {
  triangles: number;
  volumeMm3: number;
  sizeMm: number[];
  shells: number;
  outBytes: number;
}
/** Payload of the worker's `measure_distance` op. */
interface MeasureDistanceSolve {
  distanceMm: number;
  dxMm: number;
  dyMm: number;
  dzMm: number;
  aSnapped: [number, number, number];
  bSnapped: [number, number, number];
  aSnapDistanceMm: number;
  bSnapDistanceMm: number;
  aOutside: boolean;
  bOutside: boolean;
  watertightA: boolean;
  watertightB: boolean;
}

/** Payload of the worker's `measure_thickness` op. */
interface MeasureThicknessSolve {
  direction: [number, number, number];
  from: [number, number, number];
  fromInsideSolid: boolean;
  spans: {
    part: string;
    enterMm: number;
    exitMm: number;
    thicknessMm: number;
    atMm: number;
    entryPoint: [number, number, number];
    exitPoint: [number, number, number];
    entryNormal?: [number, number, number];
    exitNormal: [number, number, number];
    clipped?: boolean;
  }[];
  gaps: { afterMm: number; beforeMm: number; gapMm: number; between: string }[];
  thinnestSpanMm: number;
  clipped: boolean;
  nudgedMm: number;
  probeAgreement: number;
  watertightA: boolean;
  watertightB: boolean | null;
  warnings: string[];
}

/** Payload of the worker's `list_features` op. */
interface ListFeaturesSolve {
  watertight: boolean;
  triangles: number;
  thresholds: { smoothDeg: number; minFaceAreaMm2: number; maxFaces: number; maxCylinders: number };
  faces: {
    id: string;
    normalMm: [number, number, number];
    originMm: [number, number, number];
    centroidMm: [number, number, number];
    areaMm2: number;
    smoothRegion: { facets: number; areaMm2: number; planar: boolean };
    holes: {
      id: string;
      centerMm: [number, number, number];
      axisMm: [number, number, number];
      kind: string;
      areaMm2: number;
      vertices: number;
      circularityResidualMm: number;
      areaRatioToCircle: number;
      diameterMm?: number;
      through?: boolean;
      depthMm?: number;
    }[];
  }[];
  facesOmitted: number;
  curvedSegmentFacets: number;
  cylinders: {
    id: string;
    kind: string;
    axisMm: [number, number, number];
    centerMm: [number, number, number];
    diameterMm: number;
    lengthMm: number;
    facets: number;
    areaMm2: number;
    largeFacets: number;
    fitResidualMm: number;
  }[];
  curvedSurfaces: { id: string; areaMm2: number; facets: number; largeFacets: number; reason: string }[];
  faceCount: number;
  holeCount: number;
  cylinderCount: number;
  warnings: string[];
}

/** Payload of the worker's `measure_section` op. */
interface MeasureSectionSolve {
  axisMm: [number, number, number];
  atMm: number;
  originMm: [number, number, number];
  uAxisMm: [number, number, number];
  vAxisMm: [number, number, number];
  planeRangeMm: [number, number];
  thresholds: {
    simplifyToleranceMm: number;
    maxPolygons: number;
    maxHolesPerPolygon: number;
    maxRingPoints: number;
  };
  empty: boolean;
  polygons: {
    id: string;
    areaMm2: number;
    perimeterMm: number;
    holeCount: number;
    outer: {
      pointsUv: [number, number][];
      pointsWorldMm: [number, number, number][];
      segmentsMm: number[];
      anglesDeg: number[];
      closed: boolean;
      pointsSubsampled: boolean;
    };
    holes: {
      id: string;
      centerUv: [number, number];
      centerWorldMm: [number, number, number];
      areaMm2: number;
      kind: string;
      circularityResidualMm: number;
      areaRatioToCircle: number;
      vertices: number;
      wallToOuterMm: number;
      diameterMm?: number;
      enclosingDiameterMm?: number;
      pointsUv?: [number, number][];
    }[];
  }[];
  polygonsOmitted: number;
  voidRegions: number;
  holeSpacing: { from: string; to: string; centerDistanceMm: number; clearanceMm: number }[];
  areaMm2: number;
  perimeterMm: number;
  bboxUvMm: [number, number][];
  holeCount: number;
  warnings: string[];
}

/** Payload of the worker's `measure_extent` op. */
interface MeasureExtentSolve {
  axisMm: [number, number, number];
  source: string;
  vertexCount: number;
  minMm: number;
  maxMm: number;
  sizeMm: number;
  centerMm: number;
  minPointMm: [number, number, number];
  maxPointMm: [number, number, number];
  asAxisAlignedMm: { min: number[]; max: number[] };
  warnings: string[];
}

/** Payload of the worker's `measure_angle` op. */
interface MeasureAngleSolve {
  aDirMm: [number, number, number];
  bDirMm: [number, number, number];
  aOriginMm: [number, number, number];
  bOriginMm: [number, number, number];
  aSource: string;
  bSource: string;
  anchoredAtOrigin: boolean;
  angleDeg: number;
  acuteDeg: number;
  supplementDeg: number;
  parallel: boolean;
  perpendicular: boolean;
  coplanar: boolean;
  lineDistanceMm: number;
  commonNormalMm: [number, number, number];
  crossingPointMm?: [number, number, number];
  convention: string;
  warnings: string[];
}

export function cadToolNames(): readonly string[] {
  return registeredCadTools;
}

/** Register a surface name in the CAD catalog (used by the surface builder). */
export function rememberCadToolName(name: string): void {
  if (!registeredCadTools.includes(name)) registeredCadTools.push(name);
}

/**
 * Per-version caches for the two expensive worker ops that profile-driven printability
 * calls need. A saved version's model.stl NEVER changes — that is the corpus's core
 * invariant (a corrected part is a NEW version) — so these results stay valid for the
 * process lifetime. Without the cache, every call re-runs `list_features` (face
 * clustering plus a depth ray per hole) and `connectivity`, which dominates the call.
 */
const featureCache = new Map<string, unknown>();
const connectivityCache = new Map<string, ConnectivitySolve>();

/** Cache key: the store root matters too — two projects can both have a "v001". */
function versionCacheKey(storeRoot: string, versionId: string): string {
  return `${storeRoot}::${versionId}`;
}

export const DEFAULT_TOOL_TIMEOUT_MS = 120_000;
export const CAD_TOOL_TIMEOUTS: Record<string, number> = {
  create_part: 30_000,
  rename_part: 15_000,
  request_review: 15_000,
  set_datums: 60_000,
  set_part_role: 15_000,
  retire_part: 60_000,
  simulate_physics: 600_000,
  simulate_motion: 600_000,
  'gap-closest-points': 180_000,
  list_features: 60_000,
  // merged measure: section is the slowest kind (polygon loops), so it sets the cap
  measure: 60_000,
  check_printability: 180_000,
  simulate_stress: 600_000,
  scan_stress_hotspots: 900_000,
  preflight: 600_000,
  deliver: 120_000,
  analyze: 300_000,
  check_assembly: 300_000,
};

/** Wall screen for an UNSAVED compiled STL (generate dryRun/preflight).
 *  The saved-version path uses checkPrintability; this one writes the bytes to the
 *  worker scratch, asks the SAME Python op, and deletes the file. */
async function preflightWallFromStl(stl: Uint8Array): Promise<{ minWallMm?: number; minWallAtMm?: number[] }> {
  const dir = await mkdtemp(join(tmpdir(), 'cad-preflight-'));
  const path = join(dir, 'model.stl');
  await writeFile(path, stl);
  try {
    const solved = await (await ensurePythonWorker()).request<{ minWallMm?: number; minWallAtMm?: number[] }>(
      'check_printability',
      { path, wallMinMm: 1.2, overhangDeg: 45, samples: 600 },
    );
    return {
      ...(typeof solved.minWallMm === 'number' ? { minWallMm: solved.minWallMm } : {}),
      ...(Array.isArray(solved.minWallAtMm) ? { minWallAtMm: solved.minWallAtMm } : {}),
    };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Receipt payload shared by all three export routes: gate-generated hash + warnings. */
function exportReceiptExtra(gate: any, exportId: string, name: string, bytes: Uint8Array) {
  return {
    exportId,
    files: [{ path: name, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length }],
    warnings: gate.findings
      .filter((finding: any) => finding.severity === 'warn')
      .map((finding: any) => ({ id: finding.code, target: finding.code, check: 'export', why: finding.detail })),
  };
}

export function registerCadTools(
  ctx: Context,
  scope?: { toolScope?: string; presets?: readonly string[]; hideLegacy?: readonly string[] | 'all' },
  register: (definition: unknown) => unknown = (definition) => ctx.tools.register(definition as never),
): readonly string[] {
  const registered: string[] = [];
  /**
   * Register one tool, and self-check its OUTPUT against the schema it declares.
   *
   * WHY: the harness validates a tool's value at the runtime boundary
   * (`ToolRuntime.createSuccessResult`), but every `scripts/accept-*.mjs` calls
   * `def.execute()` directly — below that boundary. Four tools shipped with a schema that
   * disagreed with their own body while every acceptance stayed green (2026-10-23 audit,
   * FIX-A1). The guard lives in `tool-contract.ts` so it can be tested on its own.
   */
  /**
   * Every CAD tool gets a time limit. Most definitions carry their own
   * `timeoutMs`; CAD_TOOL_TIMEOUTS covers the long/short ones that did not, and
   * the default is deliberately conservative so a missing entry cannot hang a
   * call forever. Per-tool timeouts are the lightweight step watchdog.
   */
  const registerTool = (
    definition: { name: string; execute?: unknown; output?: { schema?: unknown }; timeoutMs?: number },
    surface?: SurfaceMeta,
  ) => {
    // The route table argError uses to render callable labels/examples. Filled from
    // the same `surface` metadata the facade is built from, so it cannot drift.
    if (surface) rememberLegacyRoute(definition.name, { surface: surface.id, action: surface.action });
    registered.push(definition.name);
    const hidden = scope?.hideLegacy === 'all'
      || (Array.isArray(scope?.hideLegacy) && scope.hideLegacy.includes(definition.name));
    if (!hidden) registeredCadTools.push(definition.name);
    const withLimit = definition.timeoutMs === undefined
      ? { ...definition, timeoutMs: CAD_TOOL_TIMEOUTS[definition.name] ?? DEFAULT_TOOL_TIMEOUT_MS, ...(surface ? { surface } : {}) }
      : { ...definition, ...(surface ? { surface } : {}) };
    // Stamp the calling conversation onto every version/run this body writes.
    // The stores are several layers below `exec`; AsyncLocalStorage carries the
    // id without threading a session argument through each call. The wrapper
    // sits INSIDE the output contract so schema validation still runs outside
    // (and sees exactly the value the runtime would validate).
    const execute = withLimit.execute;
    const scoped = typeof execute === 'function'
      ? {
        ...withLimit,
        execute: (args: unknown, exec: unknown) =>
          withOriginSession(sessionIdOf(exec), () => (execute as (a: unknown, e: unknown) => unknown)(args, exec)),
      }
      : withLimit;
    return register(guardCadToolDefinition(ctx, withOutputContract(scoped)));
  };

  /** Does this project declare an assembly manifest? (U14's assembly-check precondition.) */
  async function projectStoresHasManifest(project: ProjectStores): Promise<boolean> {
    try {
      const { access } = await import('node:fs/promises');
      await access(join(project.store.root, '..', 'assembly', 'assembly.json'));
      return true;
    } catch { return false; }
  }

  // Stores are resolved PER CALL, never captured here: the plugin is applied
  // once for the whole profile, while every tool call and every browser request
  // belongs to one project (its session's cwd — see project.ts). Capturing them
  // at apply time is what made a new project list the previous project's parts.
  const allStores = (exec: unknown): Promise<ProjectStores> => projectStoresFor(exec);

  /**
   * The message for "I cannot find this version" — including what a version IS.
   * Observed: `measure_part(v999)` said only "version v999 has no model.stl"; the
   * caller had a part id, not a version id, and nothing said so. A rejected input
   * is where a caller learns the vocabulary, so the ids that DO exist ride along.
   */
  async function versionNotFound(store: ProjectStores['store'], id: string, where = ''): Promise<string> {
    const ids = (await listVersions(store)).map((v) => v.id);
    return `unknown version "${id}"${where} — this project has ${ids.length} version(s): ` +
      `${ids.slice(0, 8).join(', ')}${ids.length > 8 ? ', …' : ''}. ` +
      'A version id looks like "v001"; a part id ("p001") or a run id ("r044") is not one.';
  }

  /**
   * Which part a new version belongs to.
   *
   * A declared `part` wins; otherwise the parent's part is inherited; otherwise
   * a new part starts, named by `fallbackName` (the intent for a generated part,
   * the file name for an imported one). A parent that belongs to another part is
   * REFUSED rather than silently filed together — the shipped corpus had
   * exactly that bug (a shaft whose parent was a base plate).
   *
   * Shared by generate_part and import_part on purpose: "which part does this
   * geometry belong to, and may it descend from that version" must have one
   * answer regardless of where the geometry came from.
   */
  async function resolvePartForWrite(
    a: { part?: string; parentVersion?: string; fallbackName: string; reuseFallback?: boolean },
    project: ProjectStores,
  ): Promise<PartEntry> {
    const { store, partStore } = project;
    const parent = a.parentVersion ? await readVersionEntry(store, a.parentVersion) : null;
    if (a.parentVersion && !parent) throw new Error(`parentVersion ${a.parentVersion} does not exist`);

    if (a.part?.trim()) {
      // One check at the door: a declared name is the human-facing identity the
      // `@` menu and every report print. The low-level store stays permissive so
      // migrations and old corpora are readable; only NEW declarations are gated.
      // An EXISTING part is allowed to keep its legacy name (iterating it must
      // not be blocked by a convention it predates) — rename it when convenient.
      const declaredRaw = a.part.trim();
      const existing = await findPartByName(partStore, declaredRaw);
      const declared = existing ? existing.name : assertPartName(declaredRaw, 'part');
      const target = existing ?? await ensurePart(partStore, declared, 'agent');
      if (isPartRetired(target)) {
        throw new Error(
          `part "${target.name}" (${target.id}) is retired — it is out of the current design. ` +
          'Un-retire it first (retire_part { parts: ["' + target.name + '"], undo: true }), ' +
          'or give this design a new part name.',
        );
      }
      if (parent && parent.partId && parent.partId !== target.id) {
        const owner = await findPartById(partStore, parent.partId);
        throw new Error(
          `parentVersion ${a.parentVersion} belongs to part "${owner?.name ?? parent.partId}", ` +
          `but part "${target.name}" was declared. Pass part:"${owner?.name ?? ''}" to iterate that part, ` +
          `or omit parentVersion to start a new part.`);
      }
      // A version predating part identity: adopt it into the declared part.
      if (parent && !parent.partId) await attachVersion(partStore, target.id, parent.id);
      return target;
    }

    if (parent?.partId) {
      const owner = await findPartById(partStore, parent.partId);
      if (owner) {
        if (isPartRetired(owner)) {
          throw new Error(
            `parentVersion ${a.parentVersion} belongs to retired part "${owner.name}" (${owner.id}). ` +
            'Un-retire it first, or start a new part (part:"<new name>") — a new revision of an abandoned part is how retired history sneaks back in.',
          );
        }
        return owner;
      }
    }
    // An import WITHOUT `part`/`name` is an iteration of the file it came from,
    // not a new subject: reuse the part whose name equals the file-derived name
    // instead of forking `x 2`, `x 3` on every corrected export. Generation keeps
    // createUniquePart (an intent name may legitimately repeat for another part).
    if (a.reuseFallback) {
      const existing = await findPartByName(partStore, a.fallbackName);
      if (existing) return existing;
    }
    const fallback = validatePartName(a.fallbackName);
    if (!fallback.ok) {
      const detail = fallback.issues.map((issue) => issue.message).join('; ');
      const hint = fallback.suggestion ? ` Try "${fallback.suggestion}".` : '';
      throw new Error(
        `cannot create a part from ${JSON.stringify(a.fallbackName)}: ${detail}.${hint} ` +
        'Pass part:"<name>" — the name a person would say, e.g. "底座" or "M5×16 内六角螺钉".',
      );
    }
    return createUniquePart(partStore, fallback.name, 'intent');
  }

  /**
   * generate_part's part choice. LAZY PATH: one part + no `part` means iterate
   * it; several parts means the tool refuses and lists them instead of forking
   * `x 2`, `x 3` from an intent. `newPart: true` is the explicit long path.
   */
  const resolvePartForGeneration = async (a: GeneratePartArgs, project: ProjectStores): Promise<PartEntry> => {
    const declared = a.part?.trim() || a.name?.trim();
    if (declared || a.newPart) {
      return resolvePartForWrite({
        part: a.newPart ? undefined : declared,
        parentVersion: a.parentVersion,
        fallbackName: declared || derivePartName(a.userIntent),
        reuseFallback: false,
      }, project);
    }
    // Only ACTIVE parts: an ambiguous prompt that lists abandoned ones teaches
    // the caller to reuse a retired part by mistake.
    const parts = await listActiveParts(project.partStore);
    if (parts.length === 1) return parts[0];
    if (parts.length > 1) {
      const choices = parts.map((p) => `"${p.name}" (${p.versionIds.at(-1) ?? 'no version'})`).join(', ');
      throw new Error(
        `generate_part: no part given and the project has ${parts.length} active parts: ${choices}. ` +
        'Pass part to iterate one, or newPart: true to create a new part.',
      );
    }
    return resolvePartForWrite({ parentVersion: a.parentVersion, fallbackName: derivePartName(a.userIntent) }, project);
  };

  /**
   * Push the delivery plan into the write reply. The plan is read-only and not a
   * gate, but making the model call it separately is exactly the "remembered
   * checklist" failure; carrying the top gaps in the tool that just wrote a
   * version keeps the next step in front of it. Failures are silent: this is a
   * hint, never a reason a write fails.
   */
  async function deliveryGapWarnings(project: ProjectStores, limit = 3): Promise<string[]> {
    if (process.env.DSH_CAD_DELIVERY_PUSH === 'off') return [];
    try {
      const plan = await buildDeliveryPlan(project.cwd, { checks: false });
      return plan.rows
        .filter((r) => (r.status === 'unobserved' || r.status === 'fail') && r.next)
        .slice(0, limit)
        .map((r) => `delivery gap: ${r.target} — ${r.why} → ${r.next}`);
    } catch {
      return [];
    }
  }

  /**
   * The BOM's declared process family for a part, or null when nobody declared
   * one. Design-time screens are process-specific: the 1.2 mm ray screen is
   * additive's ruler, not CNC's or a laser cut's.
   */
  async function processFamilyForPart(project: ProjectStores, partName: string, versionId: string): Promise<string | null> {
    for (const manifestPath of [
      join(project.cwd, 'assembly', 'assembly.json'),
      join(project.cwd, 'cad-data', 'assembly', 'assembly.json'),
    ]) {
      try {
        const manifest = await loadAssemblyManifest(manifestPath);
        const node = flattenParts(manifest.root).find(
          (p) => p.node.kind === 'part' && (p.node.name === partName || p.node.version === versionId),
        );
        const process = node?.node.process ?? manifest.root.process;
        return process?.id ? processCapability(process.id)?.family ?? 'unknown' : null;
      } catch {
        // try the next location; no manifest is a valid answer (null)
      }
    }
    return null;
  }

  /**
   * Resolve one part's geometry for a run. A part either names a saved version
   * (`versionId` — the geometry is that version's STL, and the run records the
   * provenance) or carries inline `scadCode` (a scene part, no provenance).
   */
  async function resolvePartGeometry(p: { name: string; scadCode?: string; versionId?: string }, project: ProjectStores): Promise<{
    stl: Uint8Array;
    versionId: string | null;
  }> {
    const { store } = project;
    if (p.versionId) {
      try {
        return {
          stl: new Uint8Array(await readFile(join(store.root, 'versions', p.versionId, 'model.stl'))),
          versionId: p.versionId,
        };
      } catch {
        throw new Error(`part "${p.name}": version ${p.versionId} has no model.stl`);
      }
    }
    if (!p.scadCode) throw new Error(`part "${p.name}" needs scadCode or versionId`);
    const c = await compileStlOnly(p.scadCode);
    if (!c.success || !c.stl) throw new Error(`part "${p.name}" failed to compile: ${c.errors.join('; ') || 'unknown'}`);
    return { stl: c.stl, versionId: null };
  }

  /** `v019` / `v019+v020` / `内联 SCAD` — one label for the run title. */
  const provenanceLabel = (ids: string[]): string =>
    ids.length === 0 ? '内联 SCAD' : ids.join('+');

  /**
   * A manifest's identity for run-lifecycle purposes: its path relative to the
   * root it was found in, so the same manifest keeps the same subject whether it
   * is read from the workspace or (legacy) from the data root.
   */
  const relativeSubject = (project: ProjectStores, path: string): string => {
    const rel = relative(project.cwd, path);
    if (rel && !rel.startsWith('..')) return rel;
    const fromData = relative(project.root, path);
    return fromData && !fromData.startsWith('..') ? fromData : path;
  };

  /**
   * Part names reach the filesystem (`runs/<id>/parts/<name>.stl`) and the model
   * faces them back by name, so they are checked here, ONCE, before anything is
   * created — `run.part()` used to be the only guard, and by then `beginRun` had
   * already made the directory (the orphan `runs/r004/` in the microscope2
   * corpus). Names may be any language; see `safeArtifactName`.
   */
  const assertPartNames = (parts: { name?: string }[], tool: string): void => {
    for (const p of parts ?? []) {
      const name = typeof p?.name === 'string' ? p.name : '';
      if (safeArtifactName(name) === null) {
        throw new Error(
          `${tool}: part name ${JSON.stringify(name)} cannot be a file name. ` +
          'Any language is fine; it must be non-empty, must not start with ".", and must not ' +
          'contain a path separator, a control character, or one of : * ? " < > |',
        );
      }
    }
    const seen = new Set<string>();
    for (const p of parts ?? []) {
      const name = (p as { name: string }).name;
      if (seen.has(name)) throw new Error(`${tool}: duplicate part name ${JSON.stringify(name)}`);
      seen.add(name);
    }
  };

  /** Part names are constrained to a job's own compiled files (no traversal). */
  const safePart = (raw: string | null): string | null => (raw ? safeArtifactName(raw) : null);

  /** Collect the distinct saved versions a set of parts came from. */
  const collectVersions = (used: (string | null)[]): string[] => [
    ...new Set(used.filter((v): v is string => !!v)),
  ];

  // Shared by the simulate_motion tool (LLM-initiated) and the manual
  // POST /api/cad/motion/run route — identical report shape either way.
  /** The full input of one motion run, stored beside its report so a later
   *  version can be replayed instead of reconstructed from memory. */
  function motionSpecOf(a: Parameters<typeof runMotionJob>[0], sourceVersionIds: string[]) {
    return {
      schemaVersion: 1,
      tool: 'simulate_motion',
      createdAt: new Date().toISOString(),
      cycles: a.cycles ?? null,
      parts: a.parts.map((p) => ({
        name: p.name,
        bodyType: p.bodyType,
        position: p.position,
        ...(p.rotation ? { rotation: p.rotation } : {}),
        ...(p.pivot ? { pivot: p.pivot } : {}),
        ...(p.versionId ? { versionId: p.versionId } : {}),
        ...(p.scadCode ? { scadCode: p.scadCode } : {}),
      })),
      joints: a.joints ?? [],
      drive: a.drive ?? null,
      oscillators: a.oscillators ?? [],
      ...(a.scanJointPairs === true ? { scanJointPairs: true } : {}),
      sourceVersionIds,
    };
  }

  async function runMotionJob(a: {
    parts: { name: string; scadCode?: string; versionId?: string; bodyType: string; position: number[]; rotation?: number[]; pivot?: number[] }[];
    joints?: {
      type: string; bodyA: string; bodyB: string;
      anchorA?: number[]; anchorB?: number[]; anchorWorld?: number[];
      axis?: number[]; axisA?: number[]; axisB?: number[]; axisWorld?: number[];
      limits?: [number, number];
      overlapEnvelope?: { radiusMm: number; halfLengthMm?: number };
      fit?: 'bearing' | 'press-fit' | 'clamp' | 'clearance';
      ratio?: number;
    }[];
    drive?: { body: string; axis: number[]; omegaRadPerSec: number };
    oscillators?: { body: string; axis: number[]; amplitudeMm?: number; periodSec?: number; phaseRad?: number; pitchRadiusMm?: number }[];
    cycles?: number;
    scanJointPairs?: boolean;
  }, project: ProjectStores) {
    const { runStore } = project;
    // `cycles` is the only sampling-adjacent knob the caller controls, and 0 used
    // to be coerced to 2 turns by the worker's `or 2` while the TS oracle kept 0.
    // Refuse it here: "no motion" is not a motion simulation, and a silent 2-turn
    // answer is the opposite of what the caller asked.
    if (a.cycles !== undefined && (!Number.isFinite(a.cycles) || a.cycles <= 0)) {
      throw argError(
        'simulate_motion', 'cycles', 'must be a positive finite number',
        'a number > 0; fractions are allowed (0.03 ≈ 10.8°) — 0 means "no motion", which is not a simulation',
        { received: a.cycles, example: 'cycles: 0.03' },
      );
    }
    const parts: MotionPartInput[] = [];
    const sceneSolids: SceneSolid[] = [];
    const stlFiles: { name: string; stlPath: string }[] = [];
    const usedVersions: (string | null)[] = [];
    const geometries: { name: string; stl: Uint8Array }[] = [];
    assertPartNames(a.parts, 'simulate_motion');

    // ---- pivot rebasing ----------------------------------------------------
    // A rapier body rotates about its OWN origin. Every part in this corpus is
    // modelled in world coordinates and placed with position [0,0,0], so a
    // driven gear modelled at z=265 did not spin on its shaft — it swung on a
    // 265mm arm (the microscope2 motion runs did exactly that and still reported
    // "0 interference" and "0.03mm joint drift", because the swing swept empty
    // space and the drift was sampled only at the final, whole-turn pose).
    //
    // So each part is re-based on a pivot BEFORE it reaches the engine: the
    // geometry is shifted by −pivot, the body is placed at position+pivot, and
    // every joint anchor that names the part is shifted the same way. The world
    // pose of every point is then unchanged:
    //
    //     R(local − p) + (pos + R·p) = R·local + pos
    //
    // THE BODY OFFSET IS R·p, NOT p, and getting that wrong is silent. The −p
    // shift happens in the part's file frame, but the body is then rotated by R,
    // so the compensation rotates with it. `pos + p` is right only when
    // R·p = p — identity rotation, or a pivot lying on the rotation axis.
    // The toy-balance beam (R = 90° about x, p = [0,84,5]) broke it by
    // |p − R·p| = 119.0mm: the beam sat 119mm from its own pin, its kinematic
    // body could not be pulled back, and the solver dragged the two pans across
    // the machine to the wrong anchors — while the report said "0 joint drift,
    // 0 interference, travel 160.2mm, pass". Nothing in that run was evidence.
    //
    // The stored STL is the re-based one and the trajectory is the engine's own,
    // so the panel's playback and the keyframe renders stay consistent.
    // ---- G1b: world-frame anchors ------------------------------------------
    // `anchorWorld` says the joint point in WORLD coordinates and the tool derives
    // each side's file-frame anchor — the inverse of the trap roberval fell into
    // (anchors 10mm apart because a [90,0,0]-rotated body's file frame was treated
    // as world). world→local: v_local = Rᵀ·(v_world − pos), R = euler XYZ columns.
    const worldToLocal = (name: string, world: number[]): [number, number, number] => {
      const p = a.parts.find((x) => x.name === name);
      if (!p) {
        throw argError('simulate_motion', 'joints', 'names a part that is not in this scenario', 'bodyA/bodyB must name parts of this scenario', { received: name });
      }
      const pos = p.position as [number, number, number];
      const rot = (p.rotation ?? undefined) as [number, number, number] | undefined;
      const w: [number, number, number] = [world[0]! - pos[0]!, world[1]! - pos[1]!, world[2]! - pos[2]!];
      if (!rot) return w;
      const R = eulerMatrix(rot);
      return [
        R[0]![0]! * w[0] + R[1]![0]! * w[1] + R[2]![0]! * w[2],
        R[0]![1]! * w[0] + R[1]![1]! * w[1] + R[2]![1]! * w[2],
        R[0]![2]! * w[0] + R[1]![2]! * w[1] + R[2]![2]! * w[2],
      ];
    };
    const dirToLocal = (name: string, world: number[]): [number, number, number] => {
      const p = a.parts.find((x) => x.name === name);
      if (!p) {
        throw argError('simulate_motion', 'joints', 'names a part that is not in this scenario',
          'bodyA/bodyB must name parts of this scenario', { received: name });
      }
      const rot = (p.rotation ?? undefined) as [number, number, number] | undefined;
      const w: [number, number, number] = [world[0]!, world[1]!, world[2]!];
      if (!rot) return w;
      const R = eulerMatrix(rot);
      return [
        R[0]![0]! * w[0] + R[1]![0]! * w[1] + R[2]![0]! * w[2],
        R[0]![1]! * w[0] + R[1]![1]! * w[1] + R[2]![1]! * w[2],
        R[0]![2]! * w[0] + R[1]![2]! * w[1] + R[2]![2]! * w[2],
      ];
    };
    const jointsIn = (a.joints ?? []).map((j) => {
      let out = j;
      if (j.type === 'gear') {
        // A gear is a ratio coupling: no anchor, only each body's own shaft axis.
        if (typeof j.ratio !== 'number' || !Number.isFinite(j.ratio) || j.ratio === 0) {
          throw argError('simulate_motion', 'joints', 'a gear joint needs a non-zero finite ratio',
            'turns of bodyB per turn of bodyA (external spur: -40/20 = -2)', { received: j.ratio });
        }
        if (j.axisWorld) {
          if (!Array.isArray(j.axisWorld) || j.axisWorld.length !== 3) {
            throw argError('simulate_motion', 'joints', 'axisWorld must be [x,y,z]', 'a world-space shaft direction', { received: j.axisWorld });
          }
          return { ...j, axisA: dirToLocal(j.bodyA, j.axisWorld), axisB: dirToLocal(j.bodyB, j.axisWorld), anchorA: [0, 0, 0], anchorB: [0, 0, 0] };
        }
        if (j.axisA || j.axisB) {
          if (!Array.isArray(j.axisA) || !Array.isArray(j.axisB)) {
            throw argError('simulate_motion', 'joints', 'a gear joint needs BOTH axisA and axisB (each body\'s own shaft axis)',
              'axisA + axisB, axisWorld, or the same-frame axis shorthand', { received: { axisA: j.axisA, axisB: j.axisB } });
          }
          return { ...j, anchorA: [0, 0, 0], anchorB: [0, 0, 0] };
        }
        if (!Array.isArray(j.axis)) {
          throw argError('simulate_motion', 'joints', 'a gear joint needs an axis',
            'axis (same local shaft vector in both bodies), axisA + axisB, or axisWorld', { received: { bodyA: j.bodyA, bodyB: j.bodyB } });
        }
        return { ...j, axisA: j.axis, axisB: j.axis, anchorA: [0, 0, 0], anchorB: [0, 0, 0] };
      }
      if (j.anchorA === undefined || j.anchorB === undefined) {
        if (!Array.isArray(j.anchorWorld) || j.anchorWorld.length !== 3) {
          throw argError('simulate_motion', 'joints', 'needs anchorA + anchorB (each body\'s own file frame) OR anchorWorld (world frame)',
            'either both per-body anchors, or one anchorWorld — anchors 10mm apart is how a run describes an unassembled pose',
            { received: { bodyA: j.bodyA, bodyB: j.bodyB, anchorA: j.anchorA, anchorB: j.anchorB }, example: 'joints: [{ type: "revolute", bodyA: "base", bodyB: "beam", anchorWorld: [0, 0, 205], axisWorld: [0, 1, 0] }]' });
        }
        out = { ...out, anchorA: worldToLocal(j.bodyA, j.anchorWorld), anchorB: worldToLocal(j.bodyB, j.anchorWorld) };
      }
      if (j.axisWorld) {
        if (!Array.isArray(j.axisWorld) || j.axisWorld.length !== 3) {
          throw argError('simulate_motion', 'joints', 'axisWorld must be [x,y,z]',
            'a world-space hinge/slide direction', { received: j.axisWorld });
        }
        return { ...out, axisA: dirToLocal(j.bodyA, j.axisWorld), axisB: dirToLocal(j.bodyB, j.axisWorld) };
      }
      if (j.axisA || j.axisB) {
        if (!Array.isArray(j.axisA) || !Array.isArray(j.axisB)) {
          throw argError('simulate_motion', 'joints', 'needs BOTH axisA and axisB',
            'axisA + axisB, or axisWorld, or the same-frame axis shorthand',
            { received: { bodyA: j.bodyA, bodyB: j.bodyB, axisA: j.axisA, axisB: j.axisB } });
        }
        return out;
      }
      if (!Array.isArray(j.axis)) {
        throw argError('simulate_motion', 'joints', 'needs an axis',
          'axis (same local vector in both bodies), axisA + axisB, or axisWorld',
          { received: { bodyA: j.bodyA, bodyB: j.bodyB } });
      }
      return out;
    });
    const pivotOf = new Map<string, [number, number, number]>();
    const pivots: Record<string, [number, number, number]> = {};
    for (const p of a.parts) {
      const g = await resolvePartGeometry(p, project);
      const mesh = parseBinaryStl(g.stl);
      const explicit = Array.isArray(p.pivot) && p.pivot.length === 3 ? p.pivot as [number, number, number] : null;
      // Default: the anchor of the first joint that names this part — that IS
      // the axis the part is meant to turn or slide about — else the geometry's
      // own centre, which is what "spin it in place" means for a free body.
      const joint = jointsIn.find((j) => j.type !== 'gear' && (j.bodyA === p.name || j.bodyB === p.name));
      const anchor = joint ? (joint.bodyA === p.name ? joint.anchorA : joint.anchorB) : null;
      const pivot: [number, number, number] = explicit
        ?? (anchor && anchor.length === 3 ? anchor as [number, number, number] : boundingBoxCentre(mesh));
      pivotOf.set(p.name, pivot);
      pivots[p.name] = pivot.map((v) => +v.toFixed(4)) as [number, number, number];

      // The world pose this run STARTS from: the sanity pass below asks "is this
      // part at the machine?" about the scene a human would see at t=0.
      sceneSolids.push({
        name: p.name,
        triangles: Math.round(mesh.triVerts.length / 3),
        ...transformedAabb(
          boundingBoxOf(mesh),
          p.position as [number, number, number],
          p.rotation as [number, number, number] | undefined,
        ),
      });
      const rebased = rebaseMesh(mesh, pivot);
      const stl = writeBinaryStl(rebased, `motion part ${p.name} rebased on its pivot`);
      usedVersions.push(g.versionId);
      geometries.push({ name: p.name, stl });
      parts.push({
        name: p.name,
        stl,
        bodyType: p.bodyType as 'dynamic' | 'fixed' | 'kinematic',
        position: rebasedBodyPosition(p.position, pivot, p.rotation as [number, number, number] | undefined),
        rotation: p.rotation as [number, number, number] | undefined,
      });
    }
    const rebasedJoints = jointsIn.map((j) => {
      if (j.type === 'gear') return j;
      const pa = pivotOf.get(j.bodyA) ?? [0, 0, 0];
      const pb = pivotOf.get(j.bodyB) ?? [0, 0, 0];
      return {
        ...j,
        anchorA: [(j.anchorA as number[])[0]! - pa[0], (j.anchorA as number[])[1]! - pa[1], (j.anchorA as number[])[2]! - pa[2]],
        anchorB: [(j.anchorB as number[])[0]! - pb[0], (j.anchorB as number[])[1]! - pb[1], (j.anchorB as number[])[2]! - pb[2]],
      };
    });

    // ---- initial-assembly gate --------------------------------------------
    // Measured BEFORE anything moves (see assertAssembledAtStart for why a gap
    // detected after the warm-up is worthless): a scenario that is not assembled
    // is refused with the joint named, instead of producing a run that looks
    // healthy while describing a pose nobody designed.
    const initialGaps = assertAssembledAtStart(parts, rebasedJoints as unknown as MotionJointInput[]);

    const sourceVersionIds = collectVersions(usedVersions);

    // ---- geometry sanity (a FACT, not a verdict) --------------------------
    // Is every part actually AT the machine? r013 parked two 12-triangle cubes at
    // (500,500), reported "interference 0", and nothing said so. The criterion is
    // a RATIO (gap to the nearest part ÷ the part's own diagonal > 5), declared
    // below and reported with every line — a fixed distance would flag a big
    // machine's normal spacing and miss a tiny part lost in space.
    for (const solid of sceneSolids) {
      solid.connected = jointsIn.some((j) => j.bodyA === solid.name || j.bodyB === solid.name)
        || (a.oscillators ?? []).some((o) => o.body === solid.name)
        || a.drive?.body === solid.name;
    }
    const suspectList = suspectParts(sceneSolids);
    const suspectLines = formatSuspects(suspectList);
    // Only placement suspects (离群 / degenerate) are warnings; a simple box is a
    // note, and turning every plate into a warning would make the warning useless.
    const warnCount = suspectList.filter((x) => x.warn).length;
    const suspectWarn = warnCount > 0;

    // The run owns its geometry: parts are written where the panel can fetch
    // them per run (and where the keyframe renderer can import them).
    const run = await beginRun(runStore, {
      kind: 'motion',
      title: runSubject('motion', geometries.map((g) => g.name), sourceVersionIds)
        ?? `机构运动 · ${provenanceLabel(sourceVersionIds)}`,
    });
    for (const g of geometries) {
      await run.part(g.name, g.stl);
      stlFiles.push({ name: g.name, stlPath: join(run.dir, 'parts', `${g.name}.stl`) });
    }
    const report = await runMotion({
      parts,
      joints: rebasedJoints as never,
      drive: a.drive
        ? { ...a.drive, axis: a.drive.axis as [number, number, number] }
        : undefined,
      oscillators: (a.oscillators ?? []).map((o) => ({ ...o, axis: o.axis as [number, number, number] })),
      cycles: a.cycles,
      ...(a.scanJointPairs === true ? { scanJointPairs: true } : {}),
      recordParts: a.parts.map((p) => p.name).filter((n) => n !== a.drive?.body),
    });
    // Same facts in the stored report: a fact that only exists in the chat reply
    // is lost the moment another session opens the run.
    report.metrics.geometrySuspects = suspectLines;
    report.metrics.geometrySuspectRule = SUSPECT_RULE;
    report.metrics.geometrySuspectWarn = warnCount;
    await run.json('report.json', report);
    // Without this file a motion run is result-only: the joints/drive/placement
    // that produced it exist nowhere, so "re-run on the new version" means
    // reconstructing the mechanism by hand (this is exactly what blocked the
    // click-pen rotor refresh). Store the input as evidence too.
    await run.json('motion-spec.json', motionSpecOf(a, sourceVersionIds));
    await run.json('trajectory.json', { kind: 'motion', durationSec: report.durationSec, trajectory: report.trajectory });
    const { frames, warnings: renderWarnings } = await renderKeyframes(report as unknown as PhysicsReport, stlFiles, join(run.dir, 'frames'));
    // A render that emits WARNING/ERROR is not a render you may trust (see
    // renderKeyframes' header): surface it instead of attaching silent pictures.
    if (renderWarnings.length > 0) {
      report.metrics.jointViolations.push(...renderWarnings.slice(0, 3).map((w) => `render: ${w}`));
    }
    const keep = frames.slice(0, 4);
    const refs: { view: string; ref: unknown }[] = [];
    try {
      for (const f of keep) {
        const [ref] = await ctx.attachments.saveImages([{ data: f.png, mediaType: 'image/png', name: `motion-${f.view}` }]);
        if (ref) refs.push({ view: f.view, ref });
      }
    } catch (e) {
      report.metrics.jointViolations.push(`attachment save failed: ${String((e as Error).message)}`);
    }
    motionRefsForFinalize = { refs };
    const followerList = Object.values(report.metrics.followers ?? {});
    // DESIGN §21: 干涉不是"黄牌提醒"，是交付阻塞。机构里两个零件在运动中
    // 相互重叠 = 几何上不可制造（要么留间隙要么有过盈声明），直接 fail（红）。
    const interferenceBlocking = report.metrics.interferenceCount > 0;
    const samplingSatisfied = report.metrics.samplingSatisfied === true;
    // A geometry suspect is a WARNING, the way a compiler warns: the build
    // (run) succeeded, but the numbers describe something you probably did not
    // mean — a part parked 500mm away makes "0 interference" unearned. It is not
    // a failure either: a long link really can be far from its neighbours.
    const motionStatus: 'pass' | 'check' | 'fail' =
      interferenceBlocking ? 'fail'
        : !samplingSatisfied || suspectWarn ? 'check'
          : report.overallStatus === 'pass' ? 'pass' : 'check';
    await run.commit({
      title: runSubject('motion', geometries.map((g) => g.name), sourceVersionIds)
        ?? `机构运动 · ${provenanceLabel(sourceVersionIds)}`,
      sourceVersionIds,
      status: motionStatus,
      // The same mechanism at the same versions and the same drive is the same
      // question re-asked; a re-run supersedes the older answer instead of
      // leaving two equally-current motion runs (r002/r019 was exactly that).
      subject: `motion:${[...new Set(geometries.map((g) => g.name))].sort().join('+')}:` +
        `${sourceVersionIds.slice().sort().join('+')}:cycles${a.cycles ?? 2}`,
      // U14: enough to re-ask the same question (parts/joints/drive), not just the answer.
      request: { ...a },
      // Interference is a witness (the solid overlaps in a real pose) -> excluded.
      // Anchor drift / constraint violations mean the numbers are not trustworthy
      // -> difficult, never a clean bill. Insufficient sampling is the same kind
      // of statement: there was no pose to test, so "0 interference" is unearned.
      judgement: interferenceBlocking ? 'excluded'
        : (!samplingSatisfied || suspectWarn || report.metrics.jointViolations.length > 0 || report.metrics.maxJointDriftMm > 2
          || report.metrics.jointFitsUnresolved > 0 || report.metrics.excludedJointPairs.length > 0) ? 'difficult'
          : 'not-excluded',
      summary: (interferenceBlocking ? '❌ 不可交付 · ' : '') +
        (initialGaps.length ? `初始最大失配 ${Math.max(...initialGaps.map((g) => g.gapMm)).toFixed(2)}mm · ` : '') +
        `采样 ${report.metrics.interferenceChecks}/${24}${samplingSatisfied ? '' : '（不足，干涉未检查）'}` +
        ` · 干涉 ${report.metrics.interferenceCount} 次` +
        ((report.metrics.jointExemptions?.length ?? 0) > 0 ? ` · 豁免区 ${report.metrics.jointExemptions.length} 对` : '') +
        (report.metrics.jointFitsUnresolved > 0 ? ` · ⚠ 未声明配合 ${report.metrics.jointFitsUnresolved} 对` : '') +
        (followerList.length ? ` · 行程 ${followerList[0]!.travelMm.toFixed(1)}mm` : '') +
        (suspectWarn ? ` · ⚠ 几何疑点 ${warnCount}` : ''),
    });
    const blocking = interferenceBlocking
      ? report.metrics.interferenceEvents.slice(0, 6).map((e) =>
          `${e.partA}↔${e.partB} ${e.volumeMm3.toFixed(1)}mm³ @ t=${e.timeSec}s`)
      : [];
    return {
      overallStatus: motionStatus,
      blocking,
      ...(interferenceBlocking ? {
        deliverability: '❌ NOT DELIVERABLE — 零件在运动中相互重叠。要么修改几何留出间隙，' +
          '要么在装配契约中把该接口声明为有意过盈/预压（intent 严重级）。修复或声明之前，此机构不可交付。',
      } : {}),
      followers: report.metrics.followers,
      gears: report.metrics.gears ?? [],
      // Empty is the normal case; when it is not, the rule travels with it so the
      // reader can see the criterion, not just the verdict.
      geometrySuspects: suspectLines,
      geometrySuspectRule: SUSPECT_RULE,
      // "This run has no crank" is a fact about the run, not a missing field: the
      // schema cannot carry a null number (see maxSampleGapDeg below), so it is a
      // boolean. Without it, a prescribed-mover run is indistinguishable from one
      // whose crank was silently dropped.
      hasCrank: report.metrics.driveOmegaRadPerSec !== null,
      interferenceCount: report.metrics.interferenceCount,
      interferenceEvents: report.metrics.interferenceEvents,
      interferenceChecks: report.metrics.interferenceChecks,
      candidatePairs: report.metrics.candidatePairs,
      interferencePairChecks: report.metrics.interferencePairChecks,
      excludedJointPairs: report.metrics.excludedJointPairs,
      jointPairScan: report.metrics.jointPairScan,
      jointFitsUnresolved: report.metrics.jointFitsUnresolved,
      jointExemptions: report.metrics.jointExemptions,
      jointExemptRule: report.metrics.jointExemptRule,
      samplingSatisfied: report.metrics.samplingSatisfied,
      // The declared output schema is a number (not nullable); omit it when the
      // scenario has no drive, instead of encoding "no crank" as a magic value.
      ...(report.metrics.maxSampleGapDeg === null ? {} : { maxSampleGapDeg: report.metrics.maxSampleGapDeg }),
      maxJointDriftMm: report.metrics.maxJointDriftMm,
      closedLoop: report.metrics.closedLoop ?? false,
      loopJoints: report.metrics.loopJoints ?? [],
      // Measured BEFORE stepping (assertAssembledAtStart). It used to be computed and
      // thrown away, so a scenario 1.9mm from assembled passed under a 2mm tolerance with
      // no trace of how close it was (2026-10-23 audit, FIX-B2).
      initialJointGaps: initialGaps,
      jointToleranceMm: 2,
      jointViolations: report.metrics.jointViolations,
      keyframes: keep.map((f) => f.view),
      stepsRun: report.stepsRun,
      durationSec: report.durationSec,
      pivots,
      // The panel is the visual channel (client/playback.ts). Returning the run id
      // and naming the view is what lets the model POINT at the animation instead
      // of exporting one: the reducer session built a GIF renderer because nothing
      // in its context said the run could be played.
      runId: run.id,
      playback: PLAYBACK_HINT(run.id),
    };
  }

  registerTool(defineTool({
    name: 'generate_part',
    description:
      'Compile a part into a new version. Pass EITHER `scadCode` (OpenSCAD) OR `code` (CadQuery Python); exactly one is required. ' +
      'CadQuery scripts must leave a `result` (Workplane/Shape) or call `show_object(...)`; declare anchors with datum/datum_axis/datum_plane/datum_cyl (point first, same schema as OpenSCAD). ' +
      'OpenSCAD code is self-contained: $fn DEFAULTS to 64 and a top-level `$fn = …;` in your own code overrides it (a default, not a clamp — write 240+ when a Ø250 face needs the resolution). BOSL2 available when installed; declare datum("name",[x,y,z]) at top level in final world coordinates. G2: datum_axis/datum_plane/datum_cyl are (name, point, dir) — POINT FIRST; a swapped OpenSCAD positional call compiles silently and corrupts the contract. ' +
      'Renders are attached by default; trim with `views` on numeric iterations. CadQuery renders are produced by the shared STL→OpenSCAD path, never by VTK. ' +
      'The FIRST version of a part also gets a sampled wall screen (minWallMm + warning) — when several parts share a new feature (a slot, a snap, a thread), generate ONE representative, fix its screen, then generate the family; regenerating N parts after a shared defect costs N rounds.',
    parameters: {
      scadCode: {
        type: 'string',
        description: 'Complete OpenSCAD source code. Give this OR `code`, not both. Required for the OpenSCAD kernel.',
      },
      code: {
        type: 'string',
        description: 'Complete CadQuery Python authoring script. Give this OR `scadCode`, not both. Set `result = ...` or call `show_object(...)`; datum helpers share the assembly schema.',
      },
      userIntent: {
        type: 'string',
        required: true,
        description: 'One-line summary of what the part should look like, used in the version history.',
      },
      parentVersion: {
        type: 'string',
        description: 'Version id this iteration derives from, e.g. "v003". Must belong to the same part.',
      },
      part: {
        type: 'string',
        description:
          'Which part this version belongs to — the name the user would call it, e.g. "调焦轴". ' +
          'Human-readable (1–24 chars; spaces not underscores; no p003/v010, 测试/临时/最终/副本). ' +
          'ALWAYS pass this when iterating: it is what groups versions into one part in the panel. ' +
          'Omit only for a brand-new part with no parentVersion (a name is then derived from userIntent), ' +
          'or to inherit the parentVersion\'s part.',
      },
      name: {
        type: 'string',
        description: 'Alias for `part` (create_part calls its field `name`); prefer `part`.',
      },
      newPart: {
        type: 'boolean',
        description: 'Force a NEW part (default false). With several existing parts, you MUST pass `part` or `newPart: true`; the tool refuses to guess.',
      },
      views: {
        type: 'array',
        description:
          'Which render views to ATTACH (each attached image spends context image budget): subset of ["top","front","side","iso"]. ' +
          'Default: all four — right for a new shape or a shape change you need to SEE. ' +
          'For an iteration that only changes a number you will verify by measurement (a hole Ø, a length), pass ["iso"]. ' +
          'Pass [] to register the version with NO images attached — the panel still shows the geometry, so the human is not blinded.',
        items: { type: 'string' },
      },
      step: {
        type: 'boolean',
        description: 'CadQuery only: also write model.step and record BRepCheck provenance (optional; adds ~tens of KB and a STEP/STL consistency check).',
      },
      dryRun: {
        type: 'boolean',
        description: 'Compile + check WITHOUT saving: no version, no images, no part row. Reports watertight / bodies / bbox / min-wall (600 samples) and refuses to create anything. Use it when you want to probe geometry before spending a version.',
      },
      preflight: {
        type: 'boolean',
        description: 'Compile + check BEFORE saving: a version is written only when the mesh is watertight AND a single connected body; a sub-1.2mm wall is reported as a warning (legitimate thin ears must not be blocked). A refusal writes no version and no image. Default false preserves the current "failed rounds land in history" behavior.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          versionId: { type: 'string', description: 'Absent for dryRun and for a preflight refusal (saved=false).' },
          saved: { type: 'boolean', required: true, description: 'True when a version was written. dryRun and preflight refusals are false.' },
          dryRun: { type: 'boolean' },
          preflight: {
            type: 'object', additionalProperties: false,
            properties: {
              ok: { type: 'boolean', required: true },
              watertight: { type: 'boolean', required: true },
              bodies: { type: 'integer', required: true },
              minWallMm: { type: 'number' },
              minWallAtMm: { type: 'array', items: { type: 'number' } },
              thresholdMm: { type: 'number', required: true },
            },
          },
          success: { type: 'boolean', required: true },
          errors: { type: 'array', required: true, items: { type: 'string' } },
          warnings: { type: 'array', required: true, items: { type: 'string' } },
          durationMs: { type: 'integer', required: true },
          views: { type: 'array', required: true, items: { type: 'string' } },
          sizeMm: { type: 'array', items: { type: 'number' }, description: 'Bounding-box size [x,y,z] mm.' },
          bboxMin: { type: 'array', items: { type: 'number' } },
          bboxMax: { type: 'array', items: { type: 'number' } },
          watertight: { type: 'boolean', description: 'False = open surface: fix before any downstream check.' },
          triangles: { type: 'integer' },
          shells: { type: 'integer' },
          kernel: { type: 'string', description: 'openscad | cadquery — which authoring engine produced this version.' },
          step: { type: 'boolean', description: 'True when model.step was written for this version.' },
          errorCode: { type: 'string', description: 'Provider failure class (e.g. cadquery_pack_missing).' },
          fix: { type: 'string', description: 'Concrete fix for errorCode.' },
          minWallMm: { type: 'number', description: 'First version only: thinnest sampled wall (in-process TS screen, 600 samples). Below 1.2mm the reply says to fix the representative before generating its family.' },
          minWallAtMm: { type: 'array', items: { type: 'number' }, description: 'Where that thinnest wall was found (first version only).' },
          part: { type: 'string', required: true, description: 'The part this version belongs to.' },
        },
      },
      render: (_args: unknown, value: unknown) => [{
        type: 'text',
        text: JSON.stringify(value),
      }],
    },
    timeoutMs: 120_000,
    async execute(args: unknown, exec: unknown): Promise<GeneratePartResult> {
      const a = args as GeneratePartArgs;
      const scad = a.scadCode?.trim();
      const cqCode = a.code?.trim();
      if (!scad && !cqCode) throw new Error('generate_part: pass either scadCode (OpenSCAD) or code (CadQuery)');
      if (scad && cqCode) throw new Error('generate_part: pass scadCode OR code, not both');
      const kernel = cqCode ? 'cadquery' as const : 'openscad' as const;
      if (a.step && kernel !== 'cadquery') throw new Error('generate_part: step is only available with code (CadQuery)');
      const source = (cqCode ?? scad)!;
      if (a.dryRun && a.preflight) throw new Error('generate_part: pass dryRun OR preflight, not both');
      const probeMode = a.dryRun === true || a.preflight === true;
      const reportPart = a.part ?? derivePartName(a.userIntent);
      const project = await allStores(exec);
      const { store, partStore } = project;
      // Fail before a compile is spent: a NEW declared part is the human-facing
      // name. An existing part keeps whatever legacy name it was created with.
      if (a.part?.trim() && !(await findPartByName(partStore, a.part.trim()))) {
        assertPartName(a.part, 'generate_part');
      }
      // Design agreement gate: the first generated part type is free; before a
      // SECOND distinct generated part type the project must have a ready
      // agreement. Variants, dryRun and preflight do not trigger it.
      if (!probeMode && await generateTargetsNewPart(project, a)) {
        await assertAgreementForNewPart(project, {
          isNewPart: true,
          targetName: a.part?.trim() || a.name?.trim() || reportPart,
        });
      }
      // Serialize compile+save per project. Two parallel generate calls used to
      // run the same Python worker and share module state: v066/v067 came back
      // with each other's geometry (v066 was the base, v067 the P-knuckle) and
      // the version index labelled them upper/lower. The lock is cross-process
      // and covers only this project's generation, not the whole store.
      const result = await withFileLock(join(project.cwd, '.cad-generate.lock'), () =>
        probeMode
          ? compileStlOnly(source, { kernel, step: a.step === true })
          : compileAndRender(source, { kernel, step: a.step === true }));
      if (!probeMode && result.success && kernel === 'cadquery' && (result.renders?.length ?? 0) === 0 && result.stl) {
        // CadQuery returns geometry, not pictures. The shared renderer is the
        // STL→OpenSCAD path (no VTK in the CQ pack); a render failure is a
        // warning, never a reason to pretend the version was seen.
        try {
          const renderDir = await mkdtemp(join(tmpdir(), 'cad-cq-render-'));
          const stlPath = join(renderDir, 'model.stl');
          await writeFile(stlPath, result.stl);
          result.renders = await renderStlViews(stlPath);
          await rm(renderDir, { recursive: true, force: true }).catch(() => {});
        } catch (error) {
          result.warnings.push(`CadQuery render fallback failed: ${String((error as Error)?.message ?? error)}`);
        }
      }
      if (!result.success) {
        if (probeMode) {
          // A dry run / refused preflight creates nothing: no version, no image,
          // no part row. The provider's error is returned as-is.
          return {
            saved: false, success: false, part: reportPart, kernel,
            ...(a.dryRun ? { dryRun: true } : {}),
            ...(result.errorCode ? { errorCode: result.errorCode } : {}),
            ...(result.fix ? { fix: result.fix } : {}),
            errors: result.errors, warnings: result.warnings,
            durationMs: result.durationMs, views: [],
          };
        }
        // A failed round still lands on the part: the error is part of its history.
        const part = await resolvePartForGeneration(a, project);
        const parentVersion = a.parentVersion ?? part.versionIds.at(-1);
        const versionId = await saveVersion(store, {
          ...(kernel === 'cadquery'
            ? { sourceCode: source, sourceFile: 'model.py', backend: { kernel, version: result.meta?.version ?? null } }
            : { scadCode: source }),
          userIntent: a.userIntent,
          parentVersion: parentVersion ?? null,
          partId: part.id,
          datums: result.datums,
          datumSet: result.datumSet,
        });
        await attachVersion(partStore, part.id, versionId);
        return {
          versionId, saved: true, success: false, part: part.name, kernel,
          ...(result.errorCode ? { errorCode: result.errorCode } : {}),
          ...(result.fix ? { fix: result.fix } : {}),
          errors: result.errors, warnings: result.warnings,
          durationMs: result.durationMs, views: [],
        };
      }
      // ---- preflight gate -------------------------------------------------
      let preflightReport: GeneratePartResult['preflight'];
      // The compiled STL is the contract here: a version that is not watertight,
      // or that is several disconnected bodies, is not a part. Min wall is a
      // warning because legitimate thin ears exist; callers who need it hard can
      // check the number before saving.
      if (probeMode) {
        const parsed = result.stl ? parseBinaryStl(result.stl) : null;
        const watertight = parsed ? isWatertight(parsed).watertight : false;
        const bodies = parsed ? shellCount(parsed) : 0;
        const bbox = parsed ? boundingBoxOf(parsed) : null;
        const sizeMm = bbox
          ? [bbox.max[0] - bbox.min[0], bbox.max[1] - bbox.min[1], bbox.max[2] - bbox.min[2]].map((v) => +v.toFixed(2))
          : undefined;
        let minWallMm: number | undefined;
        let minWallAtMm: number[] | undefined;
        try {
          if (result.stl) {
            const screen = await preflightWallFromStl(result.stl);
            minWallMm = screen.minWallMm;
            minWallAtMm = screen.minWallAtMm;
          }
        } catch (e) {
          result.warnings.push(`preflight wall screen unavailable: ${String((e as Error).message ?? e)}`);
        }
        const errors: string[] = [];
        if (!watertight) errors.push('mesh is NOT watertight (open surface) — fix before saving a version');
        if (bodies > 1) errors.push(`${bodies} disconnected bodies in one version — a part must be one connected solid; union them or model separate parts`);
        if (minWallMm !== undefined && minWallMm < 1.2) {
          const where = minWallAtMm ? ` @ [${minWallAtMm.map((n) => +n.toFixed(2)).join(', ')}]` : '';
          result.warnings.push(`preflight wall: thinnest ${minWallMm}mm${where} < 1.2mm — allowed, but fix the representative before generating its family`);
        }
        const ok = errors.length === 0;
        preflightReport = {
          ok, watertight, bodies, thresholdMm: 1.2,
          ...(minWallMm !== undefined ? { minWallMm } : {}),
          ...(minWallAtMm ? { minWallAtMm } : {}),
        };
        if (!ok || a.dryRun) {
          return {
            saved: false, success: ok, part: reportPart, kernel,
            ...(a.dryRun ? { dryRun: true } : {}),
            errors, warnings: result.warnings, durationMs: result.durationMs, views: [],
            ...(sizeMm ? { sizeMm } : {}),
            ...(bbox ? { bboxMin: bbox.min.map((v) => +v.toFixed(2)), bboxMax: bbox.max.map((v) => +v.toFixed(2)) } : {}),
            ...(parsed ? { watertight, triangles: parsed.triVerts.length / 3, shells: bodies } : {}),
            ...(minWallMm !== undefined ? { minWallMm } : {}),
            ...(minWallAtMm ? { minWallAtMm } : {}),
            preflight: preflightReport,
          };
        }
        // Preflight passed: render from the STL we already compiled (no second
        // compile), then fall through to the normal save path.
        try {
          const renderDir = await mkdtemp(join(tmpdir(), 'cad-preflight-render-'));
          const stlPath = join(renderDir, 'model.stl');
          await writeFile(stlPath, result.stl!);
          result.renders = await renderStlViews(stlPath);
          await rm(renderDir, { recursive: true, force: true }).catch(() => {});
        } catch (e) {
          result.warnings.push(`preflight render failed: ${String((e as Error).message ?? e)}`);
        }
      }
      const part = await resolvePartForGeneration(a, project);
      // Anchors are part of what a version means: dropping them makes every
      // interface that names one stop resolving. Saving is still allowed (a
      // deliberate rename must be possible), but it cannot be silent.
      const incomingAnchors = result.datumSet ? datumNames(result.datumSet) : [];
      const drift = await datumDriftForPart(store, part.id, incomingAnchors);
      if (drift) {
        result.warnings.push(
          `anchors missing: ${drift.missing.join(', ')} — last declared on ${drift.versionId}. ` +
          'Interfaces naming them will stop resolving; add datum(...) to the source or call cad_assembly({ action: "datums" }) afterwards.',
        );
      }
      // Persist the measured solidity, not an assumption: absent `solid` means
      // true in the manifest, so a non-manifold save would otherwise be
      // indistinguishable from a closed one.
      let measuredSolid: boolean | undefined;
      if (result.stl) {
        try { measuredSolid = (await weldToSolid(parseBinaryStl(result.stl))).ok; } catch { measuredSolid = false; }
      }
      const parentVersion = a.parentVersion ?? part.versionIds.at(-1);
      const versionId = await saveVersion(store, {
        ...(kernel === 'cadquery'
          ? {
              sourceCode: source,
              sourceFile: 'model.py',
              backend: { kernel, version: result.meta?.version ?? null },
              ...(result.step ? { step: result.step, brepValid: result.meta?.brepValid, brepToleranceMm: result.meta?.toleranceMm } : {}),
            }
          : { scadCode: source }),
        stl: result.stl,
        ...(measuredSolid === false ? { solid: false } : {}),
        renders: result.renders,
        userIntent: a.userIntent,
        parentVersion: parentVersion ?? null,
        partId: part.id,
        datums: result.datums,
        datumSet: result.datumSet,
      });
      await attachVersion(partStore, part.id, versionId);

      // The unified validation entry is not dead code: every authored version
      // gets the STL/datums check here, and a CadQuery STEP gets its hash +
      // read-back check immediately rather than at export time. `step_missing`
      // is noise for an OpenSCAD version (STEP is optional), so it is filtered.
      try {
        const validation = await validateVersionGeometry(store, versionId, { requireStep: kernel === 'cadquery' && a.step === true });
        for (const issue of validation.issues) {
          if (issue.code === 'step_missing') continue;
          result.warnings.push(`geometry validation: [${issue.code}] ${issue.message}`);
        }
      } catch (error) {
        result.warnings.push(`geometry validation skipped: ${String((error as Error)?.message ?? error)}`);
      }

      // View selection: every attached image spends the session's image budget.
      // An explicit [] means "register the version, attach no image" — that is a
      // legitimate choice for a numeric iteration, and the panel still loads
      // model.stl. Omitted views keep the all-four shape-review default. The
      // review gate (review_visual) is a separate, per-version record; it is not
      // inferred from images and is not forced here.
      const selection = selectAttachedViews(result.renders, a.views);
      if (selection.warning) result.warnings.push(selection.warning);
      // G5: say the binding OUT LOUD in the turn that wrote it — a wrong bind
      // (roberval: corpus landed at the repo root) used to be silent forever.
      const bindNotice = takeBindingNotice(exec);
      if (bindNotice) result.warnings.push(bindNotice);
      const attachedRenders = selection.attached;

      // Persist renders as durable model-visible attachments.
      const refs: { view: string; ref: unknown }[] = [];
      try {
        for (const r of attachedRenders) {
          const [ref] = await ctx.attachments.saveImages([{
            data: r.png,
            mediaType: 'image/png',
            name: `${versionId}-${r.view}`,
          }]);
          if (ref) refs.push({ view: r.view, ref });
        }
      } catch (e) {
        result.warnings.push(`attachment save failed: ${String((e as Error).message)}`);
      }
      pendingRenderRefs.set(versionId, refs);

      // Scale, in numbers, next to the pictures. The four views carry no axes,
      // no grid and no dimension text, so a model comparing them cannot tell a
      // 4mm boss from a 40mm one; the bounding box is the cheapest honest fix
      // and it costs no extra render.
      const parsed = result.stl ? parseBinaryStl(result.stl) : null;
      const bbox = parsed ? boundingBoxOf(parsed) : null;
      const sizeMm = bbox
        ? [bbox.max[0] - bbox.min[0], bbox.max[1] - bbox.min[1], bbox.max[2] - bbox.min[2]].map((v) => +v.toFixed(2))
        : null;

      // Mesh truth, computed HERE so the model never has a reason to skip the
      // check. microscope3's gear shaft shipped a non-closed, wrong-toothed
      // mesh through nine versions because nothing at generation time said
      // "this is not a solid"; the error was only caught when a human zoomed
      // into a panel screenshot.
      const watertight = parsed ? isWatertight(parsed).watertight : undefined;
      if (watertight === false) {
        result.warnings.push(
          'mesh is NOT watertight (open surface) — every later geometric check ' +
          '(interference, clearance, closest-point) runs on a false premise until this is fixed',
        );
      }
      if ((parsed ? shellCount(parsed) : 0) > 1) {
        result.warnings.push(
          `DISCIPLINE (DESIGN §18): ${shellCount(parsed!)} disconnected bodies in one version — a part must be a ` +
          'single connected solid. Either union the fragments in OpenSCAD, or model them as SEPARATE parts. ' +
          `Run measure(kind="part") to see where each body sits (it reports bodies, bodySizes, bodyCenters).`,
        );
      }

      // REPRESENTATIVE-FIRST. The first version of a part is the representative a
      // family inherits its shared feature from (a slot, a snap, a thread). Screen
      // its walls HERE, in-process (TS path, ~60ms, no Python worker), so a
      // family-wide defect is visible before the siblings are generated. The
      // glucose sticks shipped v034-v037 with a 0.038mm lip because the screen
      // only ran after the whole family existed; v034 alone would have shown it.
      let minWallMm: number | undefined;
      let minWallAtMm: number[] | undefined;
      if (!a.parentVersion) {
        // PROCESS-AWARE: the 600-ray / 1.2 mm screen is additive's ruler. A CNC,
        // turned or laser-cut part must not be judged by it. With no declared
        // process the honest answer is to skip and say so — never assume FDM
        // because the previous project happened to be FDM.
        const family = await processFamilyForPart(project, part.name, versionId);
        if (family === 'additive') {
          try {
            const screen = await checkPrintability(store, {
              versionId, wallMinMm: 1.2, overhangDeg: 45, samples: 600,
            });
            minWallMm = screen.minWallMm;
            minWallAtMm = screen.minWallAtMm;
            if (minWallMm !== undefined) {
              const where = minWallAtMm ? ` @ [${minWallAtMm.map((n) => +n.toFixed(2)).join(', ')}]` : '';
              result.warnings.push(
                minWallMm < 1.2
                  ? `first-version additive wall screen: thinnest ${minWallMm}mm${where} < 1.2mm — ` +
                    'fix this representative before generating parts that share the feature'
                  : `first-version additive wall screen: thinnest ${minWallMm}mm${where}`,
              );
              if (minWallMm > 0 && minWallMm < 0.1) {
                result.warnings.push(
                  `geometry sanity: thinnest ${minWallMm}mm is far below any normal process (0.1mm gross floor) — ` +
                  'this is more likely a units/parameter/generation error than a printability limit; inspect the generator before changing the profile',
                );
              }
            }
          } catch (e) {
            result.warnings.push(`first-version additive wall screen unavailable: ${String((e as Error).message ?? e)}`);
          }
        } else {
          result.warnings.push(
            `first-version wall screen skipped: process is ${family ?? 'not declared'} — the 1.2mm screen is additive-specific; ` +
            'assign the process in the BOM and run the matching cad_check evaluator (cnc / turning / sheet2d / edm)',
          );
        }
      }

      result.warnings.push(...await deliveryGapWarnings(project));
      return {
        versionId, saved: true, success: true, kernel,
        ...(result.step ? { step: true } : {}),
        part: part.name,
        errors: [], warnings: result.warnings,
        durationMs: result.durationMs,
        views: attachedRenders.map((r) => r.view),
        ...(minWallMm !== undefined ? { minWallMm } : {}),
        ...(minWallAtMm ? { minWallAtMm } : {}),
        ...(sizeMm ? { sizeMm } : {}),
        ...(bbox ? { bboxMin: bbox.min.map((v) => +v.toFixed(2)), bboxMax: bbox.max.map((v) => +v.toFixed(2)) } : {}),
        ...(parsed
          ? {
              watertight,
              triangles: parsed.triVerts.length / 3,
              shells: shellCount(parsed),
            }
          : {}),
        ...(preflightReport ? { preflight: preflightReport } : {}),
      };
    },
    finalizeContent(_exec, result) {
      const value = (result as { value?: GeneratePartResult }).value;
      if (!value?.versionId) return undefined;
      const versionId = value.versionId;
      const refs = pendingRenderRefs.get(versionId) ?? [];
      pendingRenderRefs.delete(versionId);
      const scale = value.sizeMm
        ? `Model size ${value.sizeMm.join(' × ')} mm (bbox min [${(value.bboxMin ?? []).join(', ')}] → max [${(value.bboxMax ?? []).join(', ')}]). `
        : '';
      const truth = value.watertight === false
        ? `⚠️ NOT WATERTIGHT (${value.shells} shell(s)) — fix the mesh before assembling, measuring or simulating; on an open surface every later number is a lie. `
        : '';
      const warns = (value.warnings ?? []).filter((w) => !w.startsWith('attachment save')).join(' ');
      const blocks: unknown[] = [{
        type: 'text',
        text: `Version ${value.versionId} saved to part "${value.part}". ` + scale + truth +
          `Attached render views in order: ${refs.map((r) => r.view).join(', ') || 'none'} ` +
          '(no axes or dimensions are drawn on them — use the size above, or measure_* for anything with a tolerance). ' +
          (warns ? warns : ''),
      }];
      for (const r of refs) {
        blocks.push({ type: 'image', attachment: r.ref });
      }
      return blocks as never;
    },
  }), { id: 'cad_part', action: 'generate' });

  // --- create_part: name a part before any geometry exists -------------------
  //
  // The part is the browse axis (versions and runs hang under it). Creating one
  // before the first version is the "git init" moment: it lets the human point
  // at a subject ("我们做一个调焦轴") while the geometry is still being argued
  // about. When geometry does exist, generate_part's own `part` argument creates
  // the part implicitly — this tool is not a prerequisite.
  registerTool(defineTool({
    name: 'create_part',
    description:
      'Name a part before any geometry exists; idempotent. generate_part creates a part automatically, so call this only to open a subject the user has merely talked about. A retired name is refused (it is reserved history): un-retire it with retire_part undo, or pick a new name.',
    parameters: {
      name: {
        type: 'string',
        required: true,
        description: 'The name a human would call it, e.g. "调焦轴". Used as the part label in the panel. 1–24 chars; spaces not underscores; no p003/v010, 测试/临时/最终/副本, or file names.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          partId: { type: 'string', required: true },
          name: { type: 'string', required: true },
          created: { type: 'boolean', required: true, description: 'false when the name already existed.' },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args: unknown, exec: unknown) {
      const a = args as { name: string };
      const { partStore } = await allStores(exec);
      if (!a?.name?.trim()) throw argError('create_part', 'name', 'is required (a non-empty string)', 'a display name, e.g. "吊盘架" — it becomes the part name everywhere',
          { example: 'create_part({ name: "吊盘架" })', received: a?.name });
      const existing = await findPartByName(partStore, a.name);
      if (existing) {
        if (isPartRetired(existing)) {
          throw new Error(
            `create_part: "${existing.name}" (${existing.id}) is retired — its name stays reserved. ` +
            'Un-retire it (retire_part { undo: true }), or pick a different name.',
          );
        }
        return { partId: existing.id, name: existing.name, created: false };
      }
      const declared = assertPartName(a.name, 'create_part');
      const part = await createUniquePart(partStore, declared, 'agent');
      return { partId: part.id, name: part.name, created: true };
    },
  }), { id: 'cad_part', action: 'create' });

  // --- rename_part: fix a working label without inventing a new identity ----
  //
  // The naming convention is enforced on creation, but existing corpora carry
  // names written before it (`测试-凳面`, `hook_body`). Deleting and re-creating
  // would lose versions and runs; renaming keeps the same `pNNN`, so every
  // version, run and assembly node still points at the same part. What does NOT
  // move: historical run titles and contract node labels — they recorded the
  // name at the time, and rewriting them would rewrite evidence.
  registerTool(defineTool({
    name: 'rename_part',
    description:
      'Rename an active part. The new name must be human-readable — the same convention create_part/generate/import enforce: the words a person would say, e.g. "凳面", "输出齿轮", "M5×16 内六角螺钉"; no p003/v010, no underscores, no 测试/临时/最终/副本. ' +
      'Renaming keeps the part id, so versions, runs and assembly nodes still point at it; historical run titles and contract node labels keep the name they recorded. A retired part keeps its name as history.',
    parameters: {
      part: { type: 'string', required: true, description: 'Current part name or id, e.g. "测试-凳面" or "p003".' },
      name: { type: 'string', required: true, description: 'New human-readable name, e.g. "凳面".' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          partId: { type: 'string', required: true },
          previousName: { type: 'string', required: true },
          name: { type: 'string', required: true },
          changed: { type: 'boolean', required: true, description: 'false when the new name equals the current one.' },
          effect: { type: 'string', required: true, description: 'What changed, in one sentence.' },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args: unknown, exec: unknown) {
      const a = args as { part?: string; name?: string };
      if (!a?.part?.trim()) {
        throw argError('rename_part', 'part', 'is required', 'the current part name or id',
          { example: 'rename_part({ part: "测试-凳面", name: "凳面" })', received: a?.part });
      }
      if (!a?.name?.trim()) {
        throw argError('rename_part', 'name', 'is required', 'the new human-readable name',
          { example: 'rename_part({ part: "测试-凳面", name: "凳面" })', received: a?.name });
      }
      const declared = assertPartName(a.name, 'rename_part');
      const { partStore } = await allStores(exec);
      const ref = a.part.trim();
      const entry = (await findPartByName(partStore, ref)) ?? (await findPartById(partStore, ref));
      if (!entry) {
        const known = await listParts(partStore);
        throw argError('rename_part', 'part', 'does not match any part',
          'a current part name or id from the picker / parts manifest',
          { example: `rename_part({ part: "${known[0]?.name ?? '底座'}", name: "底座" })`, received: { given: ref, knownParts: known.slice(0, 8).map((p) => p.name) } });
      }
      if (entry.retiredAt) {
        throw new Error(
          `rename_part: "${entry.name}" (${entry.id}) is retired — a retired part keeps its name as history. ` +
          'Un-retire it first if the retirement was a mistake.',
        );
      }
      if (entry.name === declared) {
        return { partId: entry.id, previousName: entry.name, name: entry.name, changed: false, effect: 'the part already has this name; nothing changed' };
      }
      try {
        await renamePart(partStore, entry.id, declared);
      } catch (error) {
        throw new Error(`rename_part: ${String((error as Error)?.message ?? error)}`);
      }
      return {
        partId: entry.id,
        previousName: entry.name,
        name: declared,
        changed: true,
        effect: 'renamed; versions, runs and assembly nodes still point at the same part id, and historical titles keep the old label',
      };
    },
  }), { id: 'cad_part', action: 'rename' });

  // --- request_review: ask for attention, never take it ---------------------
  //
  // The queue exists because the panel must not move under the human: an agent
  // that finds something appends an item and stops. The limits are declared in
  // src/host/review-queue.ts (3/call, 6 calls/10 min, 20 unread, same target
  // merges). Refusals are returned as data, not thrown, because "the queue is
  // full" is a normal answer the agent should adapt to.
  registerTool(defineTool({
    name: 'request_review',
    description:
      'Ask the human to look at something (a version, a run, a part) or to consider a rollback — queued, never a popup. '
      + 'The panel badges the queue; the human opens it when they choose. Limits: 3 items per call, 6 calls per 10 minutes, '
      + '20 unread; repeating the same target within 10 minutes updates that item instead of adding another.',
    parameters: {
      items: {
        type: 'array',
        required: true,
        description: 'Up to 3 items. Each is one thing to look at, with a one-line title.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            title: { type: 'string', required: true, description: 'One line: what to look at, e.g. "间隙 0 但行程只有 4.8mm".' },
            body: { type: 'string', description: 'Why it matters / what to check. Kept short — this is a queue entry, not a report.' },
            target: { type: 'string', description: 'Address the panel can open: v029 / r041 / p005 / u:relative/path.stl.' },
            kind: {
              type: 'string',
              enum: ['view', 'revert'],
              description: 'view = "look at this"; revert = "consider rolling back TO this version". Approval creates a NEW version; history is never rewritten.',
            },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          queued: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: { id: { type: 'string', required: true }, title: { type: 'string', required: true } },
            },
          },
          merged: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: { id: { type: 'string', required: true }, title: { type: 'string', required: true } },
            },
          },
          dropped: { type: 'integer', required: true },
          unread: { type: 'integer', required: true },
          rateLimited: {
            type: 'object', additionalProperties: false,
            properties: {
              reason: { type: 'string', required: true },
              retryAfterSec: { type: 'integer', required: true },
              pending: { type: 'integer', required: true },
            },
          },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const v = value as {
          queued: { id: string; title: string }[]; merged: { id: string; title: string }[];
          dropped: number; unread: number;
          rateLimited?: { reason: string; retryAfterSec: number; pending: number };
        };
        const parts = [
          v.queued.length ? `已排队 ${v.queued.length} 条（${v.queued.map((q) => `${q.id} ${q.title}`).join('；')}）` : '未新增条目',
          v.merged.length ? `${v.merged.length} 条与近 10 分钟内的同一目标合并` : '',
          v.dropped ? `${v.dropped} 条超出单次 3 条上限、未排队` : '',
          `队列未读 ${v.unread} 条`,
          v.rateLimited
            ? v.rateLimited.reason === 'queue_full'
              ? '队列已满（20 条未读）：人先清一轮再请求'
              : `被限流：${v.rateLimited.retryAfterSec}s 后可再请求（当前 ${v.rateLimited.pending} 条未读）`
            : '',
        ].filter(Boolean);
        return [{ type: 'text', text: parts.join('；') + '。' }];
      },
    },
    async execute(args: unknown, exec: unknown) {
      const a = args as { items?: { title?: string; body?: string; target?: string; kind?: string }[] };
      const items = Array.isArray(a?.items) ? a.items : [];
      if (items.length === 0) {
        throw argError('request_review', 'items', 'is required and must not be empty',
          'one entry per thing the human should look at', { example: 'request_review({ items: [{ title: "看这次间隙", target: "r041" }] })', received: a?.items });
      }
      const stores = await allStores(exec);
      // An address that resolves to nothing is noise in a queue: reject it here,
      // where the caller can still fix it, instead of parking a dead link.
      for (const it of items) {
        const target = String(it?.target ?? '').trim();
        if (!target || !/^[vrp]\d{3,}$/.test(target)) continue;
        if (!(await storeFor(stores).resolve(target))) {
          // The id itself rides in `received`: `argError` appends it, and the lint
          // requires the four leading arguments to be plain literals.
          throw argError('request_review', 'items', 'a target does not resolve in this project',
            'use a vNNN / rNNN / pNNN that exists here (ask list_* or use the id a tool just returned)',
            { example: 'request_review({ items: [{ title: "看这次间隙", target: "r041" }] })', received: target });
        }
      }
      return await enqueueReviews(stores.root, items.map((it) => ({
        kind: it?.kind === 'revert' ? 'revert' as const : 'view' as const,
        title: String(it?.title ?? ''),
        body: String(it?.body ?? ''),
        target: it?.target ? String(it.target).trim() : null,
      })));
    },
  }), { id: 'cad_session', action: 'review' });

  // --- import_part: an external file becomes a first-class version ----------
  //
  // WHY A VERSION AND NOT A REFERENCE. Every tool here takes a `versionId` and
  // reads `versions/vNNN/model.stl`. Landing an import as a version is what
  // makes "someone else's part" usable by measure_part / render_part /
  // validate_assembly / check_assembly / simulate_* with no special case
  // anywhere — and what makes it reviewable in the panel like anything else. A
  // side channel ("external model reference") would have forced all eleven
  // consumers to learn about a second kind of geometry, which is how a
  // capability turns into eleven special cases.
  //
  // WHY IT REFUSES THINGS. An import that quietly accepts a mesh with holes
  // makes every downstream number a lie, and this harness's entire claim is
  // that its numbers are not lies. So the default is: prove it is a closed
  // solid, or store nothing. `allowNonSolid` is the escape hatch for looking at
  // broken geometry, and it brands the version so the geometric tools refuse it
  // out loud instead of measuring a shape that is not a body.

  interface ImportPartArgs {
    file: string;
    part?: string;
    /** Alias for `part` (create_part calls its field `name`); prefer `part`. */
    name?: string;
    /** Force a NEW part even if a same-name part exists (default false: iterate). */
    newPart?: boolean;
    parentVersion?: string;
    userIntent?: string;
    unit?: Unit;
    scale?: number;
    /** Extrusion depth (mm) for DXF 2D closed profiles. */
    depthMm?: number;
    /** Tessellation tolerances for STEP/3MF (ignored for STL/DXF). */
    tolLinear?: number;
    tolAngular?: number;
    datums?: DatumInput[];
    allowNonSolid?: boolean;
    render?: boolean;
    /** Opt-in FDM wall screen; default false because import is process-neutral. */
    wallScreen?: boolean;
    /** Standard-parts identity; recorded on the version (see library.ts). */
    libraryRef?: LibraryRef;
    /**
     * Internal only: preview renders read this STL instead of the imported
     * bytes. Library import passes the catalogue `visual` artifact here while
     * storing the `fit` version — display and contract never choose at runtime.
     */
    renderFile?: string;
  }

  interface ImportPartResult {
    versionId: string;
    part: string;
    /** True when this import started a NEW part (no part/name match). */
    partCreated: boolean;
    /** How the part was chosen: declared name, file-name match, the only part, or new. */
    partSource: 'declared' | 'name' | 'only' | 'new';
    format: string;
    solid: boolean;
    watertight: boolean;
    repaired: string[];
    triangles: number;
    shells: number;
    genus: number;
    volumeMm3: number;
    sizeMm: number[];
    unit: string;
    scaleApplied: number;
    sha256: string;
    sourcePath: string;
    datums: string[];
    warnings: string[];
    durationMs: number;
    views: string[];
    /** First-import wall screen (600 samples); absent when unavailable/opted out. */
    minWallMm?: number;
    minWallAtMm?: number[];
  }

  /** Shared by the tool and POST /api/cad/import — one implementation, two doors. */
  async function importPartJob(a: ImportPartArgs, project: ProjectStores): Promise<ImportPartResult> {
    const started = Date.now();
    const { store, partStore } = project;
    if (!a?.file?.trim()) throw argError('import_part', 'file', 'is required', 'a path to an STL/3MF/STEP/DXF inside the session workspace (absolute, or relative to it)',
          { example: 'import_part({ file: "models/pan.stl" })', received: a?.file });

    let declaredPart = a.part?.trim() || a.name?.trim() || '';
    const fallbackName = deriveNameFromFile(a.file);
    const parts = await listActiveParts(partStore);
    const existingPart = a.newPart ? undefined : await findPartByName(partStore, declaredPart || fallbackName);
    // A legacy part may keep its name; only a NEW declaration is gated.
    if (declaredPart && !existingPart) declaredPart = assertPartName(declaredPart, 'import_part');
    if (existingPart && isPartRetired(existingPart)) {
      throw new Error(
        `import_part: part "${existingPart.name}" (${existingPart.id}) is retired — ` +
        'un-retire it first, or pass newPart: true for a new design.',
      );
    }
    // LAZY PATH: a project with exactly one part and no `part` argument is an
    // iteration of that part; with several parts, guessing would attach a
    // corrected export to the wrong version chain (the 14-parts dog run), so
    // refuse and list the candidates. `newPart: true` is the explicit long path.
    let lazyPart: PartEntry | undefined;
    let partSource: ImportPartResult['partSource'] = a.newPart ? 'new' : declaredPart ? 'declared' : existingPart ? 'name' : 'new';
    if (!declaredPart && !a.newPart && !existingPart) {
      if (parts.length === 1) {
        lazyPart = parts[0];
        partSource = 'only';
      } else if (parts.length > 1) {
        const choices = parts.map((p) => `"${p.name}" (${p.versionIds.at(-1) ?? 'no version'})`).join(', ');
        throw new Error(
          `import_part: no part given and the project has ${parts.length} parts: ${choices}. ` +
          'Pass part to iterate one, or newPart: true to create a new part.',
        );
      }
    }
    const part = await resolvePartForWrite({
      part: a.newPart ? undefined : declaredPart ?? lazyPart?.name,
      parentVersion: a.parentVersion,
      fallbackName: a.newPart && declaredPart ? declaredPart : fallbackName,
      reuseFallback: !a.newPart,
    }, project);
    const parentVersion = a.parentVersion ?? part.versionIds.at(-1);
    const partCreated = !existingPart && !lazyPart;

    const g = await importGeometry({
      file: a.file,
      cwd: project.cwd,
      unit: a.unit,
      scale: a.scale,
      depthMm: a.depthMm,
      tolLinear: a.tolLinear,
      tolAngular: a.tolAngular,
      allowNonSolid: a.allowNonSolid,
    });
    const datumSet = normalizeDatums(a.datums);

    // Renders come from the very bytes that are about to be stored (through a
    // temp file), so the picture and the version can never disagree.
    const warnings = [...g.warnings];
    let renders: { view: string; png: Uint8Array }[] = [];
    if (a.render !== false) {
      const tmp = await mkdtemp(join(tmpdir(), 'cad-import-'));
      try {
        const stlPath = join(tmp, 'model.stl');
        await writeFile(stlPath, a.renderFile ? await readFile(a.renderFile) : g.stl);
        renders = await renderStlViews(stlPath);
      } catch (e) {
        warnings.push(`render failed: ${String((e as Error).message)}`);
      } finally {
        await rm(tmp, { recursive: true, force: true }).catch(() => {});
      }
    }

    const versionId = await saveVersion(store, {
      stl: g.stl,
      renders,
      userIntent: a.userIntent?.trim() || `导入自 ${basename(g.resolvedPath)}`,
      parentVersion: parentVersion ?? null,
      partId: part.id,
      ...(datumSet ? { datumSet } : {}),
      ...(a.libraryRef ? { libraryRef: a.libraryRef } : {}),
      source: {
        kind: 'imported',
        file: g.resolvedPath,
        sha256: g.sha256,
        bytes: g.bytes,
        format: g.format,
        unit: g.unit,
        scale: g.appliedScale,
        repaired: g.repaired,
        at: new Date().toISOString(),
      },
      solid: g.solid,
    });
    await attachVersion(partStore, part.id, versionId);

    // The wall screen is computed HERE for the same reason generate's is: an
    // imported mesh is a candidate deliverable, and the caller should not have to
    // remember a second tool call to learn its thinnest wall. A failure (e.g. no
    // Python runtime) is a warning, never a silent pass.
    let minWallMm: number | undefined;
    let minWallAtMm: number[] | undefined;
    // OPT-IN on purpose: the 1.2 mm threshold and the ray screen are FDM's ruler.
    // Import is process-neutral — a CNC/laser/moulded part must not be judged by an
    // FDM screen it never declared. Process-specific checks live in cad_check
    // (printability / cnc / turning / sheet2d / edm), driven by the BOM process.
    if (a.wallScreen === true) {
      try {
        const screen = await checkPrintability(store, {
          versionId, wallMinMm: 1.2, overhangDeg: 45, samples: 600,
        });
        minWallMm = screen.minWallMm;
        minWallAtMm = screen.minWallAtMm;
        if (minWallMm !== undefined) {
          const where = minWallAtMm ? ` @ [${minWallAtMm.map((n) => +n.toFixed(2)).join(', ')}]` : '';
          warnings.push(
            minWallMm < 1.2
              ? `FDM wall screen (opt-in): thinnest ${minWallMm}mm${where} < 1.2mm`
              : `FDM wall screen (opt-in): thinnest ${minWallMm}mm${where}`,
          );
          if (minWallMm > 0 && minWallMm < 0.1) {
            warnings.push(
              `geometry sanity: thinnest ${minWallMm}mm is far below any normal process (0.1mm gross floor) — ` +
              'inspect the generator parameters/units before treating this as a printability limit',
            );
          }
        }
      } catch (e) {
        warnings.push(`FDM wall screen unavailable: ${String((e as Error).message ?? e)}`);
      }
    }
    if (partCreated && !declaredPart) {
      warnings.push(
        `created a new part "${part.name}" from the file name — pass part (or name) to add this revision to an existing part`,
      );
    }
    if (lazyPart) {
      warnings.push(
        `attached to the only part "${lazyPart.name}" (${part.versionIds.at(-1) ?? 'new'}); pass part to choose another`,
      );
    }
    warnings.push(...await deliveryGapWarnings(project));

    // Persist renders as durable model-visible attachments (same channel as
    // generate_part: the model must SEE an imported part, not just read about it).
    const refs: { view: string; ref: unknown }[] = [];
    try {
      for (const r of renders) {
        const [ref] = await ctx.attachments.saveImages([{
          data: r.png,
          mediaType: 'image/png',
          name: `${versionId}-${r.view}`,
        }]);
        if (ref) refs.push({ view: r.view, ref });
      }
    } catch (e) {
      warnings.push(`attachment save failed: ${String((e as Error).message)}`);
    }
    pendingRenderRefs.set(versionId, refs);

    const datumNames = datumSet
      ? [...datumSet.points, ...datumSet.axes, ...datumSet.planes, ...datumSet.cylinders].map((d) => d.name)
      : [];

    return {
      versionId,
      part: part.name,
      partCreated,
      partSource,
      format: g.format,
      solid: g.solid,
      watertight: g.watertight,
      repaired: g.repaired,
      triangles: g.triangles,
      shells: g.shells,
      genus: g.genus,
      volumeMm3: g.volumeMm3,
      sizeMm: g.boundingBoxMm.size,
      unit: g.unit,
      scaleApplied: g.appliedScale,
      sha256: g.sha256,
      sourcePath: g.resolvedPath,
      datums: datumNames,
      warnings,
      durationMs: Date.now() - started,
      views: renders.map((r) => r.view),
      ...(minWallMm !== undefined ? { minWallMm } : {}),
      ...(minWallAtMm ? { minWallAtMm } : {}),
    };
  }

  registerTool(defineTool({
    name: 'import_part',
    description:
      'Import an external STL (binary/ASCII, mm z-up), STEP/STP (OpenCASCADE tessellation) or 3MF (trimesh; a 3MF ' +
      'must contain ONE object — a plate of objects is refused, not stored as a multi-body part) or DXF (closed 2D ' +
      'profiles extruded by depthMm, or 3D mesh entities) as a new version of a part, so it can be measured, ' +
      'assembled and simulated like any generated part. STEP and 3MF carry their own units, honored and folded to ' +
      'mm; STL and DXF take the declared `unit`. ' +
      'This is the DEFAULT landing path for geometry produced outside generate_part: a file written ' +
      'straight to disk is invisible to the panel and to every tool, so anything the human must see ' +
      'or a check must address has to become a version. ' +
      'Runs the same truth engine on it and REFUSES a mesh that is not a closed solid unless allowNonSolid. ' +
      'IGES is not readable — re-export STEP or STL instead.',
    parameters: {
      file: {
        type: 'string',
        required: true,
        description: 'Path to the file; a relative path resolves against the project directory. The bytes are copied into the version, never referenced.',
      },
      part: {
        type: 'string',
        description: 'Which part to file it under (defaults to the file name; a repeated file name reuses that part). Re-importing a corrected export under the same part is how you iterate an imported part.',
      },
      name: {
        type: 'string',
        description: 'Alias for `part` (create_part calls its field `name`); prefer `part`.',
      },
      newPart: {
        type: 'boolean',
        description: 'Force a NEW part instead of iterating a same-name part (default false). With several existing parts, you MUST pass `part` or `newPart: true`; the tool refuses to guess.',
      },
      parentVersion: {
        type: 'string',
        description: 'Version id this import supersedes, e.g. "v003". Must belong to the same part. Default: the newest version of the resolved part.',
      },
      userIntent: {
        type: 'string',
        description: 'One-line summary for the version history; defaults to "导入自 <file>".',
      },
      unit: {
        type: 'string',
        description: 'The source file\'s unit as DECLARED by you: mm (default), cm, m or inch. STL carries no unit, so this is never inferred. STEP self-declares (mm only accepted); DXF $INSUNITS wins when set.',
      },
      scale: {
        type: 'number',
        description: 'Extra multiplier applied on top of unit, e.g. 0.5 for a half-scale model.',
      },
      depthMm: {
        type: 'number',
        description: 'Extrusion depth in mm for DXF 2D closed profiles, e.g. 10 for a 10mm plate. Required when a DXF has no 3D mesh entities; ignored otherwise.',
      },
      tolLinear: {
        type: 'number',
        description: 'Tessellation linear tolerance for STEP/3MF, mm (ignored for STL/DXF). Default is OpenCASCADE\'s ~0.01; lower = more triangles. Measured: 0.01 -> 3074 triangles, 0.002 -> 12254, volume differs <0.3%.',
      },
      tolAngular: {
        type: 'number',
        description: 'Tessellation angular tolerance for STEP/3MF, radians (ignored for STL/DXF). Lower = finer around curved faces.',
      },
      datums: {
        type: 'array',
        description: 'Anchors making the imported part an assembly interface endpoint (check_assembly addresses "<partId>.<datumName>"). Coordinates are in the file\'s own frame, after unit/scale.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string', required: true, description: 'Datum name, e.g. "内孔".' },
            kind: { type: 'string', description: 'point | axis | plane | cylinder. Omit to infer: bare point -> point, normal -> plane, dir -> axis, dir+radius -> cylinder.' },
            point: { type: 'array', required: true, description: '[x,y,z] mm.', items: { type: 'number' } },
            dir: { type: 'array', description: 'Direction (axis/cylinder).', items: { type: 'number' } },
            normal: { type: 'array', description: 'Normal (plane).', items: { type: 'number' } },
            radius: { type: 'number', description: 'Radius mm (cylinder; used by diameter-match).' },
          },
        },
      },
      allowNonSolid: {
        type: 'boolean',
        description: 'Store it even though it is not a closed solid (holes, T-junctions, inside-out winding); the geometric tools will then refuse this version. Default false.',
      },
      render: {
        type: 'boolean',
        description: 'Render four views into the conversation (default true, same views as generate_part).',
      },
      wallScreen: {
        type: 'boolean',
        description: 'Opt-in FDM wall screen (600 samples). Default FALSE: import is process-neutral. Pass true only when this part is FDM; for CNC / turning / laser / EDM the process check is cad_check action=cnc|turning|sheet2d|edm.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          versionId: { type: 'string', required: true },
          part: { type: 'string', required: true },
          partCreated: { type: 'boolean', required: true, description: 'True when this import started a NEW part.' },
          partSource: { type: 'string', required: true, enum: ['declared', 'name', 'only', 'new'], description: 'How the part was chosen.' },
          format: { type: 'string', required: true, description: 'stl-binary, stl-ascii, step-cascadio, dxf-ezdxf-extrude or dxf-ezdxf-mesh.' },
          solid: { type: 'boolean', required: true },
          watertight: { type: 'boolean', required: true },
          repaired: { type: 'array', required: true, items: { type: 'string' }, description: 'What welding changed, in words.' },
          triangles: { type: 'integer', required: true },
          shells: { type: 'integer', required: true, description: 'Separate bodies in the file (edge-disjoint).' },
          genus: { type: 'integer', required: true, description: '0 when the mesh is not a solid.' },
          volumeMm3: { type: 'number', required: true },
          sizeMm: { type: 'array', required: true, items: { type: 'number' } },
          unit: { type: 'string', required: true },
          scaleApplied: { type: 'number', required: true },
          sha256: { type: 'string', required: true, description: 'Fingerprint of the file that was read.' },
          sourcePath: { type: 'string', required: true },
          datums: { type: 'array', required: true, items: { type: 'string' } },
          warnings: { type: 'array', required: true, items: { type: 'string' } },
          durationMs: { type: 'integer', required: true },
          views: { type: 'array', required: true, items: { type: 'string' } },
          minWallMm: { type: 'number', description: 'FDM opt-in only: sampled thinnest wall (600 samples); absent by default.' },
          minWallAtMm: { type: 'array', items: { type: 'number' }, description: 'Where the thinnest wall was found.' },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 180_000,
    async execute(args: unknown, exec: unknown): Promise<ImportPartResult> {
      return importPartJob(args as ImportPartArgs, await allStores(exec));
    },
    finalizeContent(_exec, result) {
      const value = (result as { value?: ImportPartResult }).value;
      if (!value) return undefined;
      const refs = pendingRenderRefs.get(value.versionId) ?? [];
      pendingRenderRefs.delete(value.versionId);
      const solidLine = value.solid
        ? `closed solid · ${value.triangles} triangles · ${value.sizeMm.map((v) => v.toFixed(1)).join(' × ')} mm`
        : `NOT A SOLID (stored because allowNonSolid was set) — the geometric tools will refuse ${value.versionId}`;
      const blocks: unknown[] = [{
        type: 'text',
        text: `Imported ${basename(value.sourcePath)} as version ${value.versionId} of part "${value.part}" (${value.format}). ` +
          `${solidLine}.` +
          (value.datums.length ? ` Datums: ${value.datums.join(', ')}.` : '') +
          ` Attached render views in order: ${refs.map((r) => r.view).join(', ') || 'none'}.`,
      }];
      for (const r of refs) blocks.push({ type: 'image', attachment: r.ref });
      return blocks as never;
    },
  }), { id: 'cad_part', action: 'import' });

  // --- library_part: the bundled standard-parts catalogue --------------------
  //
  // WHY ONE OP, THREE SUB-OPERATIONS: listing, inspecting and importing a
  // standard part are one decision ("which M5 screw, and give it to me"), and
  // three top-level actions would grow the frozen surface for one workflow.
  // Display is forced: every visual consumer substitutes `visual`
  // automatically. Simulation/checks/delivery use the LOD the agent chose at
  // import (`fit` by default, or an explicit `visual` version).
  registerTool(defineTool({
    name: 'library_part',
    description:
      'The bundled standard-parts catalogue: 99 pre-generated specs / 14 families (fit + visual LOD), shipped with the plugin. '
      + 'op="list" filters by family/package/query and returns ids; op="get" returns one spec (params, datums, bbox, both LOD paths and hashes); '
      + 'op="import" creates a stock version from the chosen LOD (optional lod="fit" [default] or "visual"), with the catalogue datums attached and a structured libraryRef '
      + '(specId + lod + catalogVersion) recorded on the version. Panels, render tools, visual review, previews and assembly renders always substitute the visual LOD for display '
      + 'regardless of the version\'s chosen LOD; simulation/checks/delivery gate accept either chosen LOD version. '
      + 'This is NOT BOSL2 and NOT the spring `standardId` seed used by check_assembly — different things.',
    parameters: {
      op: { type: 'string', required: true, description: 'list | get | import' },
      specId: { type: 'string', description: 'Catalogue id, e.g. "iso4762.M5x16"; required for get/import.' },
      lod: { type: 'string', description: 'import only: "fit" (default nominal geometry) or "visual" (detailed geometry the agent explicitly chooses for simulation/checks/delivery). Display ignores this and always uses visual.' },
      package: { type: 'string', description: 'list filter: catalogue package (currently "core").' },
      family: { type: 'string', description: 'list filter: family id, e.g. "iso4762".' },
      query: { type: 'string', description: 'list filter: substring of id/spec/standard/tags.' },
      limit: { type: 'number', description: 'list rows; default 30, max 100.' },
      part: { type: 'string', description: 'import: target part name; defaults to "<spec> <standard>" (e.g. "M5×16 ISO 4762"; pass an English/Chinese name to localize). Re-import iterates that part.' },
      userIntent: { type: 'string', description: 'import: one sentence; defaults to the catalogue identity.' },
      render: { type: 'boolean', description: 'import: render preview views (default true).' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (args: unknown, value: unknown) => {
        const op = (args as { op?: unknown } | undefined)?.op;
        if (op !== 'list') return [{ type: 'text', text: JSON.stringify(value, null, 2) }];
        const v = value as { catalogVersion?: string; total?: number; matched?: number; shown?: number; specs?: { id: string; spec: string; package: string; lods: string[]; datums: string[] }[]; families?: { id: string; count: number }[]; note?: string };
        const head = `catalogue ${v.catalogVersion ?? '?'} · ${v.total ?? '?'} specs · matched ${v.matched ?? '?'} · shown ${v.shown ?? '?'}`;
        const groups = (v.families ?? []).map((f) => `${f.id}(${f.count})`).join(' ');
        const lines = (v.specs ?? []).map((r) => `${r.id}\t${r.spec}\t${r.package}\t${r.lods.join('/')}\t${r.datums.join(',')}`);
        return [{ type: 'text', text: [head, groups ? `families: ${groups}` : '', ...lines, v.note ?? ''].filter(Boolean).join('\n') }];
      },
    },
    timeoutMs: 180_000,
    async execute(args: unknown, exec: unknown) {
      const a = (args ?? {}) as {
        op?: string; specId?: string; lod?: string; package?: string; family?: string; query?: string;
        limit?: number; part?: string; userIntent?: string; render?: boolean;
      };
      const op = String(a.op ?? '').trim();
      if (!['list', 'get', 'import'].includes(op)) {
        throw argError('library_part', 'op', 'must be list | get | import', 'list to discover ids, get for one spec, import to create a version',
          { example: 'library_part({ op: "list", family: "iso4762" })', received: a.op });
      }
      if (a.lod !== undefined && op !== 'import') {
        throw argError('library_part', 'lod', 'is only accepted by op:"import"',
          'list/get return both LOD paths; choose a LOD only when importing the version to use',
          { example: 'library_part({ op: "import", specId: "iso4762.M5x16", lod: "visual" })', received: a.lod });
      }
      if (a.lod !== undefined && a.lod !== 'fit' && a.lod !== 'visual') {
        throw argError('library_part', 'lod', 'must be fit | visual',
          'fit is the default nominal geometry; visual is the detailed geometry the agent chooses for simulation/checks/delivery',
          { example: 'library_part({ op: "import", specId: "iso4762.M5x16", lod: "visual" })', received: a.lod });
      }
      const root = libraryRoot();
      const catalog = readLibraryCatalog(root);
      if (op === 'list') {
        return listLibrarySpecs(catalog, {
          ...(a.family ? { family: a.family } : {}),
          ...(a.package ? { package: a.package } : {}),
          ...(a.query ? { query: a.query } : {}),
          ...(a.limit !== undefined ? { limit: a.limit } : {}),
        }) as never;
      }
      const specId = a.specId?.trim();
      if (!specId) {
        throw argError('library_part', 'specId', 'is required for get/import', 'a catalogue id like "iso4762.M5x16"; call op:"list" to see ids',
          { example: 'library_part({ op: "get", specId: "iso4762.M5x16" })', received: a.specId });
      }
      const detail = librarySpecDetail(catalog, root, specId);
      if (op === 'get') return detail as never;

      // Agent choice is recorded on the version. Display still resolves the
      // catalogue visual independently (previewFile below).
      const lod: LibraryRef['lod'] = a.lod === 'visual' ? 'visual' : 'fit';
      const model = resolveLibraryModel(catalog, root, specId, lod, 'stl');
      if (model.expectedSha256 && model.expectedSha256 !== model.sha256) {
        throw new Error(
          `catalogue hash mismatch for ${specId} ${lod}: catalogue says ${model.expectedSha256}, the file hashes to ${model.sha256} — `
          + 'reinstall the package or regenerate the catalogue; refusing to import unverified bytes',
        );
      }
      const lodModel = detail.lods[lod]?.model;
      // Preview renders show the catalogue visual form (threads, chamfers, ...)
      // regardless of the stored LOD. Display is never a caller choice.
      const previewFile = libraryVisualModelPath({ specId }, 'stl') ?? model.path;
      const ref: LibraryRef = {
        specId,
        lod,
        catalogVersion: catalog.catalogVersion,
        package: detail.package,
        family: detail.family,
        ...(lodModel?.stlSha256 ? { stlSha256: lodModel.stlSha256 } : {}),
        ...(lodModel?.stepSha256 ? { stepSha256: lodModel.stepSha256 } : {}),
      };
      const project = await allStores(exec);
      // The catalogue id (`iso4762.M5x16`) is a lookup key, not a part name. The
      // default is what an engineer says: the size then the family, e.g.
      // "M5×16 内六角圆柱头螺钉". A declared `part` is checked like any other.
      const partName = a.part?.trim() || assertPartName(defaultLibraryPartName(detail), 'library_part');
      const result = await importPartJob({
        file: model.path,
        part: partName,
        unit: 'mm',
        scale: 1,
        datums: libraryDatums(detail),
        render: a.render !== false,
        renderFile: previewFile,
        userIntent: a.userIntent?.trim() || `标准件 ${specId} (${lod}, catalogue ${catalog.catalogVersion})`,
        libraryRef: ref,
      }, project);
      return { ...result, libraryRef: ref, catalogVersion: catalog.catalogVersion } as never;
    },
  }), { id: 'cad_part', action: 'library' });

  // --- merge_parts: N parts at their placements → one solid version ----------
  //
  // WHY. A whole machine sometimes has to be ONE body: `simulate_physics` needs
  // a single rigid body to answer "does it topple", and a whole-machine
  // `measure_part` needs one solid to report mass properties. Neither
  // `generate_part` nor `import_part` can express that, so the microscope2 run
  // hand-wrote an OpenSCAD union over 16 exported STLs, got an empty object on
  // the first attempt, spent 2.5 minutes on the second, and filed the 83 MB
  // result as a fake part. Manifold is already linked into this host and already
  // has all N solids in hand inside `validate_assembly`; this is that union,
  // with a provenance record of what went into it.

  interface MergePartsArgs {
    parts: { name: string; scadCode?: string; versionId?: string; translate?: number[]; rotate?: number[] }[];
    part?: string;
    userIntent: string;
  }

  interface MergePartsResult {
    versionId: string;
    part: string;
    triangles: number;
    volumeMm3: number;
    sizeMm: number[];
    shells: number;
    sources: { name: string; versionId?: string }[];
    warnings: string[];
    durationMs: number;
    views: string[];
  }

  /** The union job behind the `merge_parts` tool. */
  async function mergePartsJob(a: MergePartsArgs, project: ProjectStores): Promise<MergePartsResult> {
    const started = Date.now();
    const { store, partStore } = project;
    if (!Array.isArray(a.parts) || a.parts.length < 2) throw argError('merge_parts', 'parts', 'needs at least 2 parts (a merge of one is not a merge)', 'an array of { name, versionId } with ≥2 entries',
          { example: 'merge_parts({ parts: [{ name: "a", versionId: "v001" }, { name: "b", versionId: "v002" }], userIntent: "…" })', received: a?.parts });
    assertPartNames(a.parts, 'merge_parts');
    if (!a.userIntent?.trim()) throw argError('merge_parts', 'userIntent', 'is required', 'one sentence naming the merged part — it becomes the new part name',
          { example: 'merge_parts({ parts: […], userIntent: "把吊盘与立柱合成整机" })', received: a?.userIntent });
    if (a.part?.trim() && !(await findPartByName(partStore, a.part.trim()))) assertPartName(a.part, 'merge_parts');

    const part = await resolvePartForWrite({
      part: a.part,
      parentVersion: undefined,
      fallbackName: derivePartName(a.userIntent),
    }, project);

    const warnings: string[] = [];
    // G4 (2026-10-29): a merged body is a research artifact, not a printed part — the
    // roberval audit demanded printability runs for kinematic stand-ins (r025–r036)
    // because nothing said otherwise. Mark the resolved part 'research' unless it
    // already carries an explicit role (a declared role is never overwritten).
    if (part.role === undefined) {
      const { entry } = await setPartRole(project.partStore, part.id, 'research');
      warnings.push(`part "${entry.name}" marked role=research (merged body): the delivery audit exempts it from printability and newest-validated checks — set_part_role back to printed if it IS a printed part`);
    }
    const sources: { name: string; versionId?: string }[] = [];
    const provenance: { name: string; versionId: string | null }[] = [];
    // The union is Python's (batch 1). Each part's STL goes to the worker's
    // scratch directory and travels as a PATH; the worker writes the merged STL
    // itself, so the deliverable is produced on the side that computed it. What
    // stays here is resolution, provenance, renders and version storage.
    const scratch = await workerScratchDir();
    const inputs: string[] = [];
    const payload: { name: string; path: string; transform?: { translate?: number[]; rotate?: number[] } }[] = [];
    for (const p of a.parts) {
      const g = await resolvePartGeometry(p, project);
      sources.push({ name: p.name, ...(g.versionId ? { versionId: g.versionId } : {}) });
      provenance.push({ name: p.name, versionId: g.versionId });
      const path = join(scratch, `merge-${randomUUID()}.stl`);
      await writeFile(path, g.stl);
      inputs.push(path);
      payload.push({
        name: p.name,
        path,
        transform: {
          translate: p.translate as number[] | undefined,
          rotate: p.rotate as number[] | undefined,
        },
      });
    }
    const mergedPath = join(scratch, `merged-${randomUUID()}.stl`);
    let solved: MergeSolve;
    try {
      solved = await (await ensurePythonWorker()).request<MergeSolve>('merge_solids', {
        parts: payload,
        out: mergedPath,
        header: `dsh-cad-harness merge of ${a.parts.length} parts`,
      });
    } catch (e) {
      // The worker names the failing part; keep that attribution and drop the
      // protocol prefix so the message reads like it always did.
      const message = String((e as Error).message ?? e)
        .replace(/^[a-z_]+ failed: /, '')
        .replace(/^ValueError: /, '');
      throw new Error(`merge_parts: ${message}`);
    } finally {
      await Promise.all(inputs.map((path) => rm(path, { force: true }).catch(() => {})));
    }
    const stl = new Uint8Array(await readFile(mergedPath));
    await rm(mergedPath, { force: true }).catch(() => {});

    const shells = solved.shells;
    if (shells > 1) {
      warnings.push(
        `the merged body has ${shells} disjoint shells — the parts you merged do not all touch. ` +
        'That is legitimate for a rigid-body study, but a volume or centre-of-mass read off it ' +
        'is the sum over all shells, and a physics run will treat them as one rigid body.',
      );
    }
    const sizeMm = solved.sizeMm;

    // Renders come from the very bytes that are about to be stored.
    let renders: { view: string; png: Uint8Array }[] = [];
    const tmp = await mkdtemp(join(tmpdir(), 'cad-merge-'));
    try {
      const stlPath = join(tmp, 'model.stl');
      await writeFile(stlPath, stl);
      renders = await renderStlViews(stlPath);
    } catch (e) {
      warnings.push(`render failed: ${String((e as Error).message)}`);
    } finally {
      await rm(tmp, { recursive: true, force: true }).catch(() => {});
    }

    const versionId = await saveVersion(store, {
      stl,
      renders,
      userIntent: a.userIntent.trim(),
      parentVersion: null,
      partId: part.id,
      solid: true,
      source: { kind: 'merged', from: provenance, at: new Date().toISOString() },
    });
    await attachVersion(partStore, part.id, versionId);

    const refs: { view: string; ref: unknown }[] = [];
    try {
      for (const r of renders) {
        const [ref] = await ctx.attachments.saveImages([{
          data: r.png, mediaType: 'image/png', name: `${versionId}-${r.view}`,
        }]);
        if (ref) refs.push({ view: r.view, ref });
      }
    } catch (e) {
      warnings.push(`attachment save failed: ${String((e as Error).message)}`);
    }
    pendingRenderRefs.set(versionId, refs);

    return {
      versionId,
      part: part.name,
      triangles: solved.triangles,
      volumeMm3: solved.volumeMm3,
      sizeMm,
      shells,
      sources,
      warnings,
      durationMs: Date.now() - started,
      views: renders.map((r) => r.view),
    };
  }

  registerTool(defineTool({
    name: 'merge_parts',
    description:
      'Union two or more parts, each at its assembly placement, into ONE new solid part version. Use it when the whole machine must be a single rigid body: simulate_physics topple/stability, or a whole-assembly measure_part. Replaces hand-merging STLs in OpenSCAD. mm, z-up; rotate first (degrees in R = Rz·Ry·Rx — the OpenSCAD/Manifold composition; three.js order `ZYX`), then translate. G4 (2026-10-29): the merged part is marked role=research (an analysis body, not a printed part) unless it already carries an explicit role — the delivery audit then exempts it from the printability and newest-validated checks; set_part_role back to printed if it IS printed.',
    parameters: {
      parts: {
        type: 'array',
        required: true,
        description: 'Parts to union (at least 2), each with its placement in the merged body\'s frame.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string', required: true, description: 'Part name (any language; used in the provenance record).' },
            scadCode: { type: 'string', description: 'Complete OpenSCAD source for this part. Give this OR versionId.' },
            versionId: { type: 'string', description: 'Use a saved version\'s model.stl as this part\'s geometry. Overrides scadCode.' },
            translate: { type: 'array', description: 'Placement [x,y,z] in mm applied after rotation.', items: { type: 'number' } },
            rotate: { type: 'array', description: 'Rotation [rx,ry,rz] in degrees (XYZ order) applied before translation.', items: { type: 'number' } },
          },
        },
      },
      userIntent: { type: 'string', required: true, description: 'One-line summary for the version history, e.g. "整机刚体（用于倾倒测试）".' },
      part: { type: 'string', description: 'Which part the merged version belongs to. Defaults to a name derived from userIntent. Pass this to re-merge into an existing part.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          versionId: { type: 'string', required: true },
          part: { type: 'string', required: true },
          triangles: { type: 'integer', required: true },
          volumeMm3: { type: 'number', required: true },
          sizeMm: { type: 'array', required: true, items: { type: 'number' } },
          shells: { type: 'integer', required: true },
          sources: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                name: { type: 'string', required: true },
                versionId: { type: 'string' },
              },
            },
          },
          warnings: { type: 'array', required: true, items: { type: 'string' } },
          durationMs: { type: 'integer', required: true },
          views: { type: 'array', required: true, items: { type: 'string' } },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 300_000,
    async execute(args: unknown, exec: unknown): Promise<MergePartsResult> {
      return mergePartsJob(args as MergePartsArgs, await allStores(exec));
    },
    finalizeContent(_exec, result) {
      const value = (result as { value?: MergePartsResult }).value;
      if (!value) return undefined;
      const refs = pendingRenderRefs.get(value.versionId) ?? [];
      pendingRenderRefs.delete(value.versionId);
      const from = value.sources.map((s) => `${s.name}${s.versionId ? `(${s.versionId})` : ''}`).join(' + ');
      const blocks: unknown[] = [{
        type: 'text',
        text: `Merged ${value.sources.length} parts into version ${value.versionId} of part "${value.part}" ` +
          `(${from}). ${value.triangles} triangles · ${value.volumeMm3.toFixed(0)}mm³ · ` +
          `${value.sizeMm.map((v) => v.toFixed(1)).join(' × ')}mm · ${value.shells} shell(s). ` +
          (value.warnings.length ? `Warnings: ${value.warnings.join(' ')} ` : '') +
          `Attached render views in order: ${refs.map((r) => r.view).join(', ') || 'none'}.`,
      }];
      for (const r of refs) blocks.push({ type: 'image', attachment: r.ref });
      return blocks as never;
    },
  }), { id: 'cad_part', action: 'merge' });

  // --- set_datums: anchors are metadata, not a new version -------------------

  interface SetDatumsArgs {
    versionId: string;
    datums?: DatumInput[];
    replace?: boolean;
  }

  registerTool(defineTool({
    name: 'set_datums',
    description:
      'Read or declare the datum anchors of a version. Call it with only versionId to list what that version declares (names and world coordinates) — the input you need to write assembly interfaces. Call it with datums to record anchors; because an anchor is what an interface RESOLVES against, declaring them creates a NEW version (parent = the given one) instead of rewriting history: a run that cited the old anchors must keep meaning what it meant (§22 evidence). The mesh is copied byte-for-byte, so the geometry is identical. G2 (2026-10-29): a zero dir/normal is REFUSED (an axis with no direction can never be an assembly endpoint), and an axis whose direction dwarfs its own point warns as a probable p/dir swap — the anchor is still recorded, because this tool is also the repair path (roberval v048).',
    parameters: {
      versionId: { type: 'string', required: true, description: 'Version to read or edit, e.g. "v003".' },
      datums: {
        type: 'array',
        description: 'Anchors to write. Omit to list the current ones. Coordinates are in the version\'s own stored frame, final world coordinates.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string', required: true },
            kind: { type: 'string', description: 'point | axis | plane | cylinder. Omit to infer from the other fields.' },
            point: { type: 'array', required: true, items: { type: 'number' } },
            dir: { type: 'array', description: 'axis/cylinder direction.', items: { type: 'number' } },
            normal: { type: 'array', description: 'plane normal.', items: { type: 'number' } },
            radius: { type: 'number', description: 'cylinder radius, mm.' },
          },
        },
      },
      replace: { type: 'boolean', description: 'true = drop the existing anchors and keep only these. Default false = merge by name (an incoming anchor of the same name replaces the old one).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          versionId: { type: 'string', required: true, description: 'The version these anchors belong to. In write mode this is the NEW version; in list mode it is the one you asked about.' },
          previousVersionId: { type: 'string', description: 'Write mode only: the version that was read (its anchors are unchanged).' },
          userIntent: { type: 'string', required: true },
          mode: { type: 'string', required: true, description: 'list | versioned (a new version now carries these anchors) — the merge/replace distinction is reported in warnings.' },
          datums: { type: 'array', required: true, items: { type: 'string' } },
          counts: { type: 'object', required: true, additionalProperties: true },
          warnings: { type: 'array', required: true, items: { type: 'string' } },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args: unknown, exec: unknown) {
      const a = args as SetDatumsArgs;
      const { store, partStore, runStore } = await allStores(exec);
      const entry = await readVersionEntry(store, a.versionId);
      // The index is not the artifact: a version directory can exist without a
      // manifest row (hand-copied or older corpora). Refuse only when there is
      // nothing there at all.
      const known = entry ?? (await versionExists(store, a.versionId)
        ? { userIntent: '(not in the version index)', source: undefined as undefined }
        : null);
      if (!known) throw new Error(await versionNotFound(store, a.versionId));
      const warnings: string[] = entry ? [] : [`${a.versionId} exists on disk but is not in the version index`];
      const current = await readVersionDatums(store, a.versionId);
      const summarise = (set: typeof current) => ({
        points: set.points.length, axes: set.axes.length,
        planes: set.planes.length, cylinders: set.cylinders.length,
      });
      const describe = (set: typeof current) => [
        ...set.points.map((d) => `point "${d.name}" @ [${d.point.join(', ')}]`),
        ...set.axes.map((d) => `axis "${d.name}" @ [${d.point.join(', ')}] dir [${d.dir.join(', ')}]`),
        ...set.planes.map((d) => `plane "${d.name}" @ [${d.point.join(', ')}] normal [${d.normal.join(', ')}]`),
        ...set.cylinders.map((d) => `cylinder "${d.name}" @ [${d.point.join(', ')}] dir [${d.dir.join(', ')}] r${d.radius}`),
      ];

      if (!a.datums || a.datums.length === 0) {
        return {
          versionId: a.versionId,
          userIntent: known.userIntent,
          mode: 'list',
          datums: describe(current),
          counts: summarise(current),
          warnings: [
            ...warnings,
            ...(describe(current).length === 0
              ? ['this version declares no datums, so it cannot be an endpoint of an assembly interface']
              : []),
          ],
        };
      }

      const incoming = normalizeDatums(a.datums);
      if (!incoming) throw new Error('set_datums: no usable anchors in the request');
      const next = a.replace ? incoming : unionDatumSets(current, incoming);
      // G2 (2026-10-29): the p/dir positional swap is the trap this tool exists to
      // repair (roberval v048 bottom_axis was point=[0,1,0] dir=[0,0,140]) — say so
      // at the repair site too, not only at the compile echo.
      for (const w of datumDirectionWarnings(next)) warnings.push(w);
      if (entry?.source?.kind === 'merged') {
        warnings.push('this version is a merged body; its anchors live in the merged frame, which is where check_assembly resolves them');
      }
      const removed = a.replace
        ? datumNames(current).filter((n) => !datumNames(next).includes(n))
        : [];
      if (removed.length > 0) {
        // Interfaces addressing a dropped anchor stop resolving; say so here
        // rather than letting check_assembly report it as an unknown endpoint.
        warnings.push(`replaced: dropped ${removed.length} existing anchor(s) — ${removed.join(', ')}`);
      }
      // An anchor is not metadata: it is what an interface RESOLVES against (§6.4), so
      // rewriting it in place silently changes the meaning of every run that cited it.
      // Write a new version instead (user decision 2026-10-23, DESIGN §6.8/C4): the mesh
      // is copied byte-for-byte, the old anchors stay where they were, and the caller is
      // told which id now carries the new ones.
      const srcDir = join(store.root, 'versions', a.versionId);
      const stl = new Uint8Array(await readFile(join(srcDir, 'model.stl')));
      const source = await readVersionSource(store, a.versionId);
      const newId = await saveVersion(store, {
        userIntent: `${known.userIntent} · 锚点变更（源自 ${a.versionId}）`,
        parentVersion: a.versionId,
        stl,
        datumSet: next,
        ...(entry?.partId ? { partId: entry.partId } : {}),
        ...(source ? { sourceCode: source.code, sourceFile: source.sourceFile, backend: source.backend } : {}),
        ...(known.source ? { source: known.source } : {}),
        solid: true,
      });
      // A datum-only edit copies the mesh byte-for-byte; the new version must
      // also keep the parent's rendered views or the model/human loses the only
      // visual record of an otherwise identical part. (The old version still
      // has its own review record; this is not a review of the new anchors.)
      for (const view of ['top', 'front', 'side', 'iso']) {
        try {
          const png = await readFile(join(store.root, 'versions', a.versionId, `render_${view}.png`));
          await writeFile(join(store.root, 'versions', newId, `render_${view}.png`), png);
        } catch { /* the parent may predate renders */ }
      }
      // A versioned anchor edit is still a version of the SAME part. The first cut
      // saved the version but never attached it, so `parts/manifest.json` kept only
      // the pre-edit id (wind-up-frog p010 listed v013 while the assembly used v034).
      // Attach when the part exists; a repair path on a bare corpus has no part row.
      if (entry?.partId) {
        const part = await findPartById(partStore, entry.partId);
        if (part) await attachVersion(partStore, part.id, newId);
      }
      warnings.push(
        `${a.versionId} still declares its previous anchors; interfaces pointing at it must be re-pointed to ${newId}.`,
      );
      // A metadata repair still costs a version, and evidence does not follow it.
      // Say what just went stale at the place that caused it, not three tools later.
      const citing = (await listRuns(runStore)).filter((r) => (r.sourceVersionIds ?? []).includes(a.versionId));
      if (citing.length > 0) {
        warnings.push(
          `${citing.length} run(s) cite ${a.versionId}; they describe the previous anchors, not ${newId} — ` +
          `re-run what the contract still depends on (e.g. ${citing.slice(0, 5).map((r) => r.id).join(', ')}).`,
        );
      }
      if (existsSync(join(store.root, 'versions', a.versionId, 'visual-review.json'))) {
        warnings.push(
          `${a.versionId} had a visual review; ${newId} has none — review the new version before delivery.`,
        );
      }
      return {
        versionId: newId,
        previousVersionId: a.versionId,
        userIntent: a.replace ? known.userIntent : known.userIntent,
        mode: 'versioned',
        datums: describe(next),
        counts: summarise(next),
        warnings,
      };
    },
  }), {
    id: 'cad_assembly',
    action: 'datums',
    helpExample: {
      versionId: 'v001',
      datums: [{ name: '轴', kind: 'axis', point: [0, 0, 0], dir: [0, 0, 1] }],
    },
    helpNotes: [
      'datums[]: each item is { name*: string, kind?: "point"|"axis"|"plane"|"cylinder", point*: [x,y,z] mm, dir?: [x,y,z], normal?: [x,y,z], radius?: number mm }; kind can be omitted and inferred.',
      'axis/cylinder need dir; plane needs normal; cylinder needs radius. A zero dir/normal is refused.',
      'Omit datums to list existing anchors. Adding/replacing anchors creates a NEW version id (the mesh is copied); use the returned version id in interfaces.',
    ],
  });

  // --- set_part_role: the audit exempts what was DECLARED not-printed (G4) ---

  registerTool(defineTool({
    name: 'set_part_role',
    description:
      'Declare what a part IS: printed (default — full printability and delivery expectations), stock/purchased (bought hardware modelled for reference, e.g. an M3 screw or a motor), or research (an analysis/merged body, e.g. a kinematic stand-in). The delivery audit exempts stock/purchased/research parts from the printability-for-every-part claim and from the newest-version-unvalidated check, and reports the exemption as an info finding — a declared exemption, never an inference from the name. merge_parts marks its output research automatically. If a part actually ships as a printed part, its role must be printed.',
    parameters: {
      part: { type: 'string', required: true, description: 'Part name (as shown by the part picker) or part id, e.g. "m3_screw_20" or "p012".' },
      role: { type: 'string', required: true, description: `One of ${PART_ROLES.join(' | ')}.` },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          partId: { type: 'string', required: true, description: 'The part this role now belongs to.' },
          name: { type: 'string', required: true },
          role: { type: 'string', required: true, description: 'The role now in effect.' },
          previousRole: { type: 'string', required: true, description: 'What it was before (printed is the implicit default).' },
          effect: { type: 'string', required: true, description: 'What the audit now does with this part.' },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args: unknown, exec: unknown) {
      const a = args as { part?: string; role?: string };
      if (!a.part?.trim()) throw argError('set_part_role', 'part', 'is required', 'a part name or id, e.g. "m3_screw_20"', { received: a?.part });
      const role = a.role as PartRole;
      if (!PART_ROLES.includes(role)) {
        throw argError('set_part_role', 'role', 'is not a known role',
          'one of printed | stock | purchased | research — the role decides what the delivery audit expects of this part',
          { received: a?.role });
      }
      const { partStore } = await allStores(exec);
      const entry = (await findPartByName(partStore, a.part)) ?? (await findPartById(partStore, a.part.trim()));
      if (!entry) {
        const known = await listParts(partStore);
        throw argError('set_part_role', 'part', 'does not match any part',
          'a part name from the picker / parts manifest (role: printed | stock | purchased | research)',
          { example: `set_part_role({ part: "${known[0]?.name ?? 'bracket'}", role: "stock" })`, received: { given: a.part, knownParts: known.slice(0, 8).map((p) => p.name) } });
      }
      const { previous } = await setPartRole(partStore, entry.id, role);
      const effect = role === 'printed'
        ? 'full delivery expectations: printability run required per manufacturability claim, newest version must be validated'
        : 'exempt from the printability claim and the newest-version-unvalidated check; the audit reports this exemption as info (role-exempt-parts)';
      return {
        partId: entry.id,
        name: entry.name,
        role,
        previousRole: previous,
        effect,
      };
    },
  }), { id: 'cad_part', action: 'role' });

  // --- retire_part: the third state (out of the design, kept as evidence) ---
  //
  // WHY: parts were append-only, so abandoning half a design left the old half in
  // the navigator, the whole-machine preview, generate_part's ambiguity prompt and
  // preflight forever. A plain delete is not the fix: versions keep `partId` (they
  // would resurface under `p000`), assembly nodes still pin versions, and deleting
  // versions turns their STLs into unregistered-geometry findings. This is the same
  // shape as retire_run: a state, a mandatory reason, no deletion, reversible.
  registerTool(defineTool({
    name: 'retire_part',
    description:
      'Retire (or un-retire) one or more parts: the part leaves the CURRENT design while every version, STL, run and its name stay. ' +
      'Use it when a direction is abandoned — not for a temporary view filter. reason is mandatory; undo:true restores. ' +
      'Default contract:"cascade" removes the assembly nodes that pin the retired parts (and the root interfaces whose endpoints name them) ' +
      'through ONE sealed contract revision, with the same reason in assembly/changes/ — never by editing assembly.json. ' +
      'contract:"keep" is the explicit exception: retire now, leave the nodes, and delivery_audit stays blocked until they are cleaned. ' +
      'A retired part cannot receive a new version or a new contract node until it is un-retired; un-retire does NOT re-add removed nodes. ' +
      'Retirement is reversible and keeps the name reserved, so a replacement gets "name 2" rather than silently inheriting the history.',
    parameters: {
      parts: { type: 'array', items: { type: 'string' }, description: 'Part names (as shown by the picker) or ids, e.g. ["主轴", "p012"]. Use this to retire a whole abandoned half in one call.' },
      part: { type: 'string', description: 'Single part name or id; shorthand for parts:[part].' },
      reason: { type: 'string', description: 'Why this part left the design. Required to retire; recorded in the parts manifest and in the contract change reason.' },
      undo: { type: 'boolean', description: 'true = clear an existing retirement. The contract is NOT changed: removed nodes are not re-added automatically.' },
      contract: { type: 'string', enum: ['cascade', 'keep'], default: 'cascade', description: 'cascade (default) = remove the assembly nodes of the part in one sealed revision. keep = leave them and accept a blocked audit until cleaned.' },
      manifestPath: { type: 'string', description: 'Assembly manifest path; default assembly/assembly.json.' },
      by: { type: 'string', description: 'Who/what approved the retirement (default: the calling session).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          effect: { type: 'string', required: true, description: 'What changed, in one sentence.' },
          retired: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { id: { type: 'string', required: true }, name: { type: 'string', required: true } } } },
          restored: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { id: { type: 'string', required: true }, name: { type: 'string', required: true } } } },
          pending: { type: 'boolean', description: 'true when contract:"keep" left nodes behind; delivery_audit is blocked until they are removed.' },
          contract: { type: 'object', additionalProperties: false, properties: {
            revision: { type: 'integer', required: true },
            changeId: { type: 'string' },
            changed: { type: 'boolean', required: true },
            removedNodes: { type: 'array', items: { type: 'string' }, required: true },
            removedInterfaces: { type: 'array', items: { type: 'string' }, required: true },
          } },
          impact: { type: 'object', additionalProperties: false, properties: {
            nodes: { type: 'integer', required: true },
            interfaces: { type: 'integer', required: true },
            nested: { type: 'integer', required: true },
          } },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args: unknown, exec: unknown) {
      const a = args as { part?: string; parts?: string[]; reason?: string; undo?: boolean; contract?: string; manifestPath?: string; by?: string };
      const project = await allStores(exec);
      const { partStore } = project;
      const refs = [...(Array.isArray(a.parts) ? a.parts : []), a.part ?? '']
        .map((s) => String(s ?? '').trim()).filter(Boolean);
      if (refs.length === 0) {
        throw argError('retire_part', 'parts', 'is required (one or more part names or ids)',
          'a part name from the picker, e.g. ["主轴"] — retire a whole abandoned half in one call',
          { example: 'retire_part({ parts: ["主轴", "曲柄"], reason: "改成内置三档，这半台推倒" })', received: a?.parts });
      }
      const known = await listParts(partStore);
      const entries: PartEntry[] = [];
      for (const ref of refs) {
        const entry = (await findPartByName(partStore, ref)) ?? (await findPartById(partStore, ref));
        if (!entry) {
          throw argError('retire_part', 'parts', 'does not match any part',
            'a part name from the picker / parts manifest (retired parts are still resolvable by name)',
            { example: `retire_part({ parts: ["${known[0]?.name ?? 'bracket'}"], reason: "方向作废" }) — known: ${known.slice(0, 8).map((p) => p.name).join(' / ')}`, received: ref });
        }
        if (!entries.some((e) => e.id === entry.id)) entries.push(entry);
      }

      if (a.undo) {
        // Check them ALL first: un-retiring three of five and then failing would
        // leave the caller with a half-restored set and no record of which half.
        const notRetired = entries.filter((entry) => !entry.retiredAt);
        if (notRetired.length > 0) {
          throw new Error(
            `retire_part: ${notRetired.map((e) => `"${e.name}" (${e.id})`).join(', ')} ${notRetired.length === 1 ? 'is' : 'are'} not retired; ` +
            'undo only applies to retired parts.',
          );
        }
        const restored = [];
        for (const entry of entries) {
          const p = await unretirePart(partStore, entry.id);
          restored.push({ id: p.id, name: p.name });
        }
        return {
          effect: `restored ${restored.length} part(s) to the design; the contract was not changed (removed nodes are not re-added automatically)`,
          restored,
        };
      }

      const reason = String(a.reason ?? '').trim();
      if (!reason) {
        throw argError('retire_part', 'reason', 'is required to retire',
          'a sentence saying why the part leaves the design — the same reason is written to assembly/changes/',
          { example: 'retire_part({ parts: ["主轴"], reason: "主轴 Ø10→Ø14，旧的一组全部作废" })', received: a?.reason });
      }
      for (const entry of entries) {
        if (entry.retiredAt) {
          throw new Error(
            `retire_part: "${entry.name}" (${entry.id}) is already retired (${entry.retiredAt}: ${entry.retiredReason ?? 'no reason'}). ` +
            'Pass undo:true to restore it, or omit it from this call.',
          );
        }
      }

      const mode = a.contract === 'keep' ? 'keep' : 'cascade';
      // Contract FIRST: if the sealed write refuses (stale revision, nested node),
      // nothing is retired and the corpus is unchanged.
      const outcome = await cascadeRetireContract(project, entries, {
        reason, contract: mode, manifestPath: a.manifestPath,
      });
      const retired = [];
      for (const entry of entries) {
        const p = await retirePart(partStore, entry.id, { reason, by: a.by });
        retired.push({ id: p.id, name: p.name });
      }

      const impact = {
        nodes: outcome.impact.nodes.length,
        interfaces: outcome.impact.interfaces.length,
        nested: outcome.impact.nodes.filter((n) => n.nested).length,
      };
      if (outcome.contract) {
        const { changeId, ...contractRest } = outcome.contract;
        return {
          effect: `retired ${retired.length} part(s); contract revision ${outcome.contract.revision} removed ` +
            `${outcome.contract.removedNodes.length} node(s) and ${outcome.contract.removedInterfaces.length} interface(s)`,
          retired, impact,
          // A null is not an own property: the output guard and the lossless-JSON
          // check both reject `changeId: undefined` (the kernel `previous` bug).
          contract: { ...contractRest, ...(changeId ? { changeId } : {}) },
        };
      }
      if (outcome.pending) {
        return {
          effect: `retired ${retired.length} part(s); ${impact.nodes} contract node(s) were kept on purpose — ` +
            'delivery_audit is blocked until they are removed (contract:"cascade" or write_assembly)',
          retired, impact, pending: true,
        };
      }
      return {
        effect: `retired ${retired.length} part(s); the contract had no nodes for them`,
        retired, impact,
      };
    },
  }), { id: 'cad_part', action: 'retire' });

  // --- revert_part_version: roll one part back, as a NEW version -------------
  //
  // WHY NOT "point the contract at v012": evidence is keyed by version id, so
  // reusing v012 leaves its old runs fresh and the rollback would be exempt from
  // re-verification. A new version carrying the old geometry is the only way to
  // make "re-verify" true. The contract is re-pointed in the SAME call: a head
  // the design does not use is an ambiguity, not a decision. The refusals live in
  // src/host/revert.ts (retired part, variant, mixed contract, merged dependents,
  // lost datums, non-solid mesh) — see docs/dev/REVERT-PLAN.md.
  registerTool(defineTool({
    name: 'revert_part_version',
    description:
      'Roll ONE part back to an earlier version. An ADDITION, not a rewrite: it creates a new version whose geometry is a byte copy of the target ' +
      '(parent = the part\'s current head, source.kind="revert"), then re-points EVERY contract node of that part to it in the same call. No evidence ' +
      'is copied — the new version has no runs, so the delivery gate re-requires the checks; that is the point, not a side effect. Refused when: the ' +
      'target is already the head; the part is retired (redraw it instead); the part has no node in the contract (a variant is not a rollback — use ' +
      'generate); the contract already mixes versions of the part; a merged body was built from the version being replaced; an interface datum would ' +
      'disappear; or the target mesh is not a watertight single solid. `dryRun` reports what would happen without writing anything.',
    parameters: {
      versionId: { type: 'string', required: true, description: 'The version to go back to, e.g. "v012". Must belong to a part that is in the contract.' },
      reason: { type: 'string', description: 'Optional: why. Journaled to cad-data/journal.jsonl, never a gate.' },
      dryRun: { type: 'boolean', description: 'Preview only: validate and report; writes nothing.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          dryRun: { type: 'boolean', required: true },
          part: { type: 'string', required: true },
          partId: { type: 'string', required: true },
          fromVersion: { type: 'string', required: true, description: 'The version the contract used (the one this rollback replaces).' },
          newVersion: { type: 'string', required: true, description: 'The version now used (a predicted id under dryRun).' },
          repointed: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: { id: { type: 'string', required: true }, name: { type: 'string', required: true } },
            },
          },
          contractRevision: { type: 'integer', description: 'New sealed contract revision (absent under dryRun).' },
          staleKinds: { type: 'array', required: true, items: { type: 'string' }, description: 'Check kinds whose only evidence is the replaced version — they must be re-run.' },
          journal: { type: 'string', description: 'Path of the appended journal line (absent under dryRun).' },
          next: { type: 'array', required: true, items: { type: 'string' } },
        },
      },
      render: (_a: unknown, v: unknown) => [{ type: 'text', text: JSON.stringify(v) }],
    },
    timeoutMs: 120_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as { versionId?: string; reason?: string; dryRun?: boolean };
      if (!a.versionId?.trim()) {
        throw argError('revert_part_version', 'versionId', 'is required', 'a version id such as "v012"', { received: a?.versionId });
      }
      const project = await allStores(exec);
      return revertPartVersion(project, {
        versionId: a.versionId.trim(),
        ...(a.reason ? { reason: a.reason } : {}),
        ...(a.dryRun ? { dryRun: true } : {}),
        actor: { sessionId: sessionIdOf(exec), source: 'cad_part.revert' },
      });
    },
  }), { id: 'cad_part', action: 'revert' });

  // --- write_assembly: typed assembly-manifest writer ---
  registerTool(defineTool({
    name: 'write_assembly',
    description:
      'Write or update the assembly contract. This is the ONLY write entry: the contract is sealed (assembly/assembly.seal) and every change appends a record under assembly/changes/ with a reason, actor, diff and revision. A generic write/edit to assembly.json is not a contract change and will be rejected by the seal check. The tool validates the manifest schema, every child version, every interface endpoint against that version\'s datums, and direct-child ownership, then writes atomically. Modes: create (file must not exist; expectedRevision 0), merge (upsert children/interfaces by id; explicit remove; requires expectedRevision), replace (full root; requires expectedRevision). `reason` is required for every mode. Use `dryRun` to preview the diff without writing. It does not create datums, compute distances, or judge fit. Give each part a `color` (#rrggbb) when the project is discussed with a human: the panel renders assembly and playback with it, so the agent and the human name the same part. It is a communication label, not a material or a spec, and it is only used where colour already exists (assembly + playback) — never to decorate reports or tables. Record the kickoff alignment in the root `brief` field (buy-vs-make with `by: user|assumed`, the ALLOWED process set, what "working" means, the external size limit `limits`, and every assumption) — delivery_audit prints the assumed ones. A brief is written WHOLE: `merge` replaces the object, so a partial `brief` is refused instead of silently dropping fields. Insertion paths are a required disposition: every part needs exactly one `insertions` entry or a human-signed `insertionWaived`; a missing path makes `check_assembly` fail. Every non-root `kind:"assembly"` is a subassembly unit at its parent level: it needs one axis-only `insertions` path, and its DIRECT children (parts or deeper assemblies) each need their own path/waiver at that unit level. The check and plan_paths recurse per level. Search alternatives with `plan_paths`, then write the chosen one. `operatorAccess[]` is OPTIONAL (declare it whenever a manual control must be hand-operated): each entry names one part, a grip datum/cylinder, user-declared hand/forearm clearance, and a declared revolute/prismatic sweep; check_assembly tests it separately from simulate_motion. A hand/forearm size is never defaulted. A real write also creates `assembly/budget.json` next to the manifest when it is missing (groups from the manifest, exposure mixed, envelope derived from `brief.limits`); it never overwrites one, and `info` carries non-finding notes such as a printed part with no group. It REFUSES new nodes that point at a retired part: un-retire it first (retire_part undo), or give the design a new part name.',
    parameters: {
      manifestPath: { type: 'string', description: 'Workspace-relative manifest path; default assembly/assembly.json. Must stay inside the project workspace.' },
      mode: { type: 'string', enum: ['create', 'merge', 'replace'], description: 'Default merge. merge/replace require expectedRevision (from the last write/check).' },
      expectedRevision: { type: 'integer', description: 'Current contract revision from the last write/check (0 for create). Required for merge/replace; a stale revision is refused.' },
      expectedHash: { type: 'string', description: 'Optional sha256 of the current file (or bare hex); when both are given, both must match.' },
      reason: { type: 'string', required: true, description: 'Why this change is made. Recorded in the change log; empty is refused.' },
      dryRun: { type: 'boolean', description: 'Validate and return the diff without writing or appending a change record.' },
      root: {
        type: 'object', additionalProperties: true,
        description: 'Assembly root (create/replace) or patch (merge). Merge upserts children/interfaces by id and preserves unspecified fields.',
      },
      rootPath: {
        type: 'string',
        description: 'Workspace-relative JSON file containing the root object. Use this for a large assembly instead of inlining ~20k characters; root wins if both are given.',
      },
      patch: {
        type: 'object', additionalProperties: true,
        description: 'JSON-merge patch of the WHOLE manifest (root / manufacturing / claims). Arrays and scalars replace; null deletes. Applied before the root merge.',
      },
      manufacturing: {
        type: 'object', additionalProperties: true,
        description: 'Top-level manufacturing policy: {allowed:[{id,note?}], approvedBy?, approvedAt?, mixApprovedBy?, mixApprovedAt?, delegate?}. Lives beside root; omitting it preserves the file\'s existing policy.',
      },
      claims: {
        type: 'array',
        description: 'Declared delivery claims persisted with the contract: [{kind, statement}]. delivery_audit reads them back, so no-claims-declared is avoidable.',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            kind: { type: 'string', required: true, description: 'strength | motion | assembly | manufacturability | appearance | review | flow' },
            statement: { type: 'string', required: true, description: 'The claim in words.' },
          },
        },
      },
      operatorAccess: {
        type: 'array',
        description: 'Declared manual controls and hand/forearm clearance gauges (MOT-01). Each item: {id, part, grip:{datum, axis?, radiusMm, lengthMm, offsetMm?}, hand:{radialClearanceMm, lengthMm}, forearm:{direction, radiusMm}, sweep:{type:"revolute"|"prismatic", anchorMm, axis, from, to}, samples?, note?}. Lives beside root and is validated by check_assembly; omitted preserves the existing declaration.',
        items: { type: 'object', additionalProperties: true },
      },
      remove: {
        type: 'object', additionalProperties: false,
        description: 'Explicit root-level deletions; omitted ids are preserved, never deleted implicitly.',
        properties: {
          children: { type: 'array', items: { type: 'string' } },
          interfaces: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          manifestPath: { type: 'string', required: true },
          manifestHash: { type: 'string', required: true, description: 'sha256:<hex> of the written bytes.' },
          mode: { type: 'string', required: true },
          changed: { type: 'boolean', required: true },
          contractRevision: { type: 'integer', required: true },
          contractHash: { type: 'string', required: true },
          changeId: { type: 'string', required: true, description: 'Change-record id; empty when changed=false.' },
          dryRun: { type: 'boolean', required: true },
          diff: { type: 'object', additionalProperties: true, description: 'Structured contract diff; empty object when changed=false.' },
          counts: {
            type: 'object', additionalProperties: false, required: true,
            properties: { children: { type: 'integer', required: true }, interfaces: { type: 'integer', required: true } },
          },
          warnings: { type: 'array', required: true, items: { type: 'string' } },
          budget: {
            type: 'object', additionalProperties: false,
            description: 'Appearance budget skeleton (assembly/budget.json, next to the manifest): created on the first real write when absent, never overwritten. Absent under dryRun.',
            properties: {
              path: { type: 'string', required: true },
              created: { type: 'boolean', required: true, description: 'true only on the call that created the file.' },
              groups: { type: 'array', required: true, items: { type: 'string' }, description: 'Group ids written into the skeleton (empty when the file already existed).' },
            },
          },
          info: {
            type: 'array', items: { type: 'string' },
            description: 'Non-finding notes for the model (e.g. a printed part with no group). These never enter delivery_audit and never change a verdict.',
          },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 30_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as ContractWriteInput & { rootPath?: string };
      const project = await allStores(exec);
      let root = a.root;
      if (!root && a.rootPath?.trim()) {
        const target = isAbsolute(a.rootPath) ? a.rootPath : join(project.cwd, a.rootPath);
        const rel = relative(project.cwd, target);
        if (rel.startsWith('..') || isAbsolute(rel)) {
          throw argError('write_assembly', 'rootPath', 'escapes the project workspace', 'a workspace-relative JSON file such as ".build/root.json"', { received: a.rootPath });
        }
        root = JSON.parse(await readFile(target, 'utf8')) as ContractWriteInput['root'];
      }
      if (!root && !a.patch) throw argError('write_assembly', 'root', 'is required for create/replace', 'pass root, rootPath, or a patch object', { received: { root: a.root, rootPath: a.rootPath ?? null } });
      const result = await writeAssemblyContract(project, {
        ...a,
        ...(root ? { root } : {}),
        actor: { sessionId: sessionIdOf(exec), source: 'cad_assembly.write' },
      });
      return { ...result, changeId: result.changeId ?? '', diff: result.diff ?? {} };
    },
  }), {
    id: 'cad_assembly',
    action: 'write',
    helpExample: {
      mode: 'merge',
      expectedRevision: 1,
      reason: 'update assembly contract',
      root: { children: [], interfaces: [] },
    },
    helpNotes: [
      'root: { id*, name?, kind: "assembly", children: [...], interfaces?: [...] }.',
      'root.children[]: part/assembly node { id*, name?, kind: "part"|"assembly", version?, part?, source?, role?, process?, transform?, insertions?, ... }.',
      'root.children[].insertions[]: { along?: datum-name-on-THIS-part | axis?: [x,y,z], point?: [x,y,z], travelMm*, from?: "+"|"-", by?, twistDeg?, unseatMm?, snapFit?, pressFit?, openedBy? }; exactly one of along/axis. Example: { along: "轴", travelMm: 80, from: "+" }.',
      'root.interfaces[]: { id*, a*: "<direct-child-id>.<datum>", b*: "<direct-child-id>.<datum>", type*, check*, severity*, nominal?: { quantity, value }, tolerance?: { min, max }, params?, evidence?, note? }. Endpoints are direct children at the level that owns the interface; a nested child is addressed at its own level.',
      'check values: distance | diameter-match | coaxial | motion-clearance | spring-preload | spring-behaviour | snap-fit | ...; tolerance is required for a checkable interface; an unknown check or missing tolerance is reported in skipped, not passed.',
      'top-level operatorAccess[]: manual-control hand/forearm clearance; each entry references a part node, a grip datum, user-declared hand/forearm sizes, and a revolute/prismatic sweep. check_assembly reports pass/fail/skipped separately from motion.',
      'root.brief: { processes: string[], verify: string[], buyVsMake: string[], limits: { source: "none", note } | {...} } is replaced WHOLE by merge; partial brief is refused.',
      'Full manifest schema: schemas/assembly-manifest.schema.json; examples: docs/llm/assembly.md.',
    ],
  });

  registerTool(defineTool({
    name: 'suggest_interfaces',
    description:
      'Turn undeclared near-contact pairs into READY-TO-EDIT interface templates. The assembly check reports "52 undeclared" but not ' +
      'which datums to use, so every contact had to be hand-written. This runs the same adjacency pass, reads each part\'s datums, and proposes ' +
      'a distance interface with the measured gap and a symmetric tolerance. The template is a STARTING POINT: it uses the first point datum ' +
      '(or first axis/plane/cylinder) on each part, so review the chosen datums — it never writes the contract.',
    parameters: {
      manifestPath: { type: 'string', description: 'Assembly manifest; default assembly/assembly.json.' },
      adjacencyThresholdMm: { type: 'number', description: 'Near-contact gap below which a pair is proposed. Default 0.75.' },
      maxSuggestions: { type: 'integer', description: 'Cap the reply. Default 20, max 60.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          manifest: { type: 'string', required: true },
          thresholdMm: { type: 'number', required: true },
          undeclared: { type: 'integer', required: true },
          suggestions: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                partA: { type: 'string', required: true },
                partB: { type: 'string', required: true },
                minDistanceMm: { type: 'number', required: true },
                intersectionVolumeMm3: { type: 'number', required: true },
                aDatum: { type: 'string', description: 'Chosen datum address, "part.datum".' },
                bDatum: { type: 'string', description: 'Chosen datum address.' },
                aDatumKind: { type: 'string' },
                bDatumKind: { type: 'string' },
                template: { type: 'object', required: true, additionalProperties: true, description: 'Interface object to merge into the root.' },
                note: { type: 'string', required: true },
              },
            },
          },
          skipped: { type: 'array', required: true, items: { type: 'string' } },
        },
      },
      render: (_args: unknown, value: any) => [{
        type: 'text',
        text: `${value.suggestions.length}/${value.undeclared} undeclared pair(s) templated (threshold ${value.thresholdMm}mm)\n` +
          value.suggestions.map((s: any) => `  ${s.partA} ~ ${s.partB}: ${s.minDistanceMm}mm → ${s.aDatum ?? '?'} / ${s.bDatum ?? '?'}`).join('\n'),
      }],
    },
    timeoutMs: 120_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as { manifestPath?: string; adjacencyThresholdMm?: number; maxSuggestions?: number };
      const project = await allStores(exec);
      const threshold = a.adjacencyThresholdMm ?? 0.75;
      const cap = Math.min(Math.max(a.maxSuggestions ?? 20, 1), 60);
      const resolved = await resolveAssemblyManifestPath(a.manifestPath, { workspace: project.cwd, dataRoot: project.store.root });
      const manifestFile = resolved.path;
      const { runAssemblyCheck } = await import('./assembly-check.ts');
      const report = await runAssemblyCheck(project.store, manifestFile, {
        adjacencyThresholdMm: threshold,
        runs: await listRuns(project.runStore),
      });
      const manifest = await loadAssemblyManifest(manifestFile);
      const flat = flattenParts(manifest.root);
      const byId = new Map(flat.map((f) => [f.id, f]));
      const datumRows = async (id: string) => {
        const node = byId.get(id)?.node;
        if (!node?.version) return [] as { name: string; kind: string }[];
        const d = await readVersionDatums(project.store, node.version);
        return [
          ...d.points.map((x) => ({ name: x.name, kind: 'point' })),
          ...d.axes.map((x) => ({ name: x.name, kind: 'axis' })),
          ...d.planes.map((x) => ({ name: x.name, kind: 'plane' })),
          ...d.cylinders.map((x) => ({ name: x.name, kind: 'cylinder' })),
        ];
      };
      const suggestions: any[] = [];
      const skipped: string[] = [];
      for (const pair of report.undeclared.slice(0, cap)) {
        // A joint pair is not an adjacency gap; it belongs to motion-clearance.
        const aD = await datumRows(pair.partA);
        const bD = await datumRows(pair.partB);
        const pick = (rows: { name: string; kind: string }[]) =>
          rows.find((r) => r.kind === 'point') ?? rows.find((r) => r.kind === 'plane') ?? rows[0];
        const aPick = pick(aD);
        const bPick = pick(bD);
        if (!aPick || !bPick) {
          skipped.push(`${pair.partA} ~ ${pair.partB}: one side has no datums (add datum() to the part source)`);
          continue;
        }
        const gap = pair.minDistance;
        const tol = Math.max(0.05, Math.min(0.25, gap * 0.25));
        suggestions.push({
          partA: pair.partA,
          partB: pair.partB,
          minDistanceMm: gap,
          intersectionVolumeMm3: pair.intersectionVolume,
          aDatum: `${pair.partA}.${aPick.name}`,
          bDatum: `${pair.partB}.${bPick.name}`,
          aDatumKind: aPick.kind,
          bDatumKind: bPick.kind,
          template: {
            id: `I_${pair.partA}_${pair.partB}`.replace(/[^A-Za-z0-9_]/g, '_'),
            a: `${pair.partA}.${aPick.name}`,
            b: `${pair.partB}.${bPick.name}`,
            type: gap <= 0.01 ? '贴合' : '间隙',
            check: 'distance',
            severity: 'soft',
            nominal: { quantity: '距离', value: gap },
            tolerance: { min: Math.max(0, +(gap - tol).toFixed(3)), max: +(gap + tol).toFixed(3) },
          },
          note: 'Review the chosen datums and nominal; this pair was NOT declared in the contract.',
        });
      }
      return {
        manifest: manifestFile,
        thresholdMm: threshold,
        undeclared: report.undeclared.length,
        suggestions,
        skipped,
      };
    },
  }), { id: 'cad_assembly', action: 'suggest' });

  // --- validate_assembly: multi-part interference and clearance check ---

  registerTool(defineTool({
    name: 'validate_assembly',
    description:
      'Static multi-part check: watertightness plus, for every pair, exact interference volume and minimum clearance, in the poses you give. Declare `contacts: [{a,b}]` for seats/sliding faces: their too-tight clearance is reported ok (contact:true), while interference still fails. Behaviour under gravity or motion is simulate_physics.',
    parameters: {
      parts: {
        type: 'array',
        required: true,
        description: 'Parts of the assembly.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string', required: true, description: 'Unique part name, e.g. "base-plate".' },
            scadCode: { type: 'string', description: 'Complete OpenSCAD source for this part. Give this OR versionId.' },
            versionId: { type: 'string', description: 'Use a saved version\'s model.stl as this part\'s geometry (records provenance: the run then lists that version as its source). Overrides scadCode.' },
            translate: {
              type: 'array',
              description: 'Placement [x,y,z] in mm applied after rotation.',
              items: { type: 'number' },
            },
            rotate: {
              type: 'array',
              description: 'Rotation [rx,ry,rz] in degrees (XYZ order) applied before translation.',
              items: { type: 'number' },
            },
            pose: {
              type: 'object',
              description: 'THE ASSEMBLY POSE: rotate about a datum axis of THIS part (versionId parts only), datums following. Use for meshing angles etc. — a whole-part rotate would drag unrelated features along.',
              additionalProperties: false,
              properties: {
                datum: { type: 'string', description: 'Datum name (axis/cylinder/plane anchors the axis; a point needs axis too).' },
                axis: { type: 'array', items: { type: 'number' }, description: 'Axis direction [x,y,z] in the part local frame (required only for a point datum).' },
                angleDeg: { type: 'number', required: true, description: 'Rotation about the axis, degrees, right-hand rule.' },
              },
            },
          },
        },
      },
      clearanceThreshold: {
        type: 'number',
        description: 'Minimum allowed clearance in mm between non-interfering parts. Default 0.75.',
      },
      interferenceEpsilonMm3: {
        type: 'number',
        description: 'Interference below this volume (mm³) counts as polygonal-fit residual, not a clash. Default 1e-3. Raise it (e.g. 1) when a printed thread\'s segmentation noise keeps drowning the report.',
      },
      contacts: {
        type: 'array',
        description: 'Pairs declared as INTENTIONAL CONTACT (a seat, a sliding face, a clamped joint): their too-tight clearance is reported as ok (contact:true), because a seat is closer than the process clearance by design. Interference still fails — contact never excuses penetration. Names are the part names in this call.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            a: { type: 'string', required: true },
            b: { type: 'string', required: true },
          },
        },
      },
      includePairs: {
        type: 'boolean',
        description: 'Facade only: return every pair. Default false — the facade returns the worst maxPairs pairs plus pairSummary (the legacy body still computes all pairs).',
      },
      maxPairs: {
        type: 'integer',
        description: 'Facade only: worst pairs to return by default (1–50; default 8). Ignored when includePairs is true.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          overallStatus: { type: 'string', required: true },
          judgement: { type: 'string', required: true, description: '"excluded" | "difficult" | "not-excluded" — the canonical judgement (src/shared/judgement.ts); read THIS, not overallStatus.' },
          judgedBy: { type: 'object', required: true, additionalProperties: true, description: 'Counts the judgement was derived from: hardViolations / intentFlags / skipped / undeclared. A skipped interface is "unevaluable" and must never read as a pass.' },
          parts: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                name: { type: 'string', required: true },
                watertight: { type: 'boolean', required: true },
                volume: { type: 'number', required: true },
              },
            },
          },
          pairs: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                partA: { type: 'string', required: true },
                partB: { type: 'string', required: true },
                intersectionVolume: { type: 'number', required: true },
                minDistance: { type: 'number', required: true },
                status: { type: 'string', required: true },
                contact: { type: 'boolean', description: 'Declared intentional contact; status is ok, not too_tight.' },
              },
            },
          },
        },
      },
      render: (_args: unknown, value: unknown) => [{
        type: 'text',
        text: JSON.stringify(value),
      }],
    },
    timeoutMs: 300_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        parts: { name: string; scadCode?: string; versionId?: string; translate?: number[]; rotate?: number[]; pose?: { datum?: string; axis?: number[]; angleDeg: number } }[];
        clearanceThreshold?: number;
        interferenceEpsilonMm3?: number;
        contacts?: { a: string; b: string }[];
      };
      const project = await allStores(exec);
      const { runStore, store } = project;
      if (!Array.isArray(a.parts) || a.parts.length < 2) {
        throw argError('validate_assembly', 'parts', 'needs at least 2 parts', 'an array of { name, versionId } — per-pair interference needs two solids',
          { example: 'validate_assembly({ parts: [{ name: "a", versionId: "v001" }, { name: "b", versionId: "v002" }] })', received: a?.parts });
      }
      assertPartNames(a.parts, 'validate_assembly');
      const inputs: AssemblyPartInput[] = [];
      const usedVersions: (string | null)[] = [];
      const geometries: { name: string; stl: Uint8Array; translate?: number[]; rotate?: number[] }[] = [];
      const renderStlByPart = new Map<string, string>();
      for (const p of a.parts) {
        const g = await resolvePartGeometry(p, project);
        usedVersions.push(g.versionId);
        geometries.push({ name: p.name, stl: g.stl, translate: p.translate, rotate: p.rotate });
        // The picture uses the library visual LOD; the pair check above used fit.
        if (g.versionId) {
          const visual = await libraryVisualStlPath(store, g.versionId);
          if (visual) renderStlByPart.set(p.name, visual);
        }
        // Assembly pose: rotate about a datum axis of the part itself. Resolved
        // from the version's datums.json; the same affine is applied to the
        // mesh (as a leading 3×3) — datums are not re-exported here, but the
        // geometry the pairs are computed on is the posed one.
        let matrix: readonly (readonly [number, number, number])[] | undefined;
        if (p.pose && typeof p.pose.angleDeg === 'number' && p.pose.angleDeg !== 0 && g.versionId) {
          const raw = await readVersionDatums(store, g.versionId);
          let anchor: [number, number, number] | null = null;
          let dir = (p.pose.axis as [number, number, number] | undefined) ?? null;
          for (const d of raw.axes) if (d.name === p.pose.datum) { anchor = d.point; dir = d.dir; }
          for (const d of raw.cylinders) if (d.name === p.pose.datum) { anchor = d.point; dir = d.dir; }
          for (const d of raw.planes) if (d.name === p.pose.datum) { anchor = d.point; dir = d.normal; }
          for (const d of raw.points) if (d.name === p.pose.datum) anchor = d.point;
          if (!anchor || !dir) {
            throw new Error(`pose datum "${p.pose.datum ?? '?'}" not found on version ${g.versionId}`);
          }
          const { axisAngleAffine, eulerMatrix } = await import('./assembly-check.ts');
          const poseA = axisAngleAffine(anchor, dir, p.pose.angleDeg);
          const rotM = p.rotate ? eulerMatrix(p.rotate as [number, number, number]) : null;
          const full = rotM
            ? [0, 1, 2].map((r) => [0, 1, 2].map((c) =>
                rotM[r]![0]! * poseA.m[0]![c]! + rotM[r]![1]! * poseA.m[1]![c]! + rotM[r]![2]! * poseA.m[2]![c]!,
              )) as unknown as readonly (readonly [number, number, number])[]
            : poseA.m;
          matrix = full;
        }
        inputs.push({
          name: p.name,
          stl: g.stl,
          transform: {
            translate: p.translate as [number, number, number] | undefined,
            // With a pose, the matrix already carries rotate∘pose — never both.
            ...(matrix
              ? { matrix }
              : { rotate: p.rotate as [number, number, number] | undefined }),
          },
        });
      }
      const sourceVersionIds = collectVersions(usedVersions);
      const report = await validateAssembly(inputs, a.clearanceThreshold ?? 0.75, a.interferenceEpsilonMm3 ?? 1e-3, a.contacts);

      // Persist as a run: the panel browses it as a product, and the geometry it
      // was computed on travels with it.
      const run = await beginRun(runStore, {
        kind: 'assembly',
        title: runSubject('assembly', geometries.map((g) => g.name), sourceVersionIds)
          ?? `装配间隙 · ${provenanceLabel(sourceVersionIds)}`,
      });
      for (const g of geometries) {
        await run.part(g.name, g.stl, { translate: g.translate, rotate: g.rotate });
      }
      await run.json('report.json', report);

      // ... and render the assembly the report is about. This is the only tool
      // that ever has every part at its placement in one place, so it is the
      // only place a whole-machine picture can come from; see assembly-render.ts.
      const pngs = await renderAssemblyViews(
        geometries.map((g) => ({
          name: g.name,
          stlPath: renderStlByPart.get(g.name) ?? join(run.dir, 'parts', `${g.name}.stl`),
          translate: g.translate,
          rotate: g.rotate,
        })),
        assemblyFrameDir(run.dir),
      );
      const refs: { view: string; ref: unknown }[] = [];
      try {
        for (const f of pngs) {
          const [ref] = await ctx.attachments.saveImages([{
            data: f.png, mediaType: 'image/png', name: `assembly-${f.view}`,
          }]);
          if (ref) refs.push({ view: f.view, ref });
        }
      } catch { /* pictures are a bonus; the numeric verdict already stands */ }

      const tight = report.pairs.filter((x) => x.status === 'too_tight').length;
      const clash = report.pairs.filter((x) => x.status === 'interference').length;
      // The canonical judgement (src/shared/judgement.ts). L0 geometry has no noise band:
      // a witness either contradicts the declared clearance (interference, or a measured
      // gap below `clearanceThreshold`) or nothing was found. So the honest mapping is
      // two-valued, and `difficult` is deliberately never emitted here — the margin lives
      // in `pairs[].minDistance` vs `clearanceThresholdMm`, both of which travel with it.
      // Computed ONCE, before the commit, so the run and the reply cannot disagree.
      const nonWatertight = report.parts.filter((p) => !p.watertight).map((p) => p.name);
      const judgement = nonWatertight.length > 0 || clash > 0 || tight > 0 ? 'excluded' : 'not-excluded';
      const judgedBy = {
        parts: report.parts.length,
        pairs: report.pairs.length,
        nonWatertight,
        interference: clash,
        tooTight: tight,
        intentionalContacts: report.intentionalContacts ?? 0,
        clearanceThresholdMm: report.thresholdMm,
        interferenceEpsilonMm3: report.interferenceEpsilonMm3,
      };
      await run.commit({
        title: runSubject('assembly', geometries.map((g) => g.name), sourceVersionIds)
          ?? `装配间隙 · ${provenanceLabel(sourceVersionIds)}`,
        sourceVersionIds,
        status: report.overallStatus === 'pass' ? 'pass' : 'fail',
        // Same value the tool returns; the run carries it so the panel can answer
        // "is this revision excluded?" without parsing a report.
        judgement,
        summary: `${report.pairs.length} 对 · 干涉 ${clash} · 过紧 ${tight} · 有意接触 ${report.intentionalContacts ?? 0}`,
        // Same part set = same question re-asked; the newest answer is the one
        // that counts, so older runs about this exact set become history.
        subject: `parts:${a.parts.map((p) => p.name).slice().sort().join('+')}`,
        request: { ...a },
      });

      assemblyRefsForFinalize = { refs, views: pngs.length, runId: run.id, thresholdMm: report.thresholdMm };
      return {
        overallStatus: report.overallStatus,
        judgement,
        judgedBy,
        parts: report.parts.map((p) => ({ name: p.name, watertight: p.watertight, volume: p.volume })),
        pairs: report.pairs,
      };
    },
    finalizeContent(_exec, result) {
      const value = (result as { value?: { overallStatus: string; parts: unknown[]; pairs: { partA: string; partB: string; intersectionVolume: number; minDistance: number; status: string }[] } }).value;
      const state = assemblyRefsForFinalize;
      assemblyRefsForFinalize = null;
      if (!value || !state) return undefined;
      const pairs = value.pairs;
      const clash = pairs.filter((p) => p.status === 'interference').length;
      const tight = pairs.filter((p) => p.status === 'too_tight').length;
      // Worst first: interference, then the smallest gaps. A 16-part assembly is
      // 120 pairs — the model needs the ones that are decisions, plus the scale
      // of what it is not being shown, not 120 rows of JSON.
      const rank = (p: { status: string }) => (p.status === 'interference' ? 0 : p.status === 'too_tight' ? 1 : 2);
      const sorted = [...pairs].sort((a, b) => rank(a) - rank(b) || a.minDistance - b.minDistance);
      const CAP = 24;
      const shown = sorted.slice(0, CAP);
      const hidden = sorted.slice(CAP);
      const lines = [
        `Assembly ${value.overallStatus}: ${value.parts.length} parts, ${pairs.length} pairs ` +
          `at a ${state.thresholdMm}mm clearance threshold — ${clash} interference, ${tight} too tight.`,
        `"interference" = the solids overlap; "too tight" = gap below ${state.thresholdMm}mm; "ok" = gap at or above it ` +
          '(the threshold is your choice, not a design fact — pass clearanceThreshold to change it).',
        ...shown.map((p) => `  ${p.status === 'interference'
          ? `INTERFERENCE ${p.partA}↔${p.partB} ${p.intersectionVolume.toFixed(2)}mm³`
          : `${p.minDistance.toFixed(3)}mm ${p.partA}↔${p.partB}${p.status === 'too_tight' ? ' (too tight)' : ''}`}`),
        ...(hidden.length
          ? [`  … and ${hidden.length} more pair(s), all with a gap ≥ ${hidden[0]!.minDistance.toFixed(3)}mm`]
          : []),
        (state.refs.length
          ? `Attached views of the whole assembly in order: ${state.refs.map((r) => r.view).join(', ')}. Look at these before trusting a shape.`
          : 'Assembly render unavailable (OpenSCAD/display) — numbers only.'),
        `Full pair list: runs/${state.runId}/report.json (run ${state.runId}).`,
        // Delivery gate, stated where delivery is being decided: green numbers
        // are two of the three claims; eyes and printability are the other two.
        '交付前纪律：绿色数字 ≠ 设计完成 — 必须看过装配渲染图（本条附带的图片），并对每个零件跑过 check_printability，才能宣布设计完成。',
      ];
      const blocks: unknown[] = [{ type: 'text', text: lines.join('\n') }];
      for (const r of state.refs) blocks.push({ type: 'image', attachment: r.ref });
      return blocks as never;
    },
  }), {
    id: 'cad_assembly',
    action: 'validate',
    trim: trimValidateAssembly,
    helpExample: {
      parts: [{ name: 'part', versionId: 'v001', translate: [0, 0, 0] }],
      contacts: [],
    },
    helpNotes: [
      'parts[]: { name*: string, versionId?: string, scadCode?: string, translate?: [x,y,z] mm, rotate?: [rx,ry,rz] deg, pose?: { datum?: string, axis?: [x,y,z], angleDeg: number* } }; give versionId OR scadCode; this tool has NO top-level `transform` field (use translate/rotate/pose on each part).',
      'parts[].pose rotates about a named datum of that part; pose.angleDeg is required when pose is present.',
      'contacts[]: { a*: partName, b*: partName } declares intentional contact (a seat/sliding face): too-tight clearance is reported as contact:true, interference still fails.',
      'Below 2 parts the call is refused; clearanceThreshold default 0.75mm, interferenceEpsilonMm3 default 1e-3.',
    ],
  });

  /** Shared by the simulate_physics tool and POST /api/cad/physics/run (docs/archive/M4-PREP.md §4.6 path ②). */
  async function runPhysicsJob(a: PhysicsToolArgs, project: ProjectStores) {
      const { runStore } = project;
      if (!Array.isArray(a.parts) || a.parts.length < 1) throw argError('simulate_physics', 'parts', 'needs at least 1 part', 'an array of { name, versionId } plus the body settings',
          { example: 'simulate_physics({ parts: [{ name: "a", versionId: "v001" }] })', received: a?.parts });
      assertPartNames(a.parts, 'simulate_physics');

      const parts: PhysicsPartInput[] = [];
      const stlFiles: { name: string; stlPath: string }[] = [];
      const usedVersions: (string | null)[] = [];
      const geometries: { name: string; stl: Uint8Array }[] = [];

      const sceneSolids: SceneSolid[] = [];
      for (const p of a.parts) {
        const g = await resolvePartGeometry(p, project);
        usedVersions.push(g.versionId);
        geometries.push({ name: p.name, stl: g.stl });
        // Same sanity pass as motion, same criterion (gap ÷ the part's own size):
        // a body dropped 500mm from everything gives "settled penetration 0" for
        // exactly the same empty reason a parked motion part does.
        sceneSolids.push({
          name: p.name,
          triangles: Math.round(parseBinaryStl(g.stl).triVerts.length / 3),
          ...transformedAabb(
            boundingBoxOf(parseBinaryStl(g.stl)),
            p.position as [number, number, number],
            p.rotation as [number, number, number] | undefined,
          ),
        });
        parts.push({
          name: p.name,
          stl: g.stl,
          bodyType: p.bodyType === 'fixed' ? 'fixed' : 'dynamic',
          position: p.position as [number, number, number],
          rotation: p.rotation as [number, number, number] | undefined,
          density: p.density,
          friction: p.friction,
          initialAngularVelocity: p.initialAngularVelocity as [number, number, number] | undefined,
        });
      }
      const sourceVersionIds = collectVersions(usedVersions);
      for (const solid of sceneSolids) {
        solid.connected = (a.joints ?? []).some((j) => j.bodyA === solid.name || j.bodyB === solid.name);
      }
      const suspectList = suspectParts(sceneSolids);
      const suspectLines = formatSuspects(suspectList);
      const warnCountPhys = suspectList.filter((x) => x.warn).length;
      const suspectWarnPhys = warnCountPhys > 0;

      const run = await beginRun(runStore, {
        kind: 'physics',
        title: runSubject('physics', geometries.map((g) => g.name), sourceVersionIds)
          ?? `刚体物理 · ${provenanceLabel(sourceVersionIds)}`,
      });
      for (const g of geometries) {
        await run.part(g.name, g.stl);
        stlFiles.push({ name: g.name, stlPath: join(run.dir, 'parts', `${g.name}.stl`) });
      }

      // Slope scenario without hand-computing a gravity vector: PROJECT.md had
      // to teach the agent `[9810·sin5°, 0, −9810·cos5°]`. Explicit gravity
      // still wins when given.
      let gravity = a.gravity as [number, number, number] | undefined;
      if (!gravity && typeof a.tiltDeg === 'number' && a.tiltDeg !== 0) {
        const th = (a.tiltDeg * Math.PI) / 180;
        const ax = (a.tiltAboutAxis ?? [0, 1, 0]) as [number, number, number];
        const alen = Math.hypot(...ax) || 1;
        const [ux, uy, uz] = ax.map((x) => x / alen);
        const c = Math.cos(th), s = Math.sin(th), C = 1 - c;
        const rot = (v: [number, number, number]): [number, number, number] => [
          c * v[0] + C * ux * (ux * v[0] + uy * v[1] + uz * v[2]) + s * (uy * v[2] - uz * v[1]),
          c * v[1] + C * uy * (ux * v[0] + uy * v[1] + uz * v[2]) + s * (uz * v[0] - ux * v[2]),
          c * v[2] + C * uz * (ux * v[0] + uy * v[1] + uz * v[2]) + s * (ux * v[1] - uy * v[0]),
        ];
        gravity = rot([0, 0, -9810]);
      }
      // ---- joint axes -----------------------------------------------------
      // `axis` is one local vector for BOTH bodies, which is only right when
      // their frames are parallel. A hinge between a [90,0,0]-rotated beam and
      // an unrotated pan needs world→local per body; `axisWorld` does that, and
      // `axisA`/`axisB` are the explicit form.
      const partOf = (name: string) => {
        const part = a.parts.find((p) => p.name === name);
        if (!part) {
          throw argError('simulate_physics', 'joints', 'names a part that is not in this scenario',
            'bodyA/bodyB must name parts of this scenario', { received: name });
        }
        return part;
      };
      const localDir = (name: string, world: number[]): [number, number, number] => {
        const part = partOf(name);
        const rot = (part.rotation ?? undefined) as [number, number, number] | undefined;
        const w: [number, number, number] = [world[0]!, world[1]!, world[2]!];
        if (!rot) return w;
        const R = eulerMatrix(rot);
        return [
          R[0]![0]! * w[0] + R[1]![0]! * w[1] + R[2]![0]! * w[2],
          R[0]![1]! * w[0] + R[1]![1]! * w[1] + R[2]![1]! * w[2],
          R[0]![2]! * w[0] + R[1]![2]! * w[1] + R[2]![2]! * w[2],
        ];
      };
      const localPoint = (name: string, world: number[]): [number, number, number] => {
        const part = partOf(name);
        const pos = part.position as [number, number, number];
        const rot = (part.rotation ?? undefined) as [number, number, number] | undefined;
        const w: [number, number, number] = [world[0]! - pos[0]!, world[1]! - pos[1]!, world[2]! - pos[2]!];
        if (!rot) return w;
        const R = eulerMatrix(rot);
        return [
          R[0]![0]! * w[0] + R[1]![0]! * w[1] + R[2]![0]! * w[2],
          R[0]![1]! * w[0] + R[1]![1]! * w[1] + R[2]![1]! * w[2],
          R[0]![2]! * w[0] + R[1]![2]! * w[1] + R[2]![2]! * w[2],
        ];
      };
      const svgConnections = (joints: { type?: string }[]): boolean => joints.some((j) => j.type === 'contact');
      const resolvedJoints = (a.joints ?? []).map((j) => {
        // A gear coupling has no anchors to resolve; it only names two shafts.
        if (j.type === 'gear') return j as never;
        // A CONTACT connection has anchors but no axis: the bodies are held only by
        // their own geometry and friction, which is how "does it come apart?" is
        // asked (an ideal joint can never open, so it can never answer it).
        if (j.type === 'contact') {
          if (j.anchorA === undefined || j.anchorB === undefined) {
            if (!Array.isArray(j.anchorWorld) || j.anchorWorld.length !== 3) {
              throw argError('simulate_physics', 'joints', 'a contact needs anchorA + anchorB OR anchorWorld',
                'the two mating points, in each body\'s own frame, or one anchorWorld',
                { received: { bodyA: j.bodyA, bodyB: j.bodyB } });
            }
            return { ...j, anchorA: localPoint(j.bodyA, j.anchorWorld), anchorB: localPoint(j.bodyB, j.anchorWorld) } as never;
          }
          return j as never;
        }
        let out = j;
        if (j.anchorA === undefined || j.anchorB === undefined) {
          if (!Array.isArray(j.anchorWorld) || j.anchorWorld.length !== 3) {
            throw argError('simulate_physics', 'joints', 'needs anchorA + anchorB OR anchorWorld',
              'both per-body anchors, or one anchorWorld in mm',
              { received: { bodyA: j.bodyA, bodyB: j.bodyB, anchorA: j.anchorA, anchorB: j.anchorB } });
          }
          out = { ...out, anchorA: localPoint(j.bodyA, j.anchorWorld), anchorB: localPoint(j.bodyB, j.anchorWorld) };
        }
        if (j.axisWorld) {
          return {
            ...out,
            axisA: localDir(j.bodyA, j.axisWorld),
            axisB: localDir(j.bodyB, j.axisWorld),
          };
        }
        if (j.axisA || j.axisB) {
          if (!Array.isArray(j.axisA) || !Array.isArray(j.axisB)) {
            throw argError('simulate_physics', 'joints', 'needs BOTH axisA and axisB (each body\'s own frame)',
              'axisA + axisB, or axisWorld, or the same-frame axis shorthand',
              { received: { bodyA: j.bodyA, bodyB: j.bodyB, axisA: j.axisA, axisB: j.axisB } });
          }
          return out;
        }
        if (!Array.isArray(j.axis)) {
          throw argError('simulate_physics', 'joints', 'needs an axis',
            'axis (same local vector in both bodies), axisA + axisB, or axisWorld',
            { received: { bodyA: j.bodyA, bodyB: j.bodyB } });
        }
        return out;
      });
      // ── how high a drop may be ────────────────────────────────────────────
      // A drop test is about the LANDING (does the centre of mass stay over its
      // support, does a joint open), not about a fall from orbit. Two limits,
      // both measured from the assembled geometry, so the cost is bounded by the
      // question: (1) never higher than the assembly itself, (2) never above
      // 200mm (a tall assembly would otherwise cost tens of thousands of steps
      // for a landing nobody asked about).
      const MAX_DROP_MM = 200;
      if (a.ground) {
        const groundZ = (a.ground as { z?: number }).z ?? 0;
        // The FALLING assembly is the dynamic bodies; a fixed fixture standing on
        // the ground is the environment, not something being dropped. Measuring the
        // release height over every solid made a fixture make the drop invalid
        // ("lowest surface 0mm"), which is not what the caller asked.
        const dynamicNames = new Set(parts.filter((p) => p.bodyType !== 'fixed').map((p) => p.name));
        const falling = sceneSolids.filter((solid) => dynamicNames.has(solid.name));
        const considered = falling.length > 0 ? falling : sceneSolids;
        const lowest = Math.min(...considered.map((solid) => solid.min[2]));
        const highest = Math.max(...considered.map((solid) => solid.max[2]));
        const releaseHeight = lowest - groundZ;
        const cap = Math.min(highest - lowest, MAX_DROP_MM);
        if (!(releaseHeight > 0)) {
          throw argError('simulate_physics', 'ground',
            'ground is at or above the assembly\'s lowest point',
            'accepts a ground plane BELOW the lowest dynamic surface; the lowest surface is at '
              + lowest.toFixed(2) + 'mm and the ground at ' + groundZ.toFixed(2) + 'mm, so nothing would fall',
            { received: { groundZ, lowestSurfaceMm: lowest } });
        }
        if (releaseHeight > cap + 1e-6) {
          throw argError('simulate_physics', 'ground',
            'release height exceeds the cap',
            'accepts a release height <= min(assembly height, ' + MAX_DROP_MM + 'mm); the release height is '
              + releaseHeight.toFixed(1) + 'mm and the cap is ' + cap.toFixed(1)
              + 'mm — raise the ground to ' + (lowest - cap).toFixed(1) + 'mm or lower the parts. A drop is about the landing, not the fall.',
            { received: { releaseHeightMm: +releaseHeight.toFixed(2), capMm: +cap.toFixed(2) } });
        }
      }

      // A DROP NEEDS A FINE STEP. The default 1/60 is fine for a hinge but not for
      // an impact: a body arriving at sqrt(2gh) advances v·dt per step, and at
      // 1.3 m/s that is 22mm per step — the solver then resolves the landing as
      // deep penetration, the restitution is spent pushing it out, and the bounce
      // measured zero (2026-12-09, measured at 0 bounce @1/60 vs 7mm @1/500).
      // So `ground` implies "keep the arrival under 1mm per step" unless the
      // caller chose a timestep themselves.
      let concernDropDuration: number | undefined;
      if (a.ground) {
        const groundZ = (a.ground as { z?: number }).z ?? 0;
        const g = Math.abs(gravity?.[2] ?? 9810) || 9810;
        const dynamicNames = new Set(parts.filter((p) => p.bodyType !== 'fixed').map((p) => p.name));
        const falling = sceneSolids.filter((solid) => dynamicNames.has(solid.name));
        const lowest = Math.min(...(falling.length > 0 ? falling : sceneSolids).map((solid) => solid.min[2]));
        const fallMm = Math.max(1, lowest - groundZ);
        const fallSec = Math.sqrt((2 * fallMm) / g);
        // Land, bounce, settle: three fall times, plus a margin, capped at 2s.
        concernDropDuration = Math.min(2, Math.max(0.5, (3 * fallSec) + 0.35));
      }
      let timestepSec = a.timestepSec as number | undefined;
      if (timestepSec === undefined && a.ground) {
        const groundZ = (a.ground as { z?: number }).z ?? 0;
        const g = Math.abs(gravity?.[2] ?? 9810) || 9810;
        const top = Math.max(...parts.map((p) => p.position[2]));
        const fallMm = Math.max(1, top - groundZ);
        const impactSpeed = Math.sqrt(2 * g * fallMm);
        timestepSec = Math.min(1 / 240, Math.max(1 / 4000, 0.001 / impactSpeed));
      }
      // A DROP DOES NOT JUDGE A CONNECTION. Landing (time, speed, bounce) and
      // stability (centre of mass over its support) are impact questions; "does
      // this connection open" is a quasi-static one, and asking it with an impact
      // mixes two verdicts into one run that neither answers cleanly. Declaring
      // both is refused rather than silently ignored: a drop's separation numbers
      // would otherwise be read as "it survived the shock", which this tool does
      // not test.
      if (a.ground && svgConnections(resolvedJoints as { type?: string }[])) {
        throw argError('simulate_physics', 'joints',
          'a drop does not judge a connection',
          'ground + a `contact` joint in one run asks two different questions; the drop answers landing and centre-of-mass stability, the connection is answered by fitSweep (six quasi-static directions, cheap). Run them separately.',
          { received: { ground: true, contactJoints: (resolvedJoints as { type?: string }[]).filter((j) => j.type === 'contact').length } });
      }
      const baseScenario = {
        parts,
        joints: resolvedJoints as never,
        durationSec: a.durationSec ?? concernDropDuration,
        timestepSec,
        gravity,
        ground: a.ground,
        keyframeCount: 6,
        jointContacts: a.jointContacts === true,
        solverIterations: a.solverIterations,
        ccdSubsteps: a.ccdSubsteps,
      };
      const report = await runPhysics(baseScenario);

      // ── the FIT SWEEP: turn the assembly over instead of dropping it ────────
      // "Will this come apart?" does not need a fall. Six short runs — gravity
      // along ±X, ±Y, ±Z — is the hand test (turn it over, does anything fall
      // off) and it costs a fraction of a drop: no ground, no restitution, no
      // height cap, no impact, so the step can stay coarse. Each direction is its
      // own reproducible observation, which a single tumble is not.
      let fitSweep: {
        sec: number;
        directions: { gravity: [number, number, number]; opened: { joint: string; openedAtSec: number; maxSeparationMm: number }[] }[];
        failing: { joint: string; gravity: [number, number, number]; openedAtSec: number }[];
      } | null = null;
      if (a.fitSweep && (svgConnections(resolvedJoints))) {
        const sec = Math.max(0.1, Math.min(2, Number(a.fitSweepSec ?? 0.4)));
        const g0 = Math.abs(gravity?.[2] ?? 9810) || 9810;
        const dirs: [number, number, number][] = [[0, 0, -1], [0, 0, 1], [0, -1, 0], [0, 1, 0], [-1, 0, 0], [1, 0, 0]];
        fitSweep = { sec, directions: [], failing: [] };
        for (const dir of dirs) {
          const g: [number, number, number] = [dir[0] * g0, dir[1] * g0, dir[2] * g0];
          let swept;
          try {
            swept = await runPhysics({
              ...baseScenario,
              gravity: g,
              ground: undefined,
              durationSec: sec,
              timestepSec: Math.max(1 / 480, Math.min(1 / 120, timestepSec ?? 1 / 120)),
              keyframeCount: 2,
            });
          } catch { continue; }
          const opened = (swept.metrics.connections ?? [])
            .filter((c) => c.openedAtSec !== undefined)
            .map((c) => ({ joint: c.joint, openedAtSec: c.openedAtSec!, maxSeparationMm: c.maxSeparationMm }));
          fitSweep.directions.push({ gravity: g, opened });
          for (const hit of opened) fitSweep.failing.push({ joint: hit.joint, gravity: g, openedAtSec: hit.openedAtSec });
        }
      }
      if (fitSweep) report.metrics.fitSweep = fitSweep;
      // Render keyframes and persist the newest 4 as model-visible attachments.
      const { frames, warnings: renderWarnings } = await renderKeyframes(report, stlFiles, join(run.dir, 'frames'));
      if (renderWarnings.length > 0) {
        report.metrics.jointViolations.push(...renderWarnings.slice(0, 3).map((w) => `render: ${w}`));
      }
      const keep = frames.slice(0, 4);
      const refs: { view: string; ref: unknown }[] = [];
      try {
        for (const f of keep) {
          const [ref] = await ctx.attachments.saveImages([{ data: f.png, mediaType: 'image/png', name: `physics-${f.view}` }]);
          if (ref) refs.push({ view: f.view, ref });
        }
      } catch (e) {
        report.metrics.jointViolations.push(`attachment save failed: ${String((e as Error).message)}`);
      }

      report.metrics.geometrySuspects = suspectLines;
      report.metrics.geometrySuspectRule = SUSPECT_RULE;
      report.metrics.geometrySuspectWarn = warnCountPhys;
      await run.json('report.json', report);
      await run.json('trajectory.json', {
        kind: 'physics',
        durationSec: report.durationSec,
        trajectory: report.trajectory,
        // The floor the run was solved against, so the player can put its grid
        // THERE instead of guessing one from the sampled poses.
        ...(report.metrics.drop ? { groundZ: report.metrics.drop.groundZ } : {}),
      });
      const svg = report.metrics;
      const openedConnections = (svg.connections ?? []).filter((c) => c.openedAtSec !== undefined);
      const sank = svg.settledPenetrationMm > 1;
      const fellNames = Object.entries(svg.fellOver).filter(([, v]) => v === true).map(([n]) => n);
      const maxJointGap = Math.max(0, ...(svg.initialJointGaps ?? []).map((g) => g.gapMm));
      const gapWarn = maxJointGap > 0.5;
      // Only the sweep may fail a run on a connection: a drop has no opinion.
      const fitFailures = (fitSweep?.failing ?? []);
      const overall: RunStatus = sank || fellNames.length > 0 || svg.jointViolations.length > 0 || suspectWarnPhys || gapWarn || fitFailures.length > 0 ? 'check' : 'pass';
      const summaryText = `稳态穿透 ${svg.settledPenetrationMm.toFixed(2)}mm` +
          (maxJointGap > 0.1 ? ` · 初始失配 ${maxJointGap.toFixed(2)}mm` : '') +
          (fellNames.length ? ` · 倒下 ${fellNames.join(',')}` : '') +
          (svg.jointViolations.length ? ` · 约束异常 ${svg.jointViolations.length}` : '') +
          (suspectWarnPhys ? ` · ⚠ 几何疑点 ${warnCountPhys}` : '') +
          (fitFailures.length
            ? ` · ⚠ 装配会散：${[...new Set(fitFailures.map((f) => f.joint))].join(',')} 需胶水或改设计`
            : '') +
          (openedConnections.length
            ? ` · 脱开 ${openedConnections.map((c) => `${c.joint}@${(c.openedAtSec ?? 0).toFixed(2)}s`).join(',')}（准静态，非冲击）`
            : '') +
          (svg.drop
            ? (svg.drop.landed
              ? ` · 落地 ${(svg.drop.impactTimeSec ?? 0).toFixed(3)}s（${(svg.drop.impactSpeedMmPerSec ?? 0).toFixed(0)}mm/s）`
                + (svg.drop.bounceCount ? ` · 弹跳 ${svg.drop.bounceCount} 次 ${svg.drop.maxBounceHeightMm.toFixed(2)}mm` : ' · 未弹跳')
              : ' · 未落地')
            + (svg.drop.comOutsideSupportAtImpact
              ? ' · 重心越出支撑（会倒）'
              : (svg.drop.supportMarginAtImpactMm !== undefined
                ? ` · 重心余量 ${svg.drop.supportMarginAtImpactMm.toFixed(1)}mm`
                : ''))
            : '');
      await run.commit({
        title: runSubject('physics', geometries.map((g) => g.name), sourceVersionIds)
          ?? `刚体物理 · ${provenanceLabel(sourceVersionIds)}`,
        sourceVersionIds,
        status: overall,
        // Physics has no "excluded" case (a topple is not a contract violation),
        // but nothing here is a clean bill either: every warning is `difficult`.
        judgement: overall === 'check' ? 'difficult' : 'not-excluded',
        summary: summaryText,
      });

      const result = {
        overallStatus: overall,
        settledPenetrationMm: svg.settledPenetrationMm,
        maxPenetrationMm: svg.maxPenetrationMm,
        fellOver: svg.fellOver,
        jointViolations: svg.jointViolations,
        initialJointGaps: svg.initialJointGaps ?? [],
        jointToleranceMm: svg.jointToleranceMm ?? 2,
        contactsDisabled: svg.contactsDisabled ?? [],
        colliders: svg.colliders ?? {},
        closedLoop: svg.closedLoop ?? false,
        loopJoints: svg.loopJoints ?? [],
        ...(svg.holdAnalysis ? { holdAnalysis: svg.holdAnalysis } : {}),
        ...(svg.motors ? { motors: svg.motors } : {}),
        frictions: svg.frictions ?? {},
        ...(svg.gears ? { gears: svg.gears } : {}),
        ...(svg.drop ? { drop: svg.drop } : {}),
        ...(svg.connections ? { connections: svg.connections } : {}),
        ...(svg.fitSweep ? { fitSweep: svg.fitSweep } : {}),
        notes: svg.notes,
        geometrySuspects: suspectLines,
        geometrySuspectRule: SUSPECT_RULE,
        summary: summaryText,
        keyframes: keep.map((f) => f.view),
        runId: run.id,
        playback: PLAYBACK_HINT(run.id),
      };
      physicsResultForFinalize = { refs, overall: result.overallStatus };
      return result;
  }

  // --- simulate_physics: rigid-body drop/swing/topple validation ---
  registerTool(defineTool({
    name: 'simulate_physics',
    description:
      'Rigid-body simulation (rapier, z-up, millimetres) over discrete parts: settled penetration, toppling, joint violations, drift, plus keyframe images. Declare `ground` to ask a DROP question — a plane at z with friction/restitution; the run then reports impact time, impact speed, bounces and when it rests (`drop`), instead of letting free bodies fall forever. The release height is CAPPED at min(assembly height, 200mm) and an over-height drop is refused: this test is about the landing (centre of mass, joints opening), not a fall from orbit, and the step budget follows the question. With `ground` the report also answers the STABILITY question: the mass-weighted centre of mass against the convex hull of the actual contact points (`supportMarginAtImpactMm`, `worstSupportMarginMm`, `comOutsideSupportAtImpact`; positive = over what is under it, negative = it cannot stay upright). Out of scope on purpose: part fracture and fastener failure — the bodies are rigid, and joints are IDEAL constraints, so this tool can report that a joint held (anchor drift) but not that it opened; a loose joint is asked with a `contact` joint instead — no constraint at all, the bodies held only by their own geometry and friction (a Ø8 pin in a Ø8.2 blind socket), which reports maxSeparationMm / openedAtSec / finalSeparationMm. A DROP deliberately does not judge a connection (declaring ground + a contact joint is refused): landing and stability are impact questions, "does it come apart" is answered by `fitSweep`, which is quasi-static and costs an order of magnitude less. Joints may be revolute (hinge) or prismatic (slide). Contact model: convex dynamic parts use a hull, concave parts their EXACT mesh (a hull would fill a fork/cavity and report phantom penetration); the two bodies of a joint do NOT collide by default — a bearing is designed to overlap in clearance (pass jointContacts:true only for a stopper that must). t=0 anchors >2mm apart are REFUSED, not warmed up. Topple is measured relative to the authored pose, not world up, so a part authored at 90° is not "toppled" at t=0. For a joint between differently-oriented bodies use axisA+axisB or axisWorld; a bare axis is one local vector for both and is only right for parallel frames. A revolute joint may carry a torque-limited motor (`motor`): with one the mechanism is DRIVEN and keeps turning; without one the only input is an impulse (initialAngularVelocity) that dies at the first tooth/stop — a still keyframe then means "nothing drove it", not "it slips". Joints may also be `gear` (a kinematic ratio coupling between two shafts — rapier has no gear constraint, so it is prescribed, not solved). `metrics.motors` reports commanded vs measured so a stall is a number. Two more INPUTS decide whether that verdict means anything: `friction` per part (default rapier 0.5, echoed in `metrics.frictions` — a self-locking worm is η≈19% at 0.5 and η≈40% at POM\'s 0.15) and `timestepSec` (default 1/60, too coarse for fast contact: keep v·dt ≤ clearance/10, e.g. 1/2000 for a 20 rad/s shaft).',
    parameters: {
      parts: {
        type: 'array',
        required: true,
        description: 'Parts in the scene.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string', required: true, description: 'Unique part name.' },
            scadCode: { type: 'string', description: 'Complete OpenSCAD source for this part. Give this OR versionId.' },
            versionId: { type: 'string', description: 'Use a saved version\'s model.stl as this part\'s geometry (records provenance: the run then lists that version as its source). Overrides scadCode.' },
            bodyType: { type: 'string', required: true, enum: ['dynamic', 'fixed'], description: '"dynamic" (moves) or "fixed" (immovable boundary).' },
            position: {
              type: 'array', required: true,
              description: 'Initial position [x,y,z] mm. For a fixed ground plate remember cube(..., center=true) vs corner-origin.',
              items: { type: 'number' },
            },
            rotation: { type: 'array', description: 'Initial rotation [rx,ry,rz] degrees XYZ.', items: { type: 'number' } },
            density: { type: 'number', description: 'kg/mm³. Default 1.05e-6 (ABS plastic).' },
            friction: {
              type: 'number',
              description: 'Coulomb friction μ for this part\'s collider. Default: rapier\'s own 0.5 — a number nobody chose. Declare it whenever friction is part of the question: a single-start worm (lead 7.1°) at μ=0.5 has a 26.6° friction angle and is deep in self-locking (η≈19%), while POM-on-POM μ≈0.15 is a different machine (η≈40%). The μ actually applied is echoed in metrics.frictions.',
            },
            initialAngularVelocity: { type: 'array', description: 'rad/s, e.g. a push on a hinged door.', items: { type: 'number' } },
          },
        },
      },
      joints: {
        type: 'array',
        description: 'Joints between parts: "revolute" (hinge) or "prismatic" (slide).',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            type: { type: 'string', description: '"revolute" (hinge, default), "prismatic" (slide along the axis), "gear" (a ratio coupling between two shafts), or "contact" (a DECLARED CONNECTION held only by geometry+friction — use it to ask whether a pin-in-bore / clamped fit comes apart; reports maxSeparationMm, openedAtSec, finalSeparationMm).' },
            seatMm: { type: 'number', description: 'contact only: how far the two anchors may separate before the connection counts as OPEN, mm. Default 2 (the joint tolerance); a shallow seat (0.2mm pin tip) should say so.' },
            bodyA: { type: 'string', required: true },
            bodyB: { type: 'string', required: true },
            anchorA: { type: 'array', description: 'Joint point in A local frame [x,y,z] mm — give this AND anchorB, OR anchorWorld.', items: { type: 'number' } },
            anchorB: { type: 'array', description: 'Joint point in B local frame [x,y,z] mm.', items: { type: 'number' } },
            anchorWorld: { type: 'array', description: 'Joint point in WORLD coordinates [x,y,z] mm; the tool derives both local anchors. Preferred whenever either body is rotated.', items: { type: 'number' } },
            axis: { type: 'array', description: 'Same local hinge/slide axis in BOTH bodies. Only correct when their frames are parallel; for a rotated pair give axisA + axisB, or axisWorld.', items: { type: 'number' } },
            axisA: { type: 'array', description: 'Hinge/slide axis in A\'s local frame — give with axisB.', items: { type: 'number' } },
            axisB: { type: 'array', description: 'Hinge/slide axis in B\'s local frame — give with axisA.', items: { type: 'number' } },
            axisWorld: { type: 'array', description: 'Hinge/slide axis in WORLD coordinates at t=0; the tool converts it to each body\'s local frame. Use this whenever the two bodies have different rotations.', items: { type: 'number' } },
            limits: { type: 'array', description: 'prismatic only: allowed travel [min,max] mm along the axis.', items: { type: 'number' } },
            staticFriction: {
              type: 'number',
              description: 'prismatic only: static friction μ. Adds a quasi-static hold analysis (μ·m·|g⊥| vs m·|g∥| → holds/slides) to the report — rapier joints carry no friction, so this is analytic, not simulated.',
            },
            ratio: {
              type: 'number',
              description: 'gear only: turns of bodyB per turn of bodyA about each body\'s own axisA/axisB, signed. For an external mesh ratio = \u2212z_A/z_B (20T driving 40T \u2192 \u22120.5); a 12:1 worm is \u22121/12. The coupling is kinematic and exact: it prescribes the ratio, transfers no torque, and the pair does not collide — "do the teeth actually drive it" is a contact run WITHOUT this joint, and "do they collide" is simulate_motion\'s interference timeline.',
            },
            motor: {
              type: 'object',
              additionalProperties: false,
              description: 'revolute only: a torque-limited VELOCITY MOTOR on this hinge — it drives bodyB relative to bodyA and keeps driving. Without it the only motion input is initialAngularVelocity, an impulse that dies at the first tooth/stop; a mechanism that is supposed to run needs a motor. The report echoes target vs measured in metrics.motors, so a stall (measured << target) is visible rather than a still frame. Not a measurement of transmitted power.',
              properties: {
                targetVelocityRadPerSec: { type: 'number', required: true, description: 'Target angular velocity of B relative to A about the joint axis (right-hand rule about axisA, world direction at t=0), rad/s. 0 = a brake that holds against any torque under the cap.' },
                maxTorqueNm: { type: 'number', required: true, description: 'Hard cap on motor torque, N·m (must be > 0). An uncapped motor is not a model: the cap is what makes a stall a result instead of a silently wrong still frame.' },
                damping: { type: 'number', description: 'Rapier velocity-motor damping, N·m·s/rad. Default = maxTorqueNm × 100, so a 0.01 rad/s speed error already saturates the cap and maxTorqueNm means what it says (with the raw maxTorqueNm a target-0 "brake" becomes a damper that sags).' },
              },
            },
          },
        },
      },
      durationSec: { type: 'number', description: 'Simulation length. Default 2.' },
      timestepSec: {
        type: 'number',
        description: 'Integration step, s. Default 1/60 — which is WRONG for fast contact: a surface moving v mm/s advances v·dt per step, and when that is comparable to the clearance the solver resolves the teeth as interpenetration (a worm at 2 rad/s on a 4mm pitch radius advances 0.133mm/step against a 0.03–0.15mm backlash). Rule of thumb: v·dt ≤ clearance/10, e.g. 1/2000 for a 20 rad/s shaft. Cost is linear in steps.',
      },
      gravity: { type: 'array', description: 'mm/s². Default [0,0,-9810] (z-up).' },
      fitSweep: {
        type: 'boolean',
        description: 'Turn the assembly over instead of dropping it: six short runs with gravity along ±X/±Y/±Z, driven by the declared `contact` joints. Reports `fitSweep.failing` — connections that open in at least one direction, i.e. "it comes apart when handled"; a non-empty list makes the run `check` and the summary says 需胶水或改设计. No ground, no impact, coarse step: much cheaper than a drop. Only meaningful with `contact` joints (an ideal joint cannot open).',
      },
      fitSweepSec: { type: 'number', description: 'Seconds per direction for fitSweep. Default 0.4.' },
      ground: {
        type: 'object',
        description: 'A ground plane at z (mm, default 0) to drop onto. The release height (lowest DYNAMIC surface above z) must be <= min(assembly height, 200mm) or the call is refused. With it the report carries metrics.drop: dropHeightMm, impactTimeSec, impactSpeedMmPerSec, bounceCount, maxBounceHeightMm, restTimeSec. Without it there is no floor — free bodies fall forever, and "how long until it lands" has no answer.',
        properties: {
          z: { type: 'number', description: 'Plane height, mm. Default 0.' },
          friction: { type: 'number', description: 'Coulomb friction of the ground. Default rapier\'s 0.5.' },
          restitution: { type: 'number', description: 'Bounciness 0..1. The declared value governs (MAX combine rule), so a part with no restitution declared still bounces.' },
        },
        additionalProperties: false,
      },
      tiltDeg: {
        type: 'number',
        description: 'Tilt gravity by this many degrees about tiltAboutAxis (default [0,1,0]) — the slope scenario without hand-computing the gravity vector. Ignored when gravity is given.',
      },
      tiltAboutAxis: { type: 'array', description: 'Axis to tilt about, default [0,1,0].', items: { type: 'number' } },
      solverIterations: {
        type: 'number',
        description: 'Solver iterations per step. Default 4 (rapier default, tuned for a metre-scale scene). Raise it (16-32) when a stiff chain or a thin-contact run reports settled penetration: it is the second knob after timestepSec, and unlike timestepSec it does not multiply the cost of every step. Echoed in metrics.solver.',
      },
      ccdSubsteps: {
        type: 'number',
        description: 'Continuous-collision substeps per step. Default 1. Raise (4-8) when a fast, thin part must not tunnel: a 6400 rpm tooth at a 4.8mm pitch radius advances ~0.67mm per 1/1000 step, far more than the 0.028mm backlash it is supposed to resolve. Echoed in metrics.solver.',
      },
      jointContacts: {
        type: 'boolean',
        description: 'Default false: the two bodies of a JOINT do not collide, because a bearing is designed to have its parts inside one another\'s clearance. Set true only when a stopper really is supposed to collide on the jointed pair.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          overallStatus: { type: 'string', required: true },
          settledPenetrationMm: { type: 'number', required: true },
          geometrySuspects: {
            type: 'array', required: true, items: { type: 'string' },
            description: 'Parts far from everything BY THEIR OWN SIZE (gap ÷ bbox diagonal > 5) or simple box geometry (<= 24 triangles). A fact, not a verdict: status is unchanged. Empty is the normal case.',
          },
          geometrySuspectRule: { type: 'string', required: true, description: 'The rule applied to produce geometrySuspects, in words.' },
          summary: { type: 'string', required: true, description: 'The one-line verdict, same text the run commits: penetration, topple, drop landing, stability margin, and any connection that comes apart.' },
          connections: {
            type: 'array',
            description: 'One entry per `contact` joint: did the declared connection HOLD? maxSeparationMm is the largest anchor separation during the run, openedAtSec is the first moment it exceeded the tolerance (absent = it held).',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                joint: { type: 'string', required: true },
                maxSeparationMm: { type: 'number', required: true },
                finalSeparationMm: { type: 'number', required: true },
                toleranceMm: { type: 'number', required: true },
                openedAtSec: { type: 'number' },
              },
            },
          },
          fitSweep: {
            type: 'object',
            description: 'Present when `fitSweep` was requested: gravity along ±X/±Y/±Z, short runs, per-direction list of which declared connection opened. `failing` is the union — non-empty means the assembly comes apart when turned over.',
            additionalProperties: false,
            properties: {
              sec: { type: 'number', required: true },
              directions: {
                type: 'array', required: true,
                items: {
                  type: 'object', additionalProperties: false,
                  properties: {
                    gravity: { type: 'array', required: true, items: { type: 'number' } },
                    opened: {
                      type: 'array', required: true,
                      items: {
                        type: 'object', additionalProperties: false,
                        properties: {
                          joint: { type: 'string', required: true },
                          openedAtSec: { type: 'number', required: true },
                          maxSeparationMm: { type: 'number', required: true },
                        },
                      },
                    },
                  },
                },
              },
              failing: {
                type: 'array', required: true,
                items: {
                  type: 'object', additionalProperties: false,
                  properties: {
                    joint: { type: 'string', required: true },
                    gravity: { type: 'array', required: true, items: { type: 'number' } },
                    openedAtSec: { type: 'number', required: true },
                  },
                },
              },
            },
          },
          drop: {
            type: 'object',
            description: 'Present only when the scenario declared `ground`: what the drop actually did. impactTimeSec / impactSpeedMmPerSec are measured at the first ground contact, not derived from the release height.',
            additionalProperties: false,
            properties: {
              groundZ: { type: 'number', required: true },
              dropHeightMm: { type: 'number', required: true },
              landed: { type: 'boolean', required: true },
              impactTimeSec: { type: 'number' },
              impactSpeedMmPerSec: { type: 'number' },
              bounceCount: { type: 'number', required: true },
              maxBounceHeightMm: { type: 'number', required: true },
              restTimeSec: { type: 'number' },
              supportMarginAtImpactMm: { type: 'number' },
              comOutsideSupportAtImpact: { type: 'boolean' },
              supportMarginAtRestMm: { type: 'number' },
              comOutsideSupportAtRest: { type: 'boolean' },
              worstSupportMarginMm: { type: 'number' },
            },
          },
          maxPenetrationMm: { type: 'number', required: true },
          fellOver: { type: 'object', required: true, additionalProperties: true },
          jointViolations: { type: 'array', required: true, items: { type: 'string' } },
          initialJointGaps: {
            type: 'array', required: true,
            description: 'Anchor gap per joint measured at t=0, before any step. A gap > jointToleranceMm is REFUSED, not simulated.',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                joint: { type: 'string', required: true },
                gapMm: { type: 'number', required: true },
              },
            },
          },
          jointToleranceMm: { type: 'number', required: true },
          contactsDisabled: {
            type: 'array', required: true, items: { type: 'string' },
            description: 'Jointed pairs whose mutual contact is OFF. A bearing is designed to have clearance, not a clash; a stopper on exactly that pair needs another check.',
          },
          colliders: {
            type: 'object', required: true, additionalProperties: true,
            description: 'Collision shape per part: "hull" (convex) or "trimesh" (concave; exact, no phantom contact).',
          },
          closedLoop: {
            type: 'boolean', required: true,
            description: 'The kinematic graph contains a cycle. A FACT about the mechanism, not a verdict: a closed loop can pass. It is reported so a reader need not re-derive connectivity.',
          },
          loopJoints: {
            type: 'array', required: true, items: { type: 'string' },
            description: 'The joints that close a loop, in declaration order (empty for a tree).',
          },
          holdAnalysis: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                joint: { type: 'string', required: true },
                mu: { type: 'number', required: true },
                massKg: { type: 'number', required: true },
                axialDriveN: { type: 'number', required: true },
                frictionCapN: { type: 'number', required: true },
                holds: { type: 'boolean', required: true },
              },
            },
          },
          motors: {
            type: 'array',
            description: 'One entry per motor joint: commanded target vs what the solver measured at the last step. measuredRadPerSec << targetVelocityRadPerSec is a STALL (the cap was spent on the load), not a numerical artefact. turnedDeg is the angle the joint really turned over the run, from the same pose timeline the panel plays back.',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                joint: { type: 'string', required: true },
                targetVelocityRadPerSec: { type: 'number', required: true },
                maxTorqueNm: { type: 'number', required: true },
                damping: { type: 'number', required: true },
                measuredRadPerSec: { type: 'number', required: true },
                turnedDeg: { type: 'number', required: true },
                reachedTarget: { type: 'boolean', required: true },
              },
            },
          },
          gears: {
            type: 'array',
            description: 'One entry per gear coupling: declared ratio vs the ratio the run produced (turnedB/turnedA). They agree exactly because the ratio is PRESCRIBED; that is not a measurement of transmission.',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                joint: { type: 'string', required: true },
                ratio: { type: 'number', required: true },
                turnedADeg: { type: 'number', required: true },
                turnedBDeg: { type: 'number', required: true },
                measuredRatio: { type: 'number', required: true },
              },
            },
          },
          frictions: {
            type: 'object',
            description: 'Coulomb μ each collider actually carried, per part. Reported even when nobody declared one: rapier\'s 0.5 is a number nobody chose, and a self-locking worm\'s efficiency roughly doubles between μ=0.5 and μ=0.15.',
            additionalProperties: true,
          },
          notes: { type: 'array', items: { type: 'string' } },
          keyframes: { type: 'array', required: true, items: { type: 'string' } },
          runId: { type: 'string', required: true, description: "This run's id. Point the user at it: the panel plays runs/<id>/trajectory.json with event markers and a chart." },
          playback: { type: 'string', required: true, description: 'Where to watch this run in the panel. Motion is shown by PLAYBACK, not by exported frames/GIFs.' },
        },
      },
      render: (_args: unknown, value: unknown) => [{
        type: 'text',
        text: JSON.stringify(value),
      }],
    },
    timeoutMs: 300_000,
    async execute(args: unknown, exec: unknown) {
      const result = await runPhysicsJob(args as unknown as PhysicsToolArgs, await allStores(exec));
      // A physics scenario is built from inline SCAD, so it usually cites no
      // versions and gets no pin: it is still one row under 仿真. When it does
      // name saved versions, the pin points at the run like motion/fluid.
      await pinRunAttention(exec, citedVersions((args as { parts?: { versionId?: string }[] }).parts), result.runId, '物理回放');
      return result;
    },
    finalizeContent(_exec, result) {
      const value = (result as {
        value?: {
          overallStatus: string;
          settledPenetrationMm: number;
          maxPenetrationMm: number;
          fellOver: Record<string, boolean>;
          jointViolations: string[];
          holdAnalysis?: { joint: string; holds: boolean; mu: number; axialDriveN: number; frictionCapN: number }[];
          notes?: string[];
          keyframes: string[];
        };
      }).value;
      if (!value || !physicsResultForFinalize) return undefined;
      const { refs, overall } = physicsResultForFinalize;
      physicsResultForFinalize = null;
      // Same reason as simulate_motion: the penetration and topple numbers are
      // the result, and this finalizer is the last place they can reach the
      // model. Dropping them made every stability run cost an extra disk read.
      const fell = Object.entries(value.fellOver ?? {});
      const holds = (value.holdAnalysis ?? []).map((h) =>
        `HOLD ${h.joint}: μ=${h.mu} → cap ${h.frictionCapN}N vs axial drive ${h.axialDriveN}N → ` +
        (h.holds ? 'HOLDS (self-locking, quasi-static estimate)' : 'SLIDES under gravity'),
      );
      const lines = [
        `Physics ${overall}. Settled penetration ${value.settledPenetrationMm}mm ` +
          `(max ${value.maxPenetrationMm}mm).`,
        ...(fell.length
          ? fell.map(([name, over]) => `${name}: ${over ? 'FELL OVER' : 'stayed upright'}`)
          : ['No body tipped over.']),
        ...((value.jointViolations ?? []).length
          ? [`Joint violations: ${value.jointViolations.join('; ')}`]
          : []),
        ...holds,
        ...(((value as { geometrySuspects?: string[] }).geometrySuspects ?? []).length
          ? [`几何疑点（${(value as { geometrySuspectRule?: string }).geometrySuspectRule ?? ''}）：` +
             `${((value as { geometrySuspects?: string[] }).geometrySuspects ?? []).join('；')}`]
          : []),
        ...((value.notes ?? []).length ? ['Notes:', ...(value.notes ?? []).map((n) => `- ${n}`)] : []),
        `Attached keyframes in order: ${refs.map((r) => r.view).join(', ') || 'none'}.`,
        'Inspect the motion: does the part rest stably? does the hinge stay anchored?',
      ];
      const blocks: unknown[] = [{ type: 'text', text: lines.join('\n') }];
      for (const r of refs) blocks.push({ type: 'image', attachment: r.ref });
      return blocks as never;
    },
  }), { id: 'cad_simulate', action: 'physics' });

  /** Shared by the simulate_fluid tool, the panel preset button and POST /api/cad/fluid/run. */
  interface StressToolArgs {
    versionId: string;
    mode?: 'judge' | 'scan' | 'both';
    loads?: { forceN: number[]; face?: { axis: string; side?: string }; atMm?: number[]; radiusMm?: number }[];
    supports?: { face?: { axis: string; side?: string }; atMm?: number[]; radiusMm?: number; ground?: boolean }[];
    excludeFromReport?: { atMm: number[]; radiusMm?: number }[];
    materialIds?: string[];
    materialJson?: string;
    directions?: number[][];
    dxMm?: number;
    includeSelfWeight?: boolean;
    gravityMmPerS2?: number[];
    criticalDistanceMm?: number;
    probeAtMm?: number[];
    resultants?: { axis: string; atMm: number }[];
    runConvergence?: boolean;
  }

  interface FluidToolArgs {
    pipeScad?: string;
    versionId?: string;
    fluidRegionMm?: { min: number[]; max: number[] };
    inletBandMm?: [number, number];
    inletVelocityMmPerSec?: number;
    outletPlaneMm?: number;
    dxMm?: number;
    particlesPerCell?: number;
    particleCount?: number;
    steps?: number;
    gravityMmPerSec2?: number[];
  }

  async function runFluidJob(
    a: FluidToolArgs,
    project: ProjectStores,
    hooks: { onProgress?: (done: number, total: number) => void } = {},
  ) {
    const { store, runStore } = project;
    let pipeStl: Uint8Array;
    if (a.versionId) {
      pipeStl = new Uint8Array(await readFile(join(store.root, 'versions', a.versionId, 'model.stl')));
    } else if (a.pipeScad) {
      const c = await compileStlOnly(a.pipeScad);
      if (!c.success || !c.stl) throw new Error(`pipe compile failed: ${c.errors.join('; ')}`);
      pipeStl = c.stl;
    } else {
      throw new Error('simulate_fluid needs pipeScad or versionId');
    }
    const sourceVersionIds = a.versionId ? [a.versionId] : [];
    const geometryHash = createHash('sha256').update(pipeStl).digest('hex').slice(0, 12);

    const preset = await deriveFluidPreset(pipeStl, a.dxMm ?? 2, a.inletVelocityMmPerSec ?? 100, {
      // An explicit dx is the caller's decision: the policy then measures and warns,
      // it does not quietly substitute a finer (much more expensive) grid.
      explicitDxMm: a.dxMm !== undefined,
    });
    const steps = a.steps ?? preset.steps;
    // Report the total BEFORE the solve starts: a bar that only learns its range at
    // the end is a spinner with extra steps.
    hooks.onProgress?.(0, steps);
    const { report, sdf } = await runFluid({
      pipeStl,
      gridCells: preset.gridCells,
      gridOriginMm: preset.gridOriginMm,
      dxMm: preset.dxMm,
      fluidRegionMm: a.fluidRegionMm
        ? { min: a.fluidRegionMm.min as [number, number, number], max: a.fluidRegionMm.max as [number, number, number] }
        : preset.fluidRegionMm,
      inlet: {
        axis: preset.axis,
        bandMm: a.inletBandMm ?? preset.inletBandMm,
        velocityMmPerSec: a.inletVelocityMmPerSec ?? 100,
      },
      outletPlaneMm: a.outletPlaneMm ?? preset.outletPlaneMm,
      particlesPerCell: a.particlesPerCell,
      particleCount: a.particleCount,
      steps,
      gravityMmPerSec2: a.gravityMmPerSec2 as [number, number, number] | undefined,
      snapshotCount: 8,
    }, hooks.onProgress ? { onProgress: hooks.onProgress } : {});

    // render snapshot PNGs + playback frames into the run's own directory
    const run = await beginRun(runStore, {
      kind: 'fluid',
      title: `流体仿真 · ${provenanceLabel(sourceVersionIds)}`,
    });
    await run.part('wall', pipeStl);
    const wallVerts = parseBinaryStl(pipeStl).vertProperties;
    const bounds = gridBounds(preset.gridCells, preset.gridOriginMm, preset.dxMm);
    const frames: { view: string; png: Uint8Array; path: string }[] = [];
    const manifest = {
      particleCount0: report.metrics.particleCount0,
      dxMm: preset.dxMm,
      boundsMm: bounds,
      vmaxMmPerSec: Math.max(report.metrics.maxVelocityMmPerSec, 1),
      versionId: a.versionId ?? null,
      frames: [] as { step: number; timeSec: number; particles: number; file: string }[],
    };
    for (const snap of report.snapshots) {
      const png = renderFluidSnapshot(snap.posMm, snap.speedMmPerSec, {
        boundsMm: bounds,
        wallVertsMm: wallVerts,
        vmaxMmPerSec: Math.max(report.metrics.maxVelocityMmPerSec, 1),
      });
      const pngName = `fluid_${String(snap.step).padStart(6, '0')}.png`;
      await run.frame(pngName, png);
      frames.push({ view: `t${snap.timeSec}s`, png, path: join(run.dir, 'frames', pngName) });

      // playback frame: Float32 pos[3N] ++ speed[N] (16 bytes/particle)
      const n = snap.speedMmPerSec.length;
      const bin = new Float32Array(4 * n);
      bin.set(snap.posMm, 0);
      bin.set(snap.speedMmPerSec, 3 * n);
      const file = `frame_${String(snap.step).padStart(6, '0')}.bin`;
      await run.frame(file, Buffer.from(bin.buffer, bin.byteOffset, bin.byteLength));
      manifest.frames.push({ step: snap.step, timeSec: snap.timeSec, particles: n, file });
    }
    await run.json('fluid-manifest.json', manifest);

    const { snapshots, ...reportSlim } = report;
    void snapshots;
    await run.json('report.json', {
      ...reportSlim,
      frames: frames.map((f) => f.path),
      // F1: the resolution decision is part of the evidence. A run that was refined
      // (or that went ahead with a wall under 2 cells because dx was explicit) must
      // be readable from its own report, not from the console of whoever launched it.
      wallPolicy: preset.wallPolicy,
      flowAxis: { axis: preset.axis, source: preset.axisSource, voidExtentMm: preset.voidExtentMm, bboxSpansMm: preset.bboxSpansMm },
    });

    const m = report.metrics;
    await run.commit({
      title: `流体仿真 · ${provenanceLabel(sourceVersionIds)}`,
      sourceVersionIds,
      status: report.overallStatus === 'pass' ? 'pass' : 'check',
      summary: `到达率 ${m.outletArrivalRatio ?? '—'} · 穿透 ${m.penetrationCount ?? '—'} · 粒子 ${m.particleCount0 ?? '—'}`
        + ((m.seedStats?.stacksPerSeed ?? 1) > 1.5 ? ` · ⚠ 粒子堆叠 ×${m.seedStats!.stacksPerSeed}` : '')
        + ((m.outsideSnapshotMax ?? 0) > 0 ? ` · ⚠ 管外粒子 ${m.outsideSnapshotMax}` : '')
        // F1: dx and the wall decision, in the one line a person reads first.
        + ` · dx ${preset.wallPolicy.dxMm}mm`
        + (preset.wallPolicy.action === 'refined' ? `（已细化，最薄壁 ${preset.wallPolicy.measuredMm?.toFixed(2) ?? '?'}mm）` : '')
        + (/UNDER 2 CELLS/.test(preset.wallPolicy.reason) ? ' · ⚠ 壁厚不足 2 格' : ''),
      // Same geometry + same numerical question (dx/steps/inlet) is a re-run of
      // the same run, not a new experiment: committing it supersedes the older
      // one instead of leaving two equally-current fluid runs in the corpus.
      subject: `fluid:${geometryHash}:dx${preset.dxMm}:steps${steps}:v${a.inletVelocityMmPerSec ?? 100}`,
    });

    const keep = frames.slice(-2);
    const refs: { view: string; ref: unknown }[] = [];
    try {
      for (const f of keep) {
        const [ref] = await ctx.attachments.saveImages([{ data: f.png, mediaType: 'image/png', name: `fluid-${f.view}` }]);
        if (ref) refs.push({ view: f.view, ref });
      }
    } catch (e) {
      console.warn('[cad-harness] fluid attachment save failed:', String((e as Error).message));
    }
    fluidRefsForFinalize = { refs };

    return {
      runId: run.id,
      overallStatus: report.overallStatus,
      metrics: report.metrics,
      frames: frames.map((f) => f.path),
    };
  }

  // --- simulate_motion: mechanism kinematics + motion interference (M3.6) ---
  registerTool(defineTool({
    name: 'simulate_motion',
    description:
      'Assembled-mechanism kinematics: a constant-speed crank AND/OR prescribed sinusoidal movers (no crank is required when every mover is an oscillator), revolute/prismatic followers, optionally parts on prescribed sinusoidal paths. Returns stroke/period, an exact interference timeline at >=24 sampled poses per run (final pose included; fewer means check, never pass), joint anchor drift, keyframes. Gravity is off. ' +
      'A revolute joint may declare `overlapEnvelope` (the fit capsule along its axis) and `fit`: overlap inside the capsule is listed in `jointExemptions` and, until `fit` is declared, keeps the run at check (`jointFitsUnresolved`); overlap outside it is interference. A joint may also be `type:"gear"` with a signed `ratio` (turns of B per turn of A) and each body\'s own `axisA`/`axisB`: the coupling is prescribed (rapier has no gear constraint), transfers no torque, and `metrics.gears` reports declared vs measured turns. Every interference event carries `overlapBboxMm` (min XYZ + max XYZ of the intersection), so a swept clash can be located without replaying the run.',
    parameters: {
      parts: {
        type: 'array',
        required: true,
        description: 'Parts of the mechanism. The crank should be bodyType "kinematic".',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string', required: true, description: 'Unique part name.' },
            scadCode: { type: 'string', description: 'Complete OpenSCAD source for this part. Give this OR versionId.' },
            versionId: { type: 'string', description: 'Use a saved version\'s model.stl as this part\'s geometry (records provenance: the run then lists that version as its source). Overrides scadCode.' },
            bodyType: { type: 'string', required: true, enum: ['dynamic', 'fixed', 'kinematic'], description: '"dynamic" (follows joints), "fixed" (frame), or "kinematic" (driven/prescribed).' },
            position: { type: 'array', required: true, description: 'Initial position [x,y,z] mm.', items: { type: 'number' } },
            rotation: { type: 'array', description: 'Initial rotation [rx,ry,rz] degrees XYZ.', items: { type: 'number' } },
            pivot: { type: 'array', description: 'Point the body turns/slides about, in the part\'s own file frame [x,y,z] mm. Default: the anchor of the first joint naming this part (its axis), else the geometry centre. Geometry is re-based on it automatically — set it explicitly only when the rotation axis passes through neither.', items: { type: 'number' } },
          },
        },
      },
      joints: {
        type: 'array',
        required: true,
        description: 'Joints between parts. A revolute joint may carry overlapEnvelope + fit (the declared fit capsule); with scanJointPairs those pairs enter the timeline instead of being excluded.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            type: { type: 'string', required: true, description: '"revolute" (hinge), "prismatic" (slide), or "gear" (a kinematic ratio coupling; needs ratio + axisA/axisB, no anchors).' },
            bodyA: { type: 'string', required: true },
            bodyB: { type: 'string', required: true },
            anchorA: { type: 'array', description: 'Joint anchor in A local frame [x,y,z] mm — give this AND anchorB, OR anchorWorld.', items: { type: 'number' } },
            anchorB: { type: 'array', description: 'Joint anchor in B local frame [x,y,z] mm.', items: { type: 'number' } },
            anchorWorld: { type: 'array', description: 'G1 (2026-10-29): the joint point in WORLD coordinates — the tool derives both file-frame anchors from each body\'s placement. Preferred: it removes the frame bookkeeping that produced 10mm-apart refusals and 105mm drift (roberval).', items: { type: 'number' } },
            axis: { type: 'array', description: 'Same local rotation/slide axis in BOTH bodies. Only correct for parallel frames; for a rotated pair use axisA + axisB, or axisWorld.', items: { type: 'number' } },
            axisA: { type: 'array', description: 'Axis in A\'s local frame — give with axisB.', items: { type: 'number' } },
            axisB: { type: 'array', description: 'Axis in B\'s local frame — give with axisA.', items: { type: 'number' } },
            axisWorld: { type: 'array', description: 'Hinge/slide axis in WORLD coordinates at t=0; the tool converts it to each body\'s local frame. Use this whenever the two bodies have different rotations.', items: { type: 'number' } },
            limits: { type: 'array', description: 'Prismatic travel limits [min,max] mm.', items: { type: 'number' } },
            ratio: { type: 'number', description: 'gear only: turns of bodyB per turn of bodyA about each body\'s own axisA/axisB, signed. External spur mesh with both axes +Z: ratio = -zA/zB (20T driving 40T -> -2). The coupling is kinematic and exact; it transfers no torque.' },
            overlapEnvelope: {
              type: 'object',
              description: 'Revolute only: the DECLARED fit capsule along the joint axis — a cylinder of radius radiusMm and cylindrical half-length halfLengthMm (default 0 = a sphere). Overlap inside it is a fit candidate (the run stays check until `fit` is declared); overlap outside it is interference. Without a capsule every overlap is a clash. The capsule is re-placed at every sampled pose, and it never excuses overlap outside itself.',
              additionalProperties: false,
              properties: {
                radiusMm: { type: 'number', required: true, description: 'Capsule radius, mm (> 0).' },
                halfLengthMm: { type: 'number', description: 'Cylindrical half-length along the axis, mm. Default 0 = a sphere.' },
              },
            },
            fit: {
              type: 'string',
              enum: ['bearing', 'press-fit', 'clamp', 'clearance'],
              description: 'Revolute only, requires overlapEnvelope: declare that the in-envelope overlap is an intended fit (bearing / press-fit / clamp / clearance). Without it the run is check with jointFitsUnresolved > 0; a fit never excuses overlap outside the capsule. The tool does not infer "bearing" from the joint type.',
            },
          },
        },
      },
      drive: {
        type: 'object',
        // OPTIONAL (2026-10-28). A crank is one way to make a mechanism move, not a
        // precondition for measuring one: a guide/valve on a prescribed sinusoid has
        // NO crank, and demanding one forced authors to park a dummy crank+base far
        // outside the assembly just to pass validation (fructose-molecule r013: two
        // 12-triangle cubes at (500,500), and an "interference 0" that could never
        // have been anything else). When drive is absent the time base is the
        // oscillator period, and the report says driveOmegaRadPerSec: null.
        description: 'The constant-speed crank drive. Omit it when every mover is a prescribed oscillator (' +
          'a guide/valve following a sinusoid): the time base is then the oscillator period. A run with neither ' +
          'a drive nor an oscillator is refused — nothing would move.',
        additionalProperties: false,
        properties: {
          body: { type: 'string', required: true, description: 'Name of the driven (kinematic) part.' },
          axis: { type: 'array', required: true, description: 'Rotation axis [x,y,z].', items: { type: 'number' } },
          omegaRadPerSec: { type: 'number', required: true, description: 'Angular speed rad/s.' },
        },
      },
      oscillators: {
        type: 'array',
        description: 'Prescribed sinusoidal movers (valves). bodyType must be "kinematic".',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            body: { type: 'string', required: true },
            axis: { type: 'array', required: true, description: 'Translation direction [x,y,z].', items: { type: 'number' } },
            amplitudeMm: { type: 'number', description: 'Sinusoidal mode: peak deviation from the initial position, mm.' },
            periodSec: { type: 'number', description: 'Sinusoidal mode: full oscillation period, s. Use 2× crank period for four-stroke valves.' },
            phaseRad: { type: 'number', description: 'Phase offset, rad. Default 0.' },
            pitchRadiusMm: { type: 'number', description: 'RACK & PINION mode: travel per radian of drive rotation (= the pitch radius, mm). Displacement = pitchRadiusMm × ω × t, so the rack stays in ratio with the driven pinion; negative reverses direction. Requires a drive. Do NOT approximate a rack with a sinusoid — it drifts out of ratio and the teeth gnash by construction.' },
          },
        },
      },
      scanJointPairs: {
        type: 'boolean',
        description: 'Also boolean-test revolute-linked pairs. Off by default: those pairs are then listed in ' +
          'excludedJointPairs. Turn it on when a motion-clearance interface needs evidence over a hinge pair — without ' +
          'it that pair is never in the timeline.',
      },
      cycles: {
        type: 'number',
        description: 'Drive cycles to simulate. Default 2. FRACTIONAL values are meaningful and are honoured: ' +
          'a balance whose design range is ±14° sweeps 0.078 of a turn, and asking for a whole turn instead ' +
          'answers a different question (the beam becomes a windmill and every part of it collides).',
      },
      includeEvents: {
        type: 'boolean',
        description: 'Facade only: return the full interference event and detail lists. Default false — the facade caps them at maxEvents and adds interferenceSummary.',
      },
      maxEvents: {
        type: 'integer',
        description: 'Facade only: items kept per event/detail list by default (1–50; default 8). Ignored when includeEvents is true.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          overallStatus: { type: 'string', required: true },
          followers: { type: 'object', required: true, additionalProperties: true },
          gears: { type: 'array', items: { type: 'object', additionalProperties: true }, description: 'Gear couplings: declared ratio vs turnsA/turnsB/measuredRatio. The ratio is PRESCRIBED (kinematic), not solved — a contact run is what asks whether the teeth drive.' },
          interferenceCount: { type: 'integer', required: true },
          interferenceEvents: { type: 'array', required: true, items: { type: 'object', additionalProperties: true } },
          interferenceChecks: { type: 'integer', required: true, description: 'Sampled poses actually boolean-tested. 0 means no interference check was performed.' },
          candidatePairs: { type: 'integer', required: true },
          interferencePairChecks: { type: 'integer', required: true, description: 'interferenceChecks × candidatePairs.' },
          excludedJointPairs: {
            type: 'array', required: true,
            items: { type: 'array', items: { type: 'string' } },
            description: 'Revolute-linked pairs that were NOT boolean-tested: "0 interference" says nothing about them. ' +
              'A motion-clearance interface over one of these pairs cannot cite this run as evidence.',
          },
          jointPairScan: { type: 'boolean', required: true, description: 'Whether revolute pairs entered the timeline.' },
          jointFitsUnresolved: { type: 'number', required: true, description: 'Exempted pairs with no declared joint.fit. Non-zero makes the run check: declare the fit or change the geometry/envelope.' },
          jointExemptions: {
            type: 'array', required: true,
            items: { type: 'object', additionalProperties: true },
            description: 'In-envelope overlaps, per pair: frames, peak volume/time, max radial/axial reach, resolved (joint.fit), attention. unresolved-fit = the run cannot pass until the fit is declared.',
          },
          jointExemptRule: { type: 'string', required: true, description: 'The attention rule applied to jointExemptions, in words.' },
          samplingSatisfied: { type: 'boolean', required: true, description: 'false when fewer than 24 poses could be sampled; the run is then check, never pass.' },
          maxSampleGapDeg: { type: 'number', description: 'Largest crank rotation between samples (null without a drive).' },
          blocking: { type: 'array', items: { type: 'string' }, description: 'Present (and run status = fail) when ANY interference occurred: partA↔partB, volume, time.' },
          deliverability: { type: 'string', description: 'Present only when blocking: why this mechanism is not deliverable and the two ways out.' },
          maxJointDriftMm: { type: 'number', required: true },
          closedLoop: {
            type: 'boolean', required: true,
            description: 'The kinematic graph contains a cycle. A FACT about the mechanism, not a verdict: a closed loop can pass (the Roberval balance has two).',
          },
          loopJoints: {
            type: 'array', required: true, items: { type: 'string' },
            description: 'The joints that close a loop, in declaration order (empty for a tree).',
          },
          geometrySuspects: {
            type: 'array', required: true, items: { type: 'string' },
            description: 'Parts that are far from everything BY THEIR OWN SIZE (gap ÷ bbox diagonal > 5) or are placeholder geometry (<= 24 triangles). A fact, not a verdict: status is unchanged. Each line carries the numbers behind it.',
          },
          geometrySuspectRule: { type: 'string', required: true, description: 'The rule applied to produce geometrySuspects, in words.' },
          hasCrank: {
            type: 'boolean', required: true,
            description: 'false when the run has no crank — every mover follows a prescribed path (oscillators). Read this before quoting a period.',
          },
          initialJointGaps: {
            type: 'array', required: true,
            description: 'Per joint: the anchor gap measured in the STARTING pose, before the first step. The run refuses a gap over the tolerance; this is how close the accepted ones were (margin, not just a pass/fail).',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                joint: { type: 'string', required: true },
                gapMm: { type: 'number', required: true },
              },
            },
          },
          jointToleranceMm: { type: 'number', required: true, description: 'The tolerance the starting gaps were judged against.' },
          jointViolations: { type: 'array', required: true, items: { type: 'string' } },
          pivots: { type: 'object', required: true, additionalProperties: true, description: 'Per part: the point its body rotates/slides about, in the part\'s own file frame. Geometry is re-based on it before the run.' },
          keyframes: { type: 'array', required: true, items: { type: 'string' } },
          runId: { type: 'string', required: true, description: "This run's id. Point the user at it: the panel plays runs/<id>/trajectory.json with event markers and a chart." },
          playback: { type: 'string', required: true, description: 'Where to watch this run in the panel. Motion is shown by PLAYBACK, not by exported frames/GIFs.' },
          stepsRun: { type: 'integer', required: true },
          durationSec: { type: 'number', required: true },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 300_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as Parameters<typeof runMotionJob>[0];
      if (!Array.isArray(a.parts) || a.parts.length < 2) throw argError('simulate_motion', 'parts', 'needs at least 2 parts', 'an array of { name, versionId } — a mechanism has at least two bodies',
          { example: 'simulate_motion({ parts: […], joints: […], drive: {…} })', received: a?.parts });
      // A drive is one kind of mover, not a requirement. What IS required is that
      // something moves: a kinematics run of nothing but fixed parts answers nothing.
      if (!a.drive && !(Array.isArray(a.oscillators) && a.oscillators.length > 0)) {
        throw argError('simulate_motion', 'drive',
          'is absent and no oscillator is given — nothing would move',
          'either a crank drive {body, axis, omegaRadPerSec}, or oscillators [{body, axis, periodSec, amplitudeMm}] ' +
          '(a guide/valve on a prescribed path has no crank). The time base is then the oscillator period',
          { received: { drive: a?.drive, oscillators: a?.oscillators } });
      }
      const result = await runMotionJob(a, await allStores(exec));
      motionRefsForFinalize = motionRefsForFinalize ?? { refs: [] };
      // The playback is one click away from the reply: a pin under this turn, not
      // a sentence in it (see run-attention.ts for why).
      await pinRunAttention(exec, citedVersions(a.parts), result.runId, '机构回放');
      return result;
    },
    finalizeContent(_exec, result) {
      const value = (result as {
        value?: {
          overallStatus: string;
          followers: Record<string, { travelMm: number; axis: string; periodSec: number | null; fullTravelMm?: number; warmUpOffsetMm?: number; warmUpLostMm?: number }>;
          interferenceCount: number;
          interferenceEvents: { timeSec: number; partA: string; partB: string; volumeMm3: number; label?: string }[];
          interferenceChecks: number;
          candidatePairs: number;
          interferencePairChecks: number;
          excludedJointPairs?: string[][];
          jointPairScan?: boolean;
          jointFitsUnresolved?: number;
          jointExemptions?: { partA: string; partB: string; frames: number; maxVolumeMm3: number; maxTimeSec: number; maxRadialMm: number; maxAxialMm: number; radiusMm: number; halfLengthMm: number; fit: string | null; resolved: boolean; attention: string[]; requiredAction: string | null }[];
          jointExemptRule?: string;
          samplingSatisfied: boolean;
          maxSampleGapDeg?: number;
          maxJointDriftMm: number;
          jointViolations: string[];
          pivots: Record<string, number[]>;
          keyframes: string[];
          stepsRun: number;
          durationSec: number;
          geometrySuspects?: string[];
          geometrySuspectRule?: string;
        };
      }).value;
      const state = motionRefsForFinalize;
      motionRefsForFinalize = null;
      if (!value || !state) return undefined;
      const pivots = Object.entries(value.pivots ?? {})
      // The numbers ARE the answer — the keyframes only say whether to believe
      // them. They used to be dropped here (this finalizer replaced the rendered
      // JSON with one prose line), which forced the model to leave the tool
      // result and go read runs/<id>/report.json off disk after every run.
      const followers = Object.entries(value.followers ?? {});
      const events = (value.interferenceEvents ?? []).slice(0, 5).map((e) =>
        `t=${e.timeSec.toFixed(3)}s ${e.partA}↔${e.partB}${e.volumeMm3 ? ` ${e.volumeMm3.toFixed(2)}mm³` : ''}${e.label ? ` (${e.label})` : ''}`);
      const more = (value.interferenceEvents?.length ?? 0) - events.length;
      const blockingEvents = (value as { blocking?: string[] }).blocking ?? [];
      const lines = [
        (blockingEvents.length
          ? `❌ NOT DELIVERABLE — parts overlap during motion. Fix the geometry to leave clearance, or declare the interface as intentional interference in the assembly contract.`
          : `Motion ${value.overallStatus}.`) + ` Ran ${value.stepsRun} steps / ${value.durationSec}s.`,
        `Interference: ${value.interferenceCount} event(s)` +
          (events.length ? ` — ${events.join('; ')}` : '') +
          (more > 0 ? ` (+${more} more in the run report)` : ''),
        `Sampling: ${value.interferenceChecks ?? 0}/24 poses × ${value.candidatePairs ?? 0} candidate pair(s)` +
          ` = ${value.interferencePairChecks ?? 0} interference checks` +
          (typeof value.maxSampleGapDeg === 'number' ? ` · max gap ${value.maxSampleGapDeg}°` : '') +
          (value.samplingSatisfied === true
            ? ''
            : ' — INSUFFICIENT: too little travel to sample 24 poses; "0 interference" is NOT evidence.') +
          ((value.excludedJointPairs?.length ?? 0) > 0
            ? ` · ⚠ ${value.excludedJointPairs!.length} revolute pair(s) UNCHECKED: ` +
              `${value.excludedJointPairs!.map(([a, b]) => `${a}↔${b}`).join(', ')} — not covered by this run's interference timeline; ` +
              'run=check until scanJointPairs: true covers them.'
            : '') +
          ((value.jointFitsUnresolved ?? 0) > 0
            ? ` · ⚠ ${value.jointFitsUnresolved} 对关节配合未声明 — run=check：声明 joint.fit 或改几何/包络`
            : ''),
        ...(value.geometrySuspects?.length
          ? [`几何疑点（${value.geometrySuspectRule}）：${value.geometrySuspects.join('；')}`]
          : []),
        ...((value.jointExemptions?.length ?? 0) > 0
          ? [`豁免区（销/轴承包络，已声明配合才放行）：${value.jointExemptions!.map((e) =>
              `${e.partA}↔${e.partB} ${e.frames} 帧 · 峰值 ${e.maxVolumeMm3.toFixed(2)}mm³ @ t=${e.maxTimeSec}s` +
              ` · 径向 ${e.maxRadialMm.toFixed(1)}/${e.radiusMm}mm · 轴向 ${e.maxAxialMm.toFixed(1)}/${(e.halfLengthMm + e.radiusMm).toFixed(1)}mm` +
              ` · ${e.resolved ? `fit=${e.fit}` : '未声明（unresolved-fit）'}` +
              (e.attention.length ? ` ⚠ ${e.attention.join('/')}` : '')).join('；')}` +
            `（规则：${value.jointExemptRule}）`]
          : []),
        'Capabilities: rigid bodies + joints. NOT simulated: springs, contact, gravity — an index/detent claim cannot be proven by this run.',
        `Max joint drift: ${value.maxJointDriftMm}mm` +
          ((value.jointViolations ?? []).length ? ` — VIOLATIONS: ${value.jointViolations.join('; ')}` : '.') +
          (pivots.length ? ` Rotation/slide pivots (part file frame): ${pivots.map(([n, p]) => `${n}[${(p as number[]).join(',')}]`).join(' ')}` : ''),
        ...followers.map(([name, f]) =>
          `${name}: travel ${typeof f.travelMm === 'number' ? f.travelMm.toFixed(3) : '—'}mm on ${f.axis}` +
          (typeof f.fullTravelMm === 'number' && Math.abs((f.warmUpLostMm ?? 0)) > 0.05
            ? ` (full ${f.fullTravelMm.toFixed(3)}mm; warm-up discarded ${(f.warmUpLostMm ?? 0).toFixed(3)}mm — compare the full range with the design stroke)`
            : '') +
          (f.periodSec ? `, period ${f.periodSec.toFixed(3)}s` : '')),
        `Attached keyframes in order: ${state.refs.map((r) => r.view).join(', ') || 'none'}.`,
        'Read the interference timeline as the jamming test, not a single keyframe.',
      ];
      const blocks: unknown[] = [{ type: 'text', text: lines.join('\n') }];
      for (const r of state.refs) blocks.push({ type: 'image', attachment: r.ref });
      return blocks as never;
    },
  }), {
    id: 'cad_simulate',
    action: 'motion',
    trim: trimSimulateMotion,
  });

  interface LbmFluidArgs {
    versionId?: string;
    pipeScad?: string;
    dxMm?: number;
    reynolds?: number;
    latticeVelocity?: number;
    steps?: number;
    fluid?: string;
    densityKgPerM3?: number;
    kinematicViscosityM2PerSec?: number;
    lengthMm?: number;
    deltaPPa?: number;
    flowAxis?: string;
    openings?: string[];
    les?: boolean;
  }

  /** Fluid preset (+ optional explicit overrides) as the worker expects it. */
  function fluidSpecOf(a: {
    fluid?: string;
    densityKgPerM3?: number;
    kinematicViscosityM2PerSec?: number;
  }): string | { key: string; density?: number; kinematicViscosity?: number } {
    if (a.densityKgPerM3 === undefined && a.kinematicViscosityM2PerSec === undefined) {
      return a.fluid ?? 'water';
    }
    return {
      key: a.fluid ?? 'water',
      ...(a.densityKgPerM3 !== undefined ? { density: a.densityKgPerM3 } : {}),
      ...(a.kinematicViscosityM2PerSec !== undefined ? { kinematicViscosity: a.kinematicViscosityM2PerSec } : {}),
    };
  }

  /** Project-scoped native LBM: run + wall STL + field frames + verdict. */
  async function runLbmFluidJob(
    a: LbmFluidArgs,
    project: ProjectStores,
    onProgress?: (done: number, total: number) => void,
  ) {
    const { store, runStore } = project;
    let pipeStl: Uint8Array;
    if (a.versionId) {
      pipeStl = new Uint8Array(await readFile(join(store.root, 'versions', a.versionId, 'model.stl')));
    } else if (a.pipeScad) {
      const c = await compileStlOnly(a.pipeScad);
      if (!c.success || !c.stl) throw new Error(`pipe compile failed: ${c.errors.join('; ')}`);
      pipeStl = c.stl;
    } else {
      throw new Error('simulate_fluid_lbm needs pipeScad or versionId');
    }
    const sourceVersionIds = a.versionId ? [a.versionId] : [];
    const profile = readFluidProfile();
    const dxMm = a.dxMm ?? 2;
    const steps = a.steps ?? 4000;
    const run = await beginRun(runStore, {
      kind: 'fluid',
      title: `LBM 流体 · ${provenanceLabel(sourceVersionIds)}`,
    });
    await run.part('wall', pipeStl);
    const stlPath = join(run.dir, 'lbm-input.stl');
    await writeFile(stlPath, pipeStl);
    const result = await (await ensurePythonWorker()).request<Record<string, unknown>>('lbm_native_fluid', {
      stlPath,
      dxMm,
      reynolds: a.reynolds ?? 100,
      latticeVelocity: a.latticeVelocity ?? 0.05,
      steps,
      snapshotDir: join(run.dir, 'frames'),
      snapshotCount: 8,
      fieldDir: join(run.dir, 'field'),
      tracers: true,
      tracerCount: 8,
      fluid: fluidSpecOf(a),
      lengthMm: a.lengthMm,
      ...(a.deltaPPa !== undefined ? { deltaPPa: a.deltaPPa } : {}),
      ...(a.flowAxis ? { flowAxis: a.flowAxis } : {}),
      ...(a.openings && a.openings.length ? { openings: a.openings } : {}),
      ...(a.les ? { les: true } : {}),
    }, onProgress ? { onProgress } : undefined);
    const snapshots = Array.isArray(result.snapshots) ? result.snapshots as { step: number; timeSec: number; points: number; file: string }[] : [];
    if (snapshots.length === 0) throw new Error('LBM run produced no field snapshots');
    const frames = snapshots.map((s) => ({ step: s.step, timeSec: s.timeSec, particles: s.points, file: s.file }));
    const manifest = {
      particleCount0: frames[0]!.particles,
      dxMm: Number(result.dxMm) || dxMm,
      boundsMm: result.boundsMm,
      vmaxMmPerSec: Math.max(Number(result.snapshotVmax) || 0, 1e-9),
      frames,
      kind: 'lbm',
      units: 'lattice',
      // Frames store lattice speeds (playback divides by nothing yet); the SI
      // scale for those numbers travels with the manifest so a later legend
      // change is a display decision, not a re-run.
      unitsNote: 'frames are lattice; multiply by velocityScaleMmPerSec for mm/s',
      velocityScaleMmPerSec: Number((result.physical as { velocityScaleMmPerSec?: number } | undefined)?.velocityScaleMmPerSec) || null,
      physical: result.physical ?? null,
      openings: result.openings ?? null,
      openingFlux: result.openingFlux ?? null,
      style: 'streamlines',
      source: result.source ?? 'stl',
      fluidProfile: profile.profile,
      backendLicense: 'Apache-2.0',
      fields: result.fields ?? {},
    };
    await run.json('fluid-manifest.json', manifest);

    const stable = result.stable === true;
    const balance = Number(result.massBalanceRelative) || 0;
    const peak = Number(result.peakUx) || 0;
    const outlet = Number(result.outletMass) || 0;
    const uIn = Number(result.latticeVelocity) || 0.05;
    const peakRatio = peak / (1.5 * uIn);
    const phys = (result.physical ?? {}) as Record<string, number | undefined>;
    const qLpm = typeof phys.flowRateLPerMin === 'number' ? phys.flowRateLPerMin : null;
    const dpPa = typeof phys.pressureDropPa === 'number' ? phys.pressureDropPa : null;
    const si = qLpm !== null && dpPa !== null
      ? `；Q ${qLpm.toPrecision(3)} L/min，Δp ${dpPa.toPrecision(3)} Pa（推导值，非实测）`
      : '';
    const openingFlux = (result.openingFlux ?? null) as Record<string, number> | null;
    const split = openingFlux
      ? `；分流 ${Object.entries(openingFlux).map(([k, v]) => `${k} ${v.toPrecision(3)}`).join(' / ')}` +
        (typeof result.openingBalanceRelative === 'number'
          ? `（平衡 ${(Number(result.openingBalanceRelative) * 100).toFixed(2)}%）`
          : '')
      : '';
    const dragN = typeof phys.dragN === 'number' ? phys.dragN : null;
    const drag = dragN !== null && dragN > 0 ? `；阻力 ${dragN.toPrecision(3)} N` : '';
    const overallStatus = !stable ? 'diverged' : peakRatio >= 0.9 ? 'developed' : peakRatio >= 0.6 ? 'developing' : 'underdeveloped';
    const label = !stable ? '发散' : peak < 0.01 || outlet <= 0 ? '会堵' : balance > 0.05 ? '存疑' : '能流';
    const verdict = {
      label,
      confidence: stable && balance <= 0.02 && peak >= 0.01 ? 'high' : 'low',
      reason: !stable
        ? '求解器发散，结果不可用'
        : peak < 0.01 || outlet <= 0
          ? '出口没有有效质量流出，可能堵塞或进出口面识别错误'
          : balance > 0.05
            ? `进出口通量不平衡 ${(balance * 100).toFixed(1)}%，结果只能当趋势`
            : `稳定；通量不平衡 ${(balance * 100).toFixed(2)}%，峰值 ${peak.toFixed(4)}（格点单位）${si}${split}${drag}`,
      caveat: '内流筛查（不可压单相、稳态），不是工业级 CFD；不是认证',
    };
    await run.json('report.json', {
      ...result,
      frames: frames.map((f) => join(run.dir, 'frames', f.file)),
      verdict,
      flowAxis: 'x',
      frameStyle: 'streamlines',
      fluidProfile: profile.profile,
      backendLicense: 'Apache-2.0',
    });
    await run.commit({
      title: `LBM 流体 · ${provenanceLabel(sourceVersionIds)}`,
      sourceVersionIds,
      status: label === '能流' ? 'pass' : 'check',
      summary: `${label} · 通量不平衡 ${(balance * 100).toFixed(2)}% · ${frames.length} 帧`,
    });
    return {
      runId: run.id,
      overallStatus,
      verdict,
      metrics: result as unknown as Record<string, Json>,
      frames: frames.map((f) => join(run.dir, 'frames', f.file)),
      fields: (result.fields ?? {}) as Record<string, string>,
      playback: PLAYBACK_HINT(run.id, 'fluid-manifest.json'),
    };
  }

  // --- simulate_fluid: MPM through-flow validation (M4) ---
  registerTool(defineTool({
    name: 'simulate_fluid',
    description:
      'DEPRECATED (0.2.x, G0-0): MPM is frozen for internal flow — use simulate_fluid_lbm (action "lbm-fluid") for any new fluid question. ' +
      'This stays callable for one minor (COMPATIBILITY §3) and its results carry metrics.deprecated; do not present them as the current fluid capability. ' +
      'Lattice-free particle flow through a pipe or part cavity: arrival, section velocities, conservation, snapshots. The solid boundary stays fixed for the whole run. ' +
      'Seeds are restricted to the bore (a bbox-corner seed box is rejected, and the count is reported), and `metrics.outsideSnapshotMax` reports captured fluid that is outside the bore. ' +
      'A wall thinner than ~2 cells leaks by resolution — the run says so instead of hiding it. ' +
      'Pass pipeScad for inline geometry or versionId for a saved version; versionId records provenance and wins when both are given.',
    parameters: {
      pipeScad: {
        type: 'string',
        description: 'Complete OpenSCAD source of the pipe/cavity (the SOLID; the fluid flows through its bore). Self-contained, $fn=48+. Give this OR versionId; when both are given, versionId wins.',
      },
      versionId: {
        type: 'string',
        description: 'Use a saved version\'s model.stl as the solid and record it as the run\'s source. Give this OR pipeScad; overrides pipeScad when both are given.',
      },
      fluidRegionMm: {
        type: 'object',
        description: 'Particle seed box {min:[x,y,z], max:[x,y,z]} in mm. Default: derived from the pipe (30% of the length at the inlet end, 3mm wall clearance).',
        additionalProperties: false,
        properties: {
          min: { type: 'array', required: true, items: { type: 'number' } },
          max: { type: 'array', required: true, items: { type: 'number' } },
        },
      },
      inletVelocityMmPerSec: { type: 'number', description: 'Inlet axial speed. Default 100 mm/s.' },
      particleCount: { type: 'number', description: 'Explicit particle count. Default auto (4-8 particles/cell, typically 50k-300k).' },
      particlesPerCell: { type: 'number', description: 'Seed density (sweet spot 4-8). Default 6.' },
      steps: { type: 'number', description: 'Simulation steps (dt=4ms). Default derived from travel time ×1.6, min 600.' },
      gravityMmPerSec2: { type: 'array', description: 'Gravity [x,y,z] mm/s². Default [0,0,-98.1]; use [0,0,0] for pure driven flow.', items: { type: 'number' } },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          runId: { type: 'string', required: true, description: "This run's id. Point the user at it: the panel opens runs/<id>/fluid-manifest.json for playback." },
          playback: { type: 'string', required: true, description: 'Where to watch this run in the panel (quote it). The same text is on the turn tail as 去看看.' },
          overallStatus: { type: 'string', required: true },
          metrics: { type: 'object', required: true, additionalProperties: true },
          frames: { type: 'array', required: true, items: { type: 'string' } },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 300_000,
    async execute(args: unknown, exec: unknown) {
      const a = (args ?? {}) as FluidToolArgs;
      if (!a.versionId && !a.pipeScad) {
        throw argError('simulate_fluid', 'pipeScad',
          'is required when versionId is absent',
          'a complete OpenSCAD source, or pass versionId to use a saved version (versionId wins if both are given)',
          { received: { versionId: a?.versionId, pipeScad: a?.pipeScad } });
      }
      const result = await runFluidJob(a, await allStores(exec));
      // G0-0: frozen for internal flow. The call still works (compat), but the
      // answer says so — a legacy MPM run must not read as the current capability.
      const legacyMetrics = result.metrics as unknown as Record<string, unknown>;
      legacyMetrics.deprecated = true;
      legacyMetrics.replacement = 'simulate_fluid_lbm';
      legacyMetrics.deprecationNote =
        'MPM frozen 2026-12-08 for internal flow; use simulate_fluid_lbm (lbm-fluid). These numbers are legacy.';
      fluidRefsForFinalize = fluidRefsForFinalize ?? { refs: [] };
      await pinRunAttention(exec, a.versionId ? [a.versionId] : [], result.runId, '流体回放');
      return {
        runId: result.runId,
        playback: PLAYBACK_HINT(result.runId, 'fluid-manifest.json'),
        overallStatus: result.overallStatus,
        metrics: result.metrics,
        frames: result.frames,
      };
    },
    finalizeContent(_exec, result) {
      const value = (result as {
        value?: {
          runId: string;
          overallStatus: string;
          metrics: Record<string, unknown>;
          frames: string[];
        };
      }).value;
      const state = fluidRefsForFinalize;
      fluidRefsForFinalize = null;
      if (!value || !state) return undefined;
      // Same defect as the other two simulators: the metrics are the answer and
      // this finalizer is their last chance to reach the model.
      const m = (value.metrics ?? {}) as Record<string, unknown>;
      const num = (k: string): string =>
        typeof m[k] === 'number' ? (m[k] as number).toFixed(4).replace(/0+$/, '').replace(/\.$/, '') : '—';
      const lines = [
        ...(m.deprecated === true
          ? ['DEPRECATED: MPM is frozen for internal flow (G0-0). Use simulate_fluid_lbm (lbm-fluid); these numbers are legacy and must not be presented as the current capability.']
          : []),
        `Fluid ${value.overallStatus}${m.diverged === true ? ' (DIVERGED)' : ''} (run ${value.runId}). ` +
          `Ran ${num('stepsRun')} steps; snapshots kept: ${(value.frames ?? []).length}.`,
        `Outlet arrival ratio ${num('outletArrivalRatio')} · penetration ${num('penetrationCount')} · ` +
          `particles ${num('particleCount0')} · escaped ${num('escaped')} · active ${num('active')} · ` +
          `max speed ${num('maxVelocityMmPerSec')}mm/s · avg ${num('avgVelocityMmPerSec')}mm/s · ` +
          `mass error ${num('massConservationError')} · ` +
          `time to outlet ${m.timeToOutletSteps === null ? 'never' : `${num('timeToOutletSteps')} steps`}`,
        'Arrival is escaped / initial particles, not a flow split: compare it with a straight-pipe calibration; ' +
          'active particles are still trapped, and mass error is particle bookkeeping.',
        `Attached snapshots (newest last): ${state.refs.map((r) => r.view).join(', ') || 'none'}.`,
        'Check: did the fluid reach the outlet, stay inside the bore, and keep a sensible speed profile?',
      ];
      const blocks: unknown[] = [{ type: 'text', text: lines.join('\n') }];
      for (const r of state.refs) blocks.push({ type: 'image', attachment: r.ref });
      return blocks as never;
    },
  }), { id: 'cad_simulate', action: 'fluid' });

  // --- simulate_fluid_lbm: project-scoped native LBM + playback (V1, 2026-12-07) ---
  registerTool(defineTool({
    name: 'simulate_fluid_lbm',
    description:
      'Project-scoped native numba LBM on a saved version/pipe STL: voxelises the solid, runs the flow through its void along any box axis, writes a run with wall STL, field frames and a verdict. ' +
      'Supports flowAxis (±x/±y/±z), velocity or Δp drive, multiple box-face outlets (openings), LES above Re~2000, and reports drag. ' +
      'This is the visual/project entry (playback + verdict card); use simulate_lbm for the global quick channel. ' +
      'Screening only: steady incompressible single-phase internal flow; no free surface/multiphase, no lateral inlet, no external flow, not a certification. ' +
      'The run has fluid-manifest.json; open playback from the returned runId.',
    parameters: {
      versionId: { type: 'string', description: 'Saved version id whose model.stl is the solid; the void is the fluid.' },
      pipeScad: { type: 'string', description: 'Alternatively, a complete OpenSCAD source compiled to STL (versionId wins if both are given).' },
      dxMm: { type: 'number', description: 'Voxel size in mm. Default 2; coarser is faster and less resolved.' },
      reynolds: { type: 'number', description: 'Reynolds number based on (ny-1) cells. Default 100; keep low (100–200 trustworthy).' },
      latticeVelocity: { type: 'number', description: 'Inlet speed in lattice units. Default 0.05; keep ≤0.1.' },
      steps: { type: 'number', description: 'Lattice steps. Default 4000; raise together with Re/length.' },
      fluid: {
        type: 'string',
        enum: ['water', 'air'],
        description: 'Fluid preset used only for the lattice→SI labels (density/viscosity). Default water@20C. Does not change the lattice run.',
      },
      lengthMm: {
        type: 'number',
        description: 'Characteristic length in mm for the Reynolds number and the SI conversion. Default: (ny-1) voxels, the channel convention — set it for a pipe diameter or a general geometry.',
      },
      deltaPPa: {
        type: 'number',
        description: 'Drive with a pressure difference (Pa) instead of an inlet velocity: the inlet density is raised so p_in−p_out = deltaPPa, and the flow rate becomes an output. Needs the pressure outlet (default). Keep the resulting lattice velocity ≤0.1 — the run reports it.',
      },
      les: {
        type: 'boolean',
        description: 'Smagorinsky sub-grid model (Cs=0.16). Use it above Re ~2000: at 32^3 plain BGK diverges by Re 8000 (tau 0.5006) while this stays bounded. It adds eddy viscosity, so do not switch it on for a laminar case you intend to compare with the laminar profile.',
      },
      openings: {
        type: 'array',
        items: { type: 'string', enum: ['+x', '-y', '+y', '-z', '+z'] },
        description: 'Pressure outlets on the box faces, e.g. ["+x","+z"] for a side branch or a manifold. Default: the +x face alone. "-x" is the velocity inlet and is not allowed. The run reports per-face flux and the inflow/outflow balance.',
      },
      flowAxis: {
        type: 'string',
        enum: ['x', '-x', 'y', '-y', 'z', '-z'],
        description: 'Which way the flow runs through the part. Default "x". The geometry is rotated onto the solver axis and every output (frames, bounds, feature centroids, slice CSV) is mapped back to the part frame; the results are identical to the same part laid along x.',
      },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          runId: { type: 'string', required: true, description: 'Run id for playback/report.' },
          playback: { type: 'string', required: true, description: 'Where to watch this run; quote it to the user.' },
          overallStatus: { type: 'string', required: true },
          verdict: {
            type: 'object', required: true, additionalProperties: false,
            properties: {
              label: { type: 'string', required: true },
              confidence: { type: 'string', required: true },
              reason: { type: 'string', required: true },
              caveat: { type: 'string', required: true },
            },
          },
          metrics: { type: 'object', required: true, additionalProperties: true },
          frames: { type: 'array', required: true, items: { type: 'string' } },
          fields: { type: 'object', required: true, additionalProperties: true },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 600_000,
    async execute(args: unknown, exec: unknown) {
      const a = (args ?? {}) as LbmFluidArgs;
      if (!a.versionId && !a.pipeScad) {
        throw argError('simulate_fluid_lbm', 'pipeScad',
          'is required when versionId is absent',
          'a complete OpenSCAD source, or pass versionId to use a saved version',
          { received: { versionId: a?.versionId, pipeScad: a?.pipeScad } });
      }
      const result = await runLbmFluidJob(a, await allStores(exec));
      await pinRunAttention(exec, a.versionId ? [a.versionId] : [], result.runId, 'LBM 回放');
      return result;
    },
    finalizeContent(_exec, result) {
      const value = (result as { value?: { runId: string; playback: string; overallStatus: string; verdict: { label: string; confidence: string; reason: string; caveat: string }; metrics: Record<string, unknown>; frames: string[]; fields?: Record<string, string> } }).value;
      if (!value) return undefined;
      const m = value.metrics;
      const n = (k: string): string => {
        const v = m[k];
        return typeof v === 'number' ? v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '') : '—';
      };
      const phys = (m.physical ?? {}) as Record<string, unknown>;
      const pn = (k: string, digits = 3): string =>
        typeof phys[k] === 'number' ? (phys[k] as number).toPrecision(digits) : '—';
      const physicalLine = typeof phys.flowRateLPerMin === 'number'
        ? `物理量（推导）：Q ${pn('flowRateLPerMin')} L/min · Δp ${pn('pressureDropPa')} Pa · ` +
          `U ${pn('inletVelocityMmPerSec')} mm/s · D_h ${pn('hydraulicDiameterMm')} mm · ` +
          `dt ${pn('timeStepSec')} s（${String((phys.fluid as { name?: string } | undefined)?.name ?? 'fluid')}）`
        : null;
      const lines = [
        `LBM fluid ${value.overallStatus} (run ${value.runId}).`,
        `裁决：${value.verdict.label}（置信度 ${value.verdict.confidence}）— ${value.verdict.reason}`,
        `峰值 ${n('peakUx')} · 通量不平衡 ${(Number(m.massBalanceRelative) * 100 || 0).toFixed(2)}% · ` +
          `网格 ${JSON.stringify(m.grid)} · ${n('msPerStep')} ms/step · ${value.frames.length} 帧。`,
        ...(physicalLine ? [physicalLine] : []),
        `回放：${value.playback}`,
        value.verdict.caveat,
      ];
      return [{ type: 'text', text: lines.join('\n') }] as never;
    },
  }), { id: 'cad_simulate', action: 'lbm-fluid' });

  // --- simulate_lbm: lattice-Boltzmann channel template (CFD lane stage A, 2026-10-15) ---
  registerTool(defineTool({
    name: 'simulate_lbm',
    description:
      'Lattice-Boltzmann channel flow: developed velocity profile vs the Poiseuille parabola, mirror symmetry and stability at a chosen Reynolds number. Channel template — box walls only, no embedded solids, no heat, single phase. ' +
      'native also takes a Δp drive (deltaPPa), a Smagorinsky LES switch for high Re, and reports the derived SI block (U/Q/Δp). ' +
      'backend "native" (default) is the self-contained numba D3Q19 BGK engine (no JAX/Warp/torch); backend "xlb" is the optional/test XLB+JAX engine.',
    parameters: {
      backend: {
        type: 'string',
        enum: ['native', 'xlb', 'lettuce'],
        description: 'LBM engine. "native" (default) = self-contained numba D3Q19 BGK (no JAX/Warp/torch); "xlb" = test-only XLB+JAX; "lettuce" = planned DSH solver plugin (returns capability-missing until installed). All are Stage-A channel templates: box walls, no embedded solids.',
      },
      cells: {
        type: 'array',
        description: 'Lattice resolution [nx,ny,nz]; nx is the flow direction. Default [48,24,24]. Keep the product ≤ ~200k on CPU; runtime is linear in steps×cells.',
        items: { type: 'number' },
      },
      reynolds: {
        type: 'number',
        description: 'Channel Reynolds number based on (ny-1) cells. Default 100. Development length grows ~with Re — raise steps together with Re.',
      },
      latticeVelocity: {
        type: 'number',
        description: 'Inlet speed in lattice units. Default 0.05; keep ≤0.1 (weakly compressible LBM).',
      },
      steps: {
        type: 'number',
        description: 'Time steps. Default 20000 (≈75% developed on the default grid); quote numbers only near the developed end.',
      },
      fluid: {
        type: 'string',
        enum: ['water', 'air'],
        description: 'Fluid preset for the lattice→SI labels (density/viscosity). Default water@20C. Does not change the lattice run.',
      },
      lengthMm: {
        type: 'number',
        description: 'Characteristic length in mm for Re and the SI conversion. Default: (ny-1) cells.',
      },
      deltaPPa: {
        type: 'number',
        description: 'Drive with a pressure difference (Pa) instead of an inlet velocity; the flow rate becomes an output. native only.',
      },
      les: {
        type: 'boolean',
        description: 'Smagorinsky sub-grid model (Cs=0.16). Use it above Re ~2000; native only.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          overallStatus: { type: 'string', required: true },
          metrics: { type: 'object', required: true, additionalProperties: true },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 300_000,
    async execute(args: unknown) {
      const a = args as { backend?: string; cells?: number[]; reynolds?: number; latticeVelocity?: number; steps?: number; fluid?: string; lengthMm?: number; deltaPPa?: number; les?: boolean };
      const backend = a.backend ?? 'native';
      const worker = await ensurePythonWorker();
      const profile = readFluidProfile();
      const caps = await worker.request<{
        default: string;
        backends: Record<string, { installed: boolean; kind: string; license: string; sizeMB: number; proposal?: string; note?: string }>;
      }>('fluid_backends', {});
      const cap = caps.backends[backend];
      const adapterReady = backend === 'native' || backend === 'xlb';
      const missing = (reason: string, proposal: string) => ({
        overallStatus: 'capability-missing',
        metrics: {
          requestedBackend: backend,
          defaultBackend: caps.default,
          fluidProfile: profile.profile,
          profileSource: profile.source,
          allowed: profile.allowed,
          installed: Boolean(cap?.installed),
          kind: cap?.kind ?? 'unknown',
          license: cap?.license ?? '—',
          sizeMB: cap?.sizeMB ?? null,
          proposal,
          fallback: 'native (Stage-A channel/straight-pipe only)',
          reason,
        },
      });
      if (!profile.allowed.includes(backend)) {
        return missing(
          `fluid profile "${profile.profile}" does not allow "${backend}"`,
          backend === 'native'
            ? 'run dsh-cad-setup --fluid=native'
            : `run dsh-cad-setup --fluid=${backend === 'xlb' ? 'xlb-test' : backend} --fluid-consent, then install the solver plugin`,
        );
      }
      if (!cap || !cap.installed || !adapterReady) {
        return missing(
          cap?.installed
            ? `the ${backend} adapter is not implemented in this version`
            : `the ${backend} solver plugin is not installed`,
          cap?.proposal ?? `install the ${backend} solver plugin`,
        );
      }
      const op = backend === 'native' ? 'lbm_native_channel' : 'lbm_channel';
      const result = await worker.request<Record<string, unknown>>(op, {
        gridShape: a.cells ?? [48, 24, 24],
        reynolds: a.reynolds ?? 100,
        latticeVelocity: a.latticeVelocity ?? 0.05,
        steps: a.steps ?? 20000,
        // native owns the lattice→SI conversion; xlb's template has no such block
        ...(backend === 'native'
          ? {
              fluid: a.fluid ?? 'water',
              ...(a.lengthMm !== undefined ? { lengthMm: a.lengthMm } : {}),
              ...(a.deltaPPa !== undefined ? { deltaPPa: a.deltaPPa } : {}),
              ...(a.les ? { les: true } : {}),
            }
          : {}),
      });
      const metrics = result as { [key: string]: Json };
      metrics.fluidProfile = profile.profile;
      metrics.profileSource = profile.source;
      const latticeVelocity = Number(result.latticeVelocity) || 0.05;
      const peakRatio = (Number(result.peakUx) || 0) / (1.5 * latticeVelocity);
      const overallStatus = result.stable !== true
        ? 'diverged'
        : peakRatio >= 0.9
          ? 'developed'
          : peakRatio >= 0.6
            ? 'developing'
            : 'underdeveloped';
      return { overallStatus, metrics };
    },
    finalizeContent(_exec, result) {
      const value = (result as { value?: { overallStatus: string; metrics: Record<string, unknown> } }).value;
      if (!value) return undefined;
      const m = value.metrics as Record<string, unknown>;
      if (value.overallStatus === 'capability-missing') {
        const size = typeof m.sizeMB === 'number' ? `${m.sizeMB} MB` : 'unknown size';
        return [{
          type: 'text',
          text: `LBM backend ${String(m.requestedBackend)} is unavailable (${String(m.reason)}). ` +
            `Kind: ${String(m.kind)} · license: ${String(m.license)} · size: ${size}. ` +
            `Proposal: ${String(m.proposal)}. Fallback: ${String(m.fallback)}. ` +
            'Nothing was installed; installation needs explicit user approval.',
        }] as never;
      }
      const n = (k: string): string => {
        const v = m[k];
        return typeof v === 'number' ? v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '') : '—';
      };
      const latticeVelocity = Number(m.latticeVelocity ?? 0.05);
      const theory = 1.5 * latticeVelocity;
      const ratio = (Number(m.peakUx) || 0) / theory;
      const lines = [
        `LBM channel ${value.overallStatus} (${String(m.engine ?? 'native')}). ${n('steps')} steps on ${JSON.stringify(m.grid)} lattice (${n('msPerStep')} ms/step, Re ${n('reynolds')}).`,
        `Centerline peak ${n('peakUx')} of ${theory.toFixed(4)} theoretical (ratio ${ratio.toFixed(2)}) · mirror symmetry ${(Number(m.mirrorError) * 100 || 0).toFixed(2)}% of peak · inlet ${n('inletUx')}.`,
        'Check: is the profile symmetric and developed enough for the question asked? Development length grows with Re — raise steps or the duct length before quoting numbers near the inlet.',
      ];
      return [{ type: 'text', text: lines.join('\n') }] as never;
    },
  }), { id: 'cad_simulate', action: 'lbm' });

  // --- project_info / init_project: the C-lite lifecycle, made explicit -----
  //
  // B/C-lite made the WRITE target deterministic but left two holes: a session
  // could not SEE its binding (the notice only rode on generate_part), and a
  // new example could not CREATE a marker before its first CAD call — so it
  // inherited the repo-root corpus and the only "fix" was copying 42 MB after
  // the fact. These two tools close those holes without C/D: creation is a
  // marker-only action, and visibility is a read-only question.
  registerTool(defineTool({
    name: 'project_info',
    description:
      'Read-only: which CAD project THIS session has explicitly SELECTED (boundRoot/boundAt), or `selected:false` with no default. ' +
      'There is no implicit cwd/root: if nothing is selected, CAD tools refuse and you must select one with cad_session({ action: "bind", args: { dir } }) (existing) or cad_session({ action: "init", args: { dir } }) (new). ' +
      'Also reports `mismatch: true` when the live cwd resolves to a different corpus than the selection — a selected session does not switch. ' +
      'Reports the effective authoring kernel (`kernel`/`kernelSource`) and whether it can actually run here (`kernelReady`, with `kernelFix` when it cannot); the session prompt already states the kernel, so this is a confirmation, not a prerequisite.',
    parameters: {},
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          sessionId: { type: 'string', description: 'The session id, when the caller has one.' },
          boundRoot: { type: 'string', description: 'The corpus this session is bound to; absent when unbound.' },
          boundAt: { type: 'string' },
          marker: { type: 'string', description: '"project" | "legacy"; absent when unbound.' },
          liveCwd: { type: 'string' },
          selected: { type: 'boolean', required: true, description: 'True when this session has explicitly selected a project.' },
          kernel: { type: 'string', description: 'Effective authoring kernel: openscad | cadquery.' },
          kernelSource: { type: 'string', description: 'project (marker defaultKernel) | global (backend.json).' },
          kernelReady: { type: 'boolean', required: true, description: 'True when the selected kernel can run here: OpenSCAD binary present, or the CadQuery pack installed. A kernel name without this flag is a plan, not a capability.' },
          kernelFix: { type: 'string', description: 'When kernelReady is false: the one command that installs the missing piece.' },
          wouldBindTo: { type: 'string', description: 'The selected project root; absent when nothing is selected.' },
          wouldBindMarker: { type: 'string', description: 'Marker kind at the selected root; absent when nothing is selected.' },
          mismatch: { type: 'boolean', required: true, description: 'True when liveCwd resolves to a different corpus than boundRoot.' },
          ambiguous: { type: 'boolean', required: true, description: 'True when an UNBOUND session is inside a project but not itself one — the first write is refused until cad_session action=init or action=bind selects a project.' },
          workspace: { type: 'boolean', required: true, description: 'True when the resolved root is a workspace (a container, never a write target).' },
          note: { type: 'string', required: true },
        },
      },
      render: (_args: unknown, value: any) => [{
        type: 'text',
        text: `cad_session info — ${value.note}` +
          `\n  kernel: ${value.kernel ?? '(unset)'}${value.kernelSource ? ` (${value.kernelSource})` : ''}` +
          `\n  kernel ready: ${value.kernelReady ? 'yes' : `NO — ${value.kernelFix}`}` +
          `\n  selected: ${value.selected ? value.boundRoot : '(none)'}${value.boundAt ? ` @ ${value.boundAt}` : ''}` +
          (value.selected ? `\n  live cwd: ${value.liveCwd ?? '(none)'} (selected project does not switch)` : '') +
          (value.mismatch ? '\n  MISMATCH: live cwd is a different corpus; a bound session will NOT switch.' : '') +
          (value.workspace ? '\n  WORKSPACE: this root is a container, not a project; writes are REFUSED. Choose a member project or create one in a subdirectory with cad_session({ action: "init", args: { dir } }).' : '') +
          (value.ambiguous ? '\n  AMBIGUOUS: live cwd is inside a project but is not a project; writes are REFUSED. Choose cad_session action=init (make the cwd a project) or action=bind (use the ancestor).' : ''),
      }],
    },
    timeoutMs: 15_000,
    async execute(_args: unknown, exec: unknown) {
      const info = await projectInfoFor(exec);
      const effective = effectiveKernelForSession(info.sessionId, info.boundRoot ?? info.liveCwd ?? null);
      const kernel = effective.kernel;
      const kernelSource = effective.source;
      // "Which kernel" and "can this kernel run here" are different facts. A
      // model that only reads the first writes OpenSCAD (or CadQuery) into a
      // machine that cannot compile it and then reports a plugin bug.
      const kernelReady = kernel === 'cadquery'
        ? (await cadqueryPackStatus()).installed
        : Boolean(openscadBinaryPathSync());
      const kernelFix = kernelReady
        ? undefined
        : kernel === 'cadquery'
          ? 'the CadQuery pack is not installed: run `npx dsh-cad-provision --cadquery` (~1.6 GiB)'
          : OPENSCAD_MISSING_FIX;
      const out: Record<string, unknown> = {
        selected: info.selected,
        mismatch: info.mismatch,
        ambiguous: info.ambiguous,
        workspace: info.workspace,
        kernel,
        kernelSource,
        kernelReady,
        ...(kernelFix ? { kernelFix } : {}),
        note: info.note,
      };
      if (info.sessionId) out.sessionId = info.sessionId;
      if (info.wouldBindTo) out.wouldBindTo = info.wouldBindTo;
      if (info.wouldBindMarker) out.wouldBindMarker = info.wouldBindMarker;
      if (info.boundRoot) out.boundRoot = info.boundRoot;
      if (info.boundAt) out.boundAt = info.boundAt;
      if (info.marker) out.marker = info.marker;
      if (info.liveCwd) out.liveCwd = info.liveCwd;
      return out as never;
    },
  }), { id: 'cad_session', action: 'info' });

  registerTool(defineTool({
    name: 'init_project',
    description:
      'Create a CAD project marker (`cad-data/project.json`) in an EXPLICIT directory, WITHOUT writing any version/part/run. ' +
      'If this session is unbound, it also SELECTS the new project (the path is the explicit choice); if already bound, it does not rebind. ' +
      'Use cad_session({ action: "bind", args: { dir } }) instead for an existing marker. A directory with an existing marker is reported as created:false. ' +
      'A marker inside an ancestor project is reported with inheritedFrom — it shadows that ancestor for new sessions.',
    parameters: {
      dir: { type: 'string', required: true, description: 'Directory to make a project (absolute, or relative to the session workspace). Created if missing.' },
      title: { type: 'string', description: 'Human title for project.json (default: the directory basename).' },
      defaultKernel: { type: 'string', enum: ['openscad', 'cadquery'], description: 'Optional project-level authoring kernel default (cad_session info reports it).' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          root: { type: 'string', required: true },
          key: { type: 'string', required: true },
          created: { type: 'boolean', required: true, description: 'False when a marker already existed.' },
          bound: { type: 'boolean', required: true, description: 'True when this call also selected the new project for the current session.' },
          inheritedFrom: { type: 'string', description: 'Ancestor project this marker shadows; absent when the directory was already outside one.' },
          note: { type: 'string', required: true },
        },
      },
      render: (_args: unknown, value: any) => [{ type: 'text', text: `cad_session init — ${value.note}` }],
    },
    timeoutMs: 15_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as { dir?: string; title?: string; defaultKernel?: 'openscad' | 'cadquery' };
      if (!a.dir?.trim()) throw new Error('dir is required (the directory to make a project)');
      // Deliberately NOT allStores(): init_project is the action that resolves
      // the ambiguous write target, so it must work before a project is bound.
      const live = await liveCwdOf(exec);
      const dir = isAbsolute(a.dir) ? a.dir : join(live ?? process.cwd(), a.dir);
      const made = await createProjectMarker(dir, a.title, a.defaultKernel);
      const before = await projectInfoFor(exec);
      let bound = false;
      if (!before.boundRoot && before.sessionId) {
        await bindSessionToProject(exec, made.root);
        bound = true;
      }
      const note = bound
        ? `created ${made.root} and selected it for this session; CAD tools now use it.`
        : before.boundRoot
          ? `${made.note} This session remains selected on ${before.boundRoot}; the new marker is for a new session.`
          : `${made.note} No session id was available to select it; open a session in that directory.`;
      return {
        root: made.root,
        key: made.key,
        created: made.created,
        bound,
        ...(made.inheritedFrom ? { inheritedFrom: made.inheritedFrom } : {}),
        note,
      };
    },
  }), { id: 'cad_session', action: 'init' });

  registerTool(defineTool({
    name: 'set_project_kernel',
    description:
      'Change the project-level authoring kernel in place (openscad <-> cadquery). Existing versions keep their own backend pin and source file; ' +
      'only NEW generate_part calls follow the new default. The session prompt updates on the next turn. Use this instead of creating a second project ' +
      'just to switch engines — the previous design and its evidence stay in one corpus.',
    parameters: {
      kernel: { type: 'string', required: true, enum: ['openscad', 'cadquery'], description: 'New default kernel for this project.' },
      dir: { type: 'string', description: 'Project directory; default the session\'s bound project (or live cwd).' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          root: { type: 'string', required: true },
          key: { type: 'string', required: true },
          previous: { type: 'string', description: 'Previous defaultKernel; absent when the project had none.' },
          kernel: { type: 'string', required: true },
          note: { type: 'string', required: true },
        },
      },
      render: (_args: unknown, value: any) => [{ type: 'text', text: `kernel → ${value.kernel} (was ${value.previous ?? 'global'}) at ${value.root}\n${value.note}` }],
    },
    timeoutMs: 15_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as { kernel?: 'openscad' | 'cadquery'; dir?: string };
      if (a.kernel !== 'openscad' && a.kernel !== 'cadquery') {
        throw argError('cad_session({ action: "kernel" })', 'kernel', 'must be openscad or cadquery', 'the authoring language for NEW versions', { received: a.kernel });
      }
      const info = await projectInfoFor(exec);
      const live = await liveCwdOf(exec);
      const dir = a.dir?.trim() || info.boundRoot || live;
      if (!dir) throw new Error('cad_session({ action: "kernel" }): no project is selected; pass dir');
      const result = await setProjectKernel(dir, a.kernel);
      // A null `previous` MUST NOT become an own property (null fails the output
      // schema; an explicit undefined key fails the lossless-JSON check). Both
      // were live bugs here: the marker was written, then the reply was rejected
      // as "not a lossless JSON object". Destructure it out, add it only when real.
      const { previous, ...rest } = result;
      return {
        ...rest,
        ...(previous ? { previous } : {}),
        note: 'Existing versions keep their backend pin. generate_part now accepts the new kernel\'s source field; the session prompt updates next turn.',
      };
    },
  }), { id: 'cad_session', action: 'kernel' });

  registerTool(defineTool({
    name: 'bind_project',
    description:
      'Explicitly select an EXISTING project by path before any CAD tool. There is NO default cwd/root: if no project is selected, CAD tools refuse and ask for this call. ' +
      'It never creates a marker (use cad_session({ action: "init", args: { dir } }) for that), never copies/moves a corpus, and refuses to rebind an already-selected session — ' +
      'a wrong target is fixed by a new session, not by moving data after the fact.',
    parameters: {
      dir: { type: 'string', required: true, description: 'Existing project root (absolute, or relative to the live cwd). Required: there is no default.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          root: { type: 'string', required: true },
          marker: { type: 'string', required: true, description: '"project" | "legacy".' },
          boundAt: { type: 'string', required: true },
          note: { type: 'string', required: true },
        },
      },
      render: (_args: unknown, value: any) => [{ type: 'text', text: `cad_session bind — ${value.note}` }],
    },
    timeoutMs: 15_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as { dir?: string };
      if (!a.dir?.trim()) throw new Error('dir is required: pass the project path explicitly (there is no default cwd/root)');
      const live = await liveCwdOf(exec);
      const dir = isAbsolute(a.dir) ? a.dir : join(live ?? process.cwd(), a.dir);
      const bound = await bindSessionToProject(exec, dir);
      return {
        ...bound,
        note: `session bound to ${bound.root} (${bound.marker}); later cd calls do NOT switch. ` +
          'Writes now go there; no corpus move is needed.',
      };
    },
  }), { id: 'cad_session', action: 'bind' });

  // --- design agreement: the decisions that belong before geometry ---
  //
  // This is NOT cad_deliver.plan (the delivery evidence checklist). It is the
  // project-level intent file: numeric space budget, assembly/service sequence,
  // scope/acceptance, and the decisions behind them. The generate tool requires
  // it before a second distinct generated part type exists.
  registerTool(defineTool({
    name: 'design_agreement',
    description:
      'Project-level DESIGN AGREEMENT (设计约定) at <project>/agreement.json — NOT cad_deliver.plan, which is the delivery evidence checklist. ' +
      'It records what must be decided before geometry: (1) space budget (facts + evaluable inequality checks), (2) assembly units + insert/remove/service sequence, ' +
      '(3) scope (inEvidence / notPromised / process profiles), (4) decisions (question/answer/by/at). ' +
      'It is intent, not the sealed contract and not a WBS. Ops: show and check are read-only; write replaces the whole file with expectedRevision + reason. ' +
      'Checks are evaluated by this tool; a failed check is a conflict unless a named USER decision waives it. ' +
      'Before a second distinct generated part type is created, the project must have a ready agreement (DSH_CAD_AGREEMENT_GATE=off disables that gate).',
    parameters: {
      op: { type: 'string', enum: ['show', 'check', 'write'], required: true, description: 'show/check read the agreement; write replaces it.' },
      expectedRevision: { type: 'integer', description: 'write only: current revision from show (0 creates). A stale value is refused.' },
      reason: { type: 'string', description: 'write only: why this revision changed (stored in the agreement history).' },
      agreement: { type: 'object', additionalProperties: true, description: 'write only: the complete agreement object (whole-file replace), e.g. { schemaVersion:1, goal, acceptance, space:{facts,checks}, assembly:{units,sequence}, scope:{inEvidence,notPromised,profiles}, decisions }.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          op: { type: 'string', required: true },
          root: { type: 'string', required: true },
          path: { type: 'string', required: true },
          exists: { type: 'boolean', required: true },
          revision: { type: 'integer', required: true },
          status: { type: 'string', enum: ['missing', 'invalid', 'incomplete', 'conflict', 'ready'], required: true },
          goal: { type: 'string' },
          checks: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                id: { type: 'string', required: true },
                expr: { type: 'string', required: true },
                verdict: { type: 'string', enum: ['pass', 'fail', 'invalid'], required: true },
                left: { type: 'number' },
                right: { type: 'number' },
                op: { type: 'string' },
                message: { type: 'string' },
                why: { type: 'string' },
                waivedBy: { type: 'string' },
                waived: { type: 'boolean' },
              },
            },
          },
          problems: { type: 'array', required: true, items: { type: 'string' } },
          warnings: { type: 'array', required: true, items: { type: 'string' } },
          missing: { type: 'array', required: true, items: { type: 'string' } },
          note: { type: 'string', required: true },
        },
      },
      render: (_args: unknown, value: any) => [{ type: 'text', text: `cad_session agreement (${value.op}) — ${value.note}` }],
    },
    timeoutMs: 15_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as { op?: unknown; expectedRevision?: unknown; reason?: unknown; agreement?: unknown };
      const op = a.op;
      if (op !== 'show' && op !== 'check' && op !== 'write') {
        throw argError('design_agreement', 'op', 'must be show | check | write', 'show, check, or write', { received: op });
      }
      const { cwd } = await resolveProjectCwd(exec, { requireSelection: true });
      let report;
      if (op === 'write') {
        if (typeof a.expectedRevision !== 'number' || !Number.isInteger(a.expectedRevision) || a.expectedRevision < 0) {
          throw argError('design_agreement', 'expectedRevision', 'must be a non-negative integer', '0 for create, the current revision for update', { received: a.expectedRevision });
        }
        if (typeof a.reason !== 'string' || !a.reason.trim()) {
          throw argError('design_agreement', 'reason', 'is required for write', 'a one-line reason stored in the agreement history', { received: a.reason });
        }
        report = await writeAgreement(cwd, { agreement: a.agreement, expectedRevision: a.expectedRevision, reason: a.reason });
      } else {
        report = await buildAgreementReport(cwd);
      }
      const { summary, ...rest } = report;
      return { op, ...rest, note: summary } as never;
    },
  }), {
    id: 'cad_session',
    action: 'agreement',
    helpExample: {
      op: 'write',
      expectedRevision: 0,
      reason: 'kickoff',
      agreement: {
        schemaVersion: 1,
        goal: 'assembly goal',
        acceptance: ['observable acceptance criterion'],
        space: {
          facts: [],
          noChecks: { reason: 'no numeric budget declared', by: 'assumed' },
        },
        assembly: {
          units: [{ key: 'main', name: 'main assembly' }],
          sequence: [{ step: 1, action: 'assemble', target: 'main' }],
        },
        scope: { inEvidence: ['assembly'], notPromised: [] },
        decisions: [],
      },
    },
    helpNotes: [
      'agreement fields: { schemaVersion: 1, goal: string, acceptance: string[] (>=1), space, assembly, scope, decisions, revision?, updatedAt?, history? }.',
      'space: { facts?: [{ id, value, unit, source: "prompt"|"user"|"library"|"assumed" }], checks?: [{ id, expr, why?, waivedBy? }], noChecks?: { reason, by: "user"|"assumed" } } — use checks OR noChecks, never both; an empty checks[] is not a pass.',
      'assembly: { units: [{ key, name?, note? }] (>=1), sequence: [{ step, action, target, note? }] (>=1) }; scope: { inEvidence: string[], notPromised: string[], profiles?: [{ process, profile, source: "builtin"|"project"|"assumed", note? }] }.',
      'decisions[]: { id, question, answer, by: "user"|"assumed", at?, note? }; by:"user" requires at; IDs must be non-empty and unique.',
      'A ready agreement needs goal, acceptance, space.checks or space.noChecks, assembly.units, assembly.sequence, scope.inEvidence, scope.notPromised; full reference: docs/llm/agreement.md.',
    ],
  });

  // --- render_part: on-demand view with camera params (model-initiated) ---
  registerTool(defineTool({
    name: 'render_part',
    description:
      'One image of a saved version with explicit camera control: preset view, custom rotation, zoom, or a ViewPose from a sidebar screenshot, plus an optional section cut (axis or free plane). Sub-second, so request freely. A pose is the exact camera the panel showed (eye/target/up + fov + projection + aspect); it wins over view/rotate/zoom and reproduces the screenshot rather than a look-alike preset.',
    parameters: {
      versionId: { type: 'string', required: true, description: 'Saved version to render, e.g. "v003".' },
      view: { type: 'string', description: 'Preset view: front | side | top | iso. Default iso.' },
      rotate: { type: 'array', description: 'Custom camera rotation [rx,ry,rz] degrees — overrides view.', items: { type: 'number' } },
      zoom: { type: 'number', description: 'Zoom over auto-fit: 2 = twice as close, 0.5 = further out. Default 1.' },
      imgSize: { type: 'integer', description: 'Image height in px (default 512). With a pose, width follows pose.aspect.' },
      pose: {
        type: 'object',
        description: 'Camera pose from a viewport screenshot: world Z-up mm. eye/target/up are the camera basis; fovDeg defaults to 45, projection to persp, aspect to 1. Wins over view/rotate/zoom.',
        additionalProperties: false,
        properties: {
          frame: { type: 'string', description: 'Must be "world-z-up" when present.' },
          unit: { type: 'string', description: 'Must be "mm" when present.' },
          eye: { type: 'array', required: true, items: { type: 'number' }, description: 'Camera position [x,y,z] in world mm.' },
          target: { type: 'array', required: true, items: { type: 'number' }, description: 'Look-at point [x,y,z] in world mm.' },
          up: { type: 'array', required: true, items: { type: 'number' }, description: 'Camera up direction (includes roll).' },
          fovDeg: { type: 'number', description: 'Vertical field of view in degrees (default 45).' },
          projection: { type: 'string', description: 'persp | ortho (default persp).' },
          aspect: { type: 'number', description: 'Viewport width/height (default 1); sets the output width.' },
        },
      },
      section: {
        type: 'object',
        description: 'Optional cross-section cut. Give a free plane {normal, pointMm, keep} or an axis with fraction (0..1 of the bbox) or atMm (absolute mm; atMm wins). plane wins over axis.',
        additionalProperties: false,
        properties: {
          axis: { type: 'string', description: 'x | y | z' },
          fraction: { type: 'number', description: 'Cut plane position as 0..1 fraction of the bounding box along the axis. Optional when atMm is given.' },
          atMm: { type: 'number', description: 'Cut plane position as an absolute mm coordinate along the axis (e.g. 18 for y=18mm); wins over fraction.' },
          plane: {
            type: 'object',
            description: 'Free world plane; keep is the half-space on the normal side (positive) or the opposite side (negative).',
            additionalProperties: false,
            properties: {
              normal: { type: 'array', required: true, items: { type: 'number' }, description: 'Plane normal [x,y,z]; need not be unit.' },
              pointMm: { type: 'array', required: true, items: { type: 'number' }, description: 'A point on the plane [x,y,z], world mm.' },
              keep: { type: 'string', required: true, description: 'positive | negative.' },
            },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: { versionId: { type: 'string', required: true }, label: { type: 'string', required: true }, file: { type: 'string', required: true } },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 60_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as RenderPartRequest & { versionId: string; pose?: ViewPoseInput };
      if (a.pose !== undefined) {
        try { viewPoseFrom(a.pose); } catch {
          throw argError('render_part', 'pose', 'is not a valid ViewPose',
            'a world Z-up mm pose { eye:[3], target:[3], up:[3], fovDeg?, projection?, aspect? } with a non-zero view direction and an up not parallel to it',
            { example: 'render_part({ versionId: "v001", pose: { eye: [100, -50, 60], target: [0,0,0], up: [0,0,1] } })', received: a.pose });
        }
      }
      if (a.section) {
        const plane = a.section.plane;
        if (plane) {
          const badNormal = !Array.isArray(plane.normal) || plane.normal.length !== 3
            || plane.normal.some((v) => !Number.isFinite(v)) || Math.hypot(...plane.normal) < 1e-9;
          const badPoint = !Array.isArray(plane.pointMm) || plane.pointMm.length !== 3
            || plane.pointMm.some((v) => !Number.isFinite(v));
          if (badNormal || badPoint || (plane.keep !== 'positive' && plane.keep !== 'negative')) {
            throw argError('render_part', 'section.plane', 'needs a non-zero normal, a point and keep positive|negative',
              'a free plane {normal:[3], pointMm:[3], keep:"positive"|"negative"}',
              { example: 'render_part({ versionId: "v001", section: { plane: { normal: [0,1,0], pointMm: [0,18,0], keep: "positive" } } })', received: a.section });
          }
        } else {
          if (!a.section.axis || !['x', 'y', 'z'].includes(a.section.axis)) {
            throw argError('render_part', 'section.axis', 'is required unless section.plane is given',
              'x | y | z, or a section.plane object',
              { example: 'render_part({ versionId: "v001", section: { axis: "y", atMm: 18 } })', received: a.section });
          }
          if (a.section.fraction === undefined && a.section.atMm === undefined) {
            throw argError('render_part', 'section', 'needs fraction (0..1) or atMm (mm)',
              'a section object with axis plus one of fraction / atMm (or a section.plane)',
              { example: 'render_part({ versionId: "v001", section: { axis: "y", atMm: 18 } })', received: a.section });
          }
        }
      }
      const { store } = await allStores(exec);
      const { png, label } = await renderVersionFrame(store, a, `${Date.now()}`);
      // A bounded cache, not a growing pile in the version directory: each call used to
      // leave `versions/vNNN/inspect_<ts>.png` behind forever, and a version is supposed to
      // hold the artifacts of its own creation, not every look anybody took at it
      // (2026-10-23, E4 follow-up). Same version + same camera => same path, overwritten.
      // A read-only session may still LOOK at a version: keep the render cache
      // out of the project in that mode (the project must stay byte-identical).
      const renderDir = !cadPathWritable(store.root)
        ? join(projectsHome(), 'render-cache', safeSessionId(sessionIdOf(exec) ?? 'anonymous'))
        : join(store.root, 'render');
      await mkdir(renderDir, { recursive: true });
      // The label now carries a full pose JSON; a hash keeps the cache path
      // bounded and still gives the same call the same file.
      const renderKey = createHash('sha256')
        .update(JSON.stringify({ versionId: a.versionId, view: a.view, rotate: a.rotate, zoom: a.zoom, imgSize: a.imgSize, section: a.section, pose: a.pose }))
        .digest('hex').slice(0, 12);
      const pngPath = join(renderDir, `${a.versionId}-render-${renderKey}.png`);
      await writeFile(pngPath, png);
      const [ref] = await ctx.attachments.saveImages([{ data: png, mediaType: 'image/png', name: `render-${a.versionId}` }]);
      pendingRenderRefs.set(`${a.versionId}:${label}`, [{ view: label, ref }]);
      finalizeOnce = { versionId: a.versionId, label, file: pngPath, refs: [{ view: label, ref }] };
      return { versionId: a.versionId, label, file: pngPath };
    },
    finalizeContent(_exec, result) {
      const value = (result as { value?: { versionId: string; label: string } }).value;
      if (!value || !finalizeOnce) return undefined;
      const { refs } = finalizeOnce;
      finalizeOnce = null;
      const blocks: unknown[] = [{
        type: 'text',
        text: `Render of ${value.versionId} — ${value.label}`,
      }];
      for (const r of refs) blocks.push({ type: 'image', attachment: r.ref });
      return blocks as never;
    },
  }), { id: 'cad_see', action: 'render' });

  // --- section pages: local-focus AUTO/exact main path, FIXED fallback, ROI --
  //
  // WHY (report LF-EXP-20261224): "find this local feature" failed because the
  // station came from a fixed 9-layer grid and the target sat between layers or
  // at an end. `section` lets the caller name 1-3 parts + axis and either an
  // anchor (viewer computes the station) or stationMm (a plane already known,
  // e.g. a seam); the returned page shows the cut, locators, axis ruler, legend
  // and 3x3 cells. `slice` is the report's explicit fallback: a fixed 10%..90%
  // layer named by axis+layer (still no numeric input). Both accept `cell` to
  // enlarge one cell as an ROI page (P3) at the same station. No per-session
  // image budget is enforced: the report's 4-image cap was a trial-scoring
  // contract, not a product control.
  const sectionOutputSchema = {
    type: 'object', additionalProperties: false,
    properties: {
      status: { type: 'string', required: true },
      error: {
        type: 'object', additionalProperties: false,
        properties: { code: { type: 'string', required: true }, message: { type: 'string', required: true } },
      },
      project: { type: 'string' },
      mode: { type: 'string' },
      parts: { type: 'array', items: { type: 'string' } },
      axis: { type: 'string' },
      anchor: { type: 'string' },
      sliceLabel: { type: 'string' },
      cell: { type: 'string' },
      stationMm: { type: 'number' },
      page: { type: 'string' },
      width: { type: 'integer' },
      height: { type: 'integer' },
      cells: { type: 'array', items: { type: 'string' } },
      sectionEmpty: { type: 'boolean' },
      sectionPartIds: { type: 'array', items: { type: 'string' } },
      partCount: { type: 'integer' },
      manifestPath: { type: 'string' },
      file: { type: 'string' },
      requestId: { type: 'string' },
      warnings: {
        type: 'array',
        items: {
          type: 'object', additionalProperties: false,
          properties: { code: { type: 'string', required: true }, message: { type: 'string', required: true } },
        },
      },
    },
  } as const;

  function sectionHeadline(value: any): string {
    const warn = (value.warnings ?? []).map((w: any) => `${w.code}: ${w.message}`);
    const modeLine = value.mode === 'fixed'
      ? `FIXED slice — ${value.project} | axis ${String(value.axis).toUpperCase()} | slice ${value.sliceLabel} | `
        + `station ${Number(value.stationMm).toFixed(2)} mm`
      : value.mode === 'exact'
        ? `EXACT section — ${value.project} | axis ${String(value.axis).toUpperCase()} | `
          + `parts ${(value.parts ?? []).join(', ')} | station ${Number(value.stationMm).toFixed(2)} mm`
        : `AUTO section — ${value.project} | axis ${String(value.axis).toUpperCase()} | anchor=${value.anchor} | `
          + `parts ${(value.parts ?? []).join(', ')} | station ${Number(value.stationMm).toFixed(2)} mm`;
    return modeLine
      + (value.sectionEmpty ? ' | section is EMPTY' : '')
      + (value.cell ? ` | ROI ${value.cell}` : '')
      + (warn.length ? `\nwarnings:\n  ${warn.join('\n  ')}` : '');
  }

  function sectionRenderBlocks(value: any): unknown[] {
    const blocks: unknown[] = [{ type: 'text', text: sectionHeadline(value) }];
    const pending = value?.requestId ? pendingSectionRefs.get(value.requestId) : undefined;
    if (value?.requestId) pendingSectionRefs.delete(value.requestId);
    if (pending?.ref) blocks.push({ type: 'image', attachment: pending.ref });
    return blocks;
  }

  function sectionError(error: unknown): { status: 'error'; error: { code: string; message: string }; warnings: SectionWarning[] } {
    if (error instanceof SectionRequestError) {
      return { status: 'error', error: { code: error.code, message: error.message }, warnings: error.warnings };
    }
    return { status: 'error', error: { code: 'render_failed', message: (error as Error).message }, warnings: [] };
  }

  function parseSectionAxis(raw: unknown): SectionAxis {
    const axisRaw = typeof raw === 'string' ? raw.toLowerCase() : '';
    if (!['x', 'y', 'z'].includes(axisRaw)) {
      throw new SectionRequestError('invalid_axis',
        `axis must be one of x, y, z (received ${JSON.stringify(raw)}); the section normal is a world axis.`);
    }
    return axisRaw as SectionAxis;
  }

  function parseSectionAnchor(raw: unknown): SectionAnchor {
    const anchorRaw = typeof raw === 'string' ? raw.toLowerCase() : '';
    if (!['center', 'low', 'high'].includes(anchorRaw)) {
      throw new SectionRequestError('invalid_anchor',
        `anchor must be one of center, low, high (received ${JSON.stringify(raw)}).`);
    }
    return anchorRaw as SectionAnchor;
  }

  function parseSectionStation(raw: unknown): number {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      throw new SectionRequestError('invalid_station',
        `stationMm must be a finite number in mm (received ${JSON.stringify(raw)}).`);
    }
    return raw;
  }

  function parseSectionParts(raw: unknown): string[] {
    if (!Array.isArray(raw) || raw.some((p) => typeof p !== 'string' || !p.trim())) {
      throw new SectionRequestError('invalid_parts', 'parts must be an array of non-empty part id strings.');
    }
    const partIds = [...new Set((raw as string[]).map((p) => p.trim()))];
    if (partIds.length !== (raw as string[]).length) {
      throw new SectionRequestError('invalid_parts', 'parts contains a duplicate id; name each selected part once.');
    }
    if (partIds.length === 0) throw new SectionRequestError('empty_parts', 'select at least one part (1-3).');
    if (partIds.length > 3) {
      throw new SectionRequestError('too_many_parts',
        `at most 3 parts can define an anchor (received ${partIds.length}); use the smallest relevant set.`);
    }
    return partIds;
  }

  function parseSectionCell(raw: unknown): SectionCell | undefined {
    if (raw === undefined) return undefined;
    const cell = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
    if (!isSectionCell(cell)) {
      throw new SectionRequestError('invalid_cell', `cell must be one of A1..C3 (received ${JSON.stringify(raw)}).`);
    }
    return cell;
  }

  function parseSectionLayer(raw: unknown): number {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > 9) {
      throw new SectionRequestError('invalid_layer',
        `layer must be an integer 1..9 for the fixed 10%..90% slices (received ${JSON.stringify(raw)}).`);
    }
    return raw;
  }

  /**
   * Shared implementation of `cad_see section` and `cad_see slice`: build the
   * whole-assembly page at an AUTO or FIXED station and (when `cell` is given)
   * enlarge that one cell as an ROI page. Validation is done by the callers so
   * their error vocabulary stays action-specific.
   */
  async function buildSectionPage(opts: {
    exec: unknown;
    manifestPath?: string;
    axis: SectionAxis;
    kind: SectionPageKind;
    parts: string[];
    anchor?: SectionAnchor;
    stationMm?: number;
    layer?: number;
    cell?: SectionCell;
  }): Promise<any> {
    const warnings: SectionWarning[] = [];
    const project = await allStores(opts.exec);
    let resolved: { path: string };
    let manifest: Awaited<ReturnType<typeof loadAssemblyManifest>>;
    try {
      resolved = await resolveAssemblyManifestPath(opts.manifestPath, { workspace: project.cwd, dataRoot: project.store.root });
      manifest = await loadAssemblyManifest(resolved.path);
    } catch (e) {
      throw new SectionRequestError('manifest_unavailable', (e as Error).message, warnings);
    }
    const flat = flattenParts(manifest.root);
    const geometry = flat.filter((f) => f.node.version);
    const byId = new Map(geometry.map((f) => [f.id, f]));
    const partIds = opts.parts;
    if (opts.kind !== 'fixed') {
      const unknown = partIds.filter((id) => !byId.has(id));
      if (unknown.length > 0) {
        const available = geometry.map((f) => f.id);
        throw new SectionRequestError(
          'unknown_part',
          `not a geometry part of this manifest: ${unknown.join(', ')}. Available ids (${available.length}): `
          + `${available.slice(0, 24).join(', ')}${available.length > 24 ? ', …' : ''}. `
          + 'BOM-only nodes have no version and cannot be sectioned.',
          warnings,
        );
      }
    }

    // Every placed geometry part goes in the page: the section must not hide
    // neighbours (the report's rule), and the locator needs each part's box.
    interface WorkerPart { id: string; path: string; transform: unknown }
    const workerParts: WorkerPart[] = [];
    const pageParts: SectionPagePart[] = [];
    for (const f of geometry) {
      const world = await loadPartWorld(project.store, f.node);
      for (const w of world.warnings) warnings.push({ code: 'part_geometry_warning', message: `${f.id}: ${w}` });
      const wm = world.workerMesh;
      if (!wm) {
        warnings.push({ code: 'part_geometry_unavailable', message: `${f.id}: the version has no usable STL; it is omitted from the page.` });
        continue;
      }
      const geo = await partWorldAffine(project.store, f.node);
      if (geo.poseError) warnings.push({ code: 'pose_unresolved', message: `${f.id}: ${geo.poseError}` });
      // Local bbox → world bbox by transforming the 8 corners with the same
      // affine the checks use (world = translate ∘ rotate ∘ pose).
      let localBox: { min: [number, number, number]; max: [number, number, number] };
      try {
        localBox = boundingBoxOf(parseBinaryStl(await readFile(wm.path)));
      } catch (e) {
        warnings.push({ code: 'part_geometry_unavailable', message: `${f.id}: STL unreadable (${(e as Error).message}); omitted.` });
        continue;
      }
      const xs = [localBox.min[0], localBox.max[0]];
      const ys = [localBox.min[1], localBox.max[1]];
      const zs = [localBox.min[2], localBox.max[2]];
      let min: [number, number, number] = [Infinity, Infinity, Infinity];
      let max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
      for (const x of xs) for (const y of ys) for (const z of zs) {
        const p = applyAffine(geo.affine, [x, y, z]);
        min = [Math.min(min[0], p[0]), Math.min(min[1], p[1]), Math.min(min[2], p[2])];
        max = [Math.max(max[0], p[0]), Math.max(max[1], p[1]), Math.max(max[2], p[2])];
      }
      const color = colorFromManifest((f.node as unknown as { color?: unknown }).color, pageParts.length);
      workerParts.push({ id: f.id, path: wm.path, transform: wm.transform });
      pageParts.push({ id: f.id, color, bboxMin: min, bboxMax: max, shells: [] });
    }
    if (pageParts.length === 0) {
      throw new SectionRequestError('render_failed', 'no placed geometry could be read from this manifest.', warnings);
    }

    // A selected id can still have no usable geometry (no STL and no source):
    // do not let the anchor/page silently fall back to some other part.
    if (opts.kind !== 'fixed') {
      const missingGeometry = partIds.filter((id) => !pageParts.some((p) => p.id === id));
      if (missingGeometry.length > 0) {
        throw new SectionRequestError(
          'part_geometry_unavailable',
          `selected part(s) have no usable geometry: ${missingGeometry.join(', ')}. `
          + warnings.filter((w) => w.message.includes(':')).map((w) => w.message).join(' '),
          warnings,
        );
      }
    }

    const bbox = {
      min: [0, 1, 2].map((i) => Math.min(...pageParts.map((p) => p.bboxMin[i]!))),
      max: [0, 1, 2].map((i) => Math.max(...pageParts.map((p) => p.bboxMax[i]!))),
    };
    let stationMm: number;
    let sliceLabel: string | undefined;
    if (opts.kind === 'fixed') {
      stationMm = fixedSliceStation(bbox, opts.axis, opts.layer!);
      sliceLabel = `${opts.axis.toUpperCase()}${opts.layer}`;
    } else if (opts.kind === 'exact') {
      // The caller already knows the plane (e.g. a seam at x=146). Echo a
      // warning if the number lies outside the placed geometry so a typo is
      // visible on the page instead of silently producing an empty cut.
      stationMm = opts.stationMm!;
      const idx = opts.axis === 'x' ? 0 : opts.axis === 'y' ? 1 : 2;
      if (stationMm < bbox.min[idx]! || stationMm > bbox.max[idx]!) {
        warnings.push({
          code: 'station_outside_assembly',
          message: `${opts.axis.toUpperCase()}=${stationMm.toFixed(3)} is outside the assembly extent `
            + `${bbox.min[idx]!.toFixed(3)}..${bbox.max[idx]!.toFixed(3)} mm; check the station`,
        });
      }
    } else {
      // Anchor arithmetic is the host's (pure, tested) job; the worker only cuts.
      const anchorBoxes = pageParts.map((p) => ({ id: p.id, min: p.bboxMin, max: p.bboxMax }));
      const anchored = anchorStation(anchorBoxes, partIds, opts.axis, opts.anchor!);
      warnings.push(...anchored.warnings);
      stationMm = anchored.stationMm;
    }

    const tmp = await mkdtemp(join(tmpdir(), 'cad-section-'));
    let data: { sections: Record<string, any[]>; parts?: any[] };
    try {
      const outPath = join(tmp, 'section.json');
      await (await ensurePythonWorker()).request('section_parts', {
        parts: workerParts,
        axis: opts.axis,
        stationMm,
        outPath,
      });
      data = JSON.parse(await readFile(outPath, 'utf8'));
    } catch (e) {
      throw new SectionRequestError('render_failed', `section geometry failed: ${(e as Error).message}`, warnings);
    } finally {
      await rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
    const sections = data.sections ?? {};
    for (const p of pageParts) p.shells = sections[p.id] ?? [];

    // The page font is ASCII: use the project directory id (stable, ASCII)
    // rather than a human name that may be Chinese and would print as '????'.
    const manifestDir = basename(resolved.path);
    const projectDir = basename(join(resolved.path, '..', '..'));
    const projectId = /^[\x20-\x7e]+$/.test(projectDir) && projectDir !== manifestDir && projectDir !== '.'
      ? projectDir
      : (/^[\x20-\x7e]+$/.test(manifest.name ?? '') ? manifest.name!.trim() : 'project');
    const rendered = renderSectionPage({
      project: projectId,
      parts: opts.kind === 'fixed' ? [] : partIds,
      axis: opts.axis,
      anchor: opts.kind === 'auto' ? opts.anchor : undefined,
      kind: opts.kind,
      sliceLabel,
      cell: opts.cell,
      stationMm,
      bbox,
      partsData: pageParts,
      warnings,
    });
    if (rendered.sectionEmpty) {
      warnings.push({
        code: 'section_empty',
        message: `the plane at ${stationMm.toFixed(2)} mm cuts no material; check the anchor, station, layer and selected parts.`,
      });
    }
    const sectionPartIds = pageParts.filter((p) => p.shells.length > 0).map((p) => p.id);

    // Same request → same path: a repeated call reuses the artifact instead of
    // spending another unique image; a different manifest/selection is a new file.
    const digest = createHash('sha256')
      .update(JSON.stringify({
        manifest: manifest.manifestHash,
        kind: opts.kind,
        parts: partIds,
        anchor: opts.anchor,
        layer: opts.layer,
        axis: opts.axis,
        stationMm: +stationMm.toFixed(4),
        cell: opts.cell,
      }))
      .digest('hex').slice(0, 12);
    const renderDir = !cadPathWritable(project.store.root)
      ? join(projectsHome(), 'render-cache', safeSessionId(sessionIdOf(opts.exec) ?? 'anonymous'))
      : join(project.store.root, 'render');
    await mkdir(renderDir, { recursive: true });
    const cellPart = opts.cell ? `-${opts.cell}` : '';
    const stem = opts.kind === 'fixed'
      ? `slice-${opts.axis}-${sliceLabel}${cellPart}`
      : opts.kind === 'exact'
        ? `section-${opts.axis}-exact${cellPart}`
        : `section-${opts.axis}-${opts.anchor}${cellPart}`;
    const file = join(renderDir, `${stem}-${digest}.png`);
    await writeFile(file, rendered.png);
    const requestId = `section-${digest}`;
    try {
      const [ref] = await ctx.attachments.saveImages([{
        data: rendered.png,
        mediaType: 'image/png',
        name: stem,
      }]);
      pendingSectionRefs.set(requestId, { ref, file });
    } catch { /* the numeric/meta reply still stands if attachment upload fails */ }

    const page = opts.cell
      ? 'section_roi'
      : opts.kind === 'fixed'
        ? 'section_fixed'
        : opts.kind === 'exact'
          ? 'section_exact'
          : 'section_auto';
    return {
      status: 'ok',
      project: projectId,
      mode: opts.kind,
      parts: opts.kind === 'fixed' ? [] : partIds,
      axis: opts.axis,
      ...(opts.kind === 'auto' ? { anchor: opts.anchor } : {}),
      ...(opts.kind === 'fixed' ? { sliceLabel } : {}),
      ...(opts.cell ? { cell: opts.cell } : {}),
      stationMm: +stationMm.toFixed(4),
      page,
      width: rendered.width,
      height: rendered.height,
      cells: rendered.cells,
      sectionEmpty: rendered.sectionEmpty,
      sectionPartIds,
      partCount: pageParts.length,
      manifestPath: resolved.path,
      file,
      requestId,
      warnings,
    };
  }

  registerTool(defineTool({
    name: 'render_section',
    description:
      'One cross-section page of the whole assembly: choose 1-3 parts, an axis, and how the station '
      + 'is set — an anchor (center | low | high) for the viewer to compute it, OR stationMm when '
      + 'the exact plane is already known (e.g. a seam at x=146). Returns ONE page with the cut, '
      + 'two locator panels showing where the cut is, an axis ruler, the part legend and a 3x3 cell '
      + 'grid (A1..C3). Use this before hand-aiming slices or render_part. center = overlap midpoint '
      + '(or union midpoint when the parts do not overlap); low/high = the selected parts merged '
      + 'extent inset by 5% - use low/high for 前/后/底/顶/端部 features and center for '
      + '内部/腔体/啮合/交界面 (select both sides for an interface). Give exactly one of anchor or '
      + 'stationMm; the reply echoes parts, axis and the anchor/station so a wrong selection or '
      + 'number is visible, and a station outside the assembly gets a warning. To enlarge one cell '
      + 'from that page, repeat the same call with cell = A1..C3: the main view zooms that cell 3x '
      + 'at the same station, with locators/ruler/legend kept and no 3x3 grid. Same parts + same '
      + 'station rule + same cell always render the same image path.',
    parameters: {
      manifestPath: { type: 'string', description: 'Assembly manifest; default assembly/assembly.json.' },
      parts: {
        type: 'array', required: true, items: { type: 'string' },
        description: '1-3 geometry part ids from the manifest (part ids, not version ids). Use the smallest relevant set: a whole part for an end feature; both sides for an interface.',
      },
      axis: { type: 'string', required: true, description: 'Section normal: x | y | z (world axes).' },
      anchor: {
        type: 'string',
        description: 'center | low | high. Required unless stationMm is given. low/high follow the selected parts merged extent along the axis; center uses the overlap interval (union centre when they do not overlap).',
      },
      stationMm: {
        type: 'number',
        description: 'Exact world-mm station along the axis (e.g. 146 for X=146). Use when the plane is already known; give instead of anchor. The reply echoes it and warns when it lies outside the placed geometry.',
      },
      cell: {
        type: 'string',
        description: 'Optional ROI: a cell A1..C3 from the same-section page; re-renders that cell enlarged 3x at the same station (page section_roi, cells empty).',
      },
    },
    output: {
      schema: sectionOutputSchema,
      render: (_args: unknown, value: any) => {
        if (value?.status === 'error') {
          return [{ type: 'text', text: `SECTION ERROR [${value.error?.code}]: ${value.error?.message}` }];
        }
        return [{ type: 'text', text: sectionHeadline(value) }];
      },
    },
    timeoutMs: 120_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        manifestPath?: string; parts?: unknown; axis?: unknown;
        anchor?: unknown; stationMm?: unknown; cell?: unknown;
      };
      try {
        const axis = parseSectionAxis(a.axis);
        const hasAnchor = a.anchor !== undefined;
        const hasStation = a.stationMm !== undefined;
        if (hasAnchor && hasStation) {
          throw new SectionRequestError('invalid_station',
            'give either anchor (center | low | high) or stationMm (mm), not both.');
        }
        if (!hasAnchor && !hasStation) {
          throw new SectionRequestError('invalid_anchor',
            'give anchor (center | low | high) or stationMm (mm).');
        }
        const stationMm = hasStation ? parseSectionStation(a.stationMm) : undefined;
        const anchor = hasStation ? undefined : parseSectionAnchor(a.anchor);
        const partIds = parseSectionParts(a.parts);
        const cell = parseSectionCell(a.cell);
        return await buildSectionPage({
          exec, manifestPath: a.manifestPath, axis, kind: hasStation ? 'exact' : 'auto',
          parts: partIds, anchor, stationMm, cell,
        });
      } catch (e) {
        return sectionError(e);
      }
    },
    finalizeContent(_exec, result) {
      const value = (result as { value?: any }).value;
      if (!value || value.status !== 'ok' || !value.requestId) return undefined;
      return sectionRenderBlocks(value) as never;
    },
  }), {
    id: 'cad_see',
    action: 'section',
    helpExample: { parts: ['<part id>'], axis: 'x', stationMm: 146 },
    helpNotes: [
      'anchor and stationMm are alternatives: anchor = center|low|high (viewer computes the station); stationMm = an exact known world-mm plane. Give exactly one.',
      'slice remains the fixed 10%..90% layer fallback: axis + layer 1..9, no coordinate.',
    ],
  });

  // --- render_slice: explicit FIXED-slice fallback for the local-focus flow --
  //
  // The report's fallback S path lets the caller read a fixed 10%..90% layer
  // along the named axis (labels Y1..Y9) when an automatic station did not hit.
  // The layer is an index, never a coordinate; the viewer computes the station
  // from the whole-assembly world bbox. It returns the same page contract and
  // accepts `cell` for a 3x ROI of that slice.
  registerTool(defineTool({
    name: 'render_slice',
    description:
      'One fixed cross-section of the whole assembly along an axis: pick axis x | y | z and layer 1..9 '
      + '(10%..90% of the assembly extent, labels like Y5). Use this as the explicit fallback when the '
      + 'automatic section did not show the target; do NOT pass a coordinate. The page has the cut, '
      + 'two locators, axis ruler, full legend and 3x3 cells (A1..C3); pass cell to get that cell '
      + 'enlarged 3x as an ROI page at the same station. The reply echoes axis, sliceLabel and station.',
    parameters: {
      manifestPath: { type: 'string', description: 'Assembly manifest; default assembly/assembly.json.' },
      axis: { type: 'string', required: true, description: 'Section normal: x | y | z (world axes).' },
      layer: { type: 'integer', required: true, description: 'Fixed slice index 1..9 (10%..90% of the assembly extent along the axis).' },
      cell: {
        type: 'string',
        description: 'Optional ROI: a cell A1..C3 from the same-slice page; re-renders that cell enlarged 3x at the same station (page section_roi, cells empty).',
      },
    },
    output: {
      schema: sectionOutputSchema,
      render: (_args: unknown, value: any) => {
        if (value?.status === 'error') {
          return [{ type: 'text', text: `SLICE ERROR [${value.error?.code}]: ${value.error?.message}` }];
        }
        return [{ type: 'text', text: sectionHeadline(value) }];
      },
    },
    timeoutMs: 120_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as { manifestPath?: string; axis?: unknown; layer?: unknown; cell?: unknown };
      try {
        const axis = parseSectionAxis(a.axis);
        const layer = parseSectionLayer(a.layer);
        const cell = parseSectionCell(a.cell);
        return await buildSectionPage({
          exec, manifestPath: a.manifestPath, axis, kind: 'fixed', parts: [], layer, cell,
        });
      } catch (e) {
        return sectionError(e);
      }
    },
    finalizeContent(_exec, result) {
      const value = (result as { value?: any }).value;
      if (!value || value.status !== 'ok' || !value.requestId) return undefined;
      return sectionRenderBlocks(value) as never;
    },
  }), { id: 'cad_see', action: 'slice' });

  // --- render_assembly: the whole-machine screenshot, re-rendered ---------
  //
  // WHY: the panel's 整机演示 is a static preview of the assembly manifest; a
  // screenshot of it now carries a ViewPose and the visibility/explode state,
  // but `render_part` only draws one version and cannot reproduce the machine.
  // This action takes the same state back: manifest nodes at their placements
  // (translate after Rz·Ry·Rx), hidden/isolated nodes, exploded positions
  // (same planExplosion + check-report hints the panel uses), and a world-plane
  // section. It is NOT a simulation frame: use the run's playback for that.
  registerTool(defineTool({
    name: 'render_assembly',
    description:
      'One still image of the whole assembly from a ViewPose (the pose a sidebar screenshot carries): '
      + 'manifest nodes at their declared placements, with optional hidden/isolated nodes, exploded '
      + 'percentage and a free-plane (or axis) section. It mirrors the panel\'s static whole-machine '
      + 'preview, including its geometric/check-report explode ordering and floor guard; it is NOT a '
      + 'simulation frame. The caption of a machine screenshot prints the state needed here, and its '
      + 'copy-view call supplies manifest node ids for hidden/isolated. Hidden/isolated accept those '
      + 'node ids or a unique part name. The reply names the visible/hidden nodes and the resolved '
      + 'plane so a wrong selection is visible. Same state + same manifest renders the same image path.',
    parameters: {
      manifestPath: { type: 'string', description: 'Assembly manifest; default assembly/assembly.json. Do not combine with runId.' },
      runId: { type: 'string', description: 'Static assembly run id (e.g. "r012") to render that run\'s parts/placements instead of the manifest machine. Do not combine with manifestPath.' },
      pose: { ...VIEW_POSE_PARAMETER, required: true, description: 'Camera pose from a viewport screenshot (world Z-up mm). Required: this action exists to reproduce a view.' },
      hiddenParts: {
        type: 'array', items: { type: 'string' },
        description: 'Manifest node ids (or unique part names) to hide. The screenshot copy-view call supplies node ids.',
      },
      isolated: { type: 'string', description: 'Show only this manifest node id (or unique part name).' },
      explodePct: { type: 'number', description: 'Exploded-view percentage 0..100. Omit or 0 for the authored assembly.' },
      section: SECTION_PARAMETER,
      imgSize: { type: 'integer', description: 'Image height in px (default 512). Width follows pose.aspect.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          status: { type: 'string', required: true },
          error: {
            type: 'object', additionalProperties: false,
            properties: { code: { type: 'string', required: true }, message: { type: 'string', required: true } },
          },
          manifestPath: { type: 'string' },
          runId: { type: 'string' },
          source: { type: 'string' },
          label: { type: 'string' },
          file: { type: 'string' },
          width: { type: 'integer' },
          height: { type: 'integer' },
          visiblePartIds: { type: 'array', items: { type: 'string' } },
          hiddenPartIds: { type: 'array', items: { type: 'string' } },
          isolated: { type: 'string' },
          explodePct: { type: 'number' },
          plane: {
            type: 'object', additionalProperties: false,
            properties: {
              normal: { type: 'array', required: true, items: { type: 'number' } },
              pointMm: { type: 'array', required: true, items: { type: 'number' } },
              keep: { type: 'string', required: true },
            },
          },
          requestId: { type: 'string' },
          warnings: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              properties: { code: { type: 'string', required: true }, message: { type: 'string', required: true } },
            },
          },
        },
      },
      render: (_args: unknown, value: any) => {
        if (value?.status === 'error') {
          return [{ type: 'text', text: `ASSEMBLY ERROR [${value.error?.code}]: ${value.error?.message}` }];
        }
        const state = [
          value.explodePct ? `explode ${value.explodePct}%` : 'authored pose',
          (value.hiddenPartIds ?? []).length ? `hidden ${value.hiddenPartIds.join(', ')}` : '',
          value.isolated ? `only ${value.isolated}` : '',
        ].filter(Boolean).join(' | ');
        return [{ type: 'text', text: `Assembly still — ${state} | ${value.label}` }];
      },
    },
    timeoutMs: 120_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        manifestPath?: string;
        runId?: string;
        pose?: ViewPoseInput;
        hiddenParts?: unknown;
        isolated?: unknown;
        explodePct?: unknown;
        section?: SectionCut;
        imgSize?: unknown;
      };
      const fail = (code: string, message: string) => ({ status: 'error' as const, error: { code, message }, warnings: [] });
      if (a.pose === undefined) {
        throw argError('render_assembly', 'pose', 'is required',
          'a ViewPose object { eye:[3], target:[3], up:[3], fovDeg?, projection?, aspect? } — copy it from the screenshot caption',
          { received: a.pose });
      }
      let pose;
      try { pose = viewPoseFrom(a.pose); } catch {
        throw argError('render_assembly', 'pose', 'is not a valid ViewPose',
          'a world Z-up mm pose { eye:[3], target:[3], up:[3], fovDeg?, projection?, aspect? } with a non-zero view direction and an up not parallel to it',
          { example: 'cad_see({ action: "assembly", args: { pose: { eye: [100,-50,60], target: [0,0,0], up: [0,0,1] } } })', received: a.pose });
      }
      if (a.runId !== undefined && (typeof a.runId !== 'string' || !a.runId.trim())) {
        throw argError('render_assembly', 'runId', 'must be a run id string',
          'a run id such as "r012"', { received: a.runId });
      }
      if (a.runId && a.manifestPath) {
        throw argError('render_assembly', 'runId', 'cannot be combined with manifestPath',
          'give either runId (a static assembly run) or manifestPath (the manifest machine), not both',
          { received: { runId: a.runId, manifestPath: a.manifestPath } });
      }
      if (a.hiddenParts !== undefined && (!Array.isArray(a.hiddenParts) || a.hiddenParts.some((p) => typeof p !== 'string' || !p.trim()))) {
        throw argError('render_assembly', 'hiddenParts', 'must be an array of node id strings',
          'an array of manifest node ids (or unique part names)', { received: a.hiddenParts });
      }
      if (a.isolated !== undefined && (typeof a.isolated !== 'string' || !a.isolated.trim())) {
        throw argError('render_assembly', 'isolated', 'must be a node id string',
          'one manifest node id (or unique part name)', { received: a.isolated });
      }
      if (a.explodePct !== undefined && (typeof a.explodePct !== 'number' || !Number.isFinite(a.explodePct) || a.explodePct < 0 || a.explodePct > 100)) {
        throw argError('render_assembly', 'explodePct', 'must be a number within 0..100',
          'a percentage 0..100; omit for the authored pose', { received: a.explodePct });
      }
      if (a.imgSize !== undefined && (typeof a.imgSize !== 'number' || !Number.isFinite(a.imgSize) || a.imgSize <= 0)) {
        throw argError('render_assembly', 'imgSize', 'must be a positive integer',
          'image height in px (default 512)', { received: a.imgSize });
      }
      if (a.section) {
        const plane = a.section.plane;
        if (plane) {
          const badNormal = !Array.isArray(plane.normal) || plane.normal.length !== 3
            || plane.normal.some((v) => !Number.isFinite(v)) || Math.hypot(...plane.normal) < 1e-9;
          const badPoint = !Array.isArray(plane.pointMm) || plane.pointMm.length !== 3
            || plane.pointMm.some((v) => !Number.isFinite(v));
          if (badNormal || badPoint || (plane.keep !== 'positive' && plane.keep !== 'negative')) {
            throw argError('render_assembly', 'section.plane', 'needs a non-zero normal, a point and keep positive|negative',
              'a free plane {normal:[3], pointMm:[3], keep:"positive"|"negative"}',
              { example: 'cad_see({ action: "assembly", args: { pose: {...}, section: { plane: { normal: [0,1,0], pointMm: [0,18,0], keep: "positive" } } } })', received: a.section });
          }
        } else {
          if (!a.section.axis || !['x', 'y', 'z'].includes(a.section.axis)) {
            throw argError('render_assembly', 'section.axis', 'is required unless section.plane is given',
              'x | y | z, or a section.plane object',
              { example: 'cad_see({ action: "assembly", args: { pose: {...}, section: { axis: "y", atMm: 18 } } })', received: a.section });
          }
          if (a.section.fraction === undefined && a.section.atMm === undefined) {
            throw argError('render_assembly', 'section', 'needs fraction (0..1) or atMm (mm)',
              'a section object with axis plus one of fraction / atMm (or a section.plane)',
              { example: 'cad_see({ action: "assembly", args: { pose: {...}, section: { axis: "y", atMm: 18 } } })', received: a.section });
          }
        }
      }
      const project = await allStores(exec);
      let scene;
      try {
        scene = await renderAssemblyScene(project, {
          manifestPath: a.manifestPath,
          runId: a.runId,
          pose,
          hiddenParts: a.hiddenParts as string[] | undefined,
          isolated: typeof a.isolated === 'string' ? a.isolated : null,
          explodePct: typeof a.explodePct === 'number' ? a.explodePct : 0,
          section: a.section,
          imgSize: typeof a.imgSize === 'number' ? a.imgSize : undefined,
        });
      } catch (e) {
        const message = (e as Error).message;
        const code = /^unknown part/.test(message) ? 'unknown_part'
          : /^ambiguous part/.test(message) ? 'ambiguous_part'
          : /no drawable geometry/.test(message) ? 'empty_assembly'
          : /no visible part/.test(message) ? 'nothing_visible'
          : /^unknown run/.test(message) ? 'unknown_run'
          : /^no assembly manifest|not readable JSON|contract-tampered/.test(message) ? 'manifest_unavailable'
          : 'render_failed';
        return fail(code, message);
      }
      const renderDir = !cadPathWritable(project.store.root)
        ? join(projectsHome(), 'render-cache', safeSessionId(sessionIdOf(exec) ?? 'anonymous'))
        : join(project.store.root, 'render');
      await mkdir(renderDir, { recursive: true });
      const digest = createHash('sha256')
        .update(JSON.stringify({
          manifest: scene.manifestPath ?? null, run: scene.runId ?? null, pose,
          hidden: scene.hiddenPartIds, isolated: scene.isolatedId ?? null,
          explodePct: scene.explodePct, plane: scene.plane ?? null, imgSize: a.imgSize ?? null,
        }))
        .digest('hex').slice(0, 12);
      const file = join(renderDir, `assembly-${digest}.png`);
      await writeFile(file, scene.png);
      const requestId = `assembly-${digest}`;
      try {
        const [ref] = await ctx.attachments.saveImages([{
          data: scene.png, mediaType: 'image/png', name: 'assembly-still',
        }]);
        pendingAssemblyRefs.set(requestId, { ref, file, label: scene.label });
      } catch { /* the metadata reply still stands without the image */ }
      return {
        status: 'ok',
        ...(scene.manifestPath ? { manifestPath: scene.manifestPath } : {}),
        ...(scene.runId ? { runId: scene.runId } : {}),
        source: scene.source,
        label: scene.label,
        file,
        width: scene.width,
        height: scene.height,
        visiblePartIds: scene.visiblePartIds,
        hiddenPartIds: scene.hiddenPartIds,
        ...(scene.isolatedId ? { isolated: scene.isolatedId } : {}),
        explodePct: scene.explodePct,
        ...(scene.plane ? { plane: { normal: [...scene.plane.normal], pointMm: [...scene.plane.pointMm], keep: scene.plane.keep } } : {}),
        warnings: scene.warnings,
        requestId,
      };
    },
    finalizeContent(_exec, result) {
      const value = (result as { value?: { status?: string; requestId?: string; label?: string; explodePct?: number; hiddenPartIds?: string[]; isolated?: string; runId?: string } }).value;
      if (!value || value.status !== 'ok' || !value.requestId) return undefined;
      const pending = pendingAssemblyRefs.get(value.requestId);
      pendingAssemblyRefs.delete(value.requestId);
      const hidden = value.hiddenPartIds ?? [];
      const state = [
        value.runId ? `run ${value.runId}` : 'manifest machine',
        value.explodePct ? `explode ${value.explodePct}%` : 'authored pose',
        hidden.length ? `hidden ${hidden.join(', ')}` : '',
        value.isolated ? `only ${value.isolated}` : '',
      ].filter(Boolean).join(' | ');
      const blocks: unknown[] = [{ type: 'text', text: `Assembly still — ${state} | ${value.label ?? ''}` }];
      if (pending?.ref) blocks.push({ type: 'image', attachment: pending.ref });
      return blocks as never;
    },
  }), { id: 'cad_see', action: 'assembly' });

  // --- review_visual: the delivery gate's "the model has LOOKED" record ------
  //
  // WHY this is its own tool: `generate_part` is an authoring step, and an author
  // can register a version without ever seeing it (37/40 calls in the wind-up-frog
  // session passed `views: []`). A delivery claim needs a separate, citable moment
  // where the images were put in front of the model and the model wrote down what
  // it saw. The record is a per-version sidecar, so `delivery_audit` can check the
  // exact version — a review of the parent does not cover a shape change.
  //
  // It is NOT a proof of understanding: no machine can read the model's mind. It is
  // evidence that (a) the required views were rendered and attached, and (b) the
  // model articulated a note. A missing record blocks delivery; a thin note is a
  // human-review smell, not a machine verdict.
  registerTool(defineTool({
    name: 'review_visual',
    description:
      'MANDATORY before delivering a printed part (this is the AGENT visual review, not human acceptance): render the version from top and iso (plus an optional section or an extra pose view), attach the images to THIS reply, and write a per-version visual-review record. ' +
      '`note` must say what you actually checked and what could be wrong — a bare "looks good" is not a review. ' +
      'A version changed after its last review is UNREVIEWED; call this again. ' +
      'delivery_audit blocks the newest printed part of every assembly whose version has no fresh top+iso review. ' +
      'The images are attached here, so this call spends image context by design; that is the point — do not save tokens by skipping it.',
    parameters: {
      items: {
        type: 'array', required: true,
        description: 'Versions to review, 1–8 per call. Each needs its own note: a batch shares the views, not the judgment.',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            versionId: { type: 'string', required: true, description: 'Saved version, e.g. "v040".' },
            note: { type: 'string', required: true, description: 'What you checked and what could be wrong (at least 8 characters). E.g. "D hole is one closed D; no slot to the rim; hub wall ~0.5 mm at the wing root."' },
          },
        },
      },
      views: {
        type: 'array',
        description: 'Views to render/attach. Default and minimum ["top","iso"]; both are required for the delivery gate. You may add front/side.',
        items: { type: 'string' },
      },
      section: {
        type: 'object',
        description: 'Optional section cut applied to every item (adds one more image). Use it for an internal feature the outside views cannot show. Give fraction (0..1) or atMm (mm); atMm wins.',
        additionalProperties: false,
        properties: {
          axis: { type: 'string', required: true, description: 'x | y | z' },
          fraction: { type: 'number', description: '0..1 of the bounding box along the axis. Optional when atMm is given.' },
          atMm: { type: 'number', description: 'Absolute mm along the axis (e.g. 18 for y=18mm); wins over fraction.' },
        },
      },
      pose: {
        ...VIEW_POSE_PARAMETER,
        description: 'Optional extra view rendered with this camera pose (from a screenshot) in addition to the required top/iso. It never replaces the standard views.',
      },
      imgSize: { type: 'integer', description: 'Image size in px (default 512).' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          reviewId: { type: 'string', required: true, description: 'Opaque id for this review batch (the images are attached to this reply).' },
          reviewed: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                versionId: { type: 'string', required: true },
                views: { type: 'array', required: true, items: { type: 'string' } },
                note: { type: 'string', required: true },
                record: { type: 'string', required: true, description: 'versions/<id>/visual-review.json' },
              },
            },
          },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 120_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        items?: { versionId?: string; note?: string }[];
        views?: string[];
        section?: SectionCut;
        pose?: ViewPoseInput;
        imgSize?: number;
      };
      const items = (a.items ?? []).filter((it) => it?.versionId?.trim());
      if (items.length === 0) throw new Error('items must name at least one saved version');
      if (items.length > 8) throw new Error('review_visual takes at most 8 versions per call; split the batch');
      const seen = new Set<string>();
      for (const it of items) {
        const id = it.versionId!.trim();
        if (seen.has(id)) throw new Error(`version ${id} appears twice in one review batch`);
        seen.add(id);
        if (!it.note || it.note.trim().length < 8) {
          throw new Error(`a visual review of ${id} needs a substantive note (at least 8 characters), not "${it.note ?? ''}"`);
        }
      }
      const allowed = new Set(['top', 'front', 'side', 'iso']);
      const requested = a.views?.length ? [...new Set(a.views)] : [...REQUIRED_REVIEW_VIEWS];
      for (const v of requested) if (!allowed.has(v)) throw new Error(`unknown view "${v}" (allowed: top, front, side, iso)`);
      for (const v of REQUIRED_REVIEW_VIEWS) {
        if (!requested.includes(v)) throw new Error(`a delivery visual review must include "${v}"; got [${requested.join(', ')}]`);
      }
      if (a.section && (!a.section.axis || !['x', 'y', 'z'].includes(a.section.axis))) throw new Error('section.axis must be x, y or z');
      if (a.section && a.section.fraction === undefined && a.section.atMm === undefined) {
        throw argError('review_visual', 'section', 'needs fraction (0..1) or atMm (mm)',
          'a section object with axis plus one of fraction / atMm',
          { example: 'review_visual({ items: [...], section: { axis: "y", atMm: 18 } })', received: a.section });
      }
      let pose: ViewPose | undefined;
      if (a.pose !== undefined) {
        try { pose = viewPoseFrom(a.pose); } catch {
          throw argError('review_visual', 'pose', 'is not a valid ViewPose',
            'a world Z-up mm pose { eye:[3], target:[3], up:[3], fovDeg?, projection?, aspect? } with a non-zero view direction and an up not parallel to it',
            { example: 'review_visual({ items: [...], pose: { eye: [100,-50,60], target: [0,0,0], up: [0,0,1] } })', received: a.pose });
        }
      }
      const project = await allStores(exec);
      const { store } = project;
      const reviewId = randomUUID();
      const refs: { view: string; ref: unknown }[] = [];
      const reviewed: { versionId: string; views: string[]; note: string; record: string }[] = [];
      const renderDir = join(store.root, 'render');
      await mkdir(renderDir, { recursive: true });
      for (const it of items) {
        const versionId = it.versionId!.trim();
        if (!(await versionExists(store, versionId))) throw new Error(`unknown version "${versionId}"`);
        const images: VisualReviewImage[] = [];
        const views: string[] = [];
        const reviewedSections: { axis: 'x' | 'y' | 'z'; fraction: number }[] = [];
        const toRender: { view?: string; pose?: ViewPose; section?: SectionCut; label: string }[] = [];
        for (const v of requested) toRender.push({ view: v, label: v });
        // The section and the pose view are EXTRA looks, not replacements: the gate
        // still needs the full top/iso, and an extra-view-only record is not a review.
        if (pose) {
          const poseLabel = `pose-${createHash('sha256').update(compactViewPose(pose)).digest('hex').slice(0, 8)}`;
          toRender.push({ pose, label: poseLabel });
        }
        if (a.section) toRender.push({ section: a.section, label: `section-${a.section.axis ?? 'cut'}` });
        for (const spec of toRender) {
          const frame = await renderVersionFrame(store, {
            versionId,
            ...(spec.view ? { view: spec.view as 'top' | 'front' | 'side' | 'iso' } : {}),
            ...(spec.pose ? { pose: spec.pose } : {}),
            ...(spec.section ? { section: spec.section } : {}),
            ...(a.imgSize ? { imgSize: a.imgSize } : {}),
          }, `${Date.now()}-${reviewId.slice(0, 8)}-${spec.label}`);
          const { png, label } = frame;
          // The review record stores the RESOLVED fraction: an atMm cut depends on the
          // version's bbox, and a record that stored mm could not be compared across
          // versions or checked against a later render.
          if (frame.section) reviewedSections.push(frame.section);
          const fileName = `${versionId}-review-${safeArtifactName(spec.label) ?? spec.label}.png`;
          const filePath = join(renderDir, fileName);
          await writeFile(filePath, png);
          images.push({
            view: spec.label,
            file: filePath,
            bytes: png.byteLength,
            sha256: createHash('sha256').update(png).digest('hex'),
          });
          views.push(spec.label);
        }
        const imageData = await Promise.all(images.map((img) => readFile(img.file)));
        const attachments = await ctx.attachments.saveImages(images.map((img, i) => ({
          data: imageData[i]!,
          mediaType: 'image/png',
          name: `${versionId}-${img.view}`,
        })));
        for (let i = 0; i < attachments.length; i++) {
          refs.push({ view: images[i]!.view, ref: attachments[i] });
        }
        await recordVisualReview({
          store,
          versionId,
          views,
          ...(reviewedSections.length ? { sections: reviewedSections } : {}),
          ...(pose ? { poses: [pose] } : {}),
          note: it.note!.trim(),
          images,
          source: 'review_visual',
        });
        reviewed.push({
          versionId,
          views,
          note: it.note!.trim(),
          record: `versions/${versionId}/visual-review.json`,
        });
      }
      visualReviewRefs.set(reviewId, { refs, versions: reviewed.map((r) => r.versionId) });
      return { reviewId, reviewed };
    },
    finalizeContent(_exec, result) {
      const value = (result as { value?: { reviewId: string; reviewed: { versionId: string; views: string[] }[] } }).value;
      if (!value) return undefined;
      const state = visualReviewRefs.get(value.reviewId);
      visualReviewRefs.delete(value.reviewId);
      if (!state) return undefined;
      const blocks: unknown[] = [{
        type: 'text',
        text: `Visual review recorded for ${value.reviewed.map((r) => r.versionId).join(', ')} — ` +
          `${state.refs.length} image(s): ${state.refs.map((r) => `${r.view}`).join(', ')}. ` +
          `The record is fresh for these exact versions; a later change needs another review.`,
      }];
      for (const r of state.refs) blocks.push({ type: 'image', attachment: r.ref });
      return blocks as never;
    },
  }), { id: 'cad_see', action: 'review' });

  // --- attach_appearance: give a version a color/material sidecar ---
  registerTool(defineTool({
    name: 'attach_appearance',
    description:
      'Attach a self-contained GLB color/material design to a saved version as a sidecar. The version keeps model.stl as geometry truth; the GLB is stored as versions/<id>/appearance.glb + appearance.json for external viewers and future panel work. There is no Blender/bpy render path and the panel still previews STL. The GLB must be v2, contain at least one mesh and one material, and embed its buffers/images.',
    parameters: {
      versionId: { type: 'string', required: true, description: 'Saved version to attach the appearance to, e.g. "v003".' },
      file: { type: 'string', required: true, description: 'Workspace path to a self-contained .glb (GLB v2, embedded buffers/images).' },
      note: { type: 'string', description: 'Optional human note recorded in appearance.json (e.g. "three-color panel").' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          versionId: { type: 'string', required: true },
          file: { type: 'string', required: true, description: 'Stored path: versions/<id>/appearance.glb.' },
          sha256: { type: 'string', required: true },
          bytes: { type: 'integer', required: true },
          materials: { type: 'array', items: { type: 'string' }, required: true },
          meshes: { type: 'integer', required: true },
          replaced: { type: 'boolean', required: true, description: 'True when an older appearance.glb was overwritten.' },
          note: { type: 'string' },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 30_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as { versionId?: string; file?: string; note?: string };
      if (!a.versionId?.trim()) {
        throw argError('attach_appearance', 'versionId', 'is required',
          'a saved version id, e.g. "v003"', { example: 'attach_appearance({versionId:"v003", file:"panel.glb"})' });
      }
      if (!a.file?.trim()) {
        throw argError('attach_appearance', 'file', 'is required',
          'a workspace path to a self-contained .glb',
          { example: 'attach_appearance({versionId:"v003", file:"panel.glb"})' });
      }
      const { store, cwd } = await allStores(exec);
      if (!(await versionExists(store, a.versionId))) {
        throw new Error(await versionNotFound(store, a.versionId));
      }
      const resolved = await resolveWorkspaceFile(a.file, cwd);
      if (!resolved.toLowerCase().endsWith('.glb')) {
        throw argError('attach_appearance', 'file', 'must be a .glb',
          'a self-contained GLB v2; convert .blend/.gltf to .glb first',
          { received: a.file, example: 'attach_appearance({versionId:"v003", file:"panel.glb"})' });
      }
      const { record, replaced } = await attachAppearance(store.root, a.versionId, resolved, {
        ...(a.note ? { note: a.note } : {}),
      });
      const result: {
        versionId: string;
        file: string;
        sha256: string;
        bytes: number;
        materials: string[];
        meshes: number;
        replaced: boolean;
        note?: string;
      } = {
        versionId: record.versionId,
        file: appearancePath(store.root, record.versionId),
        sha256: record.sha256,
        bytes: record.bytes,
        materials: record.materials,
        meshes: record.meshes,
        replaced,
      };
      if (record.note) result.note = record.note;
      return result;
    },
  }), { id: 'cad_part', action: 'appearance' });

  // --- measure_part: exact geometry ground truth ---
  const DEF_MEASURE_PART = defineTool({
    name: 'measure_part',
    description:
      'Whole-part ground truth in one call: bounding box (size AND min/max), volume, surface area, centre of ' +
      'mass, triangle count, watertightness, genus, and the mutually disconnected BODIES with each one\'s ' +
      'bbox (a part must be a single body). Pass `axis` (x|y|z, a leading "-" flips it) or `axisVector` for ' +
      'a non-principal direction and you also get the projection along it: min/max, size, centre and the two ' +
      'extremal VERTICES — the coordinates you would otherwise hunt for by hand, and a point ON the part to ' +
      'hand to another measurement. mm, z-up. For a per-feature extent (a cylinder\'s length, a hole\'s ' +
      'depth) use `list_features` instead. On an open / non-manifold mesh the mass properties are OMITTED ' +
      '(with a warning) rather than guessed, but the body count still comes back.',
    parameters: {
      versionId: { type: 'string', required: true, description: 'Saved version, e.g. "v003".' },
      axis: { type: 'string', description: 'Optional. Project on x | y | z (a leading "-" flips it). For anything else use axisVector. Without either, only the axis-aligned bbox is reported.' },
      axisVector: { type: 'array', description: 'Optional projection axis [x,y,z] for a non-principal direction (a diagonal, a slanted boss); normalised internally.', items: { type: 'number' } },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          versionId: { type: 'string', required: true },
          watertight: { type: 'boolean', required: true },
          triangles: { type: 'integer', required: true },
          // NOT required: on an open / non-manifold mesh these are refused rather
          // than guessed (a plausible volume for an open surface is a lie). The
          // body fields below stay required — they are meaningful either way.
          sizeMm: { type: 'array', items: { type: 'number' }, description: 'Bounding-box size [dx,dy,dz]. Absent when the mesh is not a valid manifold solid.' },
          bboxMinMm: { type: 'array', items: { type: 'number' } },
          bboxMaxMm: { type: 'array', items: { type: 'number' } },
          volumeMm3: { type: 'number' },
          surfaceAreaMm2: { type: 'number' },
          centerOfMassMm: { type: 'array', items: { type: 'number' } },
          genus: { type: 'integer' },
          bodies: { type: 'number', required: true, description: 'Mutually disconnected solids, by SHARED EDGE. >1 means this is not one solid: union the fragments, or model them as SEPARATE parts.' },
          bodySizes: { type: 'array', required: true, items: { type: 'array', items: { type: 'number' } }, description: 'Per body [dx,dy,dz] mm, largest first.' },
          bodyCenters: { type: 'array', required: true, items: { type: 'array', items: { type: 'number' } }, description: 'Per body bbox centre [x,y,z] mm.' },
          bodyVerdict: { type: 'string', required: true, description: '"single-body" | "multi-body".' },
          extent: {
            type: 'object', additionalProperties: false,
            description: 'Present only when axis/axisVector was given.',
            properties: {
              axisMm: { type: 'array', required: true, items: { type: 'number' } },
              source: { type: 'string', required: true },
              vertexCount: { type: 'number', required: true },
              minMm: { type: 'number', required: true, description: 'Smallest projection onto the axis.' },
              maxMm: { type: 'number', required: true },
              sizeMm: { type: 'number', required: true },
              centerMm: { type: 'number', required: true },
              minPointMm: { type: 'array', required: true, items: { type: 'number' }, description: 'The vertex at minMm.' },
              maxPointMm: { type: 'array', required: true, items: { type: 'number' }, description: 'The vertex at maxMm.' },
            },
          },
          warnings: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 60_000,
    // 2026-10-11: measure_extent and check_connectivity were merged INTO here.
    // All three answered "what IS this part" about the whole body: extent's
    // `asAxisAlignedMm` was already the bounding box this tool reports as `sizeMm`,
    // and connectivity's body count belongs to the same watertight/genus family.
    // Three entry points for one question is where "which of these do I call?"
    // comes from. The fields are a pure UNION — nothing changed meaning, extent's
    // axis simply became optional (absent = no projection block).
    async execute(args: unknown, exec: unknown) {
      const a = args as { versionId: string; axis?: string; axisVector?: number[] };
      const { store, runStore } = await allStores(exec);
      const modelPath = join(store.root, 'versions', a.versionId, 'model.stl');
      if (!existsSync(modelPath)) throw new Error(await versionNotFound(store, a.versionId));
      const worker = await ensurePythonWorker();
      // BODY COUNT FIRST, and never let a broken mesh hide it. This is the one
      // field that must survive an open/non-manifold model — it is precisely when
      // the mesh is broken that you need to know how many pieces there are. The
      // mass properties, by contrast, are REFUSED on such a mesh rather than
      // guessed (the measure op raises "not a valid manifold solid"; a plausible
      // volume for an open surface is worse than no volume). Hence the optional
      // fields in the schema: absent means "not obtainable", not "zero".
      const conn = await worker.request<ConnectivitySolve>('connectivity', { path: modelPath });
      let m: Awaited<ReturnType<typeof measureVersion>> | null = null;
      let massError: string | null = null;
      try {
        m = await measureVersion(store, a.versionId);
      } catch (e) {
        massError = (e as Error).message;
      }
      const size = (b: { min: number[]; max: number[] }) => b.max.map((n, i) => +(n - b.min[i]!).toFixed(2));
      const center = (b: { min: number[]; max: number[] }) => b.min.map((n, i) => +((n + b.max[i]!) / 2).toFixed(2));
      let extent: Omit<MeasureExtentSolve, 'asAxisAlignedMm' | 'warnings'> | undefined;
      if (m !== null && (a.axisVector !== undefined || a.axis !== undefined)) {
        const e = await worker.request<MeasureExtentSolve>('measure_extent', {
          path: modelPath,
          axis: a.axisVector ?? a.axis ?? 'z',
        });
        extent = {
          axisMm: e.axisMm, source: e.source, vertexCount: e.vertexCount,
          minMm: e.minMm, maxMm: e.maxMm, sizeMm: e.sizeMm, centerMm: e.centerMm,
          minPointMm: e.minPointMm, maxPointMm: e.maxPointMm,
        };
      }
      const warnings: string[] = [];
      if (massError !== null) {
        warnings.push(
          `volume / surface area / centre of mass / genus are OMITTED: the mesh is not a valid manifold ` +
          `solid (${massError}). Fix the mesh first — on an open surface those numbers would be fiction. ` +
          `The body count below is still meaningful.`,
        );
      }
      // Two strict manifold tests agree by construction on healthy meshes. If they
      // ever disagree, that disagreement IS the finding — report the conservative
      // value and say so, rather than picking one silently.
      if (m !== null && conn.watertight !== m.watertight) {
        warnings.push(
          `watertight disagrees between the strict manifold test (${conn.watertight}) and the measure op ` +
          `(${m.watertight}) — treat the part as NOT watertight and investigate the mesh`,
        );
      }
      return {
        versionId: a.versionId,
        watertight: m === null ? conn.watertight : conn.watertight && m.watertight,
        triangles: conn.triangles,
        bodies: conn.count,
        bodySizes: conn.bodies.map(size),
        bodyCenters: conn.bodies.map(center),
        bodyVerdict: conn.count === 1 ? 'single-body' : 'multi-body',
        ...(m !== null
          ? {
              sizeMm: m.boundingBoxMm.size,
              bboxMinMm: m.boundingBoxMm.min,
              bboxMaxMm: m.boundingBoxMm.max,
              volumeMm3: m.volumeMm3,
              surfaceAreaMm2: m.surfaceAreaMm2,
              centerOfMassMm: m.centerOfMassMm,
              genus: m.genus,
            }
          : {}),
        ...(extent ? { extent } : {}),
        ...(warnings.length ? { warnings } : {}),
      };
    },
  });

  // --- measure_gap: how far apart two things are, however you name them ------
  //
  // 2026-10-11: measure_closest and measure_distance were merged into this. Both
  // answered ONE question — "how far apart are these two things?" — but each
  // accepted only its own spelling of an endpoint, so a caller had to work out
  // which tool took which form before it could ask. Now each endpoint is named ONE
  // of four ways and the tool routes itself:
  //
  //   aVersionId / bVersionId   a whole saved solid   → solved closest-point pair
  //   aSphere    / bSphere      an analytic sphere    → solved exactly
  //   aPoint     / bPoint       a coordinate          → snapped to the surface
  //   aDatum     / bDatum       a declared datum      → EXACT, never snapped
  //
  // Both endpoints must be the same KIND of thing: solid/sphere with solid/sphere
  // (solved, no coordinates needed from you) or point/datum with point/datum (your
  // inputs, snapped, with per-endpoint diagnostics). Mixing a solid with a point is
  // REFUSED with an explicit message rather than silently picking one engine —
  // that is a deliberate v1 scope, not a physical impossibility.
  //
  // Porting notes for callers of the two retired tools:
  //   measure_closest  → unchanged (`pointA`/`pointB`, `method`, `frame`, render).
  //   measure_distance → `aSnapped`/`bSnapped` are now `pointA`/`pointB`, and
  //     `dxMm`/`dyMm`/`dzMm` are reported for solved pairs too (arithmetic on the
  //     points, not a new measurement). Its `bVersionId`-as-"the part to snap B
  //     onto" is now `bOn`, because `bVersionId` means "endpoint B IS that solid",
  //     which is what it always meant in closest. The snap/inside diagnostics are
  //     now OMITTED for a datum endpoint instead of being forced to 0/false:
  //     a datum is never snapped, so those numbers would be invented.
  const DEF_MEASURE_GAP = defineTool({
    name: 'measure_gap',
    description:
      'How far apart two things are, however you name them. Each endpoint is ONE of: a saved solid ' +
      '(`aVersionId`/`bVersionId`), an analytic sphere (`aSphere`/`bSphere`, solved exactly), a coordinate ' +
      '(`aPoint`/`bPoint`, snapped to the surface by default) or a declared datum (`aDatum`/`bDatum`, ' +
      'resolved EXACTLY and never snapped). Solid/sphere pairs are solved as a closest-point problem and ' +
      'come back with an annotated render; point/datum pairs come back with per-endpoint snap distances and ' +
      'whether your input point was inside the solid. Both endpoints must be the same kind — a solid cannot ' +
      'be paired with a point in one call. mm, z-up.',
    parameters: {
      versionId: { type: 'string', description: 'The base part: it owns endpoint A and, unless bOn says otherwise, endpoint B. Required for point/datum endpoints; a solid/sphere pair does not need it.' },
      aVersionId: { type: 'string', description: 'Endpoint A as a whole solid: saved version id.' },
      aSphere: {
        type: 'object',
        description: 'Endpoint A as an analytic sphere probe {center:[x,y,z], radius} — solved exactly.',
        additionalProperties: false,
        properties: {
          center: { type: 'array', required: true, items: { type: 'number' } },
          radius: { type: 'number', required: true },
        },
      },
      aPoint: { type: 'array', description: 'Endpoint A as a coordinate [x,y,z] mm — approximate is fine (snapped to versionId\'s surface). Give this OR aDatum.', items: { type: 'number' } },
      aDatum: { type: 'string', description: 'Endpoint A as a datum anchor declared via datum("name",[x,y,z]). Resolved EXACT (no snapping) — prefer over aPoint.' },
      bVersionId: { type: 'string', description: 'Endpoint B as a whole solid: saved version id.' },
      bSphere: {
        type: 'object',
        description: 'Endpoint B as an analytic sphere probe.',
        additionalProperties: false,
        properties: {
          center: { type: 'array', required: true, items: { type: 'number' } },
          radius: { type: 'number', required: true },
        },
      },
      bPoint: { type: 'array', description: 'Endpoint B as a coordinate [x,y,z] mm — snapped to bOn\'s surface (bOn defaults to versionId). Give this OR bDatum.', items: { type: 'number' } },
      bDatum: { type: 'string', description: 'Endpoint B as a datum anchor on bOn (defaults to versionId). Resolved EXACT — prefer over bPoint.' },
      bOn: { type: 'string', description: 'Which part a bPoint/bDatum endpoint belongs to. Defaults to versionId. (This is what the retired measure_distance meant by bVersionId.)' },
      runId: { type: 'string', description: 'Run mode: measure two parts of a SAVED run at one trajectory pose. Reads runs/<id>/trajectory.json + parts/*.stl, needs aPart/bPart and timeSec (or step, looked up in the run report). Solid endpoints only; no versionId needed.' },
      timeSec: { type: 'number', description: 'Run mode: trajectory time in seconds (the run report\'s interference event carries it).' },
      step: { type: 'number', description: 'Run mode: simulation step; looked up among the run report\'s interference events to get its timeSec.' },
      aPart: { type: 'string', description: 'Run mode: part name as it appears in the run (trajectory parts[].name).' },
      bPart: { type: 'string', description: 'Run mode: the second part name in the run.' },
      snap: { type: 'boolean', description: 'Snap raw coordinate inputs to the nearest surface point. Default true. Datum-resolved points are never snapped.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          distanceMm: { type: 'number', required: true },
          dxMm: { type: 'number', required: true, description: 'pointB − pointA, componentwise.' },
          dyMm: { type: 'number', required: true },
          dzMm: { type: 'number', required: true },
          pointA: { type: 'array', required: true, items: { type: 'number' } },
          pointB: { type: 'array', required: true, items: { type: 'number' } },
          method: { type: 'string', description: 'How the pair was solved. Present for solid/sphere endpoints.' },
          frame: { type: 'string', description: 'Path of the annotated render, when one was produced.' },
          aSnapDistanceMm: { type: 'number', description: 'How far endpoint A\'s raw coordinate was from the surface. Present for aPoint endpoints only (a datum is never snapped).' },
          bSnapDistanceMm: { type: 'number' },
          aOutside: { type: 'boolean', description: 'Whether endpoint A\'s input point was inside the part. Present for aPoint endpoints only.' },
          bOutside: { type: 'boolean' },
          runId: { type: 'string', description: 'Run mode: the run this pose came from.' },
          timeSec: { type: 'number', description: 'Run mode: the trajectory time (and, when `step` was given, the interference event time it resolved to).' },
          aPart: { type: 'string', description: 'Run mode: part A name.' },
          bPart: { type: 'string', description: 'Run mode: part B name.' },
          warnings: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 180_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        versionId: string;
        aVersionId?: string; bVersionId?: string;
        aSphere?: { center: number[]; radius: number };
        bSphere?: { center: number[]; radius: number };
        aPoint?: number[]; bPoint?: number[];
        aDatum?: string; bDatum?: string;
        bOn?: string; snap?: boolean;
        runId?: string; timeSec?: number; step?: number; aPart?: string; bPart?: string;
      };
      const project = await allStores(exec);
      const { store, runStore } = project;
      const versionStl = (id: string) => join(store.root, 'versions', id, 'model.stl');
      const warnings: string[] = [];
      const axis = (p: [number, number, number], q: [number, number, number]) =>
        [0, 1, 2].map((i) => {
          const delta = +(q[i]! - p[i]!).toFixed(3);
          return delta === 0 ? 0 : delta;
        }) as [number, number, number];

      // ---- run mode: the same closest-point solve, at a SAVED pose ----------
      // A motion run already stores parts/*.stl (rebased) and trajectory.json
      // (frame per sampled time). Reading those here turns "the report says they
      // overlap 34mm³ at step 996" into "here is the clearance and the two witness
      // points at that pose" without a new simulation or a hand-written script.
      if (a.runId !== undefined) {
        const runId = safeArtifactName(a.runId);
        if (!runId) throw new Error(`runId ${JSON.stringify(a.runId)} is not a run id`);
        if (!a.aPart?.trim() || !a.bPart?.trim()) {
          throw argError('measure', 'aPart/bPart', 'are required in run mode', 'the two part names as they appear in the run trajectory',
            { example: 'measure({ kind: "gap", runId: "r042", step: 996, aPart: "frame", bPart: "take_up_lever" })' });
        }
        const runDir = join(runStore.root, runId);
        const trajectoryPath = join(runDir, 'trajectory.json');
        if (!existsSync(trajectoryPath)) {
          throw new Error(`run ${runId} has no trajectory.json — runId must name a motion run (the report's interferenceEvents cite one)`);
        }
        let timeSec = a.timeSec;
        let resolvedEvent: { step: number; timeSec: number; partA?: string; partB?: string; volumeMm3?: number } | undefined;
        if (timeSec === undefined && a.step !== undefined) {
          const reportPath = join(runDir, 'report.json');
          const report = existsSync(reportPath) ? JSON.parse(await readFile(reportPath, 'utf8')) as {
            metrics?: { interferenceEvents?: { step: number; timeSec: number; partA?: string; partB?: string; volumeMm3?: number }[] };
          } : null;
          const events = report?.metrics?.interferenceEvents ?? [];
          const hit = events.find((e) => e.step === a.step);
          if (!hit) {
            const known = [...new Set(events.map((e) => e.step))].slice(0, 12).join(', ');
            throw new Error(`run ${runId} has no interference event at step ${a.step}; known event steps: ${known || '(none)'}`);
          }
          resolvedEvent = hit;
          timeSec = hit.timeSec;
        }
        if (timeSec === undefined) {
          throw argError('measure', 'timeSec/step', 'is required in run mode', 'timeSec in seconds, or the step of an interference event in this run',
            { example: 'measure({ kind: "gap", runId: "r042", step: 996, aPart: "frame", bPart: "take_up_lever" })' });
        }
        const rawTrajectory = JSON.parse(await readFile(trajectoryPath, 'utf8')) as {
          trajectory?: { times: number[]; parts: { name: string; frames: number[][] }[] };
          times?: number[];
          parts?: { name: string; frames: number[][] }[];
        };
        const tr = rawTrajectory.trajectory ?? rawTrajectory;
        if (!Array.isArray(tr.times) || tr.times.length === 0 || !Array.isArray(tr.parts)) {
          throw new Error(`run ${runId} trajectory.json has no times/parts`);
        }
        const times: number[] = tr.times;
        const parts: { name: string; frames: number[][] }[] = tr.parts;
        const idx = times.reduce((best, t, i) => Math.abs(t - timeSec!) < Math.abs(times[best]! - timeSec!) ? i : best, 0);
        if (Math.abs(times[idx]! - timeSec) > 0.01) {
          warnings.push(`requested t=${timeSec}s is between samples; measured at t=${times[idx]}s (the nearest trajectory pose)`);
        }
        const frameOf = (name: string): number[] => {
          const part = parts.find((p) => p.name === name);
          if (!part) throw new Error(`run ${runId} has no part ${JSON.stringify(name)}; parts: ${parts.map((p) => p.name).join(', ')}`);
          const frame = part.frames[idx];
          if (!frame || frame.length !== 7) throw new Error(`run ${runId} part ${JSON.stringify(name)} has no pose at t=${times[idx]}s`);
          return frame;
        };
        const frameA = frameOf(a.aPart);
        const frameB = frameOf(a.bPart);
        // The pose belongs on the geometry, in the Python canonical. Send the run's
        // own part STLs + the trajectory frame; do NOT transform vertices here.
        const solved = await (await ensurePythonWorker()).request<MeshMeshSolve>('closest_mesh_mesh', {
          meshA: join(runDir, 'parts', `${a.aPart}.stl`),
          meshB: join(runDir, 'parts', `${a.bPart}.stl`),
          poseA: { translationMm: frameA.slice(0, 3), rotation: frameA.slice(3, 7) },
          poseB: { translationMm: frameB.slice(0, 3), rotation: frameB.slice(3, 7) },
        });
        const [dxMm, dyMm, dzMm] = axis(solved.pointA, solved.pointB);
        if (!solved.watertightA || !solved.watertightB) {
          warnings.push('a run part is NOT watertight — a closest-point pair on an open surface is not a clearance between solids');
        }
        // A closest-point distance is a SURFACE clearance, not a collision test: a
        // part wholly embedded in another can report a positive distance while the
        // run's boolean reports a real overlap. Say which question this answered.
        if (resolvedEvent && resolvedEvent.volumeMm3 && resolvedEvent.volumeMm3 > 1e-3
          && ((resolvedEvent.partA === a.aPart && resolvedEvent.partB === a.bPart)
            || (resolvedEvent.partA === a.bPart && resolvedEvent.partB === a.aPart))) {
          warnings.push(
            `the run reports ${a.aPart}↔${a.bPart} OVERLAPPING ${resolvedEvent.volumeMm3}mm³ at step ${resolvedEvent.step}; ` +
            "distanceMm is the surface clearance (an embedded part can report > 0) — use the event's overlapBboxMm for the overlap region");
        }
        return {
          distanceMm: solved.distanceMm,
          dxMm, dyMm, dzMm,
          pointA: solved.pointA, pointB: solved.pointB,
          method: solved.method,
          runId, timeSec: times[idx]!, aPart: a.aPart, bPart: a.bPart,
          warnings,
        };
      }

      if (a.versionId !== undefined && !existsSync(versionStl(a.versionId))) {
        throw new Error(await versionNotFound(store, a.versionId));
      }

      // Name the endpoints first: exactly one spelling each, and the same KIND on
      // both sides. Every error names the spellings that were accepted, because a
      // rejected call is where a caller learns the vocabulary.
      const classify = (side: 'a' | 'b'): 'solid' | 'sphere' | 'point' | 'datum' => {
        const spellings: [string, unknown][] = side === 'a'
          ? [['aVersionId', a.aVersionId], ['aSphere', a.aSphere], ['aPoint', a.aPoint], ['aDatum', a.aDatum]]
          : [['bVersionId', a.bVersionId], ['bSphere', a.bSphere], ['bPoint', a.bPoint], ['bDatum', a.bDatum]];
        const named = spellings.filter(([, v]) => v !== undefined).map(([k]) => k);
        if (named.length !== 1) {
          throw new Error(
            `endpoint ${side} needs exactly ONE of ${spellings.map(([k]) => k).join(' / ')} — ` +
            `got ${named.length === 0 ? 'none' : named.join(' + ')}`,
          );
        }
        const key = named[0]!;
        return key.endsWith('VersionId') ? 'solid'
          : key.endsWith('Sphere') ? 'sphere'
          : key.endsWith('Datum') ? 'datum'
          : 'point';
      };
      const kindA = classify('a');
      const kindB = classify('b');
      const solvedA = kindA === 'solid' || kindA === 'sphere';
      const solvedB = kindB === 'solid' || kindB === 'sphere';
      if (solvedA !== solvedB) {
        throw new Error(
          `cannot pair a ${kindA} endpoint with a ${kindB} endpoint in one call: solid/sphere pairs are ` +
          'solved as a closest-point problem, point/datum pairs are snapped. Name both endpoints the same ' +
          'way, or measure the two steps separately.',
        );
      }

      if (!solvedA && a.versionId === undefined) {
        throw argError('measure_gap', 'versionId', 'is required for a point/datum endpoint', 'the version the endpoint belongs to; a b-side point/datum may instead name another part with `bOn`. Only a solid/sphere pair can be measured without a base part',
          { example: 'measure_gap({ versionId: "v050", aVersionId: "v050", aDatum: "中心", bDatum: "顶尖", bOn: "v058" })' });
      }
      if (solvedA) {
        // ---- solved pair: solid / sphere, no coordinates from the caller ------
        if (a.aSphere && a.bSphere) {
          throw new Error(
          'measure_gap does not screen sphere-vs-sphere: the analytic centre distance is what you want ' +
            '(subtract the two centres). Supported kinds: ' +
            'part-vs-part (mesh distance), sphere-vs-part, sphere-vs-plane. ' +
            'Signature: measure_gap({ a: { versionId, kind: "sphere", centreMm, radiusMm }, b: {…} })',
        );
        }
        const warnIfOpen = (v: string, label: string, watertight: boolean) => {
          if (!watertight) {
            warnings.push(`part ${label} (${v}) is NOT watertight — a closest-point pair on an open surface is not a clearance between solids (microscope3: this exact tool reported a fake 0.05mm margin on a broken mesh)`);
          }
        };
        const worker = await ensurePythonWorker();
        let distanceMm: number;
        let pointA: [number, number, number];
        let pointB: [number, number, number];
        let method: string;
        if (a.aSphere && a.bVersionId) {
          const solved = await worker.request<MeshSphereSolve>('closest_mesh_sphere', {
            mesh: versionStl(a.bVersionId), center: a.aSphere.center, radius: a.aSphere.radius,
          });
          distanceMm = solved.distanceMm;
          pointA = solved.spherePoint;
          pointB = solved.meshPoint;
          method = solved.method;
          warnIfOpen(a.bVersionId, 'b', solved.watertight);
        } else if (a.bSphere && a.aVersionId) {
          const solved = await worker.request<MeshSphereSolve>('closest_mesh_sphere', {
            mesh: versionStl(a.aVersionId), center: a.bSphere.center, radius: a.bSphere.radius,
          });
          distanceMm = solved.distanceMm;
          pointA = solved.meshPoint;
          pointB = solved.spherePoint;
          method = solved.method;
          warnIfOpen(a.aVersionId, 'a', solved.watertight);
        } else {
          const solved = await worker.request<MeshMeshSolve>('closest_mesh_mesh', {
            meshA: versionStl(a.aVersionId!), meshB: versionStl(a.bVersionId!),
          });
          distanceMm = solved.distanceMm;
          pointA = solved.pointA;
          pointB = solved.pointB;
          method = solved.method;
          warnIfOpen(a.aVersionId!, 'a', solved.watertightA);
          warnIfOpen(a.bVersionId!, 'b', solved.watertightB);
        }

        // Annotated render: parts + marker spheres + connector.
        //
        // The INPUTS are scratch (a temp dir, deleted at the end); the OUTPUT is a single
        // cache file beside the corpus that is overwritten each call. Before this, every
        // call left `measure/a.stl`, `b.stl` and a new `gap_<timestamp>.scad/.png` behind
        // forever, and the pair files were shared names two concurrent calls could fight
        // over (2026-10-23 audit, FIX-E4).
        const measureDir = join(store.root, 'measure');
        await mkdir(measureDir, { recursive: true });
        const scratchDir = await mkdtemp(join(tmpdir(), 'cad-measure-'));
        let scratchCleaned = false;
        const cleanScratch = async () => {
          if (scratchCleaned) return;
          scratchCleaned = true;
          await rm(scratchDir, { recursive: true, force: true }).catch(() => {});
        };
        const partScad = async (versionId: string | undefined, color: string, name: string): Promise<string> => {
          if (!versionId) return '';
          const bytes = await readFile(join(store.root, 'versions', versionId, 'model.stl'));
          const path = join(scratchDir, `${name}.stl`);
          await writeFile(path, bytes);
          return `color("${color}", 0.7) import("${path}");\n`;
        };
        let scad = '';
        scad += await partScad(a.aVersionId, '#4a7dbd', 'a');
        scad += await partScad(a.bVersionId, '#c0392b', 'b');
        if (a.aSphere) scad += `color("#4a7dbd", 0.5) translate([${a.aSphere.center.join(',')}]) sphere(r=${a.aSphere.radius}, $fn=64);\n`;
        if (a.bSphere) scad += `color("#c0392b", 0.5) translate([${a.bSphere.center.join(',')}]) sphere(r=${a.bSphere.radius}, $fn=64);\n`;
        const f = (v: [number, number, number]) => v.map((x) => x.toFixed(4)).join(',');
        scad += `color("red") translate([${f(pointA)}]) sphere(r=2.2, $fn=32);\n`;
        scad += `color("royalblue") translate([${f(pointB)}]) sphere(r=2.2, $fn=32);\n`;
        scad += `color("black") hull() { translate([${f(pointA)}]) sphere(r=0.5, $fn=16); translate([${f(pointB)}]) sphere(r=0.5, $fn=16); }\n`;

        const scadPath = join(scratchDir, 'gap.scad');
        // One overwritten cache, not an ever-growing pile: the annotated render is a
        // convenience for the current answer, and the reply carries the numbers anyway.
        const pngPath = join(measureDir, 'last-gap.png');
        await writeFile(scadPath, scad, 'utf8');
        const ok = await renderScadPng(scadPath, pngPath, { rotate: [65, 0, 25] });
        const frame = ok ? pngPath : '';
        await cleanScratch();
        try {
          await ctx.attachments.saveImages([{ data: await readFile(pngPath), mediaType: 'image/png', name: 'gap-closest-points' }]);
        } catch { /* headless: frame on disk is enough */ }
        const [dxMm, dyMm, dzMm] = axis(pointA, pointB);
        return { distanceMm, dxMm, dyMm, dzMm, pointA, pointB, method, frame, warnings };
      }

      // ---- snapped pair: point / datum --------------------------------------
      const bPart = a.bOn ?? a.versionId;
      if (!existsSync(versionStl(bPart))) throw new Error(await versionNotFound(store, bPart, ' (bOn)'));
      const resolve = async (part: string, datumName?: string, point?: number[]): Promise<[number, number, number]> => {
        if (!datumName) return point as [number, number, number];
        const datums = await readVersionDatumPoints(store, part);
        const hit = datums[datumName];
        if (!hit) {
          const known = Object.keys(datums).join(', ') || 'none';
          throw new Error(`datum "${datumName}" not found on ${part} (declared: ${known})`);
        }
        return hit;
      };
      const aPt = await resolve(a.versionId!, a.aDatum, a.aPoint);
      const bPt = await resolve(bPart, a.bDatum, a.bPoint);
      // The solve is Python's (batch 1); the parts travel as paths. Datum-resolved
      // points are exact declarations — never snap them.
      const snapRaw = a.snap ?? true;
      const out = await (await ensurePythonWorker()).request<MeasureDistanceSolve>('measure_distance', {
        meshA: versionStl(a.versionId!),
        meshB: bPart === a.versionId ? null : versionStl(bPart),
        a: aPt,
        b: bPt,
        snapA: snapRaw && kindA === 'point',
        snapB: snapRaw && kindB === 'point',
      });
      // A snapped distance on an open surface is a number about a mesh that does
      // not describe a solid (microscope3: measure_closest reported 0.05mm
      // "clearance" on exactly such a mesh). Never refuse — datums still resolve
      // exactly — but roar. The flag is the STRICT manifold verdict, not trimesh's.
      for (const [label, watertight, v] of [['a', out.watertightA, a.versionId!], ['b', out.watertightB, bPart]] as const) {
        if (!watertight) {
          warnings.push(`part ${label} (${v}) is NOT watertight — surface snapping on an open mesh is unreliable, fix the mesh before trusting this number`);
        }
      }
      return {
        distanceMm: out.distanceMm,
        dxMm: out.dxMm,
        dyMm: out.dyMm,
        dzMm: out.dzMm,
        pointA: out.aSnapped,
        pointB: out.bSnapped,
        ...(kindA === 'point' ? { aSnapDistanceMm: out.aSnapDistanceMm, aOutside: out.aOutside } : {}),
        ...(kindB === 'point' ? { bSnapDistanceMm: out.bSnapDistanceMm, bOutside: out.bOutside } : {}),
        warnings,
      };
    },
  });

  // --- measure_thickness: every material span along one ray (the aiming-tolerant one) ---
  //
  // Why this exists beside measure_distance: measure_distance needs a point ON the
  // surface you mean, and a caller that did not author the geometry (an imported
  // STL, an existing corpus) has no way to name one — that is the whole reason the
  // bench once measured ZERO measure_distance calls. A LINE only has to cross the
  // wall it asks about, and every crossing comes back, so "how deep do I aim" stops
  // being a question. The solve is Python's (`measure_thickness` op); what lives
  // here is the schema, datum/axis resolution and the report.
  const DEF_MEASURE_THICKNESS = defineTool({
    name: 'measure_thickness',
    description:
      'Every material span along one ray, in a single call: wall thicknesses, internal cavities and ' +
      'cross-part clearances. Give a start point (APPROXIMATE IS FINE — the ray only has to cross the ' +
      'wall, not hit a surface) and an axis. Returns, for each span, the enter/exit distance from the ' +
      'start, the thickness, the point and surface normal at each end, plus the gap between consecutive ' +
      'spans. Opposite entry/exit normals mean a wall; same-facing normals mean a slot, not a wall. ' +
      'Pass bVersionId to read a clearance between two parts along the same line (tagged "a→b"). ' +
      'Prefer this over measure_distance whenever you cannot name an exact surface point. mm, z-up.',
    parameters: {
      versionId: { type: 'string', required: true, description: 'Saved version to probe, e.g. "v003".' },
      from: { type: 'array', description: 'Start point [x,y,z] mm — approximate is fine. Give this OR fromDatum.', items: { type: 'number' } },
      fromDatum: { type: 'string', description: 'Datum anchor name, resolved EXACTLY (no guessing). Prefer over `from` when the part declares one.' },
      direction: { type: 'string', description: 'Ray direction along a principal axis: +x | -x | +y | -y | +z | -z. Give this OR directionVector. Pick the axis that crosses the feature you care about.' },
      directionVector: { type: 'array', description: 'Ray direction [x,y,z] for a non-axis-aligned probe; normalised internally.', items: { type: 'number' } },
      bVersionId: { type: 'string', description: 'Second part included in the same ray, so a gap between the two comes back tagged "a→b".' },
      maxSpanMm: { type: 'number', description: 'Stop reporting past this distance from `from`, mm. A span cut by the limit comes back with clipped:true.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          direction: { type: 'array', required: true, items: { type: 'number' } },
          from: { type: 'array', required: true, items: { type: 'number' } },
          fromInsideSolid: { type: 'boolean', required: true, description: 'The start point was inside material (then the first span begins at 0 and has no entryNormal).' },
          spans: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                part: { type: 'string', required: true, description: '"a" = versionId, "b" = bVersionId.' },
                enterMm: { type: 'number', required: true },
                exitMm: { type: 'number', required: true },
                thicknessMm: { type: 'number', required: true },
                atMm: { type: 'number', required: true },
                entryPoint: { type: 'array', required: true, items: { type: 'number' } },
                exitPoint: { type: 'array', required: true, items: { type: 'number' } },
                entryNormal: { type: 'array', items: { type: 'number' } },
                exitNormal: { type: 'array', required: true, items: { type: 'number' } },
                clipped: { type: 'boolean' },
              },
            },
          },
          gaps: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                afterMm: { type: 'number', required: true },
                beforeMm: { type: 'number', required: true },
                gapMm: { type: 'number', required: true },
                between: { type: 'string', required: true, description: '"same-part" (a cavity) or "a→b" (a clearance).' },
              },
            },
          },
          thinnestSpanMm: { type: 'number', required: true },
          clipped: { type: 'boolean', required: true },
          nudgedMm: { type: 'number', required: true, description: 'How far the accepted probe line sits from the requested one, mm (0 = the requested line was used). Offsets are perpendicular, so they do not move a crossing by more than d²/2R.' },
          probeAgreement: { type: 'number', required: true, description: 'Share of the 17 probe lines that agreed with the reported answer. Below 1 the ray runs near-tangent to a surface: read the warnings.' },
          watertightA: { type: 'boolean', required: true },
          watertightB: { type: 'boolean' },
          warnings: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 60_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        versionId: string; from?: number[]; fromDatum?: string;
        direction?: string; directionVector?: number[];
        bVersionId?: string; maxSpanMm?: number;
      };
      const { store } = await allStores(exec);
      const versionStl = (v: string) => join(store.root, 'versions', v, 'model.stl');
      if (!existsSync(versionStl(a.versionId))) throw new Error(await versionNotFound(store, a.versionId));
      if (a.bVersionId && !existsSync(versionStl(a.bVersionId))) throw new Error(await versionNotFound(store, a.bVersionId));

      let from: [number, number, number];
      if (a.fromDatum) {
        const datums = await readVersionDatumPoints(store, a.versionId);
        const hit = datums[a.fromDatum];
        if (!hit) {
          const known = Object.keys(datums).join(', ') || 'none';
          throw new Error(`datum "${a.fromDatum}" not found on ${a.versionId} (declared: ${known})`);
        }
        from = hit;
      } else if (a.from) {
        if (a.from.length !== 3) throw new Error('`from` needs three numbers [x,y,z] mm');
        from = a.from as [number, number, number];
      } else {
        throw new Error('measure_thickness needs `from` [x,y,z] or `fromDatum`');
      }

      // The axis argument travels as given: a principal-axis name or a vector. The
      // WORKER owns what an axis means (`_axis_vector`), because the same argument
      // reaches three ops and a second parser here had already drifted from it.
      const direction = a.directionVector ?? a.direction;
      if (direction === undefined) {
        throw new Error('measure_thickness needs `direction` ("+x" … "-z") or `directionVector`');
      }

      const out = await (await ensurePythonWorker()).request<MeasureThicknessSolve>('measure_thickness', {
        meshes: [versionStl(a.versionId), a.bVersionId ? versionStl(a.bVersionId) : null],
        from,
        direction,
        maxSpanMm: a.maxSpanMm,
      });
      return {
        direction: out.direction,
        from: out.from,
        fromInsideSolid: out.fromInsideSolid,
        spans: out.spans,
        gaps: out.gaps,
        thinnestSpanMm: out.thinnestSpanMm,
        clipped: out.clipped,
        nudgedMm: out.nudgedMm,
        probeAgreement: out.probeAgreement,
        watertightA: out.watertightA,
        // Omitted (not false) when no second part was given: false would claim a
        // verdict about a solid that was never opened.
        ...(out.watertightB === null ? {} : { watertightB: out.watertightB }),
        warnings: out.warnings,
      };
    },
  });

  // --- list_versions: the project index, not a report ---
  //
  // WHY: the model needs a cheap way to answer "which parts exist, and which
  // version is current?" before it picks a part or a version. Today that answer
  // lives in `manifest.json` (40K / ~10k token on a 76-version project) and in
  // `parts/manifest.json`; asking the model to read either is how the
  // conversation becomes the project's memory.
  //
  // WHAT IT IS NOT: a digest. No verdict, no gate state, no run list, no
  // per-version rows, nothing written to disk. It is computed from disk on every
  // call, so it cannot go stale and cannot become a second source of truth.
  // Counts come from the version rows' `partId` (the self-healing index), never
  // from `parts[].versionIds` (the non-healing one).
  registerTool(defineTool({
    name: 'list_versions',
    description:
      'Read-only project index: one row per part with its latest version, version count and the latest status. ' +
      'It includes parts that have no versions yet, and it is a projection, not a digest: no verdict, no gate state, ' +
      'no per-version rows, nothing written to disk. Use it to orient before choosing a part or a version; then ' +
      'cad_inspect({action:"measure"|"features"}) for geometry truth. mm, z-up.',
    parameters: {},
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          scope: { type: 'string', required: true, description: 'Always "project".' },
          parts: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                partId: { type: 'string', required: true },
                name: { type: 'string', required: true },
                latest: { type: 'string', description: 'Newest version id; absent when the part has no versions.' },
                versions: { type: 'integer', required: true, description: 'Version rows citing this part.' },
                status: { type: 'string', description: 'draft | approved | rejected; absent when there is no version.' },
                retired: { type: 'boolean', description: 'True when the part is retired (kept as evidence, not part of the current design).' },
              },
            },
          },
          totals: {
            type: 'object', required: true, additionalProperties: false,
            properties: {
              parts: { type: 'integer', required: true },
              versions: { type: 'integer', required: true },
              unclassifiedVersions: { type: 'integer', required: true, description: 'Rows with no partId, or with a partId absent from the parts manifest.' },
            },
          },
        },
      },
      render: (_args: unknown, value: unknown) => [{
        type: 'text',
        text: renderVersionsIndex(value as ReturnType<typeof buildVersionsIndex>),
      }],
    },
    timeoutMs: 15_000,
    async execute(_args: unknown, exec: unknown) {
      // Read-only by construction: `projectStoresFor` calls `ensureProjectDir`,
      // which can create `cad-data/` on a first call. This op must not write, so
      // it resolves the already-selected root and opens the stores without the
      // ensure step.
      const { cwd } = await resolveProjectCwd(exec, { requireSelection: true });
      const project = projectStores(cwd);
      const [parts, manifest] = await Promise.all([
        listParts(project.partStore),
        readManifest(project.store),
      ]);
      return buildVersionsIndex(parts, manifest.versions) as never;
    },
  }), {
    id: 'cad_inspect',
    action: 'versions',
    summary: 'project index: part → latest version, count, status',
    render: (value: unknown) => renderVersionsIndex(value as ReturnType<typeof buildVersionsIndex>),
  });

  // --- list_features: WHERE things are, for geometry you did not draw ---
  //
  // This is the op that makes the rest of the measure family usable on geometry the
  // caller did not author: measure_distance wants a point on a surface, and an
  // imported STL or a corpus part offers no way to name one. Holes come back with
  // centres and diameters, cylinders with their axes, planar faces with normals and
  // areas — so every later measurement can be written against a feature instead of
  // against a guessed coordinate.
  //
  // The limits are stated in the description on purpose: holes are found on PLANAR
  // faces only (a hole drilled into a cylindrical wall needs the curved-surface
  // path), and a flat facet that a tangent fillet joins to a bore lands in the
  // curved region rather than the face list — which is why each curved region
  // reports `largeFacets`.
  registerTool(defineTool({
    name: 'list_features',
    description:
      'The coordinate inventory of a saved version: planar faces (normal, a point on the plane, area, centroid), ' +
      'the HOLES in them (centre, diameter, and whether each is through or how deep), and cylindrical surfaces ' +
      '(axis, diameter, length, and bore-vs-boss). Use this FIRST whenever you must measure or assemble geometry ' +
      'you did not generate — an imported STL, an existing corpus part — because measure_distance needs a point ' +
      'on a surface and this is where those coordinates come from. Each face also reports the smooth region it ' +
      'belongs to, so a 5.9mm² facet that is one of 64 in a 377mm² non-planar region is readable as a bore ' +
      'segment rather than a face. Thresholds (`minFaceAreaMm2`, `smoothDeg`) are choices and are echoed in the ' +
      'result, together with how many faces and curved segments were left out. Holes are detected on planar ' +
      'faces only. mm, z-up.',
    parameters: {
      versionId: { type: 'string', required: true, description: 'Saved version to inspect, e.g. "v003".' },
      minFaceAreaMm2: { type: 'number', description: 'A planar face smaller than this is not listed as a face. Default 4.0. Raise it to cut bore-segment noise on a finely tessellated part; lower it to catch small lands.' },
      smoothDeg: { type: 'number', description: 'Dihedral angle below which two facets are treated as one smooth (curved) surface. Default 10 (a 64-segment bore steps 5.6°).' },
      maxFaces: { type: 'integer', description: 'Cap on listed faces, largest first. Default 40; the result reports facesOmitted.' },
      maxCylinders: { type: 'integer', description: 'Cap on listed cylinders. Default 24.' },
      withHoleDepth: { type: 'boolean', description: 'Probe each hole along its axis to report depth / through-hole. Default true (one ray per hole).' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          versionId: { type: 'string', required: true },
          watertight: { type: 'boolean', required: true },
          triangles: { type: 'integer', required: true },
          thresholds: {
            type: 'object', required: true, additionalProperties: false,
            properties: {
              smoothDeg: { type: 'number', required: true },
              minFaceAreaMm2: { type: 'number', required: true },
              maxFaces: { type: 'number', required: true },
              maxCylinders: { type: 'number', required: true },
            },
          },
          faces: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                id: { type: 'string', required: true },
                normalMm: { type: 'array', required: true, items: { type: 'number' }, description: 'Outward unit normal.' },
                originMm: { type: 'array', required: true, items: { type: 'number' }, description: 'Any point on the plane.' },
                centroidMm: { type: 'array', required: true, items: { type: 'number' } },
                areaMm2: { type: 'number', required: true },
                smoothRegion: {
                  type: 'object', required: true, additionalProperties: false,
                  properties: {
                    facets: { type: 'number', required: true, description: 'Facets in this smooth region; 1 means a genuinely isolated flat face.' },
                    areaMm2: { type: 'number', required: true },
                    planar: { type: 'boolean', required: true, description: 'false means this facet is a segment of a curved surface (a bore quad).' },
                  },
                },
                holes: {
                  type: 'array', required: true,
                  items: {
                    type: 'object', additionalProperties: false,
                    properties: {
                      id: { type: 'string', required: true },
                      centerMm: { type: 'array', required: true, items: { type: 'number' } },
                      axisMm: { type: 'array', required: true, items: { type: 'number' }, description: 'Hole axis = the face normal (the hole goes INTO the material).' },
                      kind: { type: 'string', required: true, description: '"round" | "non-circular" (a slot or a polygon pocket).' },
                      areaMm2: { type: 'number', required: true },
                      vertices: { type: 'number', required: true },
                      circularityResidualMm: { type: 'number', required: true },
                      areaRatioToCircle: { type: 'number', required: true, description: 'Loop area ÷ fitted-circle area. Below 0.95 the loop is a polygon, not a circle — a rectangle\'s four corners are concyclic, so residual alone cannot tell them apart.' },
                      diameterMm: { type: 'number', description: 'Present only when kind is "round".' },
                      through: { type: 'boolean', description: 'Present when withHoleDepth was on.' },
                      depthMm: { type: 'number', description: 'Distance to the first surface behind the hole; absent when the hole is through.' },
                    },
                  },
                },
              },
            },
          },
          facesOmitted: { type: 'number', required: true, description: 'Planar faces above the area threshold left out by maxFaces.' },
          curvedSegmentFacets: { type: 'number', required: true, description: 'Facets belonging to curved surfaces — deliberately not listed as faces.' },
          cylinders: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                id: { type: 'string', required: true },
                kind: { type: 'string', required: true, description: '"bore" (a hole: material outside) | "boss" (a shaft: material inside).' },
                axisMm: { type: 'array', required: true, items: { type: 'number' } },
                centerMm: { type: 'array', required: true, items: { type: 'number' }, description: 'A point on the axis, at the region centroid height.' },
                diameterMm: { type: 'number', required: true },
                lengthMm: { type: 'number', required: true },
                facets: { type: 'number', required: true },
                areaMm2: { type: 'number', required: true },
                largeFacets: { type: 'number', required: true, description: 'Facets here big enough to count as faces; nonzero means a flat facet is hidden inside this region (a tangent fillet).' },
                fitResidualMm: { type: 'number', required: true },
              },
            },
          },
          curvedSurfaces: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                id: { type: 'string', required: true },
                areaMm2: { type: 'number', required: true },
                facets: { type: 'number', required: true },
                largeFacets: { type: 'number', required: true },
                reason: { type: 'string', required: true },
              },
            },
          },
          faceCount: { type: 'number', required: true },
          holeCount: { type: 'number', required: true },
          cylinderCount: { type: 'number', required: true },
          warnings: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 60_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        versionId: string; minFaceAreaMm2?: number; smoothDeg?: number;
        maxFaces?: number; maxCylinders?: number; withHoleDepth?: boolean;
      };
      const { store } = await allStores(exec);
      const path = join(store.root, 'versions', a.versionId, 'model.stl');
      if (!existsSync(path)) throw new Error(await versionNotFound(store, a.versionId));
      const out = await (await ensurePythonWorker()).request<ListFeaturesSolve>('list_features', {
        path,
        minFaceAreaMm2: a.minFaceAreaMm2,
        smoothDeg: a.smoothDeg,
        maxFaces: a.maxFaces,
        maxCylinders: a.maxCylinders,
        withHoleDepth: a.withHoleDepth,
      });
      return { versionId: a.versionId, ...out };
    },
  }), { id: 'cad_inspect', action: 'features' });

  // --- measure_section: the cross-section as data, so nothing has to be aimed at ---
  //
  // A cut plane has no surface on a mesh — it is an interpretation of the geometry —
  // so there is nothing to click on. This returns the interpretation AS NUMBERS:
  // each polygon's outer ring (points in the plane's own 2D frame AND in world
  // coordinates, plus per-segment lengths and angles), each hole in it (centre,
  // diameter, and the exact wall thickness to the outside) and the spacing between
  // holes. Hole spacing, wall thickness and in-plane angles are then read off the
  // reply instead of being aimed at.
  const DEF_MEASURE_SECTION = defineTool({
    name: 'measure_section',
    description:
      'Cut a saved version with a plane and return the SECTION AS DATA: every polygon, its outer ring ' +
      '(points in the plane\'s 2D frame AND in world mm, with per-segment lengths and angles), every hole ' +
      'in it (centre, diameter, kind, and the exact segment-to-segment wall thickness to the outside), and ' +
      'the centre distance and clearance between neighbouring holes. Use it for hole spacing, wall thickness ' +
      'or an in-plane angle WITHOUT naming any 3D point — `axis` plus `fraction` is the whole input. The ' +
      'plane\'s own u/v axes are reported, so a follow-up `measure_distance` can be written against the ' +
      'world coordinates it returns. Holes are found by polygonising the cut, so a slot is reported as ' +
      'non-circular rather than forced through a circle. mm, z-up.',
    parameters: {
      versionId: { type: 'string', required: true, description: 'Saved version to section, e.g. "v003".' },
      axis: { type: 'string', description: 'Plane normal along a principal axis: x | y | z (a leading "-" flips it). Default z, i.e. a horizontal cut.' },
      fraction: { type: 'number', description: 'Where to cut, as 0..1 across the bounding box along the axis. Default 0.5 (mid-height).' },
      atMm: { type: 'number', description: 'Explicit cut position in mm along the axis — wins over `fraction`. The version\'s extent along that axis is reported as planeRangeMm.' },
      simplifyToleranceMm: { type: 'number', description: 'Ring vertices within this distance of the line through their neighbours are dropped. Default 0.01 (a $fn=64 R=10 circle keeps every vertex).' },
      maxPolygons: { type: 'integer', description: 'Cap on reported polygons, largest first. Default 12.' },
      maxHolesPerPolygon: { type: 'integer', description: 'Cap on holes reported per polygon. Default 24.' },
      maxHoleNeighbours: { type: 'integer', description: 'How many nearest holes to relate to each hole. Default 3.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          versionId: { type: 'string', required: true },
          axisMm: { type: 'array', required: true, items: { type: 'number' } },
          atMm: { type: 'number', required: true },
          originMm: { type: 'array', required: true, items: { type: 'number' }, description: 'A point on the cut plane (axisMm × atMm).' },
          uAxisMm: { type: 'array', required: true, items: { type: 'number' }, description: 'In-plane +u direction in world coordinates.' },
          vAxisMm: { type: 'array', required: true, items: { type: 'number' }, description: 'In-plane +v direction; (u, v, axis) is right-handed.' },
          planeRangeMm: { type: 'array', required: true, items: { type: 'number' }, description: 'The version\'s extent along the axis ([low, high]); gives the valid atMm range.' },
          thresholds: {
            type: 'object', required: true, additionalProperties: false,
            properties: {
              simplifyToleranceMm: { type: 'number', required: true },
              maxPolygons: { type: 'number', required: true },
              maxHolesPerPolygon: { type: 'number', required: true },
              maxRingPoints: { type: 'number', required: true },
            },
          },
          empty: { type: 'boolean', required: true, description: 'true when the plane misses the solid; warning says why.' },
          polygons: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                id: { type: 'string', required: true },
                areaMm2: { type: 'number', required: true },
                perimeterMm: { type: 'number', required: true },
                holeCount: { type: 'number', required: true },
                outer: {
                  type: 'object', required: true, additionalProperties: false,
                  properties: {
                    pointsUv: { type: 'array', required: true, items: { type: 'array', items: { type: 'number' } } },
                    pointsWorldMm: { type: 'array', required: true, items: { type: 'array', items: { type: 'number' } } },
                    segmentsMm: { type: 'array', required: true, items: { type: 'number' }, description: 'Segment i runs from point i to point i+1 (wrapping at the end).' },
                    anglesDeg: { type: 'array', required: true, items: { type: 'number' }, description: 'Direction of segment i from +u, in [0,180) — a line has no preferred sign.' },
                    closed: { type: 'boolean', required: true },
                    pointsSubsampled: { type: 'boolean', required: true },
                  },
                },
                holes: {
                  type: 'array', required: true,
                  items: {
                    type: 'object', additionalProperties: false,
                    properties: {
                      id: { type: 'string', required: true },
                      centerUv: { type: 'array', required: true, items: { type: 'number' } },
                      centerWorldMm: { type: 'array', required: true, items: { type: 'number' } },
                      areaMm2: { type: 'number', required: true },
                      kind: { type: 'string', required: true, description: '"round" | "non-circular".' },
                      circularityResidualMm: { type: 'number', required: true },
                      areaRatioToCircle: { type: 'number', required: true },
                      vertices: { type: 'number', required: true },
                      wallToOuterMm: { type: 'number', required: true, description: 'Exact segment-to-segment distance to this polygon\'s outer ring — the thinnest material between the hole and the outside.' },
                      diameterMm: { type: 'number', description: 'Present only when kind is "round": the least-squares fit, which on a tessellated bore reads slightly SMALL.' },
                      enclosingDiameterMm: { type: 'number', description: 'The circumscribed (minimum enclosing circle) diameter. For a tessellated bore this is the nominal diameter; compare it with diameterMm to see the triangulation gap.' },
                      pointsUv: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: 'Present only for non-circular holes, where a diameter cannot describe the shape.' },
                    },
                  },
                },
              },
            },
          },
          polygonsOmitted: { type: 'number', required: true },
          voidRegions: {
            type: 'number', required: true,
            description: 'Enclosed rings that are NOT material — the void a through-hole or slot punches in the section; material polygons + voidRegions = rings the cut found.',
          },
          holeSpacing: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                from: { type: 'string', required: true },
                to: { type: 'string', required: true },
                centerDistanceMm: { type: 'number', required: true },
                clearanceMm: { type: 'number', required: true, description: 'Ring-to-ring gap between the two holes (0 when they break into each other).' },
              },
            },
          },
          areaMm2: { type: 'number', required: true },
          perimeterMm: { type: 'number', required: true },
          bboxUvMm: { type: 'array', required: true, items: { type: 'array', items: { type: 'number' } } },
          holeCount: { type: 'number', required: true },
          warnings: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 60_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        versionId: string; axis?: string; fraction?: number; atMm?: number;
        simplifyToleranceMm?: number; maxPolygons?: number; maxHolesPerPolygon?: number; maxHoleNeighbours?: number;
      };
      const { store } = await allStores(exec);
      const path = join(store.root, 'versions', a.versionId, 'model.stl');
      if (!existsSync(path)) throw new Error(await versionNotFound(store, a.versionId));
      const out = await (await ensurePythonWorker()).request<MeasureSectionSolve>('measure_section', {
        path,
        axis: a.axis ?? 'z',
        atMm: a.atMm,
        fraction: a.fraction,
        simplifyToleranceMm: a.simplifyToleranceMm,
        maxPolygons: a.maxPolygons,
        maxHolesPerPolygon: a.maxHolesPerPolygon,
        maxHoleNeighbours: a.maxHoleNeighbours,
      });
      return { versionId: a.versionId, ...out };
    },
  });


  // --- check_sheet2d: the 2D cut screen for flat sheet/plate parts ---
  //
  // Subject: a SECTION of a flat part. `measure_section` already returns exact
  // holes, wall-to-outside distances and hole-to-hole clearances, so this tool
  // does not parse DXF or re-implement the section. It applies the declared kerf
  // and limits; it never averages or scores.
  registerTool(defineTool({
    name: 'check_sheet2d',
    description:
      '2D CUT SCREEN for a flat sheet/plate part: section it at mid-thickness (axis/fraction) and check ' +
      'round-hole diameter, hole-to-outside wall and hole-to-hole spacing AFTER the kerf. Inputs are declared: ' +
      'kerfMm, minHoleMm, minFeatureMm, minSpacingMm — no silent defaults. It does NOT check non-circular hole ' +
      'width, outer tabs, flat pattern/K-factor, heat-affected zone or taper. With bendLines it also checks ' +
      'hole-to-bend distance, min flange and a bend-relief heuristic; flat pattern/K-factor remain handoffs. ' +
      'A `not-excluded` result is a section-level screen, not a cut certificate.',
    parameters: {
      versionId: { type: 'string', required: true, description: 'Saved flat version to section, e.g. "v012".' },
      axis: { type: 'string', description: 'Plane normal: x | y | z (leading "-" flips it). Default z.' },
      fraction: { type: 'number', description: 'Where to cut across the axis, 0..1. Default 0.5 (mid-thickness for a plate).' },
      atMm: { type: 'number', description: 'Explicit cut position in mm; wins over fraction.' },
      kerfMm: { type: 'number', required: true, description: 'Cut kerf to subtract from every measured hole/feature, mm.' },
      minHoleMm: { type: 'number', required: true, description: 'Smallest acceptable round-hole diameter after kerf, mm.' },
      minFeatureMm: { type: 'number', required: true, description: 'Smallest acceptable hole-to-outside wall after kerf, mm.' },
      minSpacingMm: { type: 'number', required: true, description: 'Smallest acceptable hole-to-hole clearance after kerf, mm.' },
      bendLines: {
        type: 'array',
        description: 'Optional bend lines in the section u/v frame: [{from:[u,v], to:[u,v]}]. Enables bend checks.',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            from: { type: 'array', required: true, items: { type: 'number' }, description: 'Start [u,v] in the section frame.' },
            to: { type: 'array', required: true, items: { type: 'number' }, description: 'End [u,v] in the section frame.' },
          },
        },
      },
      minHoleToBendMm: { type: 'number', description: 'Minimum hole-centre to bend-line distance, mm (needs bendLines).' },
      minFlangeMm: { type: 'number', description: 'Minimum flange from the bend line to a free edge, mm (needs bendLines).' },
      minBendReliefMm: { type: 'number', description: 'Max distance from a bend-line end to a free edge/hole before it counts as "no relief", mm (needs bendLines).' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          versionId: { type: 'string', required: true },
          axisMm: { type: 'array', required: true, items: { type: 'number' } },
          atMm: { type: 'number', required: true },
          uAxisMm: { type: 'array', required: true, items: { type: 'number' }, description: 'In-plane +u direction; bendLines use this frame.' },
          vAxisMm: { type: 'array', required: true, items: { type: 'number' }, description: 'In-plane +v direction; bendLines use this frame.' },
          verdict: { type: 'string', required: true, description: '"excluded" (a witness) or "not-excluded" (no counter-example in this section).' },
          witnesses: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                rule: { type: 'string', required: true },
                measured: { type: 'number', required: true },
                required: { type: 'number', required: true },
                unit: { type: 'string', required: true },
                locationMm: { type: 'array', items: { type: 'number' } },
                note: { type: 'string' },
              },
            },
          },
          findings: { type: 'array', required: true, items: { type: 'string' } },
          unevaluable: { type: 'array', required: true, items: { type: 'string' } },
          metrics: {
            type: 'object', required: true, additionalProperties: false,
            properties: {
              holes: { type: 'number', required: true },
              roundHoles: { type: 'number', required: true },
              nonCircularHoles: { type: 'number', required: true },
              minHoleEffectiveMm: { type: 'number' },
              minFeatureEffectiveMm: { type: 'number' },
              minSpacingEffectiveMm: { type: 'number' },
              kerfMm: { type: 'number', required: true },
              bendLines: { type: 'number', required: true },
              minHoleToBendMm: { type: 'number' },
              minFlangeMm: { type: 'number' },
              minBendReliefMm: { type: 'number' },
            },
          },
          params: {
            type: 'object', required: true, additionalProperties: false,
            properties: {
              kerfMm: { type: 'number', required: true },
              minHoleMm: { type: 'number', required: true },
              minFeatureMm: { type: 'number', required: true },
              minSpacingMm: { type: 'number', required: true },
              bendLines: {
                type: 'array',
                items: {
                  type: 'object', additionalProperties: false,
                  properties: {
                    from: { type: 'array', required: true, items: { type: 'number' } },
                    to: { type: 'array', required: true, items: { type: 'number' } },
                  },
                },
              },
              minHoleToBendMm: { type: 'number' },
              minFlangeMm: { type: 'number' },
              minBendReliefMm: { type: 'number' },
            },
          },
          section: {
            type: 'object', required: true, additionalProperties: false,
            properties: {
              polygons: { type: 'number', required: true },
              holes: { type: 'number', required: true },
              roundHoles: { type: 'number', required: true },
              nonCircularHoles: { type: 'number', required: true },
            },
          },
          runId: { type: 'string' },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const v = value as { verdict: string; witnesses: { rule: string; measured: number; required: number }[]; metrics: { holes: number; roundHoles: number; nonCircularHoles: number } };
        const lines = [`2D 切割筛查 → ${v.verdict}`, `孔 ${v.metrics.holes}（圆孔 ${v.metrics.roundHoles}，非圆 ${v.metrics.nonCircularHoles}）`];
        for (const w of v.witnesses.slice(0, 8)) lines.push(`  ${w.rule}: ${w.measured} < ${w.required}`);
        return [{ type: 'text', text: lines.join('\n') }];
      },
    },
    timeoutMs: 120_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        versionId: string; axis?: string; fraction?: number; atMm?: number;
        kerfMm: number; minHoleMm: number; minFeatureMm: number; minSpacingMm: number;
        bendLines?: { from: [number, number]; to: [number, number] }[];
        minHoleToBendMm?: number; minFlangeMm?: number; minBendReliefMm?: number;
      };
      if (typeof a.kerfMm !== 'number' || !Number.isFinite(a.kerfMm) || a.kerfMm < 0) {
        throw argError('check_sheet2d', 'kerfMm', 'must be a finite number >= 0', 'declare the cut kerf explicitly; there is no silent default', { received: a.kerfMm });
      }
      if (typeof a.minHoleMm !== 'number' || !Number.isFinite(a.minHoleMm) || a.minHoleMm < 0) {
        throw argError('check_sheet2d', 'minHoleMm', 'must be a finite number >= 0', 'declare the smallest acceptable hole diameter after kerf', { received: a.minHoleMm });
      }
      if (typeof a.minFeatureMm !== 'number' || !Number.isFinite(a.minFeatureMm) || a.minFeatureMm < 0) {
        throw argError('check_sheet2d', 'minFeatureMm', 'must be a finite number >= 0', 'declare the smallest acceptable wall after kerf', { received: a.minFeatureMm });
      }
      if (typeof a.minSpacingMm !== 'number' || !Number.isFinite(a.minSpacingMm) || a.minSpacingMm < 0) {
        throw argError('check_sheet2d', 'minSpacingMm', 'must be a finite number >= 0', 'declare the smallest acceptable hole-to-hole clearance after kerf', { received: a.minSpacingMm });
      }
      if (a.bendLines !== undefined) {
        if (!Array.isArray(a.bendLines)) {
          throw argError('check_sheet2d', 'bendLines', 'must be an array of {from:[u,v], to:[u,v]}', 'omit it for cut-only checks, or pass bend lines in the section u/v frame', { received: a.bendLines });
        }
        for (const line of a.bendLines) {
          const ok = line && Array.isArray(line.from) && line.from.length === 2 && Array.isArray(line.to) && line.to.length === 2
            && line.from.every((x) => typeof x === 'number' && Number.isFinite(x))
            && line.to.every((x) => typeof x === 'number' && Number.isFinite(x));
          if (!ok) {
            throw argError('check_sheet2d', 'bendLines', 'contains a malformed line', 'each line needs from:[u,v] and to:[u,v] with finite numbers', { received: line });
          }
        }
      }
      const { store, runStore } = await allStores(exec);
      const path = join(store.root, 'versions', a.versionId, 'model.stl');
      if (!existsSync(path)) throw new Error(await versionNotFound(store, a.versionId));
      const out = await (await ensurePythonWorker()).request<MeasureSectionSolve>('measure_section', {
        path,
        axis: a.axis ?? 'z',
        atMm: a.atMm,
        fraction: a.fraction,
      });
      const analysis = analyzeSheet2d(out as unknown as SheetSection, {
        kerfMm: a.kerfMm, minHoleMm: a.minHoleMm, minFeatureMm: a.minFeatureMm, minSpacingMm: a.minSpacingMm,
        ...(a.bendLines !== undefined ? { bendLines: a.bendLines } : {}),
        ...(a.minHoleToBendMm !== undefined ? { minHoleToBendMm: a.minHoleToBendMm } : {}),
        ...(a.minFlangeMm !== undefined ? { minFlangeMm: a.minFlangeMm } : {}),
        ...(a.minBendReliefMm !== undefined ? { minBendReliefMm: a.minBendReliefMm } : {}),
      });
      const run = await beginRun(runStore, {
        kind: 'sheet2d',
        title: `2D 切割筛查 · ${a.versionId} · ${analysis.verdict}`,
      });
      const report = {
        versionId: a.versionId,
        axisMm: out.axisMm,
        atMm: out.atMm,
        uAxisMm: out.uAxisMm,
        vAxisMm: out.vAxisMm,
        ...analysis,
        params: {
          kerfMm: a.kerfMm, minHoleMm: a.minHoleMm, minFeatureMm: a.minFeatureMm, minSpacingMm: a.minSpacingMm,
          ...(a.bendLines !== undefined ? { bendLines: a.bendLines } : {}),
          ...(a.minHoleToBendMm !== undefined ? { minHoleToBendMm: a.minHoleToBendMm } : {}),
          ...(a.minFlangeMm !== undefined ? { minFlangeMm: a.minFlangeMm } : {}),
          ...(a.minBendReliefMm !== undefined ? { minBendReliefMm: a.minBendReliefMm } : {}),
        },
      };
      await run.json('report.json', report);
      const status: RunStatus = analysis.witnesses.length > 0 ? 'fail' : (analysis.unevaluable.length > 0 ? 'check' : 'pass');
      await run.commit({
        status,
        judgement: analysis.verdict,
        title: `2D 切割筛查 · ${a.versionId} · ${analysis.verdict}`,
        summary: analysis.findings[0] ?? analysis.verdict,
        sourceVersionIds: [a.versionId],
      });
      return {
        ...report,
        section: {
          polygons: out.polygons.length,
          holes: out.holeCount,
          roundHoles: analysis.metrics.roundHoles,
          nonCircularHoles: analysis.metrics.nonCircularHoles,
        },
        runId: run.id,
      };
    },
  }), { id: 'cad_check', action: 'sheet2d' });

  // --- check_turning: bar stock / L/D / rotational symmetry ---
  //
  // Turning is not a printability profile: the process question is "does this fit
  // the bar and can a single spindle produce it?" — so this tool measures the mesh,
  // not a section. Undercut/tool access along the profile are handoffs.
  registerTool(defineTool({
    name: 'check_turning',
    description:
      'TURNING SCREEN: fit the declared bar stock diameter, check length/diameter against a declared L/D limit, and ' +
      'measure rotational-symmetry deviation about the declared spindle axis (axes through the bbox centre). ' +
      'No silent defaults: barDiameterMm, maxLdRatio and symmetryToleranceMm are required. It does NOT measure ' +
      'undercut/tool access along the profile, chatter, surface finish or bar-feeder limits — those are handoffs. ' +
      'A non-symmetric part is a warning (secondary milling/mill-turn), not automatically excluded unless ' +
      'requireSymmetry is true.',
    parameters: {
      versionId: { type: 'string', required: true, description: 'Saved version to screen, e.g. "v012".' },
      spindleAxis: { type: 'string', description: 'Spindle axis: x | y | z. Default z.' },
      barDiameterMm: { type: 'number', required: true, description: 'Declared bar-stock diameter, mm.' },
      maxLdRatio: { type: 'number', required: true, description: 'Declared maximum length / diameter (L/D).' },
      symmetryToleranceMm: { type: 'number', required: true, description: 'Allowed rotational-symmetry deviation, mm.' },
      requireSymmetry: { type: 'boolean', description: 'true = symmetry deviation is a witness (excluded); false = warning only. Default false.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          versionId: { type: 'string', required: true },
          spindleAxis: { type: 'string', required: true },
          verdict: { type: 'string', required: true, description: '"excluded" (a witness) or "not-excluded".' },
          witnesses: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                rule: { type: 'string', required: true },
                measured: { type: 'number', required: true },
                required: { type: 'number', required: true },
                unit: { type: 'string', required: true },
                note: { type: 'string' },
              },
            },
          },
          findings: { type: 'array', required: true, items: { type: 'string' } },
          unevaluable: { type: 'array', required: true, items: { type: 'string' } },
          metrics: {
            type: 'object', required: true, additionalProperties: false,
            properties: {
              maxDiameterMm: { type: 'number', required: true },
              lengthMm: { type: 'number', required: true },
              ldRatio: { type: 'number', required: true },
              symmetryMaxDeviationMm: { type: 'number', required: true },
              sampled: { type: 'number', required: true },
              watertight: { type: 'boolean', required: true },
            },
          },
          params: {
            type: 'object', required: true, additionalProperties: false,
            properties: {
              barDiameterMm: { type: 'number', required: true },
              maxLdRatio: { type: 'number', required: true },
              symmetryToleranceMm: { type: 'number', required: true },
              requireSymmetry: { type: 'boolean', required: true },
            },
          },
          runId: { type: 'string' },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const v = value as { verdict: string; metrics: { maxDiameterMm: number; ldRatio: number; symmetryMaxDeviationMm: number }; witnesses: { rule: string }[] };
        return [{ type: 'text', text: `车削筛查 → ${v.verdict}\n  Ø${v.metrics.maxDiameterMm} · L/D ${v.metrics.ldRatio} · 回转偏差 ${v.metrics.symmetryMaxDeviationMm}mm` }];
      },
    },
    timeoutMs: 120_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        versionId: string; spindleAxis?: string; barDiameterMm: number; maxLdRatio: number;
        symmetryToleranceMm: number; requireSymmetry?: boolean;
      };
      if (typeof a.barDiameterMm !== 'number' || !Number.isFinite(a.barDiameterMm) || a.barDiameterMm <= 0) {
        throw argError('check_turning', 'barDiameterMm', 'must be a finite number > 0', 'declare the bar-stock diameter you can actually load', { received: a.barDiameterMm });
      }
      if (typeof a.maxLdRatio !== 'number' || !Number.isFinite(a.maxLdRatio) || a.maxLdRatio <= 0) {
        throw argError('check_turning', 'maxLdRatio', 'must be a finite number > 0', 'declare the L/D limit for your bar/chuck', { received: a.maxLdRatio });
      }
      if (typeof a.symmetryToleranceMm !== 'number' || !Number.isFinite(a.symmetryToleranceMm) || a.symmetryToleranceMm < 0) {
        throw argError('check_turning', 'symmetryToleranceMm', 'must be a finite number >= 0', 'declare the symmetry deviation you accept, mm', { received: a.symmetryToleranceMm });
      }
      const axisName = a.spindleAxis ?? 'z';
      if (!['x', 'y', 'z'].includes(axisName)) {
        throw argError('check_turning', 'spindleAxis', 'must be x, y or z', 'use a principal axis for the spindle', { received: axisName });
      }
      const { store, runStore } = await allStores(exec);
      const path = join(store.root, 'versions', a.versionId, 'model.stl');
      if (!existsSync(path)) throw new Error(await versionNotFound(store, a.versionId));
      const mesh = parseBinaryStl(new Uint8Array(await readFile(path)));
      const bb = boundingBoxOf(mesh);
      const centre = new Vector3(
        (bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2, (bb.min[2] + bb.max[2]) / 2,
      );
      const axisVec = axisName === 'x' ? new Vector3(1, 0, 0) : axisName === 'y' ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1);
      const axialOf = (v: Vector3) => (axisName === 'x' ? v.x : axisName === 'y' ? v.y : v.z);
      const radialOf = (v: Vector3) => (axisName === 'x' ? Math.hypot(v.y, v.z) : axisName === 'y' ? Math.hypot(v.x, v.z) : Math.hypot(v.x, v.y));
      const verts = mesh.vertProperties;
      const count = verts.length / 3;
      // Spindle = declared principal axis THROUGH THE BBOX CENTRE (turning.ts).
      const maxRadius = maxRadiusAboutCentre(verts, [centre.x, centre.y, centre.z], axisName as 'x' | 'y' | 'z');
      const lengthMm = axialOf(new Vector3(bb.max[0], bb.max[1], bb.max[2])) - axialOf(new Vector3(bb.min[0], bb.min[1], bb.min[2]));
      const bvh = buildMeshBvh({ vertProperties: mesh.vertProperties, triVerts: mesh.triVerts.slice() });
      const step = Math.max(1, Math.floor(count / 800));
      let sampled = 0;
      let symmetryMaxDeviationMm = 0;
      for (let i = 0; i < count; i += step) {
        const p = new Vector3(verts[i * 3]!, verts[i * 3 + 1]!, verts[i * 3 + 2]!);
        if (radialOf(p.clone().sub(centre)) < 1e-6) continue;
        for (const deg of [90, 180, 270]) {
          const r = p.clone().sub(centre).applyAxisAngle(axisVec, (deg * Math.PI) / 180).add(centre);
          const hit = bvh.closestPointToPoint(r);
          if (hit) symmetryMaxDeviationMm = Math.max(symmetryMaxDeviationMm, hit.distance);
        }
        sampled++;
      }
      const metrics = {
        maxDiameterMm: 2 * maxRadius,
        lengthMm,
        ldRatio: maxRadius > 0 ? lengthMm / (2 * maxRadius) : 0,
        symmetryMaxDeviationMm,
        sampled,
        watertight: isWatertight(mesh).watertight,
      };
      const analysis = analyzeTurning(metrics, {
        barDiameterMm: a.barDiameterMm,
        maxLdRatio: a.maxLdRatio,
        symmetryToleranceMm: a.symmetryToleranceMm,
        requireSymmetry: a.requireSymmetry === true,
      });
      const axisDeclared = a.spindleAxis !== undefined;
      const findings = axisDeclared
        ? analysis.findings
        : ['spindleAxis 未声明，默认 z；若零件主轴是 x/y，请显式传 spindleAxis 后重跑。', ...analysis.findings];
      const title = `车削筛查 · ${a.versionId} · ${axisName} · ${analysis.verdict}`;
      const run = await beginRun(runStore, { kind: 'turning', title });
      const report = {
        versionId: a.versionId,
        spindleAxis: axisName,
        ...analysis,
        findings,
        params: {
          barDiameterMm: a.barDiameterMm, maxLdRatio: a.maxLdRatio,
          symmetryToleranceMm: a.symmetryToleranceMm, requireSymmetry: a.requireSymmetry === true,
        },
      };
      await run.json('report.json', report);
      const warn = metrics.symmetryMaxDeviationMm > a.symmetryToleranceMm && a.requireSymmetry !== true;
      const status: RunStatus = analysis.witnesses.length > 0 ? 'fail' : warn ? 'check' : 'pass';
      await run.commit({
        status,
        judgement: analysis.verdict,
        title,
        summary: `轴 ${axisName} · ${findings[0] ?? analysis.verdict}`,
        sourceVersionIds: [a.versionId],
        // The same saved version is the same turning question; a rerun (e.g.
        // correcting the spindle axis) replaces the older answer rather than
        // leaving a fail and a pass for v019 both looking current.
        subject: `turning:${a.versionId}`,
      });
      return { ...report, runId: run.id };
    },
  }), { id: 'cad_check', action: 'turning' });

  // --- check_cnc_access: six-direction visibility + setup count ---
  //
  // The CNC profile (`check_printability`) covers circular bores and wall. This
  // tool covers the other half: which sampled faces are reachable from the six
  // principal directions, and how many principal setups a 3-axis machine needs.
  registerTool(defineTool({
    name: 'check_cnc_access',
    description:
      'CNC 3-AXIS ACCESS SCREEN: sample the mesh and test visibility from ±X/±Y/±Z; report the area reachable from ' +
      'no principal direction and the minimum number of principal setups (greedy cover), against a declared ' +
      'maxSetups. Inaccessible area is a warning unless requireAllAccessible is true. It does NOT model oblique ' +
      'setups, tool length/diameter, collision, fixture rigidity or chatter — those are handoffs. Use together ' +
      'with the cnc-3axis printability profile (wall + circular bores).',
    parameters: {
      versionId: { type: 'string', required: true, description: 'Saved version to screen, e.g. "v012".' },
      maxSetups: { type: 'integer', description: 'Declared maximum number of principal setups. Default 6 (the six principal directions); declare fewer only if that is a real machine/fixture limit — exceeding it then excludes, which is a declared capability, not a geometric impossibility.' },
      requireAllAccessible: { type: 'boolean', description: 'true = any inaccessible area is a witness; false = warning. Default false.' },
      sampleLimit: { type: 'integer', description: 'Max sampled triangles; default 300, capped at 600 (each sample is 6 ray casts).' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          versionId: { type: 'string', required: true },
          verdict: { type: 'string', required: true },
          witnesses: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                rule: { type: 'string', required: true },
                measured: { type: 'number', required: true },
                required: { type: 'number', required: true },
                unit: { type: 'string', required: true },
                note: { type: 'string' },
              },
            },
          },
          findings: { type: 'array', required: true, items: { type: 'string' } },
          unevaluable: { type: 'array', required: true, items: { type: 'string' } },
          metrics: {
            type: 'object', required: true, additionalProperties: false,
            properties: {
              sampled: { type: 'number', required: true },
              areaMm2: { type: 'number', required: true },
              accessiblePct: { type: 'number', required: true },
              topAccessiblePct: { type: 'number', required: true },
              inaccessiblePct: { type: 'number', required: true },
              setupsNeeded: { type: 'number', required: true },
              setupDirs: { type: 'array', required: true, items: { type: 'string' } },
              directionAreaMm2: {
                type: 'array', required: true,
                items: {
                  type: 'object', additionalProperties: false,
                  properties: {
                    direction: { type: 'string', required: true },
                    areaMm2: { type: 'number', required: true },
                  },
                },
              },
            },
          },
          params: {
            type: 'object', required: true, additionalProperties: false,
            properties: {
              maxSetups: { type: 'number', required: true },
              requireAllAccessible: { type: 'boolean', required: true },
            },
          },
          sealedCavities: {
            type: 'array', required: true,
            description: 'Enclosed voids: no passage to the outside. They cannot be cleaned or fitted from outside.',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                volumeMm3: { type: 'number', required: true },
                centerMm: { type: 'array', required: true, items: { type: 'number' } },
              },
            },
          },
          runId: { type: 'string' },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const v = value as { verdict: string; metrics: { setupsNeeded: number; inaccessiblePct: number; accessiblePct: number }; sealedCavities?: unknown[] };
        return [{ type: 'text', text: `CNC 可达性 → ${v.verdict}\n  装夹 ${v.metrics.setupsNeeded} · 可达 ${v.metrics.accessiblePct}% · 不可达 ${v.metrics.inaccessiblePct}%` +
          ((v.sealedCavities?.length ?? 0) ? ` · 封闭腔 ${v.sealedCavities!.length}` : '') }];
      },
    },
    timeoutMs: 180_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as { versionId: string; maxSetups?: number; requireAllAccessible?: boolean; sampleLimit?: number };
      if (a.maxSetups !== undefined && (typeof a.maxSetups !== 'number' || !Number.isInteger(a.maxSetups) || a.maxSetups <= 0)) {
        throw argError('check_cnc_access', 'maxSetups', 'must be a positive integer', 'declare how many principal setups your 3-axis workflow allows', { received: a.maxSetups });
      }
      const sampleLimit = a.sampleLimit ?? 300;
      if (!Number.isInteger(sampleLimit) || sampleLimit < 100 || sampleLimit > 600) {
        throw argError('check_cnc_access', 'sampleLimit', 'must be an integer between 100 and 600', 'use 100..600; default 300', { received: sampleLimit });
      }
      const { store, runStore } = await allStores(exec);
      const path = join(store.root, 'versions', a.versionId, 'model.stl');
      if (!existsSync(path)) throw new Error(await versionNotFound(store, a.versionId));
      const mesh = parseBinaryStl(new Uint8Array(await readFile(path)));
      const bb = boundingBoxOf(mesh);
      const diag = Math.hypot(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]) || 1;
      const far = diag * 2 + 10;
      const bvh = buildMeshBvh({ vertProperties: mesh.vertProperties, triVerts: mesh.triVerts.slice() });
      const dirs = [
        { name: '+x', v: new Vector3(1, 0, 0) }, { name: '-x', v: new Vector3(-1, 0, 0) },
        { name: '+y', v: new Vector3(0, 1, 0) }, { name: '-y', v: new Vector3(0, -1, 0) },
        { name: '+z', v: new Vector3(0, 0, 1) }, { name: '-z', v: new Vector3(0, 0, -1) },
      ];
      const triCount = mesh.triVerts.length / 3;
      const step = Math.max(1, Math.floor(triCount / sampleLimit));
      let sampled = 0;
      let areaMm2 = 0;
      let topArea = 0;
      let inaccessibleArea = 0;
      const directionAreaMm2: Record<string, number> = {};
      for (const d of dirs) directionAreaMm2[d.name] = 0;
      const masks: { mask: number; area: number }[] = [];
      for (let t = 0; t < triCount; t += step) {
        const ia = mesh.triVerts[t * 3]!, ib = mesh.triVerts[t * 3 + 1]!, ic = mesh.triVerts[t * 3 + 2]!;
        const va = new Vector3(mesh.vertProperties[ia * 3]!, mesh.vertProperties[ia * 3 + 1]!, mesh.vertProperties[ia * 3 + 2]!);
        const vb = new Vector3(mesh.vertProperties[ib * 3]!, mesh.vertProperties[ib * 3 + 1]!, mesh.vertProperties[ib * 3 + 2]!);
        const vc = new Vector3(mesh.vertProperties[ic * 3]!, mesh.vertProperties[ic * 3 + 1]!, mesh.vertProperties[ic * 3 + 2]!);
        const normal = vb.clone().sub(va).cross(vc.clone().sub(va));
        const area = normal.length() / 2;
        if (!(area > 0)) continue;
        normal.normalize();
        const centroid = va.clone().add(vb).add(vc).multiplyScalar(1 / 3);
        let mask = 0;
        let top = false;
        for (let di = 0; di < dirs.length; di++) {
          const d = dirs[di]!;
          if (normal.dot(d.v) <= 1e-3) continue;
          const ray = new Ray(centroid.clone().addScaledVector(d.v, far), d.v.clone().negate());
          let occluded = true;
          try {
            // Nearest hit only: no hit list to sort. On a real part the sorted
            // raycast cost ~33ms/ray; raycastFirst removes that.
            const hit = bvh.raycastFirst(ray, DoubleSide) as { distance: number } | null;
            occluded = !hit || hit.distance < far - 1;
          } catch { occluded = true; }
          if (!occluded) {
            mask |= 1 << di;
            directionAreaMm2[d.name] = (directionAreaMm2[d.name] ?? 0) + area;
            if (d.name === '+z') top = true;
          }
        }
        sampled++;
        areaMm2 += area;
        if (top) topArea += area;
        if (mask === 0) inaccessibleArea += area;
        masks.push({ mask, area });
      }
      // Greedy set cover over accessible samples only.
      let uncovered = masks.filter((m) => m.mask !== 0);
      const setupDirs: string[] = [];
      while (uncovered.length > 0) {
        let bestDir = -1;
        let bestArea = -1;
        for (let di = 0; di < dirs.length; di++) {
          const area = uncovered.filter((m) => (m.mask & (1 << di)) !== 0).reduce((s, m) => s + m.area, 0);
          if (area > bestArea) { bestArea = area; bestDir = di; }
        }
        if (bestDir < 0 || bestArea <= 0) break;
        setupDirs.push(dirs[bestDir]!.name);
        uncovered = uncovered.filter((m) => (m.mask & (1 << bestDir)) === 0);
      }
      const pct = (x: number) => (areaMm2 > 0 ? (x / areaMm2) * 100 : 0);
      const metrics = {
        sampled,
        areaMm2,
        accessiblePct: areaMm2 > 0 ? pct(areaMm2 - inaccessibleArea) : 0,
        topAccessiblePct: pct(topArea),
        inaccessiblePct: pct(inaccessibleArea),
        setupsNeeded: setupDirs.length,
        setupDirs,
        directionAreaMm2: dirs.map((d) => ({ direction: d.name, areaMm2: directionAreaMm2[d.name] ?? 0 })),
      };
      const analysis = analyzeCncAccess(metrics, {
        maxSetups: a.maxSetups ?? 6,
        requireAllAccessible: a.requireAllAccessible === true,
      });
      // A sealed cavity is a FACT this mesh can prove, and it is both a cleaning
      // problem and an assembly dead-end: the B-knuckle's spring pocket passed the
      // contract, then the Ø12 plunger disc could not pass the Ø6 stem hole and the
      // top was closed. The CNC screen was the only place it surfaced (28.3%).
      let sealedCavities: { volumeMm3: number; centerMm: number[] }[] = [];
      try {
        const cKey = versionCacheKey(store.root, a.versionId);
        let conn = connectivityCache.get(cKey);
        if (!conn) {
          conn = await (await ensurePythonWorker()).request<ConnectivitySolve>('connectivity', { path });
          connectivityCache.set(cKey, conn);
        }
        sealedCavities = (conn.voids ?? []).map((v) => ({ volumeMm3: +v.volumeMm3.toFixed(2), centerMm: v.center }));
      } catch { /* a non-watertight mesh has no trustworthy void list; the report already says so */ }
      const cavityFindings = [
        ...(sealedCavities.length
          ? [`封闭腔 ${sealedCavities.length} 处（最大 ${Math.max(...sealedCavities.map((v) => v.volumeMm3)).toFixed(0)}mm³）：从外部没有通道，` +
             '里面的零件无法装入/取出，切屑和清洗液也出不来 — 开工艺孔/顶盖，或把腔体改成通腔']
          : []),
        ...(metrics.inaccessiblePct >= 20
          ? [`${metrics.inaccessiblePct.toFixed(1)}% 面积从六个主方向都不可达：除了刀具问题，这也是**装配风险** —— ` +
             '内腔深处的零件可能无法装入/取出；确认开口大于零件截面，或把腔体分成可装的两半']
          : []),
      ];
      const run = await beginRun(runStore, {
        kind: 'machinability',
        title: `CNC 可达性 · ${a.versionId} · ${analysis.verdict}`,
      });
      const report = {
        versionId: a.versionId,
        ...analysis,
        findings: [...analysis.findings, ...cavityFindings],
        sealedCavities,
        params: { maxSetups: a.maxSetups ?? 6, requireAllAccessible: a.requireAllAccessible === true },
      };
      await run.json('report.json', report);
      const warn = metrics.inaccessiblePct > 0 && a.requireAllAccessible !== true;
      const status: RunStatus = analysis.witnesses.length > 0 ? 'fail' : warn ? 'check' : 'pass';
      await run.commit({
        status,
        judgement: analysis.verdict,
        title: `CNC 可达性 · ${a.versionId} · ${analysis.verdict}`,
        summary: analysis.findings[0] ?? analysis.verdict,
        sourceVersionIds: [a.versionId],
      });
      return { ...report, runId: run.id };
    },
  }), { id: 'cad_check', action: 'cnc' });

  // --- check_edm_access: single-axis electrode line of sight ---
  //
  // Sinker EDM is one-axis. Do not reuse the six-direction CNC screen: it would
  // claim a side setup that a sinker does not have.
  registerTool(defineTool({
    name: 'check_edm_access',
    description:
      'EDM SINKER ELECTRODE ACCESS: sample the mesh and test the line of sight along ONE burn axis (x|y|z, ' +
      'leading "-" flips it). Reports the area whose first surface hit is itself (reachable) vs occluded ' +
      '(inaccessible). Inaccessible area is a warning unless requireAllReachable is true. It does NOT model ' +
      'electrode shape/side-burn/undercut, wear, minimum feature or surface finish — those are handoffs.',
    parameters: {
      versionId: { type: 'string', required: true, description: 'Saved version to screen, e.g. "v012".' },
      burnAxis: { type: 'string', description: 'Burn axis: x | y | z, optional leading "-" (e.g. "-z"). Default z.' },
      requireAllReachable: { type: 'boolean', description: 'true = any occluded area is a witness; false = warning. Default false.' },
      sampleLimit: { type: 'integer', description: 'Max sampled triangles; default 300, capped at 1000.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          versionId: { type: 'string', required: true },
          burnAxis: { type: 'string', required: true },
          verdict: { type: 'string', required: true },
          witnesses: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                rule: { type: 'string', required: true },
                measured: { type: 'number', required: true },
                required: { type: 'number', required: true },
                unit: { type: 'string', required: true },
                note: { type: 'string' },
              },
            },
          },
          findings: { type: 'array', required: true, items: { type: 'string' } },
          unevaluable: { type: 'array', required: true, items: { type: 'string' } },
          metrics: {
            type: 'object', required: true, additionalProperties: false,
            properties: {
              sampled: { type: 'number', required: true },
              areaMm2: { type: 'number', required: true },
              reachablePct: { type: 'number', required: true },
              inaccessiblePct: { type: 'number', required: true },
              burnAxis: { type: 'string', required: true },
            },
          },
          params: {
            type: 'object', required: true, additionalProperties: false,
            properties: {
              burnAxis: { type: 'string', required: true },
              requireAllReachable: { type: 'boolean', required: true },
              sampleLimit: { type: 'number', required: true },
            },
          },
          runId: { type: 'string' },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const v = value as { verdict: string; metrics: { burnAxis: string; reachablePct: number; inaccessiblePct: number } };
        return [{ type: 'text', text: `EDM 单轴可达 ${v.metrics.burnAxis} → ${v.verdict}\n  可达 ${v.metrics.reachablePct}% · 不可达 ${v.metrics.inaccessiblePct}%` }];
      },
    },
    timeoutMs: 120_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as { versionId: string; burnAxis?: string; requireAllReachable?: boolean; sampleLimit?: number };
      const axisName = a.burnAxis ?? 'z';
      if (!/^-?[xyz]$/.test(axisName)) {
        throw argError('check_edm_access', 'burnAxis', 'must be x, y or z, optionally with a leading "-"', 'use a principal burn axis such as z or -z', { received: axisName });
      }
      const sampleLimit = a.sampleLimit ?? 300;
      if (!Number.isInteger(sampleLimit) || sampleLimit < 100 || sampleLimit > 1000) {
        throw argError('check_edm_access', 'sampleLimit', 'must be an integer between 100 and 1000', 'use 100..1000; default 300', { received: sampleLimit });
      }
      const { store, runStore } = await allStores(exec);
      const path = join(store.root, 'versions', a.versionId, 'model.stl');
      if (!existsSync(path)) throw new Error(await versionNotFound(store, a.versionId));
      const mesh = parseBinaryStl(new Uint8Array(await readFile(path)));
      const bb = boundingBoxOf(mesh);
      const diag = Math.hypot(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]) || 1;
      const far = diag * 2 + 10;
      const sign = axisName.startsWith('-') ? -1 : 1;
      const base = axisName.replace(/^-/, '');
      const axis = base === 'x' ? new Vector3(sign, 0, 0) : base === 'y' ? new Vector3(0, sign, 0) : new Vector3(0, 0, sign);
      const bvh = buildMeshBvh({ vertProperties: mesh.vertProperties, triVerts: mesh.triVerts.slice() });
      const triCount = mesh.triVerts.length / 3;
      const step = Math.max(1, Math.floor(triCount / sampleLimit));
      let sampled = 0;
      let areaMm2 = 0;
      let reachableArea = 0;
      for (let t = 0; t < triCount; t += step) {
        const ia = mesh.triVerts[t * 3]!, ib = mesh.triVerts[t * 3 + 1]!, ic = mesh.triVerts[t * 3 + 2]!;
        const va = new Vector3(mesh.vertProperties[ia * 3]!, mesh.vertProperties[ia * 3 + 1]!, mesh.vertProperties[ia * 3 + 2]!);
        const vb = new Vector3(mesh.vertProperties[ib * 3]!, mesh.vertProperties[ib * 3 + 1]!, mesh.vertProperties[ib * 3 + 2]!);
        const vc = new Vector3(mesh.vertProperties[ic * 3]!, mesh.vertProperties[ic * 3 + 1]!, mesh.vertProperties[ic * 3 + 2]!);
        const area = vb.clone().sub(va).cross(vc.clone().sub(va)).length() / 2;
        if (!(area > 0)) continue;
        const centroid = va.clone().add(vb).add(vc).multiplyScalar(1 / 3);
        const ray = new Ray(centroid.clone().addScaledVector(axis, far), axis.clone().negate());
        let reachable = false;
        try {
          const hit = bvh.raycastFirst(ray, DoubleSide) as { distance: number } | null;
          reachable = !!hit && hit.distance >= far - 1;
        } catch { reachable = false; }
        sampled++;
        areaMm2 += area;
        if (reachable) reachableArea += area;
      }
      const inaccessiblePct = areaMm2 > 0 ? ((areaMm2 - reachableArea) / areaMm2) * 100 : 0;
      const metrics = {
        sampled,
        areaMm2,
        reachablePct: areaMm2 > 0 ? (reachableArea / areaMm2) * 100 : 0,
        inaccessiblePct,
        burnAxis: axisName,
      };
      const analysis = analyzeEdmAccess(metrics, { requireAllReachable: a.requireAllReachable === true });
      const run = await beginRun(runStore, { kind: 'edm', title: `EDM 单轴可达 · ${a.versionId} · ${analysis.verdict}` });
      const report = {
        versionId: a.versionId,
        burnAxis: axisName,
        ...analysis,
        params: { burnAxis: axisName, requireAllReachable: a.requireAllReachable === true, sampleLimit },
      };
      await run.json('report.json', report);
      const warn = metrics.inaccessiblePct > 0 && a.requireAllReachable !== true;
      const status: RunStatus = analysis.witnesses.length > 0 ? 'fail' : warn ? 'check' : 'pass';
      await run.commit({
        status,
        judgement: analysis.verdict,
        title: `EDM 单轴可达 · ${a.versionId} · ${analysis.verdict}`,
        summary: analysis.findings[0] ?? analysis.verdict,
        sourceVersionIds: [a.versionId],
      });
      return { ...report, runId: run.id };
    },
  }), { id: 'cad_check', action: 'edm' });

  // --- measure_angle: the angle between two things, with the convention stated ---
  //
  // "Angle" is the measurement most likely to produce a "your number does not match
  // mine" round trip, because 30° and 150° describe the same pair of lines and a
  // face-to-face angle is the supplement of the normal-to-normal one. So the reply
  // carries `angleDeg` (as given), `acuteDeg` (0..90) and `supplementDeg` together,
  // plus which of the three ways each side was named. The arithmetic is the worker's
  // — the same `_axis_line_metrics` that `check_assembly`'s `coaxial` operator uses,
  // so the two can never drift.
  const DEF_MEASURE_ANGLE = defineTool({
    name: 'measure_angle',
    description:
      'The angle between two directions, plus the distance between their lines. Name each side ONE of three ways: ' +
      '`aProbe` [x,y,z] (a point — the direction becomes the normal of the face it lands on, so a rough guess is ' +
      'enough), `aDatum` (an axis / cylinder / plane datum, resolved exactly), or `aPoints` [[x,y,z],[x,y,z]] ' +
      '(the direction is the segment; give [apex, point] for a corner) / `aDir` (a vector you already know). ' +
      'Returns angleDeg (between the vectors AS GIVEN, 0..180), acuteDeg (0..90 — the usual reading of "the angle ' +
      'between two lines") and supplementDeg TOGETHER, with lineDistanceMm (perpendicular offset for parallel ' +
      'lines, closest approach for skew), commonNormalMm and the crossing point when they meet. Angles are ' +
      'degrees. mm, z-up.',
    parameters: {
      versionId: { type: 'string', required: true, description: 'Version whose surface side b snaps a probe to (and the default for side b\'s datum).' },
      aVersionId: { type: 'string', description: 'Version for side a when the two sides live on different parts. Defaults to versionId.' },
      bVersionId: { type: 'string', description: 'Version for side b. Defaults to versionId.' },
      aProbe: { type: 'array', description: 'Side a as a POINT [x,y,z] mm: the direction becomes the normal of the nearest face. Approximate is fine.', items: { type: 'number' } },
      bProbe: { type: 'array', description: 'Side b as a point (nearest face normal).', items: { type: 'number' } },
      aDatum: { type: 'string', description: 'Side a as a datum name declared on aVersionId: axis / cylinder / plane give a direction, resolved EXACTLY.' },
      bDatum: { type: 'string', description: 'Side b as a datum name declared on bVersionId.' },
      aPoints: { type: 'array', description: 'Side a as two points [[x,y,z],[x,y,z]]; the direction is the segment between them.', items: { type: 'array', items: { type: 'number' } } },
      bPoints: { type: 'array', description: 'Side b as two points.', items: { type: 'array', items: { type: 'number' } } },
      aDir: { type: 'array', description: 'Side a as a direction vector [x,y,z] you already know (e.g. a face normal read out of list_features).', items: { type: 'number' } },
      bDir: { type: 'array', description: 'Side b as a direction vector.', items: { type: 'number' } },
      aOrigin: { type: 'array', description: 'A point ON side a\'s line. Needed for a meaningful lineDistanceMm / coplanar / crossing point when you gave aDir instead of a position.', items: { type: 'number' } },
      bOrigin: { type: 'array', description: 'A point on side b\'s line.', items: { type: 'number' } },
      parallelToleranceDeg: { type: 'number', description: 'Within this many degrees of 0 the lines count as parallel (and 90 as perpendicular). Default 0.5.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          versionId: { type: 'string', required: true },
          aDirMm: { type: 'array', required: true, items: { type: 'number' }, description: 'Unit direction of side a, as given (sign preserved).' },
          bDirMm: { type: 'array', required: true, items: { type: 'number' } },
          aOriginMm: { type: 'array', required: true, items: { type: 'number' }, description: 'The point the side-a line was anchored at.' },
          bOriginMm: { type: 'array', required: true, items: { type: 'number' } },
          aSource: { type: 'string', required: true, description: 'How side a was named (probe / datum / points / dir).' },
          bSource: { type: 'string', required: true },
          anchoredAtOrigin: { type: 'boolean', required: true, description: 'A side gave a direction with no point on it, so the origin was assumed: lineDistanceMm and coplanar describe that anchor.' },
          angleDeg: { type: 'number', required: true, description: 'Between the direction vectors AS GIVEN, 0..180. Flipping one input flips this to its supplement.' },
          acuteDeg: { type: 'number', required: true, description: 'min(angleDeg, 180−angleDeg), 0..90 — the usual "angle between two lines".' },
          supplementDeg: { type: 'number', required: true, description: '180 − angleDeg.' },
          parallel: { type: 'boolean', required: true, description: 'acuteDeg within parallelToleranceDeg of 0.' },
          perpendicular: { type: 'boolean', required: true, description: 'acuteDeg within parallelToleranceDeg of 90.' },
          coplanar: { type: 'boolean', required: true, description: 'The lines meet or are parallel.' },
          lineDistanceMm: { type: 'number', required: true, description: 'Parallel: perpendicular offset. Skew: closest approach.' },
          commonNormalMm: { type: 'array', required: true, items: { type: 'number' }, description: 'Direction of the shortest connecting segment (the cross product when the lines meet).' },
          crossingPointMm: { type: 'array', items: { type: 'number' }, description: 'Present only when the lines actually meet.' },
          convention: { type: 'string', required: true, description: 'Restates which number means what, so it travels with the result.' },
          warnings: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 60_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        versionId: string; aVersionId?: string; bVersionId?: string;
        aProbe?: number[]; bProbe?: number[]; aDatum?: string; bDatum?: string;
        aPoints?: number[][]; bPoints?: number[][];
        aDir?: number[]; bDir?: number[]; aOrigin?: number[]; bOrigin?: number[];
        parallelToleranceDeg?: number;
      };
      const { store } = await allStores(exec);
      const versionOf = (side: 'a' | 'b') => (side === 'a' ? (a.aVersionId ?? a.versionId) : (a.bVersionId ?? a.versionId));
      const versionStl = (v: string) => join(store.root, 'versions', v, 'model.stl');

      /** Turn a datum name into a direction + a point on it; a point datum cannot. */
      const datumSide = async (side: 'a' | 'b', name: string) => {
        const version = versionOf(side);
        const datums = await readVersionDatums(store, version);
        const found = [
          ...datums.axes.map((entry) => ({ kind: 'axis', name: entry.name, point: entry.point, dir: entry.dir })),
          ...datums.cylinders.map((entry) => ({ kind: 'cylinder', name: entry.name, point: entry.point, dir: entry.dir })),
          ...datums.planes.map((entry) => ({ kind: 'plane', name: entry.name, point: entry.point, dir: entry.normal })),
          ...datums.points.map((entry) => ({ kind: 'point', name: entry.name, point: entry.point, dir: null })),
        ].find((entry) => entry.name === name);
        if (!found) {
          const known = [...datums.axes, ...datums.cylinders, ...datums.planes, ...datums.points].map((e) => e.name);
          throw new Error(`datum "${name}" not found on ${version} (declared: ${known.join(', ') || 'none'})`);
        }
        if (!found.dir) {
          throw new Error(
            `datum "${name}" on ${version} is a POINT — a point has no direction to measure an angle against. ` +
            'Use aPoints [[x,y,z],[x,y,z]] (the corner and a point along one arm), aDir, or an axis/plane/cylinder datum.',
          );
        }
        return { dir: found.dir, origin: found.point, source: `datum ${found.kind} "${name}" on ${version}` };
      };

      const payload: Record<string, unknown> = {
        meshes: [versionStl(versionOf('a')), versionStl(versionOf('b'))],
        parallelToleranceDeg: a.parallelToleranceDeg,
      };
      for (const side of ['a', 'b'] as const) {
        const datum = side === 'a' ? a.aDatum : a.bDatum;
        const probe = side === 'a' ? a.aProbe : a.bProbe;
        const points = side === 'a' ? a.aPoints : a.bPoints;
        const dir = side === 'a' ? a.aDir : a.bDir;
        const origin = side === 'a' ? a.aOrigin : a.bOrigin;
        const given = [datum, probe, points, dir].filter((value) => value !== undefined).length;
        if (given === 0) {
          throw new Error(
            `side ${side} needs a direction: ${side}Probe [x,y,z], ${side}Datum "<name>", "${side}Points" [[x,y,z],[x,y,z]] or ${side}Dir [x,y,z]`,
          );
        }
        if (given > 1) {
          throw new Error(
            `side ${side} got ${given} ways of naming a direction — give exactly one of ${side}Probe / ${side}Datum / ${side}Points / ${side}Dir`,
          );
        }
        if (datum) {
          const resolved = await datumSide(side, datum);
          payload[`${side}Dir`] = resolved.dir;
          payload[`${side}Origin`] = origin ?? resolved.origin;
          payload[`${side}SourceHint`] = resolved.source;
        } else if (probe) {
          const stl = versionStl(versionOf(side));
          if (!existsSync(stl)) {
            throw new Error(
              `side ${side} probes a face, but version ${versionOf(side)} has no model.stl — ` +
              'pass aVersionId/bVersionId that exists, or name the direction with aDir/aPoints',
            );
          }
          payload[`${side}Probe`] = probe;
        } else if (points) {
          payload[`${side}Points`] = points;
        } else {
          payload[`${side}Dir`] = dir;
          if (origin) payload[`${side}Origin`] = origin;
        }
      }

      const out = await (await ensurePythonWorker()).request<MeasureAngleSolve>('measure_angle', payload);
      // A datum resolved here says so in the report: "datum axis 镜筒轴 on v010" is
      // evidence about WHICH geometry was measured, and the worker cannot know it.
      return {
        versionId: a.versionId,
        ...out,
        aSource: (payload.aSourceHint as string | undefined) ?? out.aSource,
        bSource: (payload.bSourceHint as string | undefined) ?? out.bSource,
      };
    },
  });

  // --- measure: ONE tool, five kinds -----------------------------------------
  // Merged 2026-11-16 (43 -> 39 tools). The five were one capability split by
  // QUERY ("angle" / "gap" / "part" / "section" / "thickness"): same part, same
  // units, same "give me a number or a slice" semantics, and a caller who wanted
  // the angle between two bosses had to know that `measure_angle` existed before
  // they could look for it. The union below is still readable because the kinds
  // do not fight: `kind` says which parameter cluster applies, and each handler
  // keeps its own refusals (a missing side still names the side).
  //
  // NOT merged, on purpose: the five `check_*` process tools. Their parameter
  // sets share only versionId (kerf/bendLines vs barDiameter vs maxSetups vs
  // burnAxis) — merging those would make 80% of the schema irrelevant per call,
  // which is discovery damage, not integration.
  registerTool(defineTool({
    name: 'measure',
    description:
      'Geometry ground truth about a saved version — one entry point, five kinds. Pick kind first:\n' +
      '  kind="part"      → whole-part numbers: bbox (size AND min/max), volume, area, centre of mass, ' +
      'triangles, watertight, genus, and the disconnected BODIES; add axis/axisVector for a projection ' +
      'and the two extremal vertices.\n' +
      '  kind="gap"       → closest distance between two geometries (points / spheres / datum faces), ' +
      'with the witness pair on each side.\n' +
      '  kind="thickness" → wall thickness at a named side, cast outward along a direction (or the ' +
      'inward normal) up to maxSpanMm.\n' +
      '  kind="section"   → the cross-section polygon loop at a fraction of an axis (area, holes, bbox).\n' +
      '  kind="angle"     → angle between two directions + the distance between their lines; each side ' +
      'is a probe point, a datum, two points, or a known vector.\n' +
      'All measurements are mm, z-up, and read the SAVED version: the answer is about that artifact, not ' +
      'about a model you are about to change. For per-feature facts (a cylinder\'s length, a hole\'s depth) ' +
      'use list_features instead.',
    parameters: {
      versionId: { type: 'string', description: 'Saved version, e.g. "v003". Required for part / section / thickness; for gap and angle it is the default for a side whose own *VersionId is omitted.' },
      kind: {
        type: 'string', required: true, enum: ['part', 'gap', 'thickness', 'section', 'angle'],
        description: 'Which measurement. Each kind reads its own parameter cluster below; fields of other kinds are ignored.',
      },
      // ---- shared ----
      aVersionId: { type: 'string', description: 'gap/angle: version for side a when the two sides live on different parts. Defaults to versionId.' },
      bVersionId: { type: 'string', description: 'gap/angle/thickness: version for side b. Defaults to versionId.' },
      // ---- part ----
      axis: { type: 'string', description: 'part: project on x | y | z (a leading "-" flips it). section: the axis to slice perpendicular to. Default z.' },
      axisVector: { type: 'array', description: 'part: projection axis [x,y,z] for a non-principal direction (normalised internally).', items: { type: 'number' } },
      // ---- gap ----
      aSphere: { type: 'array', description: 'gap: side a as a sphere [x,y,z,r] — the radius is honoured, not snapped.', items: { type: 'number' } },
      aPoint: { type: 'array', description: 'gap: side a as a point [x,y,z].', items: { type: 'number' } },
      aDatum: { type: 'string', description: 'gap: side a as a datum name (axis / cylinder / plane) declared on aVersionId.' },
      bSphere: { type: 'array', description: 'gap: side b as a sphere [x,y,z,r].', items: { type: 'number' } },
      bPoint: { type: 'array', description: 'gap: side b as a point.', items: { type: 'number' } },
      bDatum: { type: 'string', description: 'gap: side b as a datum name.' },
      bOn: { type: 'string', description: 'gap: which side the reported distance is measured TO ("a" | "b"); default both witness pairs.' },
      runId: { type: 'string', description: 'gap: measure two parts of a saved run at one trajectory pose (needs aPart/bPart + timeSec or step).' },
      timeSec: { type: 'number', description: 'gap run mode: trajectory time, s.' },
      step: { type: 'number', description: 'gap run mode: simulation step, looked up in the run report.' },
      aPart: { type: 'string', description: 'gap run mode: part A name in the run.' },
      bPart: { type: 'string', description: 'gap run mode: part B name in the run.' },
      snap: { type: 'boolean', description: 'gap: snap a bare point onto the nearest surface of its version before measuring. Default true.' },
      // ---- thickness ----
      from: { type: 'array', description: 'thickness: starting point [x,y,z].', items: { type: 'number' } },
      fromDatum: { type: 'string', description: 'thickness: start from a datum instead of a point.' },
      direction: { type: 'string', description: 'thickness: cast direction x | y | z (a leading "-" flips it).' },
      directionVector: { type: 'array', description: 'thickness: cast direction [x,y,z].', items: { type: 'number' } },
      maxSpanMm: { type: 'number', description: 'thickness: give up after this many mm (default 50).' },
      // ---- section ----
      fraction: { type: 'number', description: 'section: where to slice along the axis, 0..1 (default 0.5).' },
      atMm: { type: 'number', description: 'section: absolute slice coordinate instead of fraction.' },
      simplifyToleranceMm: { type: 'number', description: 'section: polygon simplification tolerance (default 0.02).' },
      maxPolygons: { type: 'integer', description: 'section: cap on returned loops (default 8).' },
      maxHolesPerPolygon: { type: 'integer', description: 'section: cap on holes reported per loop.' },
      maxHoleNeighbours: { type: 'integer', description: 'section: how many neighbouring holes to name.' },
      // ---- angle ----
      aProbe: { type: 'array', description: 'angle: side a as a POINT — the direction becomes the normal of the face it lands on. Approximate is fine.', items: { type: 'number' } },
      bProbe: { type: 'array', description: 'angle: side b as a point (nearest face normal).', items: { type: 'number' } },
      aPoints: { type: 'array', description: 'angle: side a as two points [[x,y,z],[x,y,z]]; the direction is the segment.', items: { type: 'array', items: { type: 'number' } } },
      bPoints: { type: 'array', description: 'angle: side b as two points.', items: { type: 'array', items: { type: 'number' } } },
      aDir: { type: 'array', description: 'angle: side a as a direction vector you already know.', items: { type: 'number' } },
      bDir: { type: 'array', description: 'angle: side b as a direction vector.', items: { type: 'number' } },
      aOrigin: { type: 'array', description: 'angle: a point ON side a\'s line (needed for a meaningful line distance when you passed aDir).', items: { type: 'number' } },
      bOrigin: { type: 'array', description: 'angle: a point on side b\'s line.', items: { type: 'number' } },
      parallelToleranceDeg: { type: 'number', description: 'angle: within this many degrees of 0 the lines count as parallel (90 = perpendicular). Default 0.5.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: true,
        properties: {
          kind: { type: 'string', required: true, description: 'Echoes which measurement produced this payload.' },
          versionId: { type: 'string', description: 'The version the numbers are about.' },
        },
      },
      // The five kinds return different payloads: the union is declared loose and
      // the text rendering carries the whole answer. The tight per-kind schemas
      // still live on the five handlers, which validate their own inputs.
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    execute: async (a: Record<string, unknown>, exec: unknown) => {
      const kind = a.kind as string;
      const impl: Record<string, { execute?: (args: unknown, e: unknown) => unknown }> = {
        part: DEF_MEASURE_PART as never,
        gap: DEF_MEASURE_GAP as never,
        thickness: DEF_MEASURE_THICKNESS as never,
        section: DEF_MEASURE_SECTION as never,
        angle: DEF_MEASURE_ANGLE as never,
      };
      if (['part', 'section', 'thickness'].includes(kind) && typeof a.versionId !== 'string') {
        // These three describe ONE artifact; without it there is nothing to measure.
        // gap/angle may name each side instead (aVersionId + bVersionId).
        throw new Error(`measure: kind "${kind}" needs versionId (the saved version to measure)`);
      }
      const target = impl[kind];
      if (!target || typeof target.execute !== 'function') {
        throw new Error(
          `measure: kind must be one of part | gap | thickness | section | angle (got ${JSON.stringify(a.kind)})`,
        );
      }
      const { kind: _k, ...rest } = a;
      const result = await (target.execute as (args: unknown, e: unknown) => Promise<Record<string, unknown>>)(rest, exec);
      return { kind, ...result };
    },
  }), { id: 'cad_inspect', action: 'measure' });

  // --- check_printability: "符合逻辑"与"打得出来"是两回事 ---------------------
  //
  // microscope 系列两次交付了薄到打不出来的零件（渲染好看、装配全绿、壁却只有
  // 0.x mm），因为几何真值工具回答"是什么"，从不回答"造不造得出"。本工具用
  // 射线回答最便宜的两个制造问题：壁厚（沿内法线打到**对面壁**的距离）和
  // 悬垂（朝下的、比临界角更平的面的面积）。findings 给出位置，改不改由设计判断。
  //
  // 2026-10-11 修掉三个"静默"缺陷，都在这条链上真实发生过：
  //  1. 悬垂面积曾经只在 1/step 采样面上求和，是把面积当 mm² 报出来的**有偏低
  //     估计**（真件 200 vs 2022 mm²，差 10 倍）。现在全量三角面精确求和。
  //  2. 壁厚曾经接受任意命中当"对面壁"，一处 0.012mm² 的共面退化面因此报出
  //     0.17mm 的假壁。现在要求出射面法线与入射面反向（dot < −0.5）。
  //  3. 射线引擎整个不可用时（venv 缺 rtree），每根射线的异常都被吞掉，工具对
  //     任何零件都给"干净"结论。现在 wallMeasured=false 会显式报出来，且
  //     **未测到壁厚时永不返回 ok**。
  /**
   * The profile-aware manufacturing screen, as ONE job (DESIGN §25.7).
   *
   * WHY a job and not just a tool body: `preflight` must run the SAME screening as
   * `check_printability` — same profiles, same witnesses, same run record. The first cut
   * called the low-level engine directly, which does not even accept a profile: a caller
   * who declared `profileIds` got a verdict about the uncalibrated fallback, and the
   * printability run it created was missing, so the green could not back a claim
   * (2026-10-23 audit, FIX-B8). Extracting the body is what makes "same job" true.
   */
  async function screenVersionJob(
    a: {
      versionId: string; wallMinMm?: number; overhangDeg?: number; samples?: number;
      edgeOnlyThinPct?: number;
      profileIds?: string[]; profilesJson?: string; mode?: string;
      printOrientationDeg?: [number, number, number];
    },
    project: ProjectStores,
  ) {
    const store = project.store;
    const runStore = project.runStore;
    const resolved = await resolveProcessProfiles(a, [
      join(project.cwd, 'profiles'),
      join(project.cwd, 'cad-data', 'profiles'),
    ]);
    if (resolved.errors.length > 0) {
      throw new Error(`invalid process profile:\n  - ${resolved.errors.join('\n  - ')}`);
    }
    // The shape the output schema declares. `excluded` carries witnesses; the other
    // value is `not-excluded` — never "ok", because "no counter-example found" is not
    // a statement that the part can be made.
    type ProfileEvaluation = {
      profileId: string;
      profileHash: string;
      verdict: 'excluded' | 'not-excluded';
      witnesses: { rule: string; measured: number; required: number; unit: string; locationMm?: number[] }[];
      notApplicable: string[];
      unevaluable: string[];
    };
    // Sealed cavities are needed only if some profile governs escape passages.
    // Fetched once, not per profile: the mesh does not change between profiles.
    const needsEscape = resolved.profiles.some((profile) =>
      profile.rules.escapePassageMinMm?.applies === true &&
      profile.rules.escapePassageMinMm.decidable === 'geometry');
    let voids: { volumeMm3: number; center: number[] }[] = [];
    if (needsEscape) {
      const modelPath = join(store.root, 'versions', a.versionId, 'model.stl');
      if (existsSync(modelPath)) {
        const cKey = versionCacheKey(store.root, a.versionId);
        let conn = connectivityCache.get(cKey);
        if (!conn) {
          conn = await (await ensurePythonWorker()).request<ConnectivitySolve>('connectivity', { path: modelPath });
          connectivityCache.set(cKey, conn);
        }
        voids = conn.voids ?? [];
      }
    }
    // CNC TOOL REACH. Circular bores are EXACT witnesses: a cutter of radius r cannot
    // enter a bore narrower than 2r, and a bore deeper than N diameters cannot be
    // drilled without the drill wandering. Non-circular slots and pockets need a voxel
    // reachability sweep, so they are DISCLOSED as not covered (see the finding below)
    // rather than quietly passed.
    const needsToolReach = resolved.profiles.some((profile) =>
      (profile.rules.toolRadiusMm?.applies === true && profile.rules.toolRadiusMm.decidable === 'geometry') ||
      (profile.rules.holeAspectMax?.applies === true && profile.rules.holeAspectMax.decidable === 'geometry'));
    // Draft is per-profile (each profile declares its own draftMinDeg), so unlike the
    // voids and bores above it is fetched INSIDE the loop.
    type DraftSolve = {
      coneEmpty: boolean;
      /** true = emptiness was decided exhaustively (small normal count); false = sampled. */
      proven?: boolean;
      candidatesChecked: number;
      bestMarginDeg: number;
      bestWorstDraftDeg: number;
      feasiblePct: number;
      bestDirectionMm: number[];
      constrainingFaces: { atMm: number[]; draftAtBestDeg: number; deficitDeg: number; areaMm2: number; feasiblePctIfRelaxed: number }[];
    };
    // S2-b escape passages come from the same inventory: a HOLE in a face is an
    // opening, i.e. a passage. Round + through is EXACT (a detected circle's
    // diameter); anything else is reported as UNDETERMINED rather than passed —
    // see the loop. (A decorative blind depression must never exclude a part that
    // has a perfectly good drain hole elsewhere.)
    const escapeDeclared = resolved.profiles.some((profile) =>
      profile.rules.escapePassageMinMm?.applies === true && profile.rules.escapePassageMinMm.decidable === 'geometry');
    type HoleInfo = {
      // `diameterMm` is absent for a NON-CIRCULAR opening on purpose (list_features refuses to
      // invent a diameter for a shape a circle cannot describe). The escape rule used to filter
      // such holes out, which meant they were silently absent from the report rather than
      // reported as undetermined — measured 2026-10-13 on microscope4 v031: 32 of 53 openings
      // are non-circular, and none of them reached the rule. Now they stay, with `axisMm` and
      // `areaMm2` as what the passage bottleneck needs to be anchored.
      diameterMm?: number; through: boolean; depthMm?: number; kind?: string;
      centerMm: number[]; axisMm: number[]; areaMm2?: number; residualMm?: number;
    };
    let holes: HoleInfo[] = [];
    let bores: { diameterMm: number; lengthMm: number; centerMm: number[] }[] = [];
    const modelPath = join(store.root, 'versions', a.versionId, 'model.stl');
    if (needsToolReach || escapeDeclared) {
      if (existsSync(modelPath)) {
        const lfKey = versionCacheKey(store.root, a.versionId);
        const feats = (featureCache.get(lfKey) ?? await (await ensurePythonWorker()).request<{
          cylinders?: { kind?: string; diameterMm?: number; lengthMm?: number; centerMm?: number[] }[];
          faces?: { normalMm?: number[]; holes?: {
            kind?: string; diameterMm?: number; through?: boolean; depthMm?: number;
            centerMm?: number[]; areaMm2?: number; circularityResidualMm?: number;
          }[] }[];
        }>('list_features', { path: modelPath }).then((r) => {
          featureCache.set(lfKey, r);
          return r;
        })) as {
          cylinders?: { kind?: string; diameterMm?: number; lengthMm?: number; centerMm?: number[] }[];
          faces?: { normalMm?: number[]; holes?: { kind?: string; diameterMm?: number; through?: boolean; depthMm?: number; centerMm?: number[]; areaMm2?: number; circularityResidualMm?: number }[] }[];
        };
        bores = (feats.cylinders ?? [])
          .filter((c) => c.kind === 'bore' && typeof c.diameterMm === 'number' && typeof c.lengthMm === 'number')
          .map((c) => ({ diameterMm: c.diameterMm!, lengthMm: c.lengthMm!, centerMm: c.centerMm ?? [] }));
        holes = (feats.faces ?? []).flatMap((f) => {
          const axis = Array.isArray(f.normalMm) ? f.normalMm : null;
          if (!axis) return [];
          // A hole with neither a centre nor a face normal cannot be anchored later, so that is
          // the only kind dropped here. Circularity is NOT a filter any more (see HoleInfo).
          return (f.holes ?? [])
            .filter((h) => Array.isArray(h.centerMm))
            .map((h) => ({
              diameterMm: h.diameterMm, through: h.through === true, depthMm: h.depthMm,
              kind: h.kind, centerMm: h.centerMm ?? [], axisMm: axis,
              areaMm2: h.areaMm2, residualMm: h.circularityResidualMm,
            }));
        });
      }
    }
    const marginalNotes: string[] = [];
    const undeterminedNotes: string[] = [];
    const evaluations: ProfileEvaluation[] = [];
    let base: Awaited<ReturnType<typeof checkPrintability>> | null = null;
    for (const profile of resolved.profiles) {
      // The profile's OWN numbers drive the same measurement — that is the point:
      // the threshold stops being a literal and becomes a declared claim.
      const rules = evaluableRules(profile);
      const wall = rules.find((r) => r.rule === 'wallMinMm');
      const overhang = rules.find((r) => r.rule === 'overhangDeg');
      // applies=false must reach the measurement as `null`, not as "use 45".
      const overhangOff = profile.rules.overhangDeg?.applies === false;
      // `withSampleField` is what makes the heatmap POSSIBLE: the tool persists a run
      // carrying the per-sample values, and the panel draws those. Without it the
      // panel's /api/cad/attention finds no field and the 🔥 button does nothing —
      // which is exactly how the first version shipped (the option existed, the
      // caller never asked for it).
      const screen = await checkPrintability(store, {
        versionId: a.versionId,
        wallMinMm: wall?.value ?? a.wallMinMm,
        overhangDeg: overhang ? overhang.value : (overhangOff ? null : a.overhangDeg),
        samples: a.samples,
        ...(a.edgeOnlyThinPct !== undefined ? { edgeOnlyThinPct: a.edgeOnlyThinPct } : {}),
        ...(a.printOrientationDeg ? { printOrientationDeg: a.printOrientationDeg } : {}),
        withSampleField: true,
      });
      base = base ?? screen;
      const { notApplicable, unevaluable } = disclosureLists(profile);
      const witnesses: ProfileEvaluation['witnesses'] = [];
      // Only a HARD constraint excludes. A too-steep overhang needs supports; it does
      // not make the part impossible, so it stays a finding, not a witness.
      // An edge-classified thin reading is not a wall witness: a solid wedge is
      // deburred, not redesigned. See check_printability's edgeOnlyThinPct.
      if (wall && screen.wallMeasured && screen.minWallMm !== undefined && !screen.edgeOnlyThinPct && violatesRule(screen.minWallMm, wall)) {
        witnesses.push({
          rule: 'wallMinMm',
          measured: screen.minWallMm,
          required: wall.value,
          unit: 'mm',
          ...(screen.minWallAtMm ? { locationMm: screen.minWallAtMm } : {}),
        });
      }
      // A sealed cavity is the one escape-passage witness a mesh can PROVE: there is
      // no passage at all, so its size is 0. A passage that merely looks narrow from
      // outside cannot be proved — the tunnel interior is not measured — so that case
      // is disclosed as not-checked rather than passed (see the finding below).
      const escape = profile.rules.escapePassageMinMm;
      if (escape?.applies === true && escape.decidable === 'geometry' && typeof escape.value === 'number') {
        for (const void_ of voids) {
          witnesses.push({
            rule: 'escapePassageMinMm',
            measured: 0,
            required: escape.value,
            unit: 'mm',
            locationMm: void_.center,
          });
        }
      }
      const escapeRule = profile.rules.escapePassageMinMm;
      if (escapeRule?.applies === true && escapeRule.decidable === 'geometry' && typeof escapeRule.value === 'number') {
        for (const hole of holes) {
          const where = JSON.stringify(hole.centerMm);
          if (hole.kind !== undefined && hole.kind !== 'round') {
            if (!hole.through) {
              undeterminedNotes.push(
                `排粉/排液通道 @ ${where} 是非圆截面盲特征（kind=${hole.kind}）：` +
                '盲特征是否积粉/积树脂无法仅由几何证明 —— 该处**未判定**，不是通过。',
              );
              continue;
            }
            // Non-circular + through: the width is now MEASURABLE — the bottleneck of the one
            // passage this opening names, as the smallest maximum-inscribed-circle over
            // transverse sections (worker op `passage_bottleneck`, anchored at this opening).
            // Anchoring is not optional: on the same plane a wide passage masks a narrow one
            // (measured: two parallel through holes Ø6 and Ø1, a global sweep reads 2.996 while
            // the tightest passage is 0.500).
            const passage = await (await ensurePythonWorker()).request<{
              reachable?: boolean; throughAlongAxis?: boolean; bottleneckRadiusMm?: number | null;
              tightestAtMm?: number[]; sectionsAccepted?: number; cuts?: number;
              coveredMm?: number[]; micToleranceMm?: number; stepMm?: number;
              endConditions?: Record<string, string>; refused?: string;
            }>('passage_bottleneck', {
              path: modelPath,
              fromMm: hole.centerMm,
              fromAxis: hole.axisMm,
              fromSizeMm: Math.sqrt(Math.max(hole.areaMm2 ?? 1, 1e-6)),
              budget: 200,
            });
            const radiusMm = passage.bottleneckRadiusMm;
            if (passage.reachable === true && passage.throughAlongAxis === true
              && typeof radiusMm === 'number') {
              // Same rule as the round branch: the uncertainty is the measurement's own
              // resolution, never an invented tolerance.
              const noise = Math.max(passage.micToleranceMm ?? 0, 0.01);
              const requiredRadius = escapeRule.value / 2;
              if (radiusMm < requiredRadius - noise) {
                witnesses.push({
                  rule: 'escapePassageMinMm',
                  measured: +(2 * radiusMm).toFixed(3),
                  required: escapeRule.value,
                  unit: 'mm',
                  locationMm: passage.tightestAtMm ?? hole.centerMm,
                });
              } else if (radiusMm <= requiredRadius + noise) {
                marginalNotes.push(
                  `排粉/排液通道余量过小（记为困难，不是通过）：非圆截面 @ ${where}，` +
                  `量得瓶颈 Ø${(2 * radiusMm).toFixed(3)}，要求 Ø${escapeRule.value}，` +
                  `余量 ${(2 * radiusMm - escapeRule.value).toFixed(3)}mm（≤ ${noise}mm）。`,
                );
              }
              continue;
            }
            undeterminedNotes.push(
              `排粉/排液通道 @ ${where} 是非圆截面通道（kind=${hole.kind}）：` +
              `量宽未成功（${passage.refused ? passage.refused.slice(0, 120) : '走查未覆盖整条通路'}）` +
              `${typeof passage.sectionsAccepted === 'number' ? `；已取得 ${passage.sectionsAccepted} 个截面` : ''} ` +
              '—— 该处**未判定**，不是通过。',
            );
            continue;
          }
          if (!hole.through) {
            // A BLIND feature. Whether it traps powder/resin is not a geometric
            // fact we can prove: a shallow dish drains, a deep well traps, and the
            // depth criterion (can the constriction be enumerated?) says we cannot
            // claim either. So it is UNDETERMINED — never a pass, and crucially
            // never an exclusion, or a cosmetic dimple would condemn a part whose
            // real drain hole is fine.
            undeterminedNotes.push(
              `排粉/排液通道 @ ${where} 是盲特征（Ø${hole.diameterMm}，深 ${hole.depthMm ?? '未知'}）：` +
              '盲特征是否积粉/积树脂无法仅由几何证明（只有可穷举的短颈才可判）—— 该处**未判定**，不是通过。',
            );
            continue;
          }
          // Round + through: EXACT. The uncertainty is the circle-fit residual, not
          // an invented tolerance — same rule as the voxel pitch elsewhere.
          if (typeof hole.diameterMm !== 'number') {
            // Cannot happen for a round hole (list_features sets the diameter only when the loop
            // fits a circle), but a missing diameter must never become a silent pass.
            undeterminedNotes.push(
              `排粉/排液通道 @ ${where} 没有直径（kind=${hole.kind ?? 'unknown'}）：**未判定**，不是通过。`,
            );
            continue;
          }
          const noise = Math.max(hole.residualMm ?? 0, 0.01);
          const radiusMm = hole.diameterMm / 2;
          const requiredRadius = escapeRule.value / 2;
          if (radiusMm < requiredRadius - noise) {
            witnesses.push({
              rule: 'escapePassageMinMm',
              measured: +hole.diameterMm.toFixed(3),
              required: escapeRule.value,
              unit: 'mm',
              locationMm: hole.centerMm,
            });
          } else if (radiusMm <= requiredRadius + noise) {
            marginalNotes.push(
              `排粉/排液通道余量过小（记为困难，不是通过）：Ø${hole.diameterMm} @ ${where}，` +
              `要求 Ø${escapeRule.value}，余量 ${(hole.diameterMm - escapeRule.value).toFixed(3)}mm ` +
              `（≤ ${noise}mm = 圆度拟合残差）。`,
            );
          }
        }
      }
      const draftRule = profile.rules.draftMinDeg;
      if (draftRule?.applies === true && draftRule.decidable === 'geometry' && typeof draftRule.value === 'number') {
        const modelPath = join(store.root, 'versions', a.versionId, 'model.stl');
        if (existsSync(modelPath)) {
          // Draft is a global optimisation over faces and directions; a dense
          // mesh can exceed the worker budget. That is UNDETERMINED, never a pass
          // — and it must not take the wall/feature results down with it.
          let solved: { draft?: DraftSolve } | null = null;
          try {
            solved = await (await ensurePythonWorker()).request<{ draft?: DraftSolve }>('check_printability', {
              path: modelPath, samples: a.samples, draftMinDeg: draftRule.value,
            }, { timeoutMs: 45_000 });
          } catch (e) {
            undeterminedNotes.push(
              `拔模/倒扣**未判定**：draft 求解器在 45s 内没有返回（网格较密）——这不是通过；` +
              `需要更快的求解器或人工核对抽芯方向。${String((e as Error)?.message ?? e).slice(0, 120)}`,
            );
          }
          const dr = solved?.draft;
          if (dr) {
            if (dr.coneEmpty) {
              // EXACT: no draw direction satisfies every face. The measured value is
              // the best achievable worst-face draft, so the witness says how far off
              // it is, and the location is a face that cannot make it.
              witnesses.push({
                rule: 'draftMinDeg',
                measured: dr.bestWorstDraftDeg,
                required: draftRule.value,
                unit: 'deg',
                ...(dr.constrainingFaces?.[0]?.atMm ? { locationMm: dr.constrainingFaces[0].atMm } : {}),
              });
            } else if (typeof dr.bestMarginDeg === 'number' && dr.bestMarginDeg <= 0.5) {
              // NOT a pass. Zero/near-zero margin is recorded as difficult
              // (DECISION-LOG 2026-10-11): the 0.5 deg band is the normal-bucketing
              // resolution, not an invented shop constant.
              // `proven === false` means a dense mesh: no sampled draw direction met
              // draft, but that is an estimate, not the exhaustive proof.
              marginalNotes.push(
                (dr.proven === false
                  ? `拔模：采样的抽芯方向里没有一条满足要求（记为困难，不是通过）：最好的方向最差面拔模 ${dr.bestWorstDraftDeg}°，`
                  : `拔模余量过小（记为困难，不是通过）：最佳抽芯方向下的最差面拔模 ${dr.bestWorstDraftDeg}°，`) +
                `要求 ${draftRule.value}°，余量 ${dr.bestMarginDeg}°（≤ 0.5° = 法线分桶分辨率）。` +
                (dr.constrainingFaces?.length
                  ? `收紧它的面在 ${JSON.stringify(dr.constrainingFaces[0].atMm)}（该面拔模 ${dr.constrainingFaces[0].draftAtBestDeg}°，` +
                    `单独放宽后可行域可到 ${dr.constrainingFaces[0].feasiblePctIfRelaxed}%）。`
                  : ''),
              );
            }
          }
        }
      }
      const toolRadius = profile.rules.toolRadiusMm;
      if (toolRadius?.applies === true && toolRadius.decidable === 'geometry' && typeof toolRadius.value === 'number') {
        for (const bore of bores) {
          const radiusMm = bore.diameterMm / 2;
          if (violatesRule(radiusMm, toolRadius as { value: number; direction: 'min' | 'max' })) {
            witnesses.push({
              rule: 'toolRadiusMm',
              measured: +radiusMm.toFixed(3),
              required: toolRadius.value,
              unit: 'mm',
              locationMm: bore.centerMm,
            });
          }
        }
      }
      const holeAspect = profile.rules.holeAspectMax;
      if (holeAspect?.applies === true && holeAspect.decidable === 'geometry' && typeof holeAspect.value === 'number') {
        for (const bore of bores) {
          if (bore.diameterMm <= 0) continue;
          const aspect = bore.lengthMm / bore.diameterMm;
          if (violatesRule(aspect, holeAspect as { value: number; direction: 'min' | 'max' })) {
            witnesses.push({
              rule: 'holeAspectMax',
              measured: +aspect.toFixed(2),
              required: holeAspect.value,
              unit: 'ratio',
              locationMm: bore.centerMm,
            });
          }
        }
      }
      evaluations.push({
        profileId: profile.id,
        profileHash: profileHash(profile),
        verdict: witnesses.length > 0 ? 'excluded' : 'not-excluded',
        witnesses,
        notApplicable: notApplicable.map((r) => `${r.rule}: ${r.reason}`),
        unevaluable: unevaluable.map((r) => `${r.rule} (${r.decidable}): ${r.reason}`),
      });
    }
    const findings = [...(base?.findings ?? []), ...marginalNotes, ...undeterminedNotes];
    // Disclose the coverage gap ONLY where the tool-radius rule is declared. A profile
    // that merely caps hole aspect (FDM does — a deep narrow hole is a printing
    // problem too) is not making a claim about cutters, and a coverage note there
    // would be noise in `findings`, which must stay about the geometry.
    const toolReachDeclared = resolved.profiles.some((profile) =>
      profile.rules.toolRadiusMm?.applies === true && profile.rules.toolRadiusMm.decidable === 'geometry');
    if (toolReachDeclared) {
      findings.push(
        `刀具可达性：只检查了 ${bores.length} 个**圆孔**（直径与深度是精确值）。` +
        '非圆形的槽/窄凹腔需要体素可达性扫描，**本次未覆盖**——它们若窄于刀具直径，本报告不会发现；' +
        '所以这里的"未排除"不等于"能加工"。',
      );
    }
    if (needsEscape && voids.length === 0) {
      findings.push(
        '排粉/排液通道：未发现**封闭内腔**（无负体积壳）。注意这只否决了"完全封死"这一种情况——' +
        '**通道内部的截面没有被测量**，所以"有通道但中途变细"无法在此被证明，也不构成通过。',
      );
    }
    // The top-level verdict is the WORST of the geometry screen and every declared
    // profile: excluded > difficult > not-excluded. A profile witness (hole aspect,
    // cutter radius, draft, escape passage, ...) must not stay hidden in
    // `profiles[]` while the top-level says `not-excluded` and the run is written
    // as `pass` (v004: profiles[0] excluded, top-level not-excluded).
    let verdict = base!.verdict;
    if (evaluations.some((e) => e.verdict === 'excluded')) verdict = 'excluded';
    // PRINT overhang is advisory by default (supports are mature, and a supported FDM
    // part is not impossible). A profile that declares `overhangDeg.hard: true` is
    // making a process claim — no supports / visible surface / trapped cavity — and
    // that claim is allowed to gate the verdict.
    const overhangHard = resolved.profiles.some((p) =>
      p.rules.overhangDeg?.applies === true && p.rules.overhangDeg.hard === true);
    if (overhangHard && (base?.overhangAreaMm2 ?? 0) > 20) {
      if (verdict === 'not-excluded') verdict = 'difficult';
      const ids = resolved.profiles.filter((p) => p.rules.overhangDeg?.hard === true).map((p) => p.id);
      findings.push(
        `悬垂被工艺档案标为硬约束（${ids.join(', ')}）：${(base!.overhangAreaMm2 ?? 0).toFixed(0)}mm² ` +
        '需要支撑，而该档案声明支撑不可接受/不可拆除 —— 判定降为困难。',
      );
    }
    // An edge-classified thin reading is not a shell. The raw screen still says
    // `difficult` (it also carries the FDM overhang finding), so promote it only
    // when every declared profile is clean AND no declared profile governs
    // overhang — a CNC profile must not inherit an FDM support rule.
    if (verdict === 'difficult' && base?.edgeOnlyThinPct && marginalNotes.length === 0 &&
        evaluations.every((e) => e.verdict === 'not-excluded')) {
      const overhangGoverned = resolved.profiles.some((p) => p.rules.overhangDeg?.applies === true);
      if (!overhangGoverned) verdict = 'not-excluded';
    }
    if (resolved.source === 'builtin-default') {
      const p = resolved.profiles[0]!;
      findings.push(
        `未声明工艺档案 —— 按内建默认档 "${p.id}"（hash ${profileHash(p)}）评估。` +
        '该档每一个数都是 assumed（从未按任何机器标定），**它是让继承来的默认值可见，不是推荐**。' +
        '要按真实工艺判断，请声明 profileIds 或 profilesJson。',
      );
      // "not-excluded" would claim the part passed a process the caller never named.
      // The geometry may be fine; the DECLARATION is missing, so the honest verdict is
      // `difficult`. Declaring a profile is what turns this into a pass.
      // (This guard used to test for the literal 'ok'; when the values were renamed it
      // silently stopped firing — caught by accept-p3.)
      if (verdict === 'not-excluded') verdict = 'difficult';
    }
    // A margin inside the instrument's noise is 'difficult', never a pass — and putting
    // it only in `findings` left the VERDICT saying not-excluded (2026-10-23 audit,
    // FIX-B2). Friendly escape-passage and draft checks both write `marginalNotes`.
    if (marginalNotes.length > 0 && verdict === 'not-excluded') {
      verdict = 'difficult';
      findings.push('余量落在测量噪声以内 —— 判定降为「困难」，不是通过（见上面每条的余量与分辨率）。');
    }
    const result = { ...base!, verdict, findings, profileSource: resolved.source, profiles: evaluations };

    // The attention field is also a PRODUCT, not just a reply: the panel draws it as a
    // heatmap, and a picture needs the per-sample values that would be noise in the
    // model's context. They travel in the run; the reply carries the digest only.
    const { field, ...forModel } = result as typeof result & { field?: AttentionFieldSamples };
    let runId: string | undefined;
    if (field) {
      const run = await beginRun(runStore, {
        kind: 'printability',
        title: `制造筛查 · ${a.versionId} · ${verdict}`,
      });
      runId = run.id;
      await run.json('report.json', forModel);
      await run.json('attention.json', {
        id: forModel.attention.id,
        versionId: a.versionId,
        normalization: field.normalization,
        samples: field.samples,
      });
      await run.commit({
        status: verdict === 'not-excluded' ? 'pass' : verdict === 'excluded' ? 'fail' : 'check',
        judgement: verdict,
        summary: `打印悬垂 ${forModel.overhangAreaMm2}mm² · 最薄 ${forModel.minWallMm ?? '—'}mm · 可疑处 ${forModel.attention.layers.reduce((n, l) => n + l.peaks.length, 0)}`,
        title: `制造筛查 · ${a.versionId}`,
        sourceVersionIds: [a.versionId],
        subject: `printability:${a.versionId}`,
        witness: {
          dependsOn: {
            profiles: evaluations.map((e) => ({ id: e.profileId, hash: e.profileHash })),
            options: { profileSource: resolved.source },
          },
        },
      });
    }
    // DESIGN §25.7: the two channels are separated STRUCTURALLY in the REPLY. The run
    // keeps both halves — trimming the record would make the panel lose the field
    // whenever the model happened to ask for judge.
    const mode = a.mode ?? 'judge';
    const reply: Record<string, unknown> = { ...forModel };
    if (mode === 'scan') {
      delete reply.verdict;
      delete reply.profiles;
      delete reply.profileSource;
    }
    if (mode === 'judge') {
      delete reply.attention;
      // HARNESS §11.14: a verdict without a place is the failure this whole lane exists to
      // prevent. The field is trimmed (it is a picture, not context), so the reply carries
      // runnable next observations instead of an empty space (2026-10-23 audit, FIX-B3).
      reply.nextLook = nextLookFor({ source: 'printability', versionId: a.versionId, judgement: verdict });
    }
    // The output schema now allows per-layer region extras (triangles/samples/…),
    // so its inferred type carries an index signature the typed layers lack.
  return { reply, report: forModel, field, verdict, profileSource: forModel.profileSource, findings: forModel.findings, runId };
  }

  registerTool(defineTool({
    name: 'check_printability',
    description:
      // The field list lives in the output schema below, and the profile contract lives in
      // the cad-manufacturing skill (loaded on demand). What stays HERE is what a caller
      // must know at call time — every token in a tool description is paid on EVERY
      // request, while the skill is not (DESIGN §31.4 / DESIGN 13.12).
      'PRINTABILITY screen for a saved version (not a structural/load-bearing check): sampled wall thickness (ray to the opposite wall along the inward normal) plus exact print-overhang area (FDM support; NOT structural overhang/self-weight stress) steeper than the print-overhang angle. A load-bearing thin wall is a different check: simulate_stress applies the structural policy (1.6 mm) and a signed designException; that exception does NOT waive this printability screen. The wall half is SAMPLED (a thin feature between samples is missed); the print-overhang area is exact. PRINT overhang is a support COST, reported as a finding: it gates the verdict only when the process profile declares `overhangDeg.hard: true` (no supports / visible surface / trapped cavity); otherwise a supported FDM part can be not-excluded. If wallMeasured is false the ray half measured nothing, so the verdict is never "ok". Run it before delivering and after any wall/angle-changing edit. ' +
      'Judge against a DECLARED process via `profileIds` (e.g. ["fdm-pla-0.4"]) or `profilesJson`: each profile returns "excluded" (with a witness: rule, location, measured vs required) or "not-excluded" — NOT-EXCLUDED IS NOT "CAN BE MADE". It never ranks or recommends. With no profile it uses a named built-in fallback (all numbers `assumed`) and downgrades ok to check. Authoring a profile: cad-manufacturing skill. ' +
      'JUDGEMENT vs DETECTION: this tool produces both halves; pass `mode` to get one. A green verdict says nothing about where to look, and the attention field is not a verdict (DESIGN §25.7).',
    parameters: {
      mode: {
        type: 'string',
        enum: ['judge', 'scan', 'both'],
        description: '"judge" (default) returns ONLY the judgement half (verdict / findings / profiles, no attention field); "scan" returns ONLY the attention field and NO verdict, because a risk map must never be read as a gate; "both" returns the two halves as separate keys. The run ALWAYS records both halves (report.json + attention.json) — the mode trims the reply, not the record (DESIGN §25.7).',
      },
      versionId: { type: 'string', required: true, description: 'Saved version id to screen, e.g. "v012".' },
      wallMinMm: { type: 'number', description: 'Wall thinner than this is reported. Default 1.2 (≈2× a 0.4mm nozzle line width).' },
      overhangDeg: {
        type: 'number',
        description: 'A down-facing face tilted more than this many degrees from vertical counts as print-overhang (FDM support, NOT structural overhang/self-weight stress). Default 45. The area is reported as a support-cost finding; only a process profile with overhangDeg.hard=true lets it gate the verdict.',
      },
      printOrientationDeg: {
        type: 'array', items: { type: 'number' },
        description: 'The PRINT orientation as [rx,ry,rz] degrees (Rz·Ry·Rx), applied before the overhang/wall analysis. The modelling pose is not the printing pose — declare it (e.g. [180,0,0] for a part printed upside down); the reply\'s overhang/witness numbers are then in the printed frame. Absent = modelling pose.',
      },
      samples: { type: 'number', description: 'Approximate surface samples. Default 600; raise for big meshes, lower for quick passes.' },
      edgeOnlyThinPct: { type: 'number', description: 'Thin area at or below this % of surface is classified as a solid sharp-edge artefact, not a thin shell (default 1.0; 0 disables). A shell is sustained area; a deburring edge is a strip.' },
      profileIds: { type: 'array', items: { type: 'string' }, description: 'Shipped process profiles to judge against, e.g. ["fdm-pla-0.4"]. Each yields its own two-valued verdict. Omit (with profilesJson) to use the built-in fallback, which the report then names.' },
      profilesJson: { type: 'string', description: 'An inline JSON array of process profiles (schema: schemas/process-profile.schema.json). Use for a profile you authored; an invalid one is REFUSED with the offending rule named.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          versionId: { type: 'string', required: true },
          nextLook: {
            type: 'array',
            description: 'Present in judge mode: RUNNABLE next observations ({tool, args, why}) — judge trims the per-sample field on purpose, so the verdict must still say where to look (HARNESS §11.14).',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                tool: { type: 'string', required: true },
                args: { type: 'object', required: true, additionalProperties: true },
                why: { type: 'string', required: true },
              },
            },
          },
          // verdict / attention / profiles / profileSource are MODE-TRIMMED below
          // (judge drops attention; scan drops verdict+profiles+profileSource).
          // A static required list would reject every trimmed reply — that is how
          // all three modes came to fail at once. The run record keeps both halves.
          verdict: { type: 'string', description: '"not-excluded" | "difficult" | "excluded" (absent in scan mode; canonical since 2026-10-20, was ok/check/unprintable). "not-excluded" is impossible when wallMeasured is false, and it never means "safe".' },
          minWallMm: { type: 'number' },
          geometrySanity: {
            type: 'object', additionalProperties: false,
            description: 'Gross geometric sanity, independent of the process profile: a measured feature far below any normal process floor (0.1 mm). Suspicious is a fact to inspect (likely units/parameter/generation error), not a process verdict.',
            properties: {
              verdict: { type: 'string', required: true, description: '"suspicious".' },
              rule: { type: 'string', required: true, description: '"gross-feature-floor".' },
              measuredMm: { type: 'number', required: true },
              floorMm: { type: 'number', required: true },
              message: { type: 'string', required: true },
            },
          },
          wallMeasured: { type: 'boolean', required: true, description: 'False = the ray half measured nothing (typically a broken ray engine). Never trust the rest of the report then, and never read it as a pass.' },
          thinSamples: { type: 'number', required: true },
          sampled: { type: 'number', required: true },
          thinAreaMm2: { type: 'number', required: true, description: 'Area of the sub-threshold region, scaled from the sample to the whole surface.' },
          thinAreaPct: { type: 'number', required: true, description: 'That area as a % of the whole surface — a thin SHELL spans a lot of it, a blunt edge only a strip.' },
          edgeOnlyThinPct: { type: 'number', description: 'The threshold used to classify a tiny thin area as a sharp-edge artefact.' },
          surfaceAreaMm2: { type: 'number', required: true, description: 'Measured surface area; sqrt(area / sampled) is the sampling spacing, i.e. the smallest wall difference this screen can resolve (the band width, DESIGN §27.4).' },
          overhangAreaMm2: { type: 'number', required: true, description: 'Exact print-overhang area: summed over every triangle, not sampled. NOT structural overhang/self-weight stress.' },
          printOrientationDeg: { type: 'array', items: { type: 'number' }, description: 'The print frame these numbers were measured in; absent = modelling pose.' },
          overhangZRange: { type: 'array', items: { type: 'number' } },
          findings: { type: 'array', required: true, items: { type: 'string' } },
          minWallAtMm: { type: 'array', items: { type: 'number' }, description: 'Where the thinnest wall was found — the witness a human can go and look at.' },
          watertight: { type: 'boolean', required: true },
          attention: {
            type: 'object', additionalProperties: false,
            description: 'Where to LOOK, not what to conclude (absent in judge mode): one field per quantity (wall thickness, down-facing area), each with peaks, regions and a runnable next observation. The panel draws each layer as a heatmap from the same object — the picture and this digest cannot drift apart. Read an empty layer as "nothing found here", never as "clean".',
            properties: {
              id: { type: 'string', required: true, description: 'version + tool + parameters: a picture may not outlive the geometry it describes.' },
              layers: {
                type: 'array', required: true,
                items: {
                  type: 'object', additionalProperties: false,
                  properties: {
                    id: { type: 'string', required: true, description: '"wall" | "overhang".' },
                    quantity: { type: 'string', required: true, description: 'The physical quantity, named honestly: "wall-thickness", not "stress".' },
                    units: { type: 'string', required: true },
                    direction: { type: 'string', required: true, description: 'How to read the colour ramp, e.g. "smaller-is-worse".' },
                    domain: { type: 'object', required: true, additionalProperties: true },
                    normalization: { type: 'object', required: true, additionalProperties: true, description: 'Where the colour scale comes from: absolute thresholds and their source. Without it a heatmap is decoration.' },
                    stats: { type: 'object', required: true, additionalProperties: true },
                    peaks: {
                      type: 'array', required: true,
                      description: 'Local extremes, few and precise — the index into the picture.',
                      items: {
                        type: 'object', additionalProperties: false,
                        properties: {
                          atMm: { type: 'array', required: true, items: { type: 'number' } },
                          value: { type: 'number', required: true },
                          normalMm: { type: 'array', items: { type: 'number' } },
                          evidence: { type: 'string', required: true },
                          probe: {
                            type: 'object', required: true, additionalProperties: false,
                            properties: {
                              tool: { type: 'string', required: true },
                              args: { type: 'object', required: true, additionalProperties: true, description: 'Ready to pass to that tool (versionId already filled in).' },
                            },
                          },
                        },
                      },
                    },
                    regions: {
                      type: 'array', required: true,
                      description: 'Connected areas above a tier, with a bbox and a ready render command.',
                      items: {
                        // Per-layer extras are part of the answer: `triangles` on an
                        // overhang patch, `samples`/`minWallMm` on a wall patch. A
                        // closed list rejected the field it was describing.
                        type: 'object', additionalProperties: true,
                        properties: {
                          tier: { type: 'string', required: true, description: '"warn" | "bad".' },
                          areaMm2: { type: 'number', required: true },
                          atMm: { type: 'array', required: true, items: { type: 'number' } },
                          bboxMm: { type: 'array', required: true, items: { type: 'array', items: { type: 'number' } } },
                          look: {
                            type: 'object', required: true, additionalProperties: false,
                            properties: {
                              tool: { type: 'string', required: true },
                              args: { type: 'object', required: true, additionalProperties: true },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          profileSource: { type: 'string', description: '"declared" | "builtin-default" (absent in scan mode). The latter means NO process was declared: the numbers come from an uncalibrated fallback that the findings name.' },
          profiles: {
            type: 'array',
            description: 'One entry per declared profile (or the single built-in fallback; absent in scan mode). Two-valued on purpose: "excluded" carries a witness, "not-excluded" means no geometric counter-example was found.',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                profileId: { type: 'string', required: true },
                profileHash: { type: 'string', required: true, description: 'Content hash — a verdict without its premise is not evidence.' },
                verdict: { type: 'string', required: true, description: '"excluded" | "not-excluded" (never "ok", never a ranking).' },
                witnesses: {
                  type: 'array', required: true,
                  description: 'Why it is excluded. A rule plus a location is a witness; a bare number is an argument.',
                  items: {
                    type: 'object', additionalProperties: false,
                    properties: {
                      rule: { type: 'string', required: true },
                      measured: { type: 'number', required: true },
                      required: { type: 'number', required: true },
                      unit: { type: 'string', required: true },
                      locationMm: { type: 'array', items: { type: 'number' } },
                    },
                  },
                },
                notApplicable: { type: 'array', required: true, items: { type: 'string' }, description: 'Rules this process does not govern, with the reason. Never silently dropped: calling an SLS part overhang "needs support" is wrong, not conservative.' },
                unevaluable: { type: 'array', required: true, items: { type: 'string' }, description: 'Rules a tool cannot decide from the mesh (cost, tolerance capability) or that were never declared. A missing number is not "no constraint".' },
              },
            },
          },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 180_000,
    async execute(args: unknown, exec: unknown) {
      const job = await screenVersionJob(args as never, await allStores(exec));
      return job.reply as never;
    },
  }), { id: 'cad_check', action: 'printability' });

  // --- check_parts: screen a family in ONE call -------------------------------
  //
  // The glucose build made 11 measure_part + 22 check_printability calls for 7
  // parts (three printability rounds). Every call is a model step; the per-part
  // replies are also mostly repeated keys. This tool loops the SAME jobs the
  // single-part tools run — `measureVersion` and `screenVersionJob` — and returns
  // one compact table. The printability half writes one run per version (the
  // `runId` comes back), so a batch screen is evidence, not a shortcut around it.
  registerTool(defineTool({
    name: 'check_parts',
    description:
      'Screen up to 12 saved versions in ONE call: per version, the measure half (watertight / bodies / volume / bbox) and the SAME profile-aware printability job as check_printability. ' +
      'The printability half writes one printability run per version and returns its runId, so the rows can back a delivery claim; there is no second implementation. ' +
      'Use it to screen a family (which of these 7 is thin?) instead of N single calls; for one part the single tool is equivalent. ' +
      '`checks` defaults to both halves. The reply is deliberately compact — run the single-part tool when you need the full findings/attention for one part.',
    parameters: {
      versionIds: {
        type: 'array', required: true, items: { type: 'string' },
        description: 'Versions to screen, e.g. ["v031","v032","v033"]. Duplicates are removed; at most 12 are screened per call.',
      },
      checks: {
        type: 'array', items: { type: 'string' },
        description: 'Which halves to run: "measure" and/or "printability". Default both.',
      },
      profileIds: { type: 'array', items: { type: 'string' }, description: 'Process profiles for the printability half: shipped ids, or a project-local profiles/<id>.json. Omit to use the built-in fallback (which downgrades a pass, as in check_printability).' },
      profilesJson: { type: 'string', description: 'Inline JSON array of process profiles for the batch — the batch used to accept only shipped ids, forcing N single calls for a custom CNC profile.' },
      edgeOnlyThinPct: { type: 'number', description: 'Printability half: thin area at or below this % is a sharp-edge artefact, not a shell. Default 1.0; 0 disables.' },
      wallMinMm: { type: 'number', description: 'Wall thinner than this is reported (printability half). Default 1.2.' },
      overhangDeg: { type: 'number', description: 'Down-facing faces steeper than this count as print-overhang (FDM support, printability half; NOT structural overhang/self-weight stress). Default 45.' },
      printOrientationDeg: { type: 'array', items: { type: 'number' }, description: 'G6 (2026-10-29): the PRINT orientation as [rx,ry,rz] degrees (Rz·Ry·Rx), applied before the overhang/wall analysis. The modelling pose is not the printing pose — declare it; the reply\'s overhang/witness numbers are then in the printed frame.' },
      samples: { type: 'number', description: 'Approximate surface samples for the wall half. Default 600.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          parts: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                versionId: { type: 'string', required: true },
                partName: { type: 'string' },
                watertight: { type: 'boolean' },
                bodies: { type: 'integer' },
                volumeMm3: { type: 'number' },
                sizeMm: { type: 'array', items: { type: 'number' } },
                printability: {
                  type: 'object', additionalProperties: false,
                  properties: {
                    verdict: { type: 'string', required: true },
                    minWallMm: { type: 'number' },
                    geometrySanity: {
                      type: 'object', additionalProperties: false,
                      properties: {
                        verdict: { type: 'string', required: true },
                        rule: { type: 'string', required: true },
                        measuredMm: { type: 'number', required: true },
                        floorMm: { type: 'number', required: true },
                        message: { type: 'string', required: true },
                      },
                    },
                    minWallAtMm: { type: 'array', items: { type: 'number' } },
                    thinAreaPct: { type: 'number' },
                    overhangAreaMm2: { type: 'number' },
                    printOrientationDeg: { type: 'array', items: { type: 'number' }, description: 'The print frame these overhang numbers were measured in; absent = modelling pose.' },
                    profiles: {
                      type: 'array',
                      items: {
                        type: 'object', additionalProperties: false,
                        properties: {
                          profileId: { type: 'string', required: true },
                          verdict: { type: 'string', required: true },
                        },
                      },
                    },
                    wallMeasured: { type: 'boolean' },
                    runId: { type: 'string', description: 'The printability run this row wrote — cite it as evidence.' },
                  },
                },
              },
            },
          },
          failures: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                versionId: { type: 'string', required: true },
                error: { type: 'string', required: true },
              },
            },
          },
          summary: {
            type: 'object', additionalProperties: false,
            properties: {
              requested: { type: 'integer', required: true },
              ok: { type: 'integer', required: true },
              failed: { type: 'integer', required: true },
              thinnestMm: { type: 'number' },
            },
          },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 180_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        versionIds?: string[]; checks?: string[]; profileIds?: string[]; profilesJson?: string;
        wallMinMm?: number; overhangDeg?: number; samples?: number; edgeOnlyThinPct?: number;
        printOrientationDeg?: [number, number, number];
      };
      const ids = [...new Set((a.versionIds ?? []).filter((id) => typeof id === 'string' && id.trim()))].slice(0, 12);
      if (ids.length === 0) throw new Error('versionIds must name at least one saved version');
      const checks = new Set((a.checks?.length ? a.checks : ['measure', 'printability'])
        .filter((c) => c === 'measure' || c === 'printability'));
      if (checks.size === 0) throw new Error('checks must include "measure" and/or "printability"');
      const project = await allStores(exec);
      const cad = storeFor(project);
      const parts: Record<string, unknown>[] = [];
      const failures: { versionId: string; error: string }[] = [];
      for (const versionId of ids) {
        try {
          const resolved = await cad.resolve(versionId);
          const partName = resolved?.kind === 'version' ? resolved.partName ?? undefined : undefined;
          const row: Record<string, unknown> = { versionId, ...(partName ? { partName } : {}) };
          if (checks.has('measure')) {
            const m = await measureVersion(project.store, versionId);
            row.watertight = m.watertight;
            // Body count is the connectivity op's, not the mass-properties op's:
            // it must survive a broken mesh (the measure op refuses an open one).
            const modelPath = join(project.store.root, 'versions', versionId, 'model.stl');
            const cKey = versionCacheKey(project.store.root, versionId);
            let conn = connectivityCache.get(cKey);
            if (!conn) {
              conn = await (await ensurePythonWorker()).request<ConnectivitySolve>('connectivity', { path: modelPath });
              connectivityCache.set(cKey, conn);
            }
            row.bodies = conn.count;
            if (m.volumeMm3 !== undefined) row.volumeMm3 = m.volumeMm3;
            row.sizeMm = m.boundingBoxMm.size;
          }
          if (checks.has('printability')) {
            const screened = await screenVersionJob({
              versionId,
              ...(a.profileIds?.length ? { profileIds: a.profileIds } : {}),
              ...(a.profilesJson ? { profilesJson: a.profilesJson } : {}),
              ...(a.wallMinMm !== undefined ? { wallMinMm: a.wallMinMm } : {}),
              ...(a.overhangDeg !== undefined ? { overhangDeg: a.overhangDeg } : {}),
              ...(a.samples !== undefined ? { samples: a.samples } : {}),
              ...(a.edgeOnlyThinPct !== undefined ? { edgeOnlyThinPct: a.edgeOnlyThinPct } : {}),
              ...(a.printOrientationDeg ? { printOrientationDeg: a.printOrientationDeg } : {}),
            }, project);
            const report = screened.report;
            row.printability = {
              verdict: screened.verdict,
              ...(report.minWallMm !== undefined ? { minWallMm: report.minWallMm } : {}),
              ...(report.geometrySanity ? { geometrySanity: report.geometrySanity } : {}),
              ...(report.minWallAtMm ? { minWallAtMm: report.minWallAtMm } : {}),
              ...(report.thinAreaPct !== undefined ? { thinAreaPct: report.thinAreaPct } : {}),
              ...(report.overhangAreaMm2 !== undefined ? { overhangAreaMm2: report.overhangAreaMm2 } : {}),
              ...(report.printOrientationDeg ? { printOrientationDeg: report.printOrientationDeg } : {}),
              ...(report.profiles?.length
                ? { profiles: report.profiles.map((p) => ({ profileId: p.profileId, verdict: p.verdict })) }
                : {}),
              wallMeasured: report.wallMeasured,
              ...(screened.runId ? { runId: screened.runId } : {}),
            };
          }
          parts.push(row);
        } catch (e) {
          failures.push({ versionId, error: String((e as Error).message ?? e) });
        }
      }
      const thinnest = parts
        .map((p) => (p.printability as { minWallMm?: number } | undefined)?.minWallMm)
        .filter((v): v is number => typeof v === 'number')
        .sort((x, y) => x - y)[0];
      return {
        parts, failures,
        summary: {
          requested: ids.length, ok: parts.length, failed: failures.length,
          ...(thinnest !== undefined ? { thinnestMm: thinnest } : {}),
        },
      } as never;
    },
  }), { id: 'cad_check', action: 'parts' });

  // --- check_sweep: 早期扫掠筛查（连续包络 + 采样 clearance + 自适应细化）---
  //
  // 2026-11-24：缝纫机的 take_up_lever↔frame 34mm³ 和 needle_bar↔frame 33mm³
  // 都是"装配位姿刚好差 1mm，转到某个角度才撞"的问题；装配检查是静态的，看不见。
  // 这个 screen 把早期阶段补上：它只报 SUSPECT，不判交付；motion 仍是唯一证据。
  // 几何算法在 python/cad_worker/worker.py 的 screen_sweep（Python canonical）；
  // 这里只做工具面：解析版本路径、转发参数、回传报告。
  registerTool(defineTool({
    name: 'check_sweep',
    description:
      'Early sweep screen for ONE moving version against static versions over a DECLARED joint range. ' +
      'A continuous swept AABB envelope drops pairs that cannot touch; coarse closest-point clearance samples are then refined where clearance is below 2×minFeature, until the arc step is <= minFeature/2 or the sample budget is exhausted (then UNCOVERED, never clean). ' +
      'Returns SUSPECTS, not a delivery verdict: a positive clearance is not a pass, and simulate_motion remains the pass/fail evidence. ' +
      'Use it before building a motion run to find a swing/stroke collision early.',
    parameters: {
      versionId: { type: 'string', required: true, description: 'The MOVING part (saved version id).' },
      againstVersionIds: { type: 'array', required: true, items: { type: 'string' }, description: 'Static versions to screen against (at least one).' },
      joint: {
        type: 'object', required: true, additionalProperties: false,
        description: 'The declared sweep: revolute (degrees) or prismatic (mm) about/along a world axis and anchor.',
        properties: {
          type: { type: 'string', required: true, enum: ['revolute', 'prismatic'], description: 'revolute = rotate by from..to degrees; prismatic = translate by from..to mm.' },
          anchorMm: { type: 'array', required: true, items: { type: 'number' }, description: 'A point on the axis, world mm.' },
          axis: { type: 'array', required: true, items: { type: 'number' }, description: 'Axis direction, world (normalised internally).' },
          from: { type: 'number', required: true, description: 'Start parameter: degrees for revolute, mm for prismatic.' },
          to: { type: 'number', required: true, description: 'End parameter.' },
        },
      },
      minFeatureMm: { type: 'number', description: 'The smallest feature that must not be stepped over. Default 0.5. The refinement target is half of it.' },
      maxSamples: { type: 'number', description: 'Sample budget per pair. Default 48; when exhausted the pair is UNCOVERED, not clean.' },
      clearanceThresholdMm: { type: 'number', description: 'Clearance at or below this is a collision. Default 0 (touching).' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: true,
        properties: {
          moving: { type: 'string', required: true },
          joint: { type: 'object', required: true, additionalProperties: true },
          rows: { type: 'array', required: true, items: { type: 'object', additionalProperties: true } },
          overall: { type: 'string', required: true, description: 'clean | suspect | uncovered | collision (worst row).' },
          rule: { type: 'string', required: true },
          notes: { type: 'array', required: true, items: { type: 'string' } },
        },
      },
      render: (_args: unknown, value: any) => [{
        type: 'text',
        text: `sweep ${value.overall}: ` + (value.rows ?? []).map((r: any) =>
          `${r.partName} ${r.status} min=${r.minClearanceMm ?? '—'}mm @${r.at}${r.budgetExhausted ? ' (budget)' : ''}`).join('; '),
      }],
    },
    timeoutMs: 300_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        versionId?: string; againstVersionIds?: string[];
        joint?: { type?: string; anchorMm?: number[]; axis?: number[]; from?: number; to?: number };
        minFeatureMm?: number; maxSamples?: number; clearanceThresholdMm?: number;
      };
      if (!a.versionId?.trim()) throw new Error('check_sweep: versionId is required (the moving part)');
      const against = (a.againstVersionIds ?? []).filter((x) => typeof x === 'string' && x.trim());
      if (against.length === 0) throw new Error('check_sweep: againstVersionIds needs at least one static version');
      const j = a.joint;
      if (!j || (j.type !== 'revolute' && j.type !== 'prismatic')) throw new Error('check_sweep: joint.type must be "revolute" or "prismatic"');
      if (!Array.isArray(j.anchorMm) || j.anchorMm.length !== 3) throw new Error('check_sweep: joint.anchorMm must be [x,y,z]');
      if (!Array.isArray(j.axis) || j.axis.length !== 3) throw new Error('check_sweep: joint.axis must be [x,y,z]');
      if (typeof j.from !== 'number' || typeof j.to !== 'number') throw new Error('check_sweep: joint.from/to must be numbers');
      const { store } = await allStores(exec);
      const pathOf = (id: string) => join(store.root, 'versions', id, 'model.stl');
      if (!existsSync(pathOf(a.versionId))) throw new Error(await versionNotFound(store, a.versionId));
      for (const id of against) if (!existsSync(pathOf(id))) throw new Error(await versionNotFound(store, id));
      const worker = await ensurePythonWorker();
      return await worker.request('screen_sweep', {
        moving: { id: a.versionId, name: a.versionId, path: pathOf(a.versionId) },
        statics: against.map((id) => ({ id, name: id, path: pathOf(id) })),
        joint: { type: j.type, anchorMm: j.anchorMm, axis: j.axis, from: j.from, to: j.to },
        minFeatureMm: a.minFeatureMm ?? 0.5,
        maxSamples: a.maxSamples ?? 48,
        clearanceThresholdMm: a.clearanceThresholdMm ?? 0,
      }) as never;
    },
  }), { id: 'cad_check', action: 'sweep' });

  // --- check_retention: 几何保持性 —— 这个件能不能被拔出来 -----------------
  //
  // 2026-12-04。两个理由让 physics 单独不够：A 的 C 形卡口在 1g 下只沉降 0.022mm
  // （通过），是 0.2N 轴向拉才失效的；而且脱出方向未必是接口轴——A 的接口轴是 Y，
  // 真正脱出方向是 X（C 形口的开口）。所以这里只做几何：沿一组方向平移，报告第一次
  // 被挡的位置和挡住它的零件。"FREE" 是"没有正锁"，不是"会掉"：摩擦/胶/过盈在这一层
  // 不可见，由声明负责。几何算法在 worker 的 op_retention（Python canonical）。
  registerTool(defineTool({
    name: 'check_retention',
    description:
      'Geometric retention: can each part be pulled out of the assembly? For every part it tries a set of escape ' +
      'directions (6 world axes + the part\'s principal axes + any you name), translates it up to travelMm, and ' +
      'reports the first blocking distance and the part that blocks it. FREE means no POSITIVE LOCK along that ' +
      'direction — not that the part will fall out: friction, adhesive and press fits are invisible here, so a glued ' +
      'joint reads FREE and the mechanism is your declaration. A part held only by parts that are themselves free is ' +
      'not held. Geometry only: no gravity, no force, no contact.',
    parameters: {
      parts: {
        type: 'array', required: true,
        description: 'At least two parts, each a saved version plus its world transform (R = Rz·Ry·Rx, then translate).',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            name: { type: 'string', description: 'Report label; defaults to the version id.' },
            versionId: { type: 'string', required: true, description: 'Saved version id.' },
            rotate: { type: 'array', items: { type: 'number' }, description: 'Euler degrees [rx,ry,rz] in the manifest convention.' },
            translate: { type: 'array', items: { type: 'number' }, description: 'World translation, mm, applied after the rotation.' },
          },
        },
      },
      ground: { type: 'array', items: { type: 'string' }, description: 'Names of parts that do not move (base / the end you hold). Never tested; always block.' },
      acceptedFree: { type: 'array', items: { type: 'string' }, description: 'Parts whose FREEDOM you accept because a declared mechanism holds them (adhesive, friction, press fit, a strap). A free part not listed here fails the run — that is what makes this evidence rather than a screen.' },
      travelMm: { type: 'number', description: 'How far out counts as free. Default 5.' },
      stepMm: { type: 'number', description: 'Sweep step. Default 0.5.' },
      directions: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: 'Extra world directions, e.g. a hole axis the part geometry does not suggest.' },
      includePartAxes: { type: 'boolean', description: 'Add the moving part\'s principal axes. Default true.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: true,
        properties: {
          travelMm: { type: 'number', required: true },
          stepMm: { type: 'number', required: true },
          freeParts: { type: 'array', required: true, items: { type: 'string' } },
          parts: { type: 'array', required: true, items: { type: 'object', additionalProperties: true } },
          note: { type: 'string' },
        },
      },
      render: (_args: unknown, value: any) => [{
        type: 'text',
        text: `retention: ${(value.freeParts ?? []).length} free part(s)` +
          ((value.freeParts ?? []).length ? ` (${value.freeParts.join(', ')})` : '') + ' — ' +
          (value.parts ?? []).map((r: any) => `${r.name}:${r.verdict}`).join('; '),
      }],
    },
    timeoutMs: 300_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        parts?: { name?: string; versionId?: string; rotate?: number[]; translate?: number[] }[];
        ground?: string[]; acceptedFree?: string[]; travelMm?: number; stepMm?: number;
        directions?: number[][]; includePartAxes?: boolean;
      };
      const list = a.parts ?? [];
      if (list.length < 2) throw new Error('check_retention: parts needs at least two entries');
      const { store, runStore } = await allStores(exec);
      const pathOf = (id: string) => join(store.root, 'versions', id, 'model.stl');
      const seen = new Set<string>();
      const parts: { name: string; path: string; rotate: number[]; translate: number[] }[] = [];
      for (const [index, p] of list.entries()) {
        const id = p.versionId?.trim();
        if (!id) throw new Error(`check_retention: parts[${index}].versionId is required`);
        if (!existsSync(pathOf(id))) throw new Error(await versionNotFound(store, id));
        const name = p.name?.trim() || id;
        if (seen.has(name)) throw new Error(`check_retention: duplicate part name "${name}"`);
        seen.add(name);
        parts.push({
          name,
          path: pathOf(id),
          rotate: p.rotate ?? [0, 0, 0],
          translate: p.translate ?? [0, 0, 0],
        });
      }
      const worker = await ensurePythonWorker();
      const report = await worker.request('retention', {
        parts,
        ground: a.ground ?? [],
        acceptedFree: a.acceptedFree ?? [],
        travelMm: a.travelMm ?? 5,
        stepMm: a.stepMm ?? 0.5,
        directions: a.directions ?? [],
        includePartAxes: a.includePartAxes ?? true,
      }) as {
        status: 'pass' | 'fail'; freeParts: string[]; acceptedFree: string[];
        unacceptedFree: string[]; core: string[]; [key: string]: unknown;
      };
      // Persist as a run: a retention CLAIM needs a fresh run of this kind, and the
      // report has to travel with it (the interface list is what a later audit reads).
      const run = await beginRun(runStore, {
        kind: 'retention',
        title: `保持性 · ${parts.map((p) => p.name).join(' / ')}`,
      });
      await run.json('report.json', report);
      const entry = await run.commit({
        status: report.status,
        summary: report.status === 'pass'
          ? `retention pass: ${report.freeParts.length} free (all accepted), ${report.core.length} locked`
          : `retention fail: ${report.unacceptedFree.join(', ')} free and not accepted`,
        sourceVersionIds: [...new Set(parts.map((p) => p.path.split(/[\\/]/).slice(-2)[0]))],
      });
      return { ...report, runId: entry.id } as never;
    },
  }), { id: 'cad_check', action: 'retention' });

  // --- simulate_stress: 内部应力的"注意力场"（DECISION-LOG 2026-10-19）--------
  //
  // 与 check_printability 共用 attention 形状：同一个场对象既画热力图、也给 LLM 读
  // （图与 JSON 同源，不许各说一套）。能力边界写死在描述里（DESIGN §25.2 要求 1），
  // 因为 2026-10-08 的探针测出这条车道的两半极不对称：积分量精确、热点位置可用，
  // 而"取最大单元应力"在加密下发散（圆孔 1.002→1.184，①填充比加权也救不了）。
  // 求解器在 python/cad_worker/stress_fem.py；本工具的产出里**没有**那个字段。
  /** The stress job, extracted so a RE-RUN executes the same body (U14). */
  async function runStressJob(a: StressToolArgs, project: ProjectStores) {
      const { store, runStore } = project;
      const modelPath = join(store.root, 'versions', a.versionId, 'model.stl');
      if (!existsSync(modelPath)) {
        throw new Error(await versionNotFound(store, a.versionId));
      }
      const material = resolveStressMaterial(a.materialJson, a.materialIds);
      const includeSelfWeight = a.includeSelfWeight ?? true;
      if (includeSelfWeight && !(material.densityKgPerM3 && material.densityKgPerM3 > 0)) {
        throw new Error(
          'simulate_stress: material densityKgPerM3 is required when includeSelfWeight is true ' +
          '(shipped fdm-pla has 1240; materialJson must declare it, or pass includeSelfWeight:false)',
        );
      }
      const bb = boundingBoxOf(parseBinaryStl(await readFile(modelPath)));
      const bbox = [bb.min.map(Number), bb.max.map(Number)] as [number[], number[]];

      // PREFLIGHT, before a 30–60 s solve: a load case with no support is a
      // rigid-body mode, and the worker only says "no constrained node" after it
      // has built the voxel grid. Say it now, with the fix.
      const supportCount = (a.supports ?? []).filter((s) => s.face || s.ground || Array.isArray(s.atMm)).length;
      if (supportCount === 0) {
        throw argError('simulate_stress', 'supports',
          'is empty — the solve would be a rigid-body mode',
          'declare at least one support: {face:{axis:"z",side:"min"}}, {ground:true}, or {atMm:[x,y,z], radiusMm}',
          { received: a.supports ?? [] });
      }
      // Mesh-size preflight. The OOM message from the worker was a bare SIGKILL;
      // the caller had no way to know that dx 0.7/0.5 were beyond this machine.
      const dxGuess = a.dxMm ?? 0.6;
      const cells = [0, 1, 2].map((i) => Math.ceil((bbox[1]![i]! - bbox[0]![i]!) / dxGuess) + 2);
      const estimatedGridCells = cells[0]! * cells[1]! * cells[2]!;
      if (estimatedGridCells > 12_000_000) {
        const suggested = Math.max(0.9, Math.cbrt((bbox[1]![0]! - bbox[0]![0]!) * (bbox[1]![1]! - bbox[0]![1]!) * (bbox[1]![2]! - bbox[0]![2]!) / 6_000_000));
        throw argError('simulate_stress', 'dxMm',
          'dx ' + dxGuess + 'mm would need about ' + estimatedGridCells.toExponential(2) + ' voxel cells; this worker OOMs before that',
          'use dx >= ' + suggested.toFixed(2) + 'mm (the strength claim is directional either way), or thicken the thin member so a coarser grid still resolves it',
          { received: { dxMm: a.dxMm ?? null, estimatedGridCells, suggestedDxMm: +suggested.toFixed(2) } });
      }

      // The field is an artifact of ONE run, so it lives IN that run (2026-10-23 audit,
      // FIX-E4). Previously the filename was `<version>-<material>-<dx>`, which says
      // nothing about the LOAD CASE: two different loads on the same version overwrote
      // each other, and the report handed the model a path whose contents might belong to
      // a different question. The run id makes it addressable and immutable.
      const run = await beginRun(runStore, {
        kind: 'stress',
        title: `应力分析 · ${a.versionId}`,   // final title (with verdict) is set at commit
      });
      await mkdir(run.dir, { recursive: true });
      const fieldPath = join(run.dir, 'stress-field.f32');

      let result: Awaited<ReturnType<typeof solveStress>>;
      try {
        result = await solveStress({
        path: modelPath,
        material,
        dxMm: a.dxMm,
        loads: (a.loads ?? []).map((l) => ({
          forceN: l.forceN,
          face: l.face
            ? { axis: l.face.axis as 'x' | 'y' | 'z', side: (l.face.side as 'min' | 'max') ?? 'min' }
            : undefined,
          atMm: l.atMm,
          radiusMm: l.radiusMm,
        })),
        includeSelfWeight,
        gravityMmPerS2: a.gravityMmPerS2,
        fixedFaces: [
          ...(a.supports ?? [])
            .filter((s) => s.face)
            .map((s) => ({ axis: s.face!.axis as 'x' | 'y' | 'z', side: (s.face!.side as 'min' | 'max') ?? 'min' })),
          ...(a.supports ?? [])
            .filter((s) => s.ground)
            .map(() => ({ axis: 'z' as const, side: 'min' as const })),
        ],
        fixedPoints: (a.supports ?? [])
          .filter((s) => s.atMm)
          .map((s) => ({ atMm: s.atMm!, radiusMm: s.radiusMm })),
        excludeFromReport: a.excludeFromReport ?? [],
        probeAtMm: a.probeAtMm,
        resultants: a.resultants?.map((r) => ({ axis: r.axis as 'x' | 'y' | 'z', atMm: r.atMm })),
        criticalDistanceMm: a.criticalDistanceMm,
        runConvergence: a.runConvergence,
        fieldPath,
        });
      } catch (error) {
        const message = String((error as Error)?.message ?? error);
        if (/SIGKILL|worker exited|out of memory|Killed/i.test(message)) {
          throw new Error(
            `simulate_stress OOM at dx ${a.dxMm ?? 'default'}mm on ${a.versionId}: the worker was killed, no field was produced. ` +
            `Retry with a coarser dx (>= 0.9 mm on this machine), thicken the thin member, or run it on a worker with more memory. ` +
            `This is an ENVIRONMENT limit, not a pass and not a geometry failure. Original: ${message}`,
          );
        }
        throw error;
      }
      if (result.refused) throw new Error(`simulate_stress refused ${a.versionId}: ${result.refused}`);
      const field = await readStressField(fieldPath);

      // The tiers. These factors are the colour scale's premise and NOT a safety
      // factor: the peak method under-reads at the declared distance, and the model
      // is isotropic while an FDM part's weakness is between layers.
      // Declared heuristics, not calibrated: `badFactor` is the divisor that produces the
      // allowable stress, so it is a DESIGN decision, not a colour knob. Named here and
      // echoed in the report's `method` block so a reader can see the premise
      // (2026-10-23 audit, FIX-B6).
      const warnFactor = 2.5;
      const badFactor = 1.5;
      const FACTOR_SOURCE = 'declared heuristic (strength/warn, strength/bad) — not calibrated; DESIGN §27.1';
      const attention = stressAttention({
        versionId: a.versionId,
        material,
        result,
        bbox,
        warnFactor,
        badFactor,
      });
      // HARNESS §11.14: a tool may not go silent. When the stress half certifies nothing
      // (sub-voxel members — the usual answer for the toy-balance parts), an empty field
      // reads as "all fine", which is the attention failure the principle forbids. The
      // geometry scan already knows the suspects, so hand them over instead.
      if (result.regionsTrustworthy === 0) {
        try {
          const scan = await (await ensurePythonWorker()).request<{ suspects?: GeometrySuspect[] }>(
            'scan_attention',
            { path: modelPath },
          );
          const suspects = scan.suspects ?? [];
          if (suspects.length > 0) {
            attention.layers.push(geometrySuspectLayer(a.versionId, bbox, suspects));
          }
        } catch {
          // A courtesy scan must never turn a stress run into a failure.
        }
      }
      const bad = result.regions.filter((r) => r.tier === 'bad' && r.trustworthy);
      const warn = result.regions.filter((r) => r.tier === 'warn' && r.trustworthy);
      const drifting = result.meshIndependence.verdict === 'drifting';
      // "ok" is impossible for an assumed material, an unchecked mesh, or a part whose
      // members are thinner than the voxel: the verdict may not be greener than its
      // premises (the rule check_printability follows for its built-in profile).
      const verdict =
        bad.length > 0
          ? 'overstressed'
          : drifting || warn.length > 0 || material.assumed || result.regionsTrustworthy === 0
            ? 'check'
            : 'ok';

      // The field is a PRODUCT, not just a reply: the panel draws it as a heatmap and
      // needs the per-sample values that would be noise in the model's context. They
      // travel in the run, in the same `attention.json` shape check_printability
      // writes, so the panel needs no second format and the picture cannot drift from
      // the digest (DECISION-LOG 2026-10-19).
      const delivery = stressDelivery({ material, result, warnFactor, badFactor });
      await run.json('report.json', {
        versionId: a.versionId,
        verdict,
        delivery,
        material,
        loadCase: result.loadCase,
        selfWeight: result.selfWeight,
        method: {
          dxMm: result.dxMm, criticalDistanceMm: result.criticalDistanceMm,
          // The factors decide the allowable stress; a reader must be able to see that they
          // are a declared heuristic, not a calibration (DESIGN §27.1).
          warnFactor, badFactor, factorSource: FACTOR_SOURCE,
        },
        checks: {
          equilibriumErrorPct: result.equilibriumErrorPct,
          energyBalancePct: result.energyBalancePct,
          meshIndependence: result.meshIndependence,
        },
        resultants: result.resultants,
        attention,
      });
      await run.json('attention.json', {
        id: attention.id,
        versionId: a.versionId,
        normalization: field.normalization,
        samples: field.samples,
      });
      await run.commit({
        status: verdict === 'ok' ? 'pass' : verdict === 'overstressed' ? 'fail' : 'check',
        // The DELIVERY half, not the display word: a stress run with no trustworthy
        // region is `difficult`, which `ok` could never express. `verdicts` is a list
        // (one per question), so the run carries the WORST of them.
        judgement: delivery.verdicts.some((v) => v.verdict === 'excluded') ? 'excluded'
          : delivery.verdicts.some((v) => v.verdict === 'difficult') ? 'difficult'
            : 'not-excluded',
        summary: `${material.id} · ${result.loadCase} · dx ${result.dxMm}mm · 峰值(声明深度) ${result.peakDeclaredDepthMPa}MPa · 可信热点 ${result.regionsTrustworthy}`,
        title: `应力分析 · ${a.versionId} · ${verdict}`,
        sourceVersionIds: [a.versionId],
        subject: `stress:${a.versionId}`,
        // U14: the request is what a re-run needs; the run store used to keep only the
        // answer. Additive field — old readers ignore it.
        request: { ...a },
      });

      const out: Record<string, unknown> = {
        versionId: a.versionId,
        verdict,
        // It was written to the run report but never to the REPLY, so "deliver against
        // `delivery`" was impossible: judge mode returned a verdict with no judgement.
        delivery: delivery as unknown as { [key: string]: Json },
        material: material as unknown as { [key: string]: Json },
        loadCase: result.loadCase,
        selfWeight: result.selfWeight as unknown as { [key: string]: Json },
        method: {
          solver: 'voxel-hex8-linear-elastic (numpy matrix-free CG, python/cad_worker/stress_fem.py)',
          warnFactor, badFactor, factorSource: FACTOR_SOURCE,
          dxMm: result.dxMm,
          gridCells: result.gridCells,
          solidCells: result.solidCells,
          freeDof: result.freeDof,
          cgIterations: result.cgIterations,
          cgResidualRel: result.cgResidualRel,
          criticalDistanceMm: result.criticalDistanceMm,
          effectiveSampleDistanceMm: result.effectiveDistanceMm,
          excludedCells: result.excludedCells,
          fieldPath,
        },
        // The schema declares these objects free-form, which infers `Record<string, JsonValue>`;
        // `meshIndependence` carries optional members (`Json | undefined`) and the resultants are
        // a typed interface, so both need the index signature. What reaches the model is the
        // JSON-serialised form, where an absent member is simply absent.
        checks: {
          equilibriumErrorPct: result.equilibriumErrorPct,
          energyBalancePct: result.energyBalancePct,
          reactionN: result.reactionN,
          appliedN: result.appliedN,
          meshIndependence: result.meshIndependence,
          displacementAtProbeMm: result.probeDisplacementMm,
        } as unknown as { [key: string]: Json },
        resultants: result.resultants as unknown as { [key: string]: Json }[],
        capability: {
          canReport: [
            'integrals: reaction, section force/moment/area/second moment, strain energy (equilibrium and energy balance are built-in self-checks)',
            'hot-spot locations with their extent and local wall thickness in cells (feature >= ~8 cells)',
            'surface stress per trustworthy region, extrapolated from the depth profile',
          ],
          cannotReport: [
            'the largest element stress (not convergent on a curved or notched boundary: 1.002 -> 1.184 under refinement)',
            'a safety factor (the peak method under-reads at the declared distance; the model is isotropic)',
            'layer-direction failure of a printed part, fatigue, creep, buckling, contact/Hertz, dynamics',
            'anything about a member thinner than the voxel: it is smeared into a thicker one, which reads stiff and safe',
          ],
          tiers: `warn above ${(material.strengthMPa / warnFactor).toFixed(2)} MPa, bad above ${(material.strengthMPa / badFactor).toFixed(2)} MPa (strength ${material.strengthMPa} MPa / ${warnFactor}, / ${badFactor}) — a colour scale, not a safety factor`,
        },
        attention,
      };
      // The two channels are separated STRUCTURALLY, not by convention: scan mode has no
      // verdict at all, so a risk map cannot be misread as a gate; judge mode has no
      // attention field, so a verdict cannot be mistaken for a fingerprint of where it
      // looked. Default = judge (the stricter half, DESIGN §25.7).
      const mode = a.mode ?? 'judge';
      if (mode === 'scan') {
        delete out.verdict;
        delete out.delivery;
      }
      if (mode === 'judge') {
        delete out.attention;
        // Same obligation as check_printability: judge mode trims the field, so it must
        // point somewhere runnable (HARNESS §11.14; 2026-10-23 audit, FIX-B3).
        out.nextLook = nextLookFor({
          source: 'stress',
          versionId: a.versionId,
          judgement: (delivery.verdicts.some((v) => v.verdict === 'excluded') ? 'excluded'
            : delivery.verdicts.some((v) => v.verdict === 'difficult') ? 'difficult'
              : 'not-excluded'),
        });
      }
      // `out` is assembled in a MODE-DEPENDENT shape (scan mode carries no verdict, judge
      // mode no field), so its static type is a record even though every key it can emit
      // is declared in `output.schema` and validated there at the boundary. The cast
      // bridges exactly that gap; it does not loosen what the caller receives.
      // `jsonSafe` normalises numpy's -0 (JSON cannot represent it losslessly) — without
      // it the whole tool call fails as "value is not lossless JSON".
      return jsonSafe(out) as any;
  }

  registerTool(defineTool({
    name: 'simulate_stress',
    description:
      'Static linear-elastic stress of a saved version (voxel hex8 FEM, matrix-free CG). You must declare the CASE — material, supports and loads — because "the stress" without one is not a number. ' +
      'SELF-WEIGHT IS A LOAD CASE NOW (2026-10-29): `includeSelfWeight` defaults to true and applies rho*g; `loads` is then optional. Use `supports: [{ground:true}]` for a part resting on the bed; ground is a HELD FACE, not a frictional/unilateral contact. `loadCase` reports gravity / service / combined; "gravity stress" / "structural overhang" is valid only when the reply says so. ' +
      'TRUST from this tool: the integrals (reaction, section force/moment, compliance, strain energy), the hot-spot LOCATIONS, and the surface stress recovered by extrapolating the depth profile inward from each hot spot. ' +
      'DO NOT ASK IT FOR "the largest element stress": there is no such field, because on a curved or notched boundary it grows without bound under refinement (measured 1.002 → 1.184, and fill-ratio weighting did not fix it). ' +
      'DO NOT read a tier or a peak as a safety factor: the model is isotropic, so an FDM part\'s layer-direction weakness — usually what breaks first — is invisible to it. ' +
      'Peaks are read at `criticalDistanceMm` inside the surface (a declared distance; the distance actually used comes back as effectiveSampleDistanceMm) — that declared-distance reading is the number to quote. A region\'s `surfaceExtrapolatedMPa` (the depth profile fitted out to the surface) is a HIGHER estimate and is only quoted when it passes BOTH its own fit check and a cross-resolution check (`extrapolationCrossResolutionPct`), because a good fit R^2 is not sufficient: on a fillet the fit looked fine (R^2 0.90) while the value moved 17% between grids. Every region also carries the wall thickness it tunnels through in cells and a `trustworthy` flag with `whyUntrustworthy`; an untrustworthy region means the position/value may not be quoted — refine dxMm. ' +
      'Deliver against `delivery` (excluded / difficult / not-excluded, with witnesses), NOT against `verdict`: a missing number is not a pass, and the geometry suspects in `attention` are DETECTION (where to look), never delivery evidence. ' +
      'THIS TOOL IS NEVER SILENT: when it cannot certify any region it still returns a `geometry-suspects` layer — the reentrant corners already known from the geometry scan, labelled as geometry and NOT as stress — so a run always says where to look next (HARNESS §11.14). ' +
      'A part whose members are thinner than the voxel cannot be certified at any affordable dxMm — the report then says so (verdict check, zero trustworthy regions) instead of drawing an authoritative-looking heatmap. ' +
      'LOAD-BEARING THIN WALL is a structural-policy decision (1.6 mm here), separate from check_printability\'s FDM 1.2 mm screen; a designException records the structural decision and does NOT waive printability. ' +
      'Run it once per load case, and again after any change to the material, the supports or the geometry: comparing two versions under the SAME case is the re-check.',
    parameters: {
      versionId: { type: 'string', required: true, description: 'Saved version id to analyse, e.g. "v050".' },
      loads: {
        type: 'array',
        description: 'The EXTERNAL load case. Optional when `includeSelfWeight` is true; at least one of `loads` / self-weight is required. Each entry is a force in N applied either to a whole bounding-box face or to the nodes within radiusMm of atMm.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            forceN: { type: 'array', required: true, items: { type: 'number' }, description: 'Force [fx,fy,fz] in N (mm / N / MPa units throughout).' },
            face: {
              type: 'object', additionalProperties: false,
              description: 'Spread the force over a bounding-box face, e.g. a weight sitting on a pan.',
              properties: {
                axis: { type: 'string', required: true, description: 'x | y | z' },
                side: { type: 'string', description: '"min" (default) or "max".' },
              },
            },
            atMm: { type: 'array', items: { type: 'number' }, description: 'Apply near this point in mm instead of on a face.' },
            radiusMm: { type: 'number', description: 'Radius around atMm that shares the force. Default 1.5 cells.' },
          },
        },
      },
      supports: {
        type: 'array',
        description: 'Where the part is held. A face locks the outermost node layer; atMm locks the nodes within radiusMm (e.g. a knife edge resting on a pin); `ground: true` holds the lowest z face (a part resting on the bed). An unsupported load is a rigid-body mode and is REFUSED, not fudged. Ground is a HELD FACE, not a frictional or unilateral contact.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            face: {
              type: 'object', additionalProperties: false,
              properties: {
                axis: { type: 'string', required: true, description: 'x | y | z' },
                side: { type: 'string', description: '"min" (default) or "max".' },
              },
            },
            atMm: { type: 'array', items: { type: 'number' }, description: 'Lock the nodes near this point.' },
            radiusMm: { type: 'number', description: 'Radius around atMm. Default 1.5 cells.' },
            ground: { type: 'boolean', description: 'Hold the lowest z face as a bed/ground support. Equivalent to face {axis:"z",side:"min"}; a HELD FACE, not a contact law.' },
          },
        },
      },
      mode: {
        type: 'string',
        enum: ['judge', 'scan', 'both'],
        description: '"judge" (default) returns ONLY the delivery judgement; "scan" returns ONLY the attention field and NO verdict, because a risk map must never be read as a gate; "both" returns the two halves as separate keys. The default is the stricter half (DESIGN §25.7).',
      },
      excludeFromReport: {
        type: 'array',
        description: 'Cells to drop from the reported field, peaks, regions and percentiles — for SUPPORT and LOAD patches, whose stress is an artifact of the idealisation (a clamped patch is not a knife edge on a pin). The excluded cell count comes back in method.excludedCells, so the exclusion is declared rather than silent.',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            atMm: { type: 'array', required: true, items: { type: 'number' } },
            radiusMm: { type: 'number', description: 'Default 2 cells.' },
          },
        },
      },
      materialIds: { type: 'array', items: { type: 'string' }, description: 'Shipped materials, e.g. ["fdm-pla"]. The strength behind the tiers is the LAYER-ADHESION band, not the bulk figure. Omit (with materialJson) for your own; the built-in is marked assumed.' },
      materialJson: { type: 'string', description: 'Inline material: {"id","name","youngModulusMPa","poissonRatio","strengthMPa","densityKgPerM3"}. `densityKgPerM3` is required when includeSelfWeight is true. Use for a filament you have data for.' },
      dxMm: { type: 'number', description: 'Voxel size in mm. Default: 8 cells across the thinnest dimension. Halving it costs ~8x. A hot spot thinner than ~8 cells needs a finer grid before its position is trustworthy.' },
      includeSelfWeight: { type: 'boolean', description: 'Include the body force rho*g (default true). Requires the material density; a gravity-only case is valid as long as `supports` is given. Set false to reproduce an external-load-only result.' },
      gravityMmPerS2: { type: 'array', items: { type: 'number' }, description: 'Gravity vector [gx,gy,gz] in mm/s^2 (default [0,0,-9810], -z is down). Only used when includeSelfWeight is true.' },
      criticalDistanceMm: { type: 'number', description: 'Distance inside the surface at which peaks are read. Default 1.0 mm (the grid cannot sample closer than one cell; the distance actually used comes back as effectiveSampleDistanceMm).' },
      probeAtMm: { type: 'array', items: { type: 'number' }, description: 'Watch this point: report its displacement, e.g. a pan centre or a beam tip.' },
      resultants: {
        type: 'array',
        description: 'Section resultants to integrate — the trustworthy half of this tool: axial force, shear, bending moment, plus the section area and its second moment so an analytic check can be closed on a profile too complex to hand-compute. Place the cut AWAY from a support: a cut through the support patch swallows part of the reaction.',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            axis: { type: 'string', required: true, description: 'Cut normal: x | y | z' },
            atMm: { type: 'number', required: true, description: 'Position of the cut along that axis, mm.' },
          },
        },
      },
      runConvergence: { type: 'boolean', description: 'Also solve a coarser grid and report the deltas (default true; costs ~30% more). A drifting verdict means refine before quoting.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          versionId: { type: 'string', required: true },
          // Mode-trimmed below exactly like check_printability: judge drops `attention`,
          // scan drops `verdict`+`delivery`. A static required list made BOTH modes
          // fail, so the default call was broken. The run record keeps both halves.
          nextLook: {
            type: 'array',
            description: 'Present in judge mode: RUNNABLE next observations ({tool, args, why}) — judge trims the per-sample field on purpose, so the verdict must still say where to look (HARNESS §11.14).',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                tool: { type: 'string', required: true },
                args: { type: 'object', required: true, additionalProperties: true },
                why: { type: 'string', required: true },
              },
            },
          },
          verdict: { type: 'string', description: '"ok" | "check" | "overstressed" (absent in scan mode) — a SUMMARY for a human, NOT the delivery form. Deliver against `delivery` (excluded / difficult / not-excluded), which is the two-or-three-valued judgement with witnesses.' },
          delivery: { type: 'object', additionalProperties: true, description: 'The delivery discipline: an allowable-stress requirement and a three-valued verdict — "excluded" (a witness contradicts it), "difficult" (the bounds straddle it), "not-excluded" (no counter-example; NEVER "ok"); plus `unevaluable` for numbers this mesh cannot decide. DETECTION IS NOT DELIVERY: the geometry suspects live in `attention`, never as witnesses here.' },
          material: { type: 'object', required: true, additionalProperties: true },
          loadCase: { type: 'string', required: true, description: '"gravity" (self-weight only), "service" (external loads only), or "combined" (both). The solver reports what it actually applied, not what the caller intended.' },
          selfWeight: { type: 'object', required: true, additionalProperties: true, description: 'Body-force premise: included, densityKgPerM3, gravityMmPerS2 and totalWeightN. totalWeightN is rho*V*g; it is not a stress and not a safety factor.' },
          method: { type: 'object', required: true, additionalProperties: true, description: 'What was actually solved: grid, degrees of freedom, CG iterations and residual, the sampling distance, the field file, how many cells the report excluded. A result without this is not reproducible.' },
          checks: { type: 'object', required: true, additionalProperties: true, description: 'Self-checks that do not need the answer to be right: equilibrium residual, strain-energy balance, mesh-independence deltas.' },
          resultants: { type: 'array', required: true, items: { type: 'object', additionalProperties: true } },
          capability: { type: 'object', required: true, additionalProperties: true, description: 'What this run may and may not be used to claim.' },
          attention: {
            type: 'object', additionalProperties: false,
            description: 'Where to LOOK, not what to conclude (absent in judge mode): one field per quantity, each with peaks, regions and a runnable next observation. The panel draws each layer as a heatmap from the same object — the picture and this digest cannot drift apart. Read an empty layer as "nothing found here", never as "clean".',
            properties: {
              id: { type: 'string', required: true, description: 'version + tool + the parameters that change the numbers: a picture may not outlive the case it describes.' },
              layers: {
                type: 'array', required: true,
                items: {
                  type: 'object', additionalProperties: false,
                  properties: {
                    id: { type: 'string', required: true, description: '"von-mises".' },
                    quantity: { type: 'string', required: true, description: 'The physical quantity, named honestly: "von-mises-stress".' },
                    units: { type: 'string', required: true },
                    direction: { type: 'string', required: true, description: 'How to read the colour ramp: "larger-is-worse".' },
                    domain: { type: 'object', required: true, additionalProperties: true },
                    normalization: { type: 'object', required: true, additionalProperties: true, description: 'Where the colour scale comes from: the declared material strength and its factors. Without it a heatmap is decoration.' },
                    stats: { type: 'object', required: true, additionalProperties: true },
                    peaks: {
                      type: 'array', required: true,
                      description: 'Local extremes, few and precise — the index into the picture. Each was sampled at the declared distance inside the surface.',
                      items: {
                        type: 'object', additionalProperties: false,
                        properties: {
                          atMm: { type: 'array', required: true, items: { type: 'number' } },
                          value: { type: 'number', required: true },
                          normalMm: { type: 'array', items: { type: 'number' } },
                          evidence: { type: 'string', required: true },
                          probe: {
                            type: 'object', required: true, additionalProperties: false,
                            properties: {
                              tool: { type: 'string', required: true },
                              args: { type: 'object', required: true, additionalProperties: true, description: 'Ready to pass to that tool (versionId already filled in).' },
                            },
                          },
                        },
                      },
                    },
                    regions: {
                      type: 'array', required: true,
                      description: 'Connected areas above a tier, with a bbox, the wall thickness in cells and a ready render command.',
                      items: {
                        // The region carries its own evidence (volumeMm3, peak depth,
                        // extrapolation R², trustworthy/whyUntrustworthy, …). It is the
                        // point of the field, so the schema must not close it.
                        type: 'object', additionalProperties: true,
                        properties: {
                          tier: { type: 'string', required: true, description: '"warn" | "bad".' },
                          areaMm2: { type: 'number', required: true, description: 'Projected surface patch (volume / mean depth), not a measured surface area — see domain.regionAreaIs.' },
                          atMm: { type: 'array', required: true, items: { type: 'number' } },
                          bboxMm: { type: 'array', required: true, items: { type: 'array', items: { type: 'number' } } },
                          look: {
                            type: 'object', required: true, additionalProperties: false,
                            properties: {
                              tool: { type: 'string', required: true },
                              args: { type: 'object', required: true, additionalProperties: true },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 600_000,
    async execute(args: unknown, exec: unknown) {
      return runStressJob(args as StressToolArgs, await allStores(exec));
    },
  }), { id: 'cad_simulate', action: 'stress' });

  // --- scan_stress_hotspots: 重力基热点扫描（detection，不是交付判定）--------
  //
  // 2026-11-26: “找热点”和“判强度”是两件事。线性模型里 1g 与 100g 的应力场只差一个
  // 常数，热点位置不变；所以 1g 就够，高倍重力不增加位置信息。这个工具跑 ±X/±Y/±Z
  // 六个重力方向，把跨方向重复出现的峰值聚类，输出“该看哪里”。它故意没有 verdict /
  // delivery 字段：风险图不能被当成闸门（DESIGN §25.7）。
  registerTool(defineTool({
    name: 'scan_stress_hotspots',
    description:
      'Gravity hot-spot scan of a saved version: six unit-gravity directions (±X/±Y/±Z), one linear-elastic solve each, then cluster the peaks that recur. ' +
      'This is DETECTION, not a verdict — the output has no verdict/delivery field, because "where to look" is not "is it strong enough". ' +
      '1g is enough: the field is linear in the load, so the LOCATION of a hot spot does not move with magnitude; high-g would only scale the number. ' +
      'The default dxMm is coarse (thinnest bbox span / 8, clamped to 0.8–2.0 mm); a thin feature (a 0.8 mm hub ring, a D-flat edge) needs a finer dxMm explicitly. ' +
      'It does NOT model contact/Hertz, preload, fatigue/creep or layer-direction failure, and gravity is a BODY force: a pure torque path needs an explicit service load and simulate_stress. ' +
      'Use it to pick the coordinates, then run cad_simulate({ action: "stress" }) with a declared case before judging.',
    parameters: {
      versionId: { type: 'string', required: true, description: 'Saved version id, e.g. "v061".' },
      supportsFrom: {
        type: 'string',
        description: '"explicit" (default) uses `supports`; "assembly" derives them from the structural joints in assembly/assembly.json (revolute/fixed/pin, then contact seats). With "assembly", do not pass `supports`; pass `part` when the version is placed more than once.',
      },
      part: { type: 'string', description: 'Assembly instance id (e.g. "spool3"). Required for supportsFrom:"assembly" when the version has several placements.' },
      designException: {
        type: 'object', additionalProperties: true,
        description: 'Self-signed design decision for a load-bearing thin wall (STRUCTURAL policy, 1.6 mm — not the FDM printability 1.2 mm screen; it does not waive printability): featureId, versionId, measuredMm, requiredMm, loadCase, whyThisDimension, whyNotLarger (a concrete conflict; "none" is invalid), residualRisk, inspection, userSummary, reportedToUser:true, signedBy:"agent"|"user". The userSummary MUST appear in your reply. A finer mesh/submodel does NOT replace this.',
      },
      supports: {
        type: 'array',
        description: 'Where the part is held; the same support forms simulate_stress accepts. Required for supportsFrom:"explicit" (default); omitted when supportsFrom:"assembly".',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            face: { type: 'object', additionalProperties: false, properties: { axis: { type: 'string', required: true, description: 'x | y | z' }, side: { type: 'string', description: '"min" (default) or "max"' } } },
            atMm: { type: 'array', items: { type: 'number' }, description: 'Lock the nodes within radiusMm of this point.' },
            radiusMm: { type: 'number', description: 'Radius around atMm. Default 1.5 cells.' },
            ground: { type: 'boolean', description: 'Hold the lowest z face (bed/ground).' },
          },
        },
      },
      materialIds: { type: 'array', items: { type: 'string' }, description: 'Shipped materials, e.g. ["fdm-pla"]. Default fdm-pla.' },
      materialJson: { type: 'string', description: 'Inline material; densityKgPerM3 is required for self-weight.' },
      directions: {
        type: 'array',
        description: 'Gravity vectors to sweep (mm/s^2). Default six ±axis directions at 1g. Pass fewer for a quick look; the labels become d1..dN in `cases`.',
        items: { type: 'array', items: { type: 'number' } },
      },
      dxMm: { type: 'number', description: 'Voxel size. Default: thinnest bbox span / 8, clamped to 0.8–2.0 mm. Coarse by design; refine the top hot spots separately.' },
      criticalDistanceMm: { type: 'number', description: 'Distance inside the surface at which peaks are read. Default 1.0 mm.' },
      clusterRadiusMm: { type: 'number', description: 'Peaks within this distance belong to one cluster. Default max(1.5, 2.5*dxMm).' },
      maxHotspots: { type: 'number', description: 'Maximum clusters returned. Default 12.' },
      excludeFromReport: {
        type: 'array',
        description: 'Support/load patches to drop from the reported peaks (their stress is the idealisation\'s).',
        items: { type: 'object', additionalProperties: false, properties: { atMm: { type: 'array', required: true, items: { type: 'number' } }, radiusMm: { type: 'number' } } },
      },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          versionId: { type: 'string', required: true },
          supportSource: { type: 'string', required: true, description: '"explicit" or "assembly".' },
          supports: {
            type: 'array', required: true,
            description: 'The supports actually used, with the interface that supplied each one.',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                atMm: { type: 'array', items: { type: 'number' } },
                atWorldMm: { type: 'array', items: { type: 'number' } },
                radiusMm: { type: 'number' },
                face: { type: 'object', additionalProperties: true },
                ground: { type: 'boolean' },
                source: { type: 'string' },
              },
            },
          },
          supportWarnings: { type: 'array', items: { type: 'string' } },
          blocked: { type: 'boolean', description: 'True when a load-bearing thin wall stopped the scan; no stress field was produced.' },
          blockedReason: { type: 'string' },
          designException: { type: 'object', additionalProperties: true, description: 'The signed design decision that allowed the block to be recorded (not cleared).' },
          userSummary: { type: 'string', description: 'The sentence the agent MUST report to the user.' },
          hotspots: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                atMm: { type: 'array', required: true, items: { type: 'number' } },
                bboxMm: { type: 'array', required: true, items: { type: 'array', items: { type: 'number' } } },
                persistence: { type: 'number', required: true },
                directions: { type: 'array', required: true, items: { type: 'string' } },
                maxPeakMPa: { type: 'number', required: true },
                maxPeakDirection: { type: 'string', required: true },
                meanPeakMPa: { type: 'number', required: true },
                peakCount: { type: 'number', required: true },
                distanceToSupportMm: { type: 'number' },
                nearSupport: { type: 'boolean' },
              },
            },
          },
          cases: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                label: { type: 'string', required: true },
                gravityMmPerS2: { type: 'array', required: true, items: { type: 'number' } },
                loadCase: { type: 'string', required: true },
                dxMm: { type: 'number', required: true },
                solidCells: { type: 'number', required: true },
                peakCount: { type: 'number', required: true },
                peakMPa: { type: 'number', required: true },
                atMm: { type: 'array', items: { type: 'number' } },
                durationMs: { type: 'number', required: true },
              },
            },
          },
          method: { type: 'object', required: true, additionalProperties: true },
          capability: { type: 'object', required: true, additionalProperties: true },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: 900_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        versionId: string;
        supportsFrom?: 'explicit' | 'assembly';
        part?: string;
        designException?: Record<string, unknown>;
        supports?: { face?: { axis: string; side?: string }; atMm?: number[]; radiusMm?: number; ground?: boolean }[];
        materialIds?: string[];
        materialJson?: string;
        directions?: number[][];
        dxMm?: number;
        criticalDistanceMm?: number;
        clusterRadiusMm?: number;
        maxHotspots?: number;
        excludeFromReport?: { atMm: number[]; radiusMm?: number }[];
      };
      const { store, cwd } = await allStores(exec);
      const modelPath = join(store.root, 'versions', a.versionId, 'model.stl');
      if (!existsSync(modelPath)) throw new Error(await versionNotFound(store, a.versionId));
      const material = resolveStressMaterial(a.materialJson, a.materialIds);
      if (!(material.densityKgPerM3 && material.densityKgPerM3 > 0)) {
        throw new Error('scan_stress_hotspots: material densityKgPerM3 is required for a self-weight scan');
      }
      const bb = boundingBoxOf(parseBinaryStl(await readFile(modelPath)));
      const spans = [0, 1, 2]
        .map((i) => bb.max[i]! - bb.min[i]!)
        .filter((v) => Number.isFinite(v) && v > 0);
      const thinnest = spans.length ? Math.min(...spans) : 1;
      const dxMm = a.dxMm ?? Math.max(0.8, Math.min(2, thinnest / 8));

      const supportsFrom = a.supportsFrom ?? 'explicit';
      let supports = a.supports ?? [];
      const supportSource = supportsFrom === 'assembly' ? 'assembly' : 'explicit';
      let supportWarnings: string[] = [];
      let value: Awaited<ReturnType<typeof scanStressHotspots>>;
      try {
      if (supportsFrom === 'assembly') {
        if (supports.length > 0) {
          throw argError('scan_stress_hotspots', 'supports',
            'is set together with supportsFrom:"assembly" — pick one',
            'omit supports to derive them from the assembly, or pass supportsFrom:"explicit"',
            { received: { supportsFrom, supports } });
        }
        const derived = await deriveAssemblySupports(store, {
          versionId: a.versionId,
          partId: a.part,
          workspace: cwd,
          dataRoot: store.root,
          radiusHintMm: Math.max(2, Math.min(12, thinnest / 3)),
          dxMm,
        });
        supports = derived.supports.map((s) => ({ atMm: s.atMm, radiusMm: s.radiusMm, source: s.source }));
        supportWarnings = derived.warnings;
        (supportWarnings as string[]).unshift(
          `supports derived for ${derived.partId} (ground ${derived.groundId}) from ${derived.manifestPath}`,
        );
      }
      const supportCount = supports.filter((s) => s.face || s.ground || Array.isArray(s.atMm)).length;
      if (supportCount === 0) {
        throw argError('scan_stress_hotspots', 'supports', 'is empty — the solve would be a rigid-body mode',
          'declare at least one support: {face:{axis:"z",side:"min"}}, {ground:true}, or {atMm:[x,y,z], radiusMm}, or pass supportsFrom:"assembly"',
          { received: supports });
      }
      value = await scanStressHotspots({
        versionId: a.versionId,
        modelPath,
        material,
        dxMm,
        directions: a.directions?.length
          ? a.directions.map((g, i) => ({ label: `d${i + 1}`, gravityMmPerS2: g }))
          : undefined,
        criticalDistanceMm: a.criticalDistanceMm,
        clusterRadiusMm: a.clusterRadiusMm,
        maxHotspots: a.maxHotspots,
        excludeFromReport: a.excludeFromReport ?? [],
        fixedFaces: [
          ...supports.filter((s) => s.face).map((s) => ({ axis: s.face!.axis as 'x' | 'y' | 'z', side: (s.face!.side as 'min' | 'max') ?? 'min' })),
          ...supports.filter((s) => s.ground).map(() => ({ axis: 'z' as const, side: 'min' as const })),
        ],
        fixedPoints: supports.filter((s) => s.atMm).map((s) => ({ atMm: s.atMm!, radiusMm: s.radiusMm })),
      });
      } catch (error) {
        if (!(error instanceof ThinWallError)) throw error;
        if (error.kind === 'resolution') {
          throw new Error(
            `scan_stress_hotspots: ${error.featureId} at [${error.atMm.map((v) => v.toFixed(2)).join(', ')}] ` +
            `has a ${error.wallMm.toFixed(2)} mm wall, below 2*dx (${error.requiredMm.toFixed(2)} mm). ` +
            'This is a RESOLUTION limit, not a design decision: use dx <= wall/2 or a submodel; a designException does not apply.',
          );
        }
        if (!a.designException) {
          throw new Error(thinWallBlockMessage({
            featureId: error.featureId,
            atMm: error.atMm,
            measuredMm: error.wallMm,
            requiredMm: error.requiredMm,
            policy: `policy minimum ${MIN_LOAD_BEARING_WALL_MM} mm`,
          }));
        }
        const issues = validateDesignException(a.designException, a.versionId);
        const claimed = Number((a.designException as { measuredMm?: number }).measuredMm);
        if (Number.isFinite(claimed) && Math.abs(claimed - error.wallMm) > Math.max(0.2, 0.25 * error.wallMm)) {
          issues.push(
            `measuredMm ${claimed} does not match the measured wall ${error.wallMm.toFixed(2)} mm ` +
            `(tolerance ${Math.max(0.2, 0.25 * error.wallMm).toFixed(2)} mm)`,
          );
        }
        if (issues.length > 0) {
          throw new Error(
            `designException invalid:\n- ${issues.join('\n- ')}\n\n` +
            thinWallBlockMessage({
              featureId: error.featureId,
              atMm: error.atMm,
              measuredMm: error.wallMm,
              requiredMm: error.requiredMm,
              policy: `policy minimum ${MIN_LOAD_BEARING_WALL_MM} mm`,
            }),
          );
        }
        const ex = a.designException as { userSummary: string };
        return jsonSafe({
          versionId: a.versionId,
          supportSource,
          supports: [],
          ...(supportWarnings.length ? { supportWarnings } : {}),
          blocked: true,
          blockedReason: `load-bearing thin wall ${error.wallMm.toFixed(2)} mm < ${error.requiredMm.toFixed(2)} mm at [${error.atMm.map((v) => v.toFixed(2)).join(', ')}]`,
          designException: a.designException,
          userSummary: ex.userSummary,
          hotspots: [],
          cases: [],
          method: {
            dxMm,
            clusterRadiusMm: a.clusterRadiusMm ?? 0,
            criticalDistanceMm: a.criticalDistanceMm ?? 1,
            caseCount: 0,
            totalDurationMs: 0,
            note: 'no stress solve: the load-bearing wall is below the declared structural minimum; the designException records the decision, it does not certify the wall.',
          },
          capability: {
            mayClaim: [],
            mayNotClaim: ['the thin wall was not stress-solved; the exception is a design decision, not a strength result'],
          },
        }) as any;
      }
      // jsonSafe: numpy's -0 is not lossless JSON; the same normalisation the stress tool uses.
      return jsonSafe({
        ...value,
        supportSource,
        supports: supports.map((s) => ({
          ...(Array.isArray(s.atMm) ? { atMm: s.atMm } : {}),
          ...(Array.isArray((s as { atWorldMm?: number[] }).atWorldMm) ? { atWorldMm: (s as { atWorldMm?: number[] }).atWorldMm } : {}),
          ...(typeof s.radiusMm === 'number' ? { radiusMm: s.radiusMm } : {}),
          ...(s.face ? { face: s.face } : {}),
          ...(s.ground ? { ground: true } : {}),
          source: supportSource === 'assembly' ? ((s as { source?: string }).source ?? 'assembly') : 'caller',
        })),
        ...(supportWarnings.length ? { supportWarnings } : {}),
        cases: value.cases.map((c) => ({ ...c, atMm: c.atMm ?? undefined })),
      }) as any;
    },
  }), { id: 'cad_simulate', action: 'hotspots' });

  // --- scan_attention: 把注意力指向可能出错的几何（HARNESS §11.14）------------
  //
  // 这个工具不判"能不能造"、不排序、不给结论。它回答的是"我该看哪里"：网格表示层
  // 的问题（不闭合、多个体）与几何层的应力集中起点（内凹尖角——法向夹角越大，
  // 材料侧凹角越尖）。每条 suspect 都带坐标、包围盒与一条可执行的观测命令，因为
  // 一个没有位置的告警等于把找缺陷的活退回给使用者。判定留给设计者。
  registerTool(defineTool({
    name: 'scan_attention',
    description:
      'Where to LOOK on a saved version — not a verdict. Mesh health (watertight, body count) plus ' +
      'REENTRANT CORNERS: concave edges whose face normals turn by more than `concaveMinDeg` (default 100°), ' +
      'chained and located. θ=90° is an ordinary T-junction (not reported); θ=135° is a 45° V-notch; ' +
      'θ→180° is a knife slit. Plus MESH HEALTH (multi-body / non-manifold / degenerate) and NON-PLANAR ' +
      'CLOSED SHARP LOOPS (`boolean-seam`, 80° edges): a curved/angled boolean seam, the trace a missed ' +
      'difference/union often leaves. Flat hole rims and 90° pocket rims are excluded on purpose, so a ' +
      'molecule with many bond necks does not flood the list; at most 8 seams are returned, the count is in stats. ' +
      'A notch is where printed parts initiate cracks, so each one comes back with a coordinate, a bbox and ' +
      'a runnable next observation. Run it on a new part, and again after any geometry change: it is how a ' +
      'fix is shown to have worked (the repaired part must go quiet).',
    parameters: {
      versionId: { type: 'string', required: true, description: 'Saved version id to scan, e.g. "v012".' },
      concaveMinDeg: { type: 'number', description: 'Report concave edges sharper than this face-normal angle. Default 100 (just past a right angle).' },
      minChainMm: { type: 'number', description: 'Ignore chained edges shorter than this, mm. Default 0.5.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          versionId: { type: 'string', required: true },
          stats: { type: 'object', required: true, additionalProperties: true },
          suspects: {
            type: 'array', required: true,
            description: 'Places to look, worst first. Never a ranking of the part, never a pass/fail.',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                kind: { type: 'string', required: true, description: '"reentrant-corner" | "degenerate-faces" | "non-manifold" | "multi-body" | "boolean-seam".' },
                where: {
                  type: 'object', required: true, additionalProperties: false,
                  properties: {
                    atMm: { type: 'array', items: { type: 'number' } },
                    bboxMm: { type: 'array', required: true, items: { type: 'array', items: { type: 'number' } } },
                  },
                },
                why: { type: 'string', required: true, description: 'The evidence, with numbers.' },
                severity: { type: 'string', required: true, description: '"likely-defect" | "look".' },
                look: {
                  type: 'object', additionalProperties: false,
                  properties: {
                    tool: { type: 'string', required: true },
                    args: { type: 'object', required: true, additionalProperties: true },
                  },
                },
              },
            },
          },
        },
      },
      render: (_args: unknown, value: any) => [{
        type: 'text',
        text: [
          `scan_attention ${value.versionId} — faces ${value.stats?.faces} · watertight ${value.stats?.watertight} · bodies ${value.stats?.bodies}`,
          ...(value.suspects ?? []).map((s: any) =>
            `  [${s.severity}] ${s.kind} @ ${JSON.stringify(s.where?.atMm ?? s.where?.bboxMm)} — ${s.why}`),
          ...((value.suspects ?? []).length === 0 ? ['  （无可疑处）'] : []),
        ].join('\n'),
      }],
    },
    timeoutMs: 120_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as { versionId: string; concaveMinDeg?: number; minChainMm?: number };
      const { store } = await allStores(exec);
      if (!existsSync(join(store.root, 'versions', a.versionId, 'model.stl'))) {
        throw new Error(await versionNotFound(store, a.versionId));
      }
      return scanAttention(store, a);
    },
  }), { id: 'cad_inspect', action: 'attention' });

  // --- delivery_audit: 交付前的"证据体检"（DESIGN §23）------------------------
  //
  // microscope5 的教训：过期证据、红牌运行、未验证版本、契约缺机构接口、
  // 重复运行——这些事实全都在语料里，但**没有任何一处把它们摆在一起**，于是
  // 交付时没人看见。本工具一次读三个 store（+ 装配清单）算出结论。
  registerTool(defineTool({
    name: 'delivery_audit',
    description:
      'Audit the corpus before delivering: failing runs that are still the newest of their kind, ' +
      'parts whose newest version no run ever checked, runs citing superseded geometry (stale evidence), ' +
      'contract gaps (e.g. no motion-clearance interface while the assembly has several parts), ' +
      'contract nodes pointing at replaced versions, repeated runs that add no information, and mesh files ' +
      'on disk that NO version accounts for (a part written straight to a file never reaches the panel or any ' +
      'tool — a human cannot see it). ' +
      'Run this BEFORE any delivery claim; a blocked verdict means the corpus itself contradicts the claim.',
    parameters: {
      manifestPath: {
        type: 'string',
        description: 'Assembly manifest to audit against. Defaults to assembly/assembly.json in the session workspace.',
      },
      claims: {
        type: 'array',
        description: 'Delivery CLAIMS to back with evidence: {kind, statement}. kind is strength | motion | retention | assembly | manufacturability | appearance | review | flow. A claim with no fresh run of the kind it needs is reported as claim-without-evidence (blocked). Omit it and the audit declines to judge any delivery claim — it only says whether the CORPUS is coherent.',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            kind: { type: 'string', required: true, description: 'strength | motion | assembly | manufacturability | appearance | review | flow' },
            statement: { type: 'string', required: true, description: 'The claim in words, e.g. "the beam carries 80 g without yielding".' },
          },
        },
      },
      scanPaths: {
        type: 'array',
        description: 'Workspace-relative roots scanned for mesh files no version accounts for. Default ["."] (whole workspace, skipping the corpus, nested projects and common build dirs); pass [] to disable. A found file NEWER than the newest version is blocked — register it with import_part or declare it exempt.',
        items: { type: 'string' },
      },
      exempt: {
        type: 'array',
        description: 'Declared exceptions for files intentionally left as files (e.g. bought/reference geometry): {path, reason}. Reported as info, never blocked, and the reason is echoed. Use it instead of narrowing scanPaths when the file is a legitimate non-version.',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            path: { type: 'string', required: true, description: 'Workspace-relative file or directory.' },
            reason: { type: 'string', required: true, description: 'Why this file is not a version (e.g. "reference STL from the vendor").' },
          },
        },
      },
      visualReview: {
        type: 'string',
        enum: ['required', 'off'],
        description: 'Per-version AGENT visual review gate. "required" (default): every printed part in the assembly must have a fresh top+iso review of the EXACT version (review_visual), or delivery is blocked. This is the agent looking, NOT human acceptance; human review is a separate, decision-scoped request. "off" is a declared opt-out for legacy/bench corpora and is reported as info.',
      },
      designExceptions: {
        type: 'array',
        description: 'Self-signed design decisions for STRUCTURAL load-bearing thin walls (1.6 mm policy), not the FDM printability screen. Each is validated: empty/boilerplate fields, whyNotLarger:"none", reportedToUser:false, or measured>=required -> blocked. A complete one is echoed as info with its userSummary; it records the decision, it does not clear the thin wall or waive printability.',
        items: { type: 'object', additionalProperties: true },
      },
      includeDetails: {
        type: 'boolean',
        description: 'Facade only: return every finding and evidence list. Default false — the facade keeps all blocked findings, caps warn/info and the run/version lists at maxItems, and reports *Omitted.',
      },
      maxItems: {
        type: 'integer',
        description: 'Facade only: items kept per finding/evidence list by default (1–100; default 10). Ignored when includeDetails is true.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          verdict: { type: 'string', required: true, description: '"excluded" | "difficult" | "not-excluded" (canonical since 2026-10-20; was blocked/attention/ok).' },
          judgement: { type: 'string', required: true, description: 'The canonical judgement for management: excluded | difficult | not-excluded. Read THIS, not `verdict`, when deciding whether something is excluded (src/shared/judgement.ts).' },
          findings: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                severity: { type: 'string', required: true },
                code: { type: 'string', required: true },
                detail: { type: 'string', required: true },
              },
            },
          },
          summary: { type: 'string', required: true },
          versions: { type: 'object', required: true, additionalProperties: true },
          parts: { type: 'object', required: true, additionalProperties: true },
          runs: { type: 'object', required: true, additionalProperties: true },
          contract: { type: 'object', required: true, additionalProperties: true },
          brief: {
            type: 'object', additionalProperties: true,
            description: 'Kickoff alignment from assembly.json `brief`: {present, processes[], verify[], assumed[{item, kind}]}. null = no manifest; present:false = manifest without a brief.',
          },
          unregistered: { type: 'object', required: true, additionalProperties: true, description: 'Mesh files on disk that no version accounts for: {scanned, files[], exempt[], missingExempt[], truncated}.' },
          visual: { type: 'object', required: true, additionalProperties: true, description: 'Per-version visual-review gate: {required, checked, missing[], stale[]}.' },
        },
      },
      render: (_args: unknown, value: any) => [{
        type: 'text',
        text: [
          // Canonical vocabulary (src/shared/judgement.ts): the render still compared
          // the retired words, so a corpus with a blocked finding printed "✓ OK".
          `${value.verdict === 'excluded' ? '❌ BLOCKED' : value.verdict === 'difficult' ? '⚠ DIFFICULT' : '✓ NOT-EXCLUDED'} — ${value.summary}`,
          ...(value.findings ?? []).map((f: any) => `  [${f.severity}] ${f.code}: ${f.detail}`),
        ].join('\n'),
      }],
    },
    timeoutMs: 60_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        manifestPath?: string;
        claims?: import('./delivery-audit.ts').DeliveryClaim[];
        scanPaths?: string[];
        exempt?: { path: string; reason: string }[];
        visualReview?: 'required' | 'off';
        designExceptions?: import('./design-exceptions.ts').DesignException[];
      };
      const project = await allStores(exec);
      const value = await deliveryAuditValue(project, a);
      // Persist the audit as delivery evidence. The observer reads this
      // exact artifact; a report that only lives in the tool reply is unobserved.
      await persistDeliveryAudit(project, value, a.claims ?? []);
      return value;
    },
  }), {
    id: 'cad_deliver',
    action: 'audit',
    trim: trimDeliveryAudit,
  });

  // --- purchase: user-level reference menu + project-level purchase approvals ---
  //
  // This is a policy gate, not geometry evidence: it never runs a check, never
  // changes a version or contract revision, and does not make geometry runs stale.
  // The standard-parts catalogue says what geometry exists; it does not say the
  // user already approved buying it. Every project still needs its own approval.
  registerTool(defineTool({
    name: 'purchase_approval',
    description:
      'Read the user-level reference menu and this project\'s purchased-part approvals, or record the user\'s approval/rejection. ' +
      'No inventory or availability: the menu only remembers previously approved purchased parts and is a preference, not permission. ' +
      'Every purchased BOM node needs a current-project approval before delivery; design, checks, renders and simulations continue without it. ' +
      'After the user explicitly confirms, record `approve` (or `reject`); the Agent records the decision and the platform does not verify a gesture. ' +
      'Never self-approve, never treat history/inventory/assumed as permission. Delivery blocked findings name the pending parts.',
    parameters: {
      op: {
        type: 'string', required: true, enum: ['menu', 'pending', 'approve', 'reject'],
        description: 'menu = user-level reference list; pending = this project\'s purchased parts and statuses; approve/reject = record the user\'s decision after explicit confirmation.',
      },
      query: { type: 'string', description: 'menu: case-insensitive filter over name / spec / group / tags.' },
      group: { type: 'string', description: 'menu: exact functional group.' },
      tag: { type: 'string', description: 'menu: exact tag.' },
      limit: { type: 'number', description: 'menu: page size, default 30, capped at 100.' },
      refs: {
        type: 'array', items: { type: 'string' },
        description: 'approve/reject: exact approval refs from `op:"pending"`. If this is a batch, include every ref in one call.',
      },
      note: { type: 'string', description: 'approve/reject: optional user note recorded with the decision.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (args: unknown, value: unknown) => {
        const v = value as any;
        const head = String(v.summary ?? 'purchase');
        const lines = [head];
        if (Array.isArray(v.menu)) {
          for (const entry of v.menu.slice(0, 12)) lines.push(`  ${entry.name} · ${entry.key}${entry.group ? ` · group ${entry.group}` : ''}`);
          if ((v.menuTotal ?? 0) > 12) lines.push(`  … ${v.menuTotal - 12} more`);
        }
        if (Array.isArray(v.items)) {
          for (const item of v.items.slice(0, 20)) {
            lines.push(`  [${item.status}] ${item.name} · ${item.ref}${item.previouslyApproved ? ' · used before' : ''}`);
          }
          if (v.items.length > 20) lines.push(`  … ${v.items.length - 20} more`);
        }
        if (Array.isArray(v.warnings) && v.warnings.length) lines.push(`  warnings: ${v.warnings.join('; ')}`);
        return [{ type: 'text', text: lines.join('\n') }];
      },
    },
    timeoutMs: 20_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as { op?: string; query?: string; group?: string; tag?: string; limit?: number; refs?: string[]; note?: string };
      const op = String(a?.op ?? '').trim();
      if (!['menu', 'pending', 'approve', 'reject'].includes(op)) {
        throw argError('purchase_approval', 'op', 'needs menu | pending | approve | reject',
          'one of those four operations', { received: a?.op });
      }
      if ((op === 'approve' || op === 'reject') && (!Array.isArray(a.refs) || a.refs.length === 0)) {
        throw argError('purchase_approval', 'refs', 'approve/reject need refs[]',
          'approval refs from cad_deliver({action:"purchase", args:{op:"pending"}})', { received: a?.refs });
      }
      const project = await allStores(exec);
      const result = await purchaseCommand(project, {
        op: op as 'menu' | 'pending' | 'approve' | 'reject',
        ...(typeof a.query === 'string' ? { query: a.query } : {}),
        ...(typeof a.group === 'string' ? { group: a.group } : {}),
        ...(typeof a.tag === 'string' ? { tag: a.tag } : {}),
        ...(typeof a.limit === 'number' ? { limit: a.limit } : {}),
        ...(Array.isArray(a.refs) ? { refs: a.refs.map(String) } : {}),
        ...(typeof a.note === 'string' ? { note: a.note } : {}),
      }, { sessionId: sessionIdOf(exec) });
      return result as never;
    },
  }), {
    id: 'cad_deliver',
    action: 'purchase',
    helpExample: { op: 'pending' },
    helpNotes: [
      'The user-level menu only pre-fills and sorts. It is NOT inventory and NOT permission for this project.',
      'Every purchased BOM node needs a current-project user approval. After the user explicitly confirms, call approve with the refs; never self-approve or use assumed/history.',
      'The purchase gate blocks final delivery only; design, checks, renders and simulations keep running.',
    ],
  });

  // --- retire_run: the third state between "current evidence" and "deleted" ---
  //
  // A failed run about geometry that no longer exists is history, not a lie. The
  // corpus had no way to say that: the only escape was moving runs/rNNN by hand,
  // outside every tool, which loses the index/audit trail. This action marks the
  // run retired (index + run.json) and leaves every artifact in place.
  registerTool(defineTool({
    name: 'retire_run',
    description:
      'Retire (or un-retire) a run: keep all artifacts and history, but stop counting it as current evidence. ' +
      'Use it for a failure/screen whose geometry a later version replaced, or a declaration error that a re-run fixed. ' +
      'A retirement REQUIRES a reason; it is written to the run index and the run\'s own run.json, and delivery_audit ' +
      'excludes retired runs from failing/latest/stale verdicts (they still appear in runs.retired). ' +
      'This is not deletion: nothing is moved or removed. Prefer a fresh run with the same subject when the geometry ' +
      'is still current; retire only when the run can never become current again.',
    parameters: {
      runId: { type: 'string', description: 'Run id, e.g. "r006". Pass runId or runIds; runIds is the batch form.' },
      runIds: {
        type: 'array', items: { type: 'string' },
        description: 'Batch: retire several runs with one reason in ONE call, e.g. the stale runs from delivery_audit. Artifacts and history stay; only the current-evidence status changes.',
      },
      reason: { type: 'string', description: 'Why these runs are history, e.g. "v017 washer face overlap; fixed in v026". Required for retirement.' },
      by: { type: 'string', description: 'Who/what approved the retirement (default: the calling session).' },
      undo: { type: 'boolean', description: 'true = clear an existing retirement (the artifacts were never changed). Works with runIds too.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          runId: { type: 'string', required: true, description: 'First (or only) run id; kept for single-call compatibility.' },
          runIds: { type: 'array', items: { type: 'string' }, description: 'Every run id this call retired/un-retired.' },
          kind: { type: 'string', required: true },
          status: { type: 'string', required: true },
          retiredAt: { type: 'string', required: true },
          reason: { type: 'string', required: true },
          retiredCount: { type: 'integer', required: true, description: 'Retired runs now in the corpus.' },
          activeCount: { type: 'integer', required: true, description: 'Runs still counted as evidence.' },
          results: {
            type: 'array', items: {
              type: 'object', additionalProperties: false,
              properties: {
                runId: { type: 'string', required: true },
                kind: { type: 'string', required: true },
                status: { type: 'string', required: true },
                retiredAt: { type: 'string', required: true },
                reason: { type: 'string', required: true },
              },
            },
          },
        },
      },
      render: (_args: unknown, value: any) => [{
        type: 'text',
        text: ((value.runIds?.length ?? 1) > 1
          ? `${value.retiredAt ? 'retired' : 'un-retired'} ${value.runIds.length} runs (${value.runIds.join(', ')}) — ${value.reason}`
          : `${value.retiredAt ? 'retired' : 'un-retired'} ${value.runId} (${value.kind}, ${value.status}) — ${value.reason}`) +
          `\n  active ${value.activeCount} · retired ${value.retiredCount}`,
      }],
    },
    timeoutMs: 15_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as { runId?: string; runIds?: string[]; reason?: string; by?: string; undo?: boolean };
      const { runStore } = await allStores(exec);
      const ids = [...new Set([...(Array.isArray(a.runIds) ? a.runIds : []), ...(a.runId ? [a.runId] : [])]
        .map((id) => typeof id === 'string' ? id.trim() : '')
        .filter(Boolean))];
      if (ids.length === 0) {
        throw argError('retire_run', 'runIds', 'needs at least one run id',
          'one or more run ids, e.g. ["r006", "r007"] (delivery_audit.runs.stale lists the candidates)',
          { received: { runId: a.runId, runIds: a.runIds } });
      }
      if (!a.undo && !a.reason?.trim()) {
        throw argError('retire_run', 'reason', 'is required', 'why these runs are history, e.g. "geometry replaced by v026"', { received: a?.reason });
      }
      const before = await listRuns(runStore);
      const known = new Set(before.map((r) => r.id));
      const missing = ids.filter((id) => !known.has(id));
      if (missing.length > 0) {
        throw argError('retire_run', 'runIds', 'names unknown run(s)',
          'run ids from this project, e.g. r001, r002',
          { received: missing });
      }
      const by = a.by?.trim() || sessionIdOf(exec) || 'cad_deliver.retire';
      const results = [];
      for (const id of ids) {
        const entry = a.undo
          ? await unretireRun(runStore, id)
          : await retireRun(runStore, id, { reason: a.reason!, by });
        results.push({
          runId: entry.id,
          kind: entry.kind,
          status: entry.status,
          retiredAt: entry.retiredAt ?? '',
          reason: entry.retiredReason ?? (a.undo ? 'un-retired' : ''),
        });
      }
      const all = await listRuns(runStore);
      const first = results[0]!;
      return {
        runId: first.runId,
        runIds: ids,
        kind: results.every((r) => r.kind === first.kind) ? first.kind : 'mixed',
        status: results.every((r) => r.status === first.status) ? first.status : 'mixed',
        retiredAt: first.retiredAt,
        reason: a.undo ? 'un-retired' : a.reason!.trim(),
        retiredCount: all.filter((r) => r.retiredAt).length,
        activeCount: all.filter((r) => !r.retiredAt).length,
        results,
      };
    },
  }), {
    id: 'cad_deliver', action: 'retire',
    helpExample: { runIds: ['r006', 'r007'], reason: 'superseded geometry; kept as history' },
    helpNotes: [
      'Batch form: runIds[] retires every listed run in ONE call. `delivery_audit` lists stale/failed runs under runs.stale / runs.failing; do not call retire once per id.',
      'Retire only history that can never become current again (superseded geometry, a wrong declaration fixed by a rerun). A run that still describes the current design should be re-run, not retired. Artifacts stay.',
    ],
  });


  // --- affected_checks: what did this change invalidate? ---
  registerTool(defineTool({
    name: 'affected_checks',
    description:
      'Return, per changed/newest version, which part-level checks already cite it (fresh) and which only cite an older version (stale), ' +
      'plus the atomic calls that would refresh it. This is the INCREMENTAL half of delivery_audit: the audit says the corpus is incoherent, ' +
      'this says which checks the change actually invalidated. Manifest-level checks (assembly/motion) stay in deliver plan — their freshness ' +
      'depends on the contract, not one version.',
    parameters: {
      changed: {
        type: 'array', items: { type: 'string' },
        description: 'Version ids that changed. Omit to use the newest version of every part.',
      },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          changedVersionIds: { type: 'array', required: true, items: { type: 'string' } },
          parts: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                partId: { type: 'string', required: true },
                partName: { type: 'string', required: true },
                versionId: { type: 'string', required: true },
                freshKinds: { type: 'array', required: true, items: { type: 'string' } },
                staleKinds: { type: 'array', required: true, items: { type: 'string' } },
                next: {
                  type: 'array', required: true,
                  items: {
                    type: 'object', additionalProperties: false,
                    properties: {
                      tool: { type: 'string', required: true },
                      args: { type: 'object', required: true, additionalProperties: true },
                      why: { type: 'string', required: true },
                    },
                  },
                },
              },
            },
          },
          summary: { type: 'string', required: true },
        },
      },
      render: (_args: unknown, value: any) => [{
        type: 'text',
        text: `${value.summary}\n` + value.parts.map((p: any) =>
          `  ${p.partName} ${p.versionId}: fresh [${p.freshKinds.join(', ') || '—'}] · stale [${p.staleKinds.join(', ') || '—'}]` +
          (p.next.length ? `\n    next: ${p.next.map((n: any) => `${n.tool}(${JSON.stringify(n.args)})`).join('; ')}` : '')).join('\n'),
      }],
    },
    timeoutMs: 20_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as { changed?: string[] };
      return (await affectedChecks(await allStores(exec), { changed: a.changed })) as never;
    },
  }), { id: 'cad_deliver', action: 'affected' });



  // Per-call usage telemetry (observer on llm/stream; never blocks anything).
  // Profile-wide on purpose: this observes every session at once, and the
  // numbers describe the request, not the project (project.ts → telemetryRoot).
  registerUsageObserver(ctx);

  // --- preflight: the mandatory sequence as ONE call -------------------------
  //
  // WHY one tool: the failure this kills is "the gate was forgotten". Six names to
  // remember is six chances to skip one; one call is one. Steps NOT orchestrated here
  // are reported as not-run WITH a reason — never silently green (DESIGN §25.7).
  registerTool(defineTool({
    name: 'preflight',
    description:
      'Run the mandatory delivery sequence in one call: printability for every FABRICATED part under its ' +
      'declared process (the process profile is used when you do not pass `profileIds`), mesh health, FDM ' +
      'support cost, the assembly contract and the corpus audit with your `claims`. Stock/purchased parts are ' +
      'not fabricated and are not screened; a part whose declared process is sheet2d/turning is named in ' +
      '`coverage.notCovered` instead of being judged by the FDM wall rule. `judgement` is the worst step that ' +
      'RAN; a step that was attempted and failed forces `difficult`, and it never averages away. Steps this ' +
      'cut does not orchestrate at all (simulation evidence, the assembly render, non-FDM evaluators) are ' +
      'listed in `coverage.notCovered` with a reason — they are named, not silently green, and they do not ' +
      'enter the judgement. Read `unevaluable` before claiming anything: not-excluded means "no counter-example", ' +
      'never "ok" and never "safe".',
    parameters: {
      claims: {
        type: 'array',
        description: 'Delivery claims to back with evidence: {kind, statement}. kind = strength | motion | retention | assembly | manufacturability | appearance | review | flow.',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            kind: { type: 'string', required: true },
            statement: { type: 'string', required: true },
          },
        },
      },
      profileIds: { type: 'array', items: { type: 'string' }, description: 'Declared process profiles to screen against (same meaning as in check_printability).' },
      scanPaths: {
        type: 'array',
        description: 'Workspace-relative roots for the unregistered-geometry scan (same meaning as in delivery_audit). Default ["."]; [] disables it.',
        items: { type: 'string' },
      },
      exempt: {
        type: 'array',
        description: 'Declared exceptions for files intentionally left as files: {path, reason} (same meaning as in delivery_audit).',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            path: { type: 'string', required: true },
            reason: { type: 'string', required: true },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          judgement: { type: 'string', required: true, description: 'The WORST step: excluded | difficult | not-excluded.' },
          steps: { type: 'array', required: true, items: { type: 'object', additionalProperties: true } },
          ran: { type: 'array', required: true, items: { type: 'string' } },
          notRun: { type: 'array', required: true, items: { type: 'object', additionalProperties: true } },
          unevaluable: { type: 'array', required: true, items: { type: 'string' } },
          coverage: {
            type: 'object', required: true, additionalProperties: true,
            description: '{ran, notRun, notCovered}. `notCovered` = steps this cut does not orchestrate (with a reason); they do NOT enter `judgement`. A step in `notRun` was attempted and failed, and it forces `difficult`.',
          },
          summary: { type: 'string', required: true },
          timings: { type: 'object', required: true, additionalProperties: true, description: 'Per-step wall time in ms. A step that blew its budget is reported in notRun/unevaluable WITH the reason — the tool never sits waiting without saying so.' },
        },
      },
      render: (_a, v) => {
        const out = v as unknown as {
          judgement: string;
          steps: { step: string; ran: boolean; judgement: string; detail: string }[];
          ran: string[];
          notRun: { step: string; why: string }[];
          unevaluable: string[];
          coverage?: { ran: string[]; notRun: string[]; notCovered: { step: string; why: string }[] };
          summary: string;
        };
        // A one-line summary is not an error report: "excluded" must name the step
        // that excluded it, and a step that did not run must say why. The model reads
        // THIS text, not the value object.
        const lines = [`preflight → ${out.judgement}`, out.summary];
        const flagged = (out.steps ?? []).filter((s) => s.ran && (s.judgement === 'excluded' || s.judgement === 'difficult'));
        if (flagged.length) {
          lines.push('flagged:');
          for (const s of flagged.slice(0, 12)) lines.push(`  - ${s.step}: ${s.judgement} — ${s.detail}`);
          if (flagged.length > 12) lines.push(`  … ${flagged.length - 12} more`);
        }
        if (out.unevaluable?.length) {
          lines.push('unevaluable (attempted, no usable number):');
          for (const u of out.unevaluable) lines.push(`  - ${u}`);
        }
        // Not-covered steps are printed too: the judgement no longer stands for them, so
        // the text has to carry them or they become the silent pass this tool exists to
        // prevent.
        const notCovered = out.coverage?.notCovered ?? [];
        if (notCovered.length) {
          lines.push('not covered by this cut (NOT in the judgement):');
          for (const g of notCovered) lines.push(`  - ${g.step}: ${g.why}`);
        }
        return [{ type: 'text', text: lines.join('\n') }] as never;
      },
    },
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        claims?: { kind: string; statement: string }[];
        profileIds?: string[];
        scanPaths?: string[];
        exempt?: { path: string; reason: string }[];
      };
      const project = await allStores(exec);
      const parts = await listActiveParts(project.partStore);
      const versions = await listVersions(project.store);
      const newest = new Map<string, string>();
      for (const v of versions) {
        if (!v.partId) continue;
        const cur = newest.get(v.partId);
        const curT = cur ? (versions.find((x) => x.id === cur)?.timestamp ?? '') : '';
        if (!cur || v.timestamp > curT) newest.set(v.partId, v.id);
      }

      // The assembly node is where the process/role actually lives. Read it once;
      // if there is no manifest, keep the historical printability-for-all path.
      const nodeByVersion = new Map<string, { source?: string; role?: string; process?: { id?: string } }>();
      let currentManifest: any = null;
      try {
        const resolved = await resolveAssemblyManifestPath(undefined, { workspace: project.cwd, dataRoot: project.root });
        currentManifest = await loadAssemblyManifest(resolved.path);
        for (const fp of flattenParts((currentManifest as any).root ?? currentManifest)) {
          if (fp.node.kind === 'part' && typeof fp.node.version === 'string') {
            nodeByVersion.set(fp.node.version, fp.node as any);
          }
        }
      } catch { /* no manifest: every part is treated as an undeclared printed part */ }

      const steps: PreflightStep[] = [];
      const notCoveredSteps: { step: string; why: string }[] = [];
      const timings: Record<string, number> = {};
      const stockParts = new Set<string>();
      const fdmParts = new Set<string>();
      for (const part of parts) {
        const partRole = partRoleOf(part);
        if (partRole !== 'printed') {
          stockParts.add(part.id);
          notCoveredSteps.push({ step: `fabrication:${part.name}`, why: `parts-store role ${partRole}: not fabricated` });
          continue;
        }
        const vid = newest.get(part.id);
        if (!vid) {
          steps.push({ step: `printability:${part.name}`, ran: false, judgement: 'difficult', detail: 'no version for this part' });
          continue;
        }
        const node = nodeByVersion.get(vid);
        const route = routePreflightPart({
          ...(node?.source ? { source: node.source } : {}),
          ...(node?.role ? { role: node.role } : {}),
          ...(node?.process?.id ? { processId: node.process.id } : {}),
        });
        if (route.step === 'none') {
          if (route.reason === 'stock') stockParts.add(part.id);
          notCoveredSteps.push({ step: `fabrication:${part.name}`, why: route.detail });
          continue;
        }
        if (route.step !== 'printability') {
          // A flat/turned part has its own evaluator and its own declared limits;
          // preflight cannot invent the kerf/bar inputs, and must not fall back to
          // the FDM wall rule. Name the evaluator instead of a false verdict.
          notCoveredSteps.push({
            step: `fabrication:${part.name}`,
            why: `${route.step} is the declared evaluator; run check_${route.step} with the process inputs — preflight does not carry them`,
          });
          continue;
        }
        fdmParts.add(part.id);
        // Use the declared process profile when the caller did not name one: a
        // preflight that silently screens the built-in fallback is not a check of
        // the process the assembly declares.
        const declaredProfile = node?.process?.id;
        const profileIds = a.profileIds?.length ? a.profileIds : (declaredProfile ? [declaredProfile] : undefined);
        // The SAME job check_printability runs (`screenVersionJob`), including the declared
        // profiles and the run record it writes. Screening with the low-level engine while
        // the caller named a process produced a verdict about a process nobody asked for —
        // and wrote no printability run, so preflight's own green could not back a claim
        // (2026-10-23 audit, FIX-B8).
        const r = await withDeadline(
          screenVersionJob({ versionId: vid, ...(profileIds?.length ? { profileIds } : {}) }, project),
          45_000,
          `printability ${part.name}`,
        );
        timings[`printability:${part.name}`] = r.ms;
        if (!r.ok) {
          steps.push({ step: `printability:${part.name}@${vid}`, ran: false, judgement: 'difficult', detail: r.reason });
          continue;
        }
        const screen = r.value;
        steps.push({
          step: `printability:${part.name}@${vid}`,
          ran: true,
          judgement: asJudgement(screen.verdict),
          detail: `verdict ${screen.verdict} · ${screen.findings.length} finding(s)` +
            // Name the premise: a builtin-default verdict is not a declared-process verdict.
            (screen.profileSource === 'builtin-default' ? ' · judged against the BUILTIN fallback (no profile declared)' : ''),
        });
      }

      // mesh-health: the SAME engine op measure_part uses (`connectivity`), so this is not
      // a second implementation of the check — and a broken mesh is a hard fact, so it can
      // exclude rather than merely warn.
      const worker = await ensurePythonWorker();
      for (const part of parts) {
        const vid = newest.get(part.id);
        if (!vid || stockParts.has(part.id)) continue;
        const modelPath = join(project.store.root, 'versions', vid, 'model.stl');
        try {
          const rConn = await withDeadline(worker.request<Record<string, unknown>>('connectivity', { path: modelPath }), 30_000, `connectivity ${part.name}`);
          timings[`mesh-health:${part.name}`] = rConn.ms;
          if (!rConn.ok) throw new Error(rConn.reason); // the catch below reports it as ran:false
          const conn = rConn.value;
          const watertight = conn.watertight !== false;
          const bodies = Number(conn.bodies ?? conn.components ?? conn.shells ?? 1);
          // G3 (2026-10-29): name the hole-core plugs instead of just "bodies N" —
          // the roberval bottom beam shipped with two of them and nobody said why.
          const strayShells = Array.isArray(conn.strayShells) ? conn.strayShells.length : 0;
          steps.push({
            step: `mesh-health:${part.name}@${vid}`,
            ran: true,
            judgement: !watertight ? 'excluded' : bodies > 1 ? 'difficult' : 'not-excluded',
            detail: `watertight ${watertight} · bodies ${bodies} · keys ${Object.keys(conn).join(',')}` +
              (strayShells > 0 ? ` · ${strayShells} 个腔内碎壳（布尔残片/孔芯，体积与位置见 run 的 strayShells）——合并前删除或修布尔` : ''),
          });
        } catch (e) {
          steps.push({
            step: `mesh-health:${part.name}@${vid}`,
            ran: false,
            judgement: 'difficult',
            detail: `connectivity failed: ${String((e as Error)?.message ?? e)}`,
          });
        }
      }

      // support: mass-based, so a bowl is not "1 m² of overhang"; a real hanging plate is.
      // It is a process COST (supports / reorient), never an exclusion.
      //
      // PER PART: the first cut measured only `parts[0]` and still reported ONE corpus-wide
      // step, so a hanging plate on part B came back clean (2026-10-23 audit, FIX-B8).
      for (const part of parts) {
        const vid = newest.get(part.id);
        // Support cost is an FDM question; a sheet-metal or bought part must not
        // be asked for overhang mass.
        if (!vid || !fdmParts.has(part.id)) continue;
        try {
          const rSup = await withDeadline(
            worker.request<{ regions?: { massG: number; atMm: number[] }[]; totals?: { massG?: number } }>('support_map', {
              path: join(project.store.root, 'versions', vid, 'model.stl'),
              dxMm: 1.0,
            }),
            45_000,
            `support ${part.name}`,
          );
          timings[`support:${part.name}`] = rSup.ms;
          if (!rSup.ok) throw new Error(rSup.reason);
          const sup = rSup.value;
          const regions = sup.regions ?? [];
          steps.push({
            step: `support:${part.name}@${vid}`,
            ran: true,
            judgement: regions.length > 0 ? 'difficult' : 'not-excluded',
            detail: regions.length > 0
              ? `${regions.length} 处悬空质量超阈（最大 ${Math.max(...regions.map((r) => r.massG)).toFixed(2)} g）——需支撑或改朝向，不是失败`
              : `无超阈悬空区（总计 ${sup.totals?.massG ?? 0} g）`,
          });
        } catch (e) {
          steps.push({ step: `support:${part.name}@${vid}`, ran: false, judgement: 'difficult', detail: `support_map failed: ${String((e as Error)?.message ?? e)}` });
        }
      }

      const rAudit = await withDeadline(
        auditDelivery(project, { claims: a.claims as never, scanPaths: a.scanPaths, exempt: a.exempt }),
        30_000,
        'audit',
      );
      timings.audit = rAudit.ms;
      if (!rAudit.ok) throw new Error(rAudit.reason);
      const audit = rAudit.value;
      const blockedFindings = audit.findings.filter((f) => f.severity === 'blocked');
      steps.push({
        step: 'audit',
        ran: true,
        judgement: audit.verdict,
        // A count is not a reason: name the blocked finding(s) in the step detail,
        // otherwise "excluded" sends the reader to a second tool call to learn why.
        detail: `${audit.findings.length} finding(s), claims ${a.claims?.length ?? 0}` +
          (blockedFindings.length ? ` — ${blockedFindings.slice(0, 2).map((f) => f.detail).join(' | ')}` : ''),
      });

      // assembly: the SAME job check_assembly runs (runAssemblyCheckJob), so this is the
      // real contract evaluation, not a second implementation. Absence of a manifest is
      // NOT a pass. E0c: a fresh current assembly-check witness is REUSED instead of
      // recomputed; preflight must not spend its budget repeating evidence that already
      // answers the current contract and versions.
      let reusedAssembly: { report: any; manifestFile: string; runId: string } | null = null;
      if (currentManifest) {
        try {
          const assemblyVersions = new Set(flattenParts((currentManifest as any).root ?? currentManifest)
            .filter((fp) => fp.node.kind === 'part' && typeof fp.node.version === 'string')
            .map((fp) => fp.node.version as string));
          const runs = await listRuns(project.runStore);
          for (const run of runs) {
            if (run.kind !== 'assembly-check' || run.retiredAt) continue;
            let report: any;
            try {
              report = JSON.parse(await readFile(join(project.runStore.root, run.id, 'report.json'), 'utf8'));
            } catch { continue; }
            if (!report || !Array.isArray(report.results)) continue;
            const cited = new Set(run.sourceVersionIds ?? []);
            if (![...assemblyVersions].every((v) => cited.has(v))) continue;
            if (currentManifest.manifestHash && report.manifestHash && report.manifestHash !== currentManifest.manifestHash) continue;
            if (currentManifest.contractHash && report.contractHash && report.contractHash !== currentManifest.contractHash) continue;
            reusedAssembly = { report, manifestFile: join(project.cwd, 'assembly', 'assembly.json'), runId: run.id };
            break;
          }
        } catch { /* fall through to a fresh check */ }
      }
      try {
        let report: any;
        let manifestFile: string;
        let reusedFrom: string | null = null;
        if (reusedAssembly) {
          report = reusedAssembly.report;
          manifestFile = reusedAssembly.manifestFile;
          reusedFrom = reusedAssembly.runId;
        } else {
          const rAsm = await withDeadline(runAssemblyCheckJob(undefined, project), 60_000, 'assembly');
          timings.assembly = rAsm.ms;
          if (!rAsm.ok) throw new Error(rAsm.reason);
          ({ report, manifestFile } = rAsm.value);
        }
        const hard = (report.results ?? []).filter((r: any) => r.verdict === 'hard-violation').length;
        const skipped = (report.results ?? []).filter((r: any) => r.verdict === 'skipped').length;
        const intent = (report.results ?? []).filter((r: any) => r.verdict === 'intent-flag').length;
        steps.push({
          step: 'assembly',
          ran: true,
          judgement: hard > 0 ? 'excluded' : skipped > 0 || intent > 0 ? 'difficult' : 'not-excluded',
          detail: `${manifestFile} · hard ${hard} · skipped ${skipped} · intent ${intent}` +
            (reusedFrom ? ` · reused fresh run ${reusedFrom}` : ''),
        });
      } catch (e) {
        steps.push({
          step: 'assembly',
          ran: false,
          judgement: 'difficult',
          detail: `no assembly contract was evaluated (${String((e as Error)?.message ?? e)}) — an absent manifest is NOT a pass`,
        });
      }

      // Declared gaps — the honest part, and a DIFFERENT category from a failed step: this
      // cut does not orchestrate them at all, so they must not turn `judgement` into a
      // permanent `difficult` (that is a constant, not a signal). They are named in
      // `coverage.notCovered` and repeated in every reply.
      const notCovered = [
        { step: 'simulation-evidence', why: 'simulations need a declared case; they produce evidence, preflight only checks for it (via claims)' },
        { step: 'render', why: 'the assembly render is a HUMAN look: preflight can check freshness, not content' },
        ...notCoveredSteps,
      ];

      const summary = preflightSummary(steps, notCovered);
      // The schema's object type has an index signature; PreflightStep is a typed
      // record. The values are identical — the cast is the boundary, not a dodge.
      return {
        ...summary,
        steps,
        timings,  // a blown budget must be visible, not felt as a pause
        summary: `${summary.ran.length} step(s) ran · ${summary.notRun.length} attempted-and-failed · ` +
          `${notCovered.length} not covered · judgment ${summary.judgement} — read unevaluable before claiming anything`,
      } as never;
    },
  }), { id: 'cad_deliver', action: 'preflight' });


  // --- deliver: the derived delivery plan (read-only; not a gate) -----------
  //
  // WHY: the agent should not have to remember 37 tools and which run is fresh.
  // The plan is DERIVED from the BOM/ICD, the claims and the run graph; it names
  // what is fresh, what is missing, where to look and which atomic tool to run.
  // It never runs CAD and never writes a run. `planVerdict` is process-scoped;
  // `corpusVerdict` is the audit, and a difference is reported instead of hidden.
  registerTool(defineTool({
    name: 'deliver',
    description:
      'Read-only delivery PLAN derived from the BOM/ICD, parts roles, claims and the run graph. ' +
      'Returns per-target rows (part printability/review, interface contract/joint, assembly interference, claims): ' +
      'status, witness run/check, where to look, and the atomic tool call that would fill a gap. ' +
      '`planVerdict` is scoped to the BOM\'s process (`source:user`, or an agent recommendation the user confirmed) ' +
      'or the argument; `corpusVerdict` is the corpus audit — when they differ, the plan names it ' +
      '(usually the audit is counting a run under another process). ' +
      'Process decisions are BATCHED, not per part: the BOM `manufacturing` policy (a user-approved allowed set) ' +
      'plus one `M:mix` summary cover every part; the agent assigns each part from the allowed set. Only a part ' +
      'outside the set becomes one exception question. An unconfirmed policy/recommendation is `unobserved` — ' +
      'the plan asks once, never N times. Allowed ids come from the process catalog: each is tagged ' +
      '[supported|partial|planned]; a planned process (e.g. laser-cut-sheet, die-casting) has a defined ' +
      'method/criteria/inputs but no evaluator yet — its parts are `unobserved` with that method, never checked ' +
      'with a printability profile. ' +
      'This tool DOES NOT run CAD, write runs or decide delivery: a plan pass is not a claim. ' +
      'A missing process/profile/run is `unobserved` with the declaration or call that would fill it — never a silent pass. ' +
      'Use it before delivery to see the whole board, then run the named tools; use `verify`/`delivery_audit` for the gate.',
    parameters: {
      process: {
        type: 'string',
        description: 'User-confirmed process/profile override for printed parts (e.g. injection-pp, fdm-pla-0.4). ' +
          'The BOM\'s per-part or root `process` is preferred; omit this unless you are confirming on the user\'s behalf.',
      },
      includeDetails: {
        type: 'boolean',
        description: 'Facade only: return every row, including pass/exempt. Default false — the facade keeps every fail/blocked row, groups unobserved/warn by check with counts and examples, and returns rowGroups + rowCounts.',
      },
      maxExamples: {
        type: 'integer',
        description: 'Facade only: example rows kept per (status, check) group (1–10; default 2). Ignored when includeDetails is true.',
      },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          planVerdict: { type: 'string', required: true, description: 'Process-scoped plan verdict: excluded | blocked | difficult | not-excluded.' },
          corpusVerdict: { type: 'string', required: true, description: 'Corpus audit verdict (verify); may differ from planVerdict.' },
          process: { type: 'string', description: 'The process this plan used, if declared.' },
          processSource: { type: 'string', description: 'Who owns the process decision: user | agent, when known.' },
          summary: { type: 'object', required: true, additionalProperties: true },
          rows: { type: 'array', required: true, items: { type: 'object', additionalProperties: true } },
          gaps: { type: 'array', required: true, items: { type: 'object', additionalProperties: true } },
          next: { type: 'array', required: true, items: { type: 'string' }, description: 'Top next actions (atomic tool calls), deduplicated.' },
          verification: { type: 'object', required: true, additionalProperties: true, description: 'The read-only verify report summary (six rows, findings, checks).' },
        },
      },
      render: (_a, v) => {
        const out = v as unknown as {
          planVerdict: string;
          corpusVerdict: string;
          process?: string;
          processSource?: string;
          summary: Record<string, number>;
          rows: { id: string; target: string; check: string; status: string; why: string; next?: string }[];
          gaps: { code: string; what: string; why: string; next: string }[];
          next: string[];
          verification: { rows: { id: string; status: string }[] };
        };
        const order: Record<string, number> = { fail: 0, blocked: 1, unobserved: 2, warn: 3, pass: 4, exempt: 5 };
        const rows = [...(out.rows ?? [])].sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));
        const attention = rows.filter((r) => r.status !== 'pass' && r.status !== 'exempt');
        const lines = [
          `deliver → plan ${out.planVerdict} (corpus ${out.corpusVerdict})`,
          `process: ${out.process ?? '(undeclared)'}${out.processSource ? ` (${out.processSource})` : ''}`,
          `plan: ${out.summary?.total ?? rows.length} rows · pass ${out.summary?.pass ?? 0} · warn ${out.summary?.warn ?? 0} · ` +
            `fail ${out.summary?.fail ?? 0} · unobserved ${out.summary?.unobserved ?? 0} · exempt ${out.summary?.exempt ?? 0}`,
        ];
        if (attention.length) {
          lines.push('attention:');
          for (const r of attention.slice(0, 12)) {
            lines.push(`  - [${r.status}] ${r.id} ${r.check} — ${r.why}`);
            if (r.next) lines.push(`    next: ${r.next}`);
          }
          if (attention.length > 12) lines.push(`  … ${attention.length - 12} more; read rows`);
        }
        if (out.gaps?.length) {
          lines.push('declared gaps:');
          for (const g of out.gaps) lines.push(`  - ${g.code}: ${g.what} — ${g.next}`);
        }
        if (out.next?.length) {
          lines.push('next actions:');
          for (const n of out.next.slice(0, 8)) lines.push(`  - ${n}`);
        }
        lines.push('verify rows: ' + (out.verification?.rows ?? []).map((r) => `${r.id}=${r.status}`).join(' · '));
        lines.push('a plan pass is not a claim: run the named tools, then verify/delivery_audit');
        return [{ type: 'text', text: lines.join('\n') }] as never;
      },
    },
    async execute(args: unknown, exec: unknown) {
      const a = args as { process?: string };
      const project = await allStores(exec);
      const plan = await buildDeliveryPlan(project.cwd, {
        ...(a.process ? { process: a.process } : {}),
        checks: true,
      });
      const next = [...new Set([
        ...plan.rows.filter((r) => r.next).map((r) => r.next as string),
        ...plan.gaps.map((g) => g.next),
      ])].slice(0, 10);
      return {
        planVerdict: plan.planVerdict,
        corpusVerdict: plan.verdict,
        ...(plan.process ? { process: plan.process } : {}),
        ...(plan.processSource ? { processSource: plan.processSource } : {}),
        summary: plan.summary,
        rows: plan.rows,
        gaps: plan.gaps,
        next,
        verification: plan.verification,
      } as never;
    },
  }), {
    id: 'cad_deliver',
    action: 'plan',
    trim: trimDeliveryPlan,
  });

  // --- analyze: the risk map (detection only; never gates) ------------------
  registerTool(defineTool({
    name: 'analyze',
    description:
      'EXPERIMENTAL — do not base a delivery claim on this yet. The POINT map is thin-wall (lower side) + ' +
      'reentrant corners + (when `stressRunId` is given) STRENGTH from that stress run; PRINT overhang and thick-wall are PER-PART facts (area / thickness), never points — ' +
      'scoring them per sample painted whole rims red and buried the real corner signals (fixed 2026-10-21). ' +
      'The remaining caveats: the print-overhang fact is AREA-based, not mass-based; `support` is a mass-based ' +
      'estimate not verified on real prints; the |u| bands are declared, not calibrated. ' +
      'Build the risk map for a version and say where to LOOK: reentrant corners + mesh health ' +
      '(multi-body / non-manifold / degenerate) + non-planar boolean seams (scan_attention) + ' +
      'measured wall thickness (thin side), each normalised to |u| in [0,1] against its own DECLARED ' +
      'band (dead band + saturating scales; a one-sided quantity is an open band), then fused as max|u| plus ' +
      'an agreement count. When `stressRunId` is given, that run\'s local stress peaks also enter as ' +
      '`strength-concentration` at |u|=0.5 (a LOOK, not a risk); the absolute `strength` layer may be silent. ' +
      'Overhang area / thick-wall are reported once per part in `partNotes`; the ' +
      'mass-based unsupported regions are in `support`. It never gates and never returns a verdict: a peak ' +
      'means "look here", not "this will break". Every peak carries a runnable `probe` (measure section) and ' +
      '`look` (render_part section) at its Z — a coordinate without a next action is not attention guidance. ' +
      'Comfortable regions are dropped, so an empty peak list means "nothing stands out", NOT "safe".',
    parameters: {
      versionId: { type: 'string', required: true, description: 'Saved version id, e.g. "v069".' },
      cellMm: { type: 'number', description: 'Clustering cell for peaks (default 8 mm).' },
      wallMinMm: { type: 'number', description: 'Wall band lower edge (default: the declared profile\'s wallMinMm, else 1.2 mm — and the reply says which).' },
      wallMaxMm: { type: 'number', description: 'Wall band upper edge — thick masses are counted per part in `partNotes.thickSamples` (default 4.0 mm, a DECLARED heuristic, not a measurement); they are NOT scored as points.' },
      profileIds: { type: 'array', items: { type: 'string' }, description: 'Process profiles to take the wall band from (same meaning as in check_printability). Omit and the band source says "no profile" — an unsigned threshold, which DESIGN §27.1 exists to prevent.' },
      stressRunId: { type: 'string', description: 'Optional stress run id (kind "stress") for this version. Its von-mises field is fused as the STRENGTH layer, normalised by that run\'s declared warnAt/badAt. Without it strength is `notMapped` — absence is not 0. The run must cite this version.' },
      dxMm: { type: 'number', description: 'Voxel size for the support estimate (default 1.0 mm).' },
      minMassG: { type: 'number', description: 'Unsupported MASS above which a hanging region is reported (default 1.0 g, declared). A 0.2 g sliver is free.' },
      bridgeMaxMm: { type: 'number', description: 'Horizontal span a printer can bridge without support (default 10 mm, declared).' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          peaks: { type: 'array', required: true, items: { type: 'object', additionalProperties: true } },
          layers: { type: 'object', required: true, additionalProperties: true },
          notMapped: { type: 'array', required: true, items: { type: 'string' } },
          partNotes: { type: 'object', required: true, additionalProperties: true, description: 'Per-PART facts that are not places: PRINT-overhang faces/area (a global support cost; NOT structural overhang/self-weight stress) plus max wall / thick samples. ALWAYS present; zeros mean "none", never "not written". Deliberately not a point layer — scoring it per sample paints whole bowls red and buries the local signals.' },
          stress: { type: 'object', additionalProperties: true, description: 'Provenance of the fused STRENGTH layer: runId, loadCase, warnAt/badAt, source. Omitted when no `stressRunId` was given.' },
          support: { type: 'object', additionalProperties: true, description: 'Support adequacy by MASS: regions of material with no 45-degree support path to the bed, above `minMassG`, with bridgeable spans excused. OMITTED when the runtime could not run it; `notMapped` names the reason.' },
          bands: { type: 'object', required: true, additionalProperties: true },
          note: { type: 'string', required: true },
          timings: { type: 'object', required: true, additionalProperties: true, description: 'Per-step wall time in ms (printability / scan / support / total); a step that blew its budget is named in notMapped instead of being silently dropped.' },
        },
      },
      render: (_a, v) => {
        const out = v as unknown as { peaks: { atMm: number[]; risk: number; count: number; layers: string[] }[]; note: string };
        const lines = [out.note];
        for (const p of out.peaks.slice(0, 8)) {
          lines.push(`  |u|=${p.risk.toFixed(2)} count=${p.count} at=[${p.atMm.map((x) => x.toFixed(1))}] ${p.layers.join('+')}`);
        }
        return [{ type: 'text', text: lines.join('\n') }] as never;
      },
    },
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        versionId: string; cellMm?: number; wallMinMm?: number; wallMaxMm?: number;
        // Declared in `parameters` above; the cast used to omit them, so `tsc` flagged the
        // three reads below as errors on a type that the runtime does populate.
        dxMm?: number; minMassG?: number; bridgeMaxMm?: number;
        profileIds?: string[];
        stressRunId?: string;
      };
      const project = await allStores(exec);
      // The band is a DECLARED claim, so the reply must say where it came from. Before this,
      // the source string said "(declared)" for numbers this very function had just
      // invented — a declaration with no author (2026-10-23 audit, FIX-B6).
      let wallMin = a.wallMinMm ?? 1.2;
      const wallMax = a.wallMaxMm ?? 4.0;
      let bandSource = 'declared heuristic: lower 1.2 mm / upper 4.0 mm — NO process profile ' +
        '(DESIGN §27.1: an unsigned threshold quietly shapes the design)';
      if (a.profileIds?.length) {
        const resolvedBand = await resolveProcessProfiles({ profileIds: a.profileIds }, [join(project.cwd, 'profiles'), join(project.cwd, 'cad-data', 'profiles')]);
        if (resolvedBand.errors.length > 0) {
          throw new Error(`invalid process profile:\n  - ${resolvedBand.errors.join('\n  - ')}`);
        }
        const prof = resolvedBand.profiles[0]!;
        const wallRule = evaluableRules(prof).find((r) => r.rule === 'wallMinMm');
        if (wallRule) {
          wallMin = a.wallMinMm ?? wallRule.value;
          bandSource = `profile ${prof.id} (hash ${profileHash(prof)}) rule wallMinMm=${wallRule.value}` +
            (wallRule.direction === 'max' ? ' — declared direction "max", i.e. read here as an UPPER bound' : '');
        }
      }
      const modelPath = join(project.store.root, 'versions', a.versionId, 'model.stl');
      if (!existsSync(modelPath)) {
        const ids = (await listVersions(project.store)).map((v) => v.id);
        throw new Error(
          `unknown version "${a.versionId}" — this project has ${ids.length} version(s): ` +
            `${ids.slice(0, 6).join(', ')}${ids.length > 6 ? ', …' : ''}. ` +
            `Pass a version id from generate_part/import_part (a part id like "p001" is not a version id).`,
        );
      }
      const t0 = Date.now();
      const timings: Record<string, number> = {};
      // The field is the primary input: if it cannot answer inside its budget the call
      // fails FAST with the reason, instead of occupying the harness for two silent minutes.
      const rScreen = await withDeadline(checkPrintability(project.store, { versionId: a.versionId, withSampleField: true }), 45_000, 'printability field');
      timings.printability = rScreen.ms;
      if (!rScreen.ok) throw new Error(rScreen.reason);
      const screen = rScreen.value;

      // §27.4: the band's width is the measurement's resolution, not a second invented
      // number. A wall screen samples the surface, so its spacing is ≈ sqrt(area/count);
      // below that, "1.15 vs 1.20 mm" is not a difference the screen can resolve.
      const wallResolutionMm = measuredResolutionMm({
        surfaceAreaMm2: screen.surfaceAreaMm2,
        sampled: screen.sampled,
      });
      const wallBand: BandNorm = {
        id: 'wall', quantity: 'wall-thickness', units: 'mm',
        lo: wallMin, hi: wallMax,
        scaleLo: wallResolutionMm > 0 ? wallResolutionMm : wallMin,
        scaleHi: wallResolutionMm > 0 ? wallResolutionMm : wallMax,
        source: wallResolutionMm > 0
          ? `${bandSource}; 灰带 ±${wallResolutionMm.toFixed(3)}mm = 测量分辨率 ` +
            `sqrt(面积 ${screen.surfaceAreaMm2.toFixed(1)}mm² / 采样 ${screen.sampled})`
          : `${bandSource}; 分辨率未知，灰带退回绝对边界`,
      };

      let suspects: SuspectLike[] = [];
      let cornerError: string | null = null;
      {
        const rScan = await withDeadline(
          (await ensurePythonWorker()).request<{ suspects?: SuspectLike[] }>('scan_attention', { path: modelPath }),
          30_000,
          'scan_attention',
        );
        timings.scan = rScan.ms;
        if (rScan.ok) {
          suspects = rScan.value.suspects ?? [];
        } else {
          // A missing layer is NOT "no corners". The map must say which route is absent
          // (the same rule as `notMapped` on the stress tool).
          cornerError = rScan.reason;
        }
      }
      // Support adequacy, by MASS (not area): a little overhang is free, a 3 g plate with
      // nothing beneath it is not. Declared thresholds; the answer is "needs support",
      // never "will fail".
      let support: Record<string, unknown> | null = null;
      let supportError: string | null = null;
      {
        const rSup = await withDeadline(
          (await ensurePythonWorker()).request<Record<string, unknown>>('support_map', {
            path: modelPath,
            dxMm: a.dxMm ?? 1.0,
            minMassG: a.minMassG ?? 1.0,
            bridgeMaxMm: a.bridgeMaxMm ?? 10.0,
          }),
          45_000,
          'support_map',
        );
        timings.support = rSup.ms;
        if (rSup.ok) support = rSup.value;
        else supportError = rSup.reason; // reported, never swallowed
      }
      // The STRENGTH layer is an EXISTING stress run, not a second solve: the run pins
      // its own material/load case, and re-solving here would silently choose a case.
      let stressLayer: {
        samples: { p: number[]; v: number }[]; peaks: { p: number[]; v: number }[];
        warnAt: number; badAt: number; source: string; runId: string; loadCase: string;
      } | undefined;
      if (a.stressRunId) {
        const dir = join(project.store.root, 'runs', a.stressRunId);
        const metaPath = join(dir, 'run.json');
        if (!existsSync(metaPath)) {
          throw new Error(`unknown stress run "${a.stressRunId}" — it is a run id (rNNN) from simulate_stress, not a version id`);
        }
        const meta = JSON.parse(await readFile(metaPath, 'utf8')) as { kind?: string; sourceVersionIds?: string[] };
        if (meta.kind !== 'stress') {
          throw new Error(`run "${a.stressRunId}" is kind "${meta.kind ?? 'unknown'}", not "stress" — pass a simulate_stress run`);
        }
        if (!(meta.sourceVersionIds ?? []).includes(a.versionId)) {
          throw new Error(`stress run "${a.stressRunId}" does not cite version "${a.versionId}" — its field cannot be fused into this version`);
        }
        const att = JSON.parse(await readFile(join(dir, 'attention.json'), 'utf8')) as {
          normalization?: Record<string, { warnAt?: number; badAt?: number; source?: string }>;
          samples?: Record<string, { p: number[]; v: number }[]>;
        };
        const norm = att.normalization?.['von-mises'];
        const samples = att.samples?.['von-mises'];
        const warnAt = Number(norm?.warnAt);
        const badAt = Number(norm?.badAt);
        if (!norm || !samples || !(warnAt > 0) || !(badAt > warnAt)) {
          throw new Error(`stress run "${a.stressRunId}" has no usable von-mises normalization/samples`);
        }
        const report = JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')) as {
          loadCase?: string;
          attention?: { layers?: { id?: string; peaks?: { atMm?: number[]; value?: number }[] }[] };
        };
        const stressAttentionLayer = (report.attention?.layers ?? []).find((l) => l.id === 'von-mises');
        const peaks = (stressAttentionLayer?.peaks ?? [])
          .filter((p) => p.atMm?.length === 3 && Number.isFinite(p.value))
          .map((p) => ({ p: p.atMm!, v: Number(p.value) }));
        stressLayer = {
          samples,
          peaks,
          warnAt,
          badAt,
          source: String(norm.source ?? 'stress run'),
          runId: a.stressRunId,
          loadCase: String(report.loadCase ?? 'unknown'),
        };
      }
      const out = analyzeVersion({
        suspects,
        field: screen.field as never,
        wallBand,
        cellMm: a.cellMm,
        stress: stressLayer,
      });
      // A peak without a next action is a coordinate, not attention guidance.
      out.peaks = withPeakActions(a.versionId, out.peaks);
      if (cornerError) out.notMapped.push(`corner-scan: ${cornerError}`);
      if (supportError) out.notMapped.push(`support: ${supportError}`);
      if (!screen.field) out.notMapped.push('wall-field: per-sample field missing — wall layer absent from this map');
      if (!stressLayer) out.notMapped.push('strength: no stress run (pass stressRunId)');
      // Persist the map so the panel can DRAW it and a later reader can audit it: the
      // heat map and the JSON come from the same object (one surface, two readers).
      const run = await beginRun(project.runStore, {
        kind: 'analyze',
        title: `风险图 · ${a.versionId}`,
      });
      await run.json('report.json', {
        peaks: out.peaks,
        layers: out.layers,
        bands: { wall: wallBand },
        notMapped: out.notMapped,
        // The per-PART facts are part of the report, not just the reply: `partNotes: null`
        // must mean "nothing to note", never "this field was not written". `support` is
        // the mass-based unsupported-region estimate; both were reply-only before.
        partNotes: out.partNotes,
        stress: out.stress,
        support,
      });
      await run.json('attention.json', {
        id: 'analyze',
        versionId: a.versionId,
        normalization: { fused: { mode: 'absolute', warnAt: 0.5, badAt: 1.0, source: 'each quantity\'s declared band' } },
        samples: { fused: out.samples.fused },
      });
      await run.commit({
        // Provenance belongs to the COMMIT: beginRun only names the run.
        sourceVersionIds: [a.versionId],
        subject: `analyze:${a.versionId}`,
        // Always 'check': a risk map is something to look at, and "no peaks" is not a
        // clean bill (the tool says so itself). It carries no judgement, so the revision
        // band reads 未验证 rather than borrowing this word (2026-10-23 audit, FIX-B4).
        status: 'check',
        summary: `${out.peaks.length} 处风险峰 · ${suspects.length} 处再入角 · 最高 |u| ${out.peaks[0]?.risk.toFixed(2) ?? '—'} · strength ${stressLayer ? stressLayer.runId : 'notMapped'}` +
          (cornerError ? ' · 角扫描失败（见 notMapped）' : ''),
      });
      // `samples` is the panel's fused field (already in the run's attention.json).
      // It is not in the reply schema and MUST NOT ride into the model's context:
      // the schema is closed, so it rejected the whole reply
      // (`"value.samples" is not a declared property`).
      const { samples: _samples, stress: stressMeta, ...forModel } = out;
      void _samples;
      return {
        ...forModel,
        // Omit rather than send null: the output schema is a closed object type, and
        // `notMapped` already names the reason support/strength is absent.
        ...(support ? { support } : {}),
        ...(stressMeta ? { stress: stressMeta } : {}),
        timings: { ...timings, total: Date.now() - t0 },
        bands: { wall: wallBand },
        note: `${out.peaks.length} peak(s) · ${suspects.length} geometry suspect(s) · ${support ? `${(support.regions as unknown[]).length} 处质量超阈的悬空区（需支撑或改朝向，不是失败）` : `悬空质量未评估`} · strength ${stressLayer ? `${stressLayer.loadCase}（${stressLayer.runId}）` : `未映射（没有 stress run）`} · |u| 是"离各自舒适带多远"（逐点取最坏那一路）；峰=该看，不是会坏${out.notMapped.length ? ` · ${out.notMapped.length} 类未映射` : ""}`,
      } as never;
    },
  }), { id: 'cad_inspect', action: 'analyze' });

  // --- check_appearance: 成套外观检查（只读；不判美丑，只报违规）--------------
  //
  // 作用域是**成套**，不是零件：外观是关系（比例、对齐、重复、对比），单件没有
  // 参照系。实测 toy-balance2 有 29–39% 的锐边从任何视角都看不见——零件级报告
  // 一半是无效的。判定在成套，修复回到零件，所以每条 finding 都带 part/version/位置。
  //
  // 三条规则，各有校准件（experiments/20261030_appearance_probe.md）：
  //   sharp-edge   可见凸锐边**长度**（不是计数：圆角会让计数上升）
  //   termination  构件端部的平切面
  //   silhouette   剪影宽度剖面（只进 attention，永不判决）
  //
  // 没有声明阈值时给 `check`，不是 `ok`：没被排除不等于好看。
  registerTool(defineTool({
    name: 'check_appearance',
    description:
      'Appearance screen over a whole SET (assembly manifest), never a single part: proportion, ' +
      'alignment and repetition are relations, and a part-level report is mostly invalid because ' +
      'the assembly hides 29-39% of its sharp edges (measured). Read-only: it never changes geometry, ' +
      'never scores "beauty", and never claims a part is attractive — it reports WHERE a declared ' +
      'visual rule is violated and by how much. Three rules: visible convex sharp-edge LENGTH (not ' +
      'count: a fillet adds short segments, so the count rises while the length falls); TERMINATION ' +
      '(a flat cap at the end of a slender member whose boundary is all 90 degrees — the "just cut ' +
      'off" signature); and SILHOUETTE descriptors (width profile, waists, top-vs-base ratio, ' +
      'symmetry) which are ATTENTION ONLY. Visibility is sampled from N viewpoints; clusters seen ' +
      'from fewer than the threshold are counted, never silently dropped. Caps inside a declared ' +
      'axis/cylinder datum (datums.json) are functional openings and are exempted by name. ' +
      'Purchased/reference parts occlude but are never judged (they DO count toward the size box). ' +
      'When the manifest declares `brief.limits` (maxX/maxY/maxZ, an outer EXTENT in mm), the measured ' +
      'whole-scene extent is compared with it and `sizeLimit` reports any overrun — sizes, not coordinates, ' +
      'so no assembly origin is assumed; an overrun is excluded until someone writes a reason and an ' +
      'acceptedBy under group "\u6574\u673a" in budget.json (same three states as a budget overrun). ' +
      'VERDICT: without a declared budget ' +
      '(budgetPath or the sibling budget.json), a declared brief.limits or a declared maxVisibleSharpMm ' +
      'the verdict is "check" and only the numbers are returned — running on an existing project without ' +
      'declaring one of them tells you how rough it is, never that it is acceptable. Being WITHIN a size ' +
      'box does not turn check into a pass: only the box was measured. When budgetPath declares `groups[].exposure` (exterior / mixed / ' +
      'internal), the reply also reconciles that declaration with the visibility it measured and lists ' +
      'conflicts; a conflict is REPORTED, never judged, and never changes the verdict (P0 2026-12-01). ' +
      'exposure is attribution, not a switch: declaring a group `internal` does not exempt it from any ' +
      'criterion (Q4 2026-12-02) — an exemption you can write yourself is not a check. ' +
      'Pass `baselineRunId` (an earlier appearance run) to compare against it: the reply carries a per-part ' +
      'delta, so a fix is a number, not a feeling (per-part totals, not cluster identity; no geometry is touched). ' +
      'mm, z-up.',
    parameters: {
      manifestPath: {
        type: 'string',
        description: 'Assembly manifest, e.g. "assembly/assembly.json". A relative path resolves against the session workspace first, then the plugin data root.',
      },
      mode: {
        type: 'string',
        enum: ['judge', 'scan', 'both'],
        description: '"judge" (default) returns the numbers + findings; "scan" returns only the attention layer (where to look, never a verdict); "both" returns the two halves separately.',
      },
      maxVisibleSharpMm: {
        type: 'number',
        description: 'Declared budget for visible convex sharp-edge length, mm. Omit and the verdict is "check" — a missing threshold is not a pass.',
      },
      cellMm: { type: 'number', description: 'Clustering cell for sharp edges, mm. Default 10.' },
      views: { type: 'number', description: 'Visibility viewpoints. Default 12.' },
      visibilityThreshold: { type: 'number', description: 'Fraction of views that must see a cluster for it to be reported. Default 0.25.' },
      minFeatureMm: { type: 'number', description: 'Caps smaller than this in any direction are surface texture, not form ends. Default 1.5.' },
      budgetPath: {
        type: 'string',
        description: 'Optional assembly/budget.json: per-group envelope {x,y,z:[lo,hi]}, plus a top-level `envelope` for the whole machine. Defaults to the budget.json sitting next to the manifest when one exists (write_assembly creates the skeleton), so a project does not have to pass the path twice. A GROUP IS A PARTITION OF PARTS (the manifest `group` field), never a spatial region; its envelope is measured as the union of its members. At most one group per part, and a small part may have none. A group may declare `exposure` ("exterior" | "mixed" | "internal", omitted = mixed): it is compared with measured visibility and a mismatch is reported, never silently honoured. exposure is ATTRIBUTION, not an exemption — declaring `internal` does NOT remove the group from any criterion (Q4, 2026-12-02).',
      },
      baselineRunId: {
        type: 'string',
        description: 'Optional earlier appearance run id (e.g. "r012"). Returns `delta`: overall and per-part visible sharp-edge change, plus improved/regressed/added/removed parts. Part totals are compared, not individual clusters (a fillet moves and splits them); a change inside ±0.5 mm is unchanged. No geometry is touched.',
      },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          scope: { type: 'string', required: true, description: 'Always "assembly".' },
          manifest: { type: 'string', required: true, description: 'Absolute path of the manifest that was audited.' },
          parts: { type: 'object', required: true, additionalProperties: true },
          verdict: { type: 'string', required: true, description: '"excluded" | "not-excluded" | "check" — never "ok".' },
          judgement: { type: 'object', additionalProperties: true },
          attention: { type: 'object', additionalProperties: true },
          budget: {
            type: 'object', additionalProperties: true,
            description: 'Per-group envelope vs the measured union of its member parts. Present when budgetPath was given OR a budget.json sits next to the manifest.',
          },
          sizeLimit: {
            type: 'object', additionalProperties: true,
            description: 'Present when the manifest declares brief.limits: measured whole-scene extent (hi - lo, purchased parts included) against maxX/maxY/maxZ, plus any overruns. Sizes, not coordinates — no assembly origin is assumed.',
          },
          exposure: {
            type: 'object', additionalProperties: true,
            description: 'Only when budgetPath declares groups: declared exposure (exterior/mixed/internal) vs the visibility the run measured, per group. A mismatch is reported and never changes the verdict (P0, 2026-12-01).',
          },
          delta: {
            type: 'object', additionalProperties: true,
            description: 'Only when baselineRunId was given: overall and per-part visible sharp-edge change against that earlier appearance run, with improved/regressed/added/removed parts and the declared ±0.5 mm dead band. Part totals, not cluster identity; no geometry is changed.',
          },
          note: { type: 'string' },
        },
      },
      render: (_args: unknown, value: any) => {
        const j = value?.judgement;
        const mm = (v: number | null | undefined) => v == null ? '—' : String(Math.round(v * 10) / 10);
        const signed = (v: number | null | undefined) => v == null ? '—' : `${v > 0 ? '+' : ''}${Math.round(v * 10) / 10}`;
        const lines = [
          ...(j
            ? [`check_appearance — ${value?.verdict} · 可见锐边 ${j.visibleSharpMm ?? '?'} mm ` +
               `(${j.visibleSharpPerKmm2 ?? '?'} mm/1000mm²) · 不可见 ${Math.round((j.hiddenShare ?? 0) * 100)}%`]
            : [`check_appearance — scan only · 注意力 ${value?.attention?.count ?? 0} 条（没有判决，这是规定）`]),
          ...((j?.findings ?? []).slice(0, 5).map((f: any) => {
            const worst = f.visibleClusters > 0 ? f.topVisible?.[0] : null;
            const where = worst && Array.isArray(worst.atMm)
              ? ` · 最差 @ [${worst.atMm.map((n: number) => Math.round(n)).join(', ')}] ${worst.lenMm} mm`
              : '';
            return `  ${f.part} ${f.version} — 可见 ${f.visibleSharpMm} mm / 簇 ${f.visibleClusters}/${f.clusters}${where}`;
          })),
          ...((value?.attention?.items ?? []).filter((i: any) => i.kind === 'termination').slice(0, 3).map((i: any) =>
            `  [look] 平端面 ${i.part} @ ${JSON.stringify(i.atMm)} — ${i.detail}`)),
          ...((value?.attention?.items ?? []).filter((i: any) => i.kind === 'symmetry').map((i: any) =>
            `  [look] 对称/${i.planeAxis} · 最差 ${i.worst?.azimuthDeg}° — 失配 ${i.worst?.mismatchMm2} mm²` +
            (i.worst?.mismatchBboxMm ? ` @ ${JSON.stringify(i.worst.mismatchBboxMm)}` : ''))),
          ...((value?.attention?.items ?? []).filter((i: any) => i.kind === 'silhouette').map((i: any) =>
            `  [look] 剪影/${i.view} — 腰 ${(i.waists ?? []).length} · ` +
            `max/base ${i.edgeOnView ? '边视(不计)' : i.maxOverBase} · 对称 ${i.symmetryMatch}`)),
          ...((value?.attention?.items ?? []).filter((i: any) => i.kind === 'near-plane').map((i: any) =>
            `  [look] 近共面 ${i.parts.join(' / ')} · ${i.axis} 差 ${i.gapMm} mm · 重叠 ${i.overlap} @ ${JSON.stringify(i.atMm)}`)),
          ...(value?.budget?.hash
            ? [`  [budget] ${value.budget.file} · ${String(value.budget.hash).slice(0, 15)} · ${value.budget.modifiedAt}`]
            : []),
          ...((value?.budget?.overruns ?? []).map((o: any) =>
            `  [budget] ${o.group} ${o.axis}${o.direction === 'above' ? '上' : '下'}+${o.overMm} — ` +
            (o.status === 'accepted' ? `已批准（${o.acceptedBy}）`
              : o.status === 'pending' ? '待批准' : '未声明理由'))),
          ...(value?.exposure?.conflicts?.length
            ? [
              `  [exposure] ${value.exposure.conflicts.length} 组声明与测量冲突（只报告，不改判决、不豁免）`,
              ...value.exposure.conflicts.slice(0, 3).map((c: any) =>
                `    ${c.group} 声明 ${c.declared} · 可见 ${Math.round((c.visibleShare ?? 0) * 100)}% — ${c.detail}`),
            ]
            : value?.exposure?.declaredGroups
              ? [`  [exposure] 声明 ${value.exposure.declaredGroups} 组 · 归属对账（不豁免）· 无冲突`]
              : []),
          ...(value?.delta ? [
            `  [delta] ${value.delta.baselineRunId} · 可见锐边 ${mm(value.delta.overall.visibleSharpMm.before)} → ${mm(value.delta.overall.visibleSharpMm.after)} mm` +
            `（${signed(value.delta.overall.visibleSharpMm.delta)}）· 改善 ${value.delta.improved.length} · 变差 ${value.delta.regressed.length}` +
            (value.delta.added.length ? ` · 新增 ${value.delta.added.length}` : '') +
            (value.delta.removed.length ? ` · 移除 ${value.delta.removed.length}` : ''),
            ...value.delta.improved.slice(0, 3).map((part: string) => {
              const d = value.delta.perPart.find((x: any) => x.part === part);
              return `    ↑ ${part} ${mm(d?.beforeMm)} → ${mm(d?.afterMm)} mm`;
            }),
            ...value.delta.regressed.slice(0, 3).map((part: string) => {
              const d = value.delta.perPart.find((x: any) => x.part === part);
              return `    ↓ ${part} ${mm(d?.beforeMm)} → ${mm(d?.afterMm)} mm`;
            }),
          ] : []),
        ];
        return [{ type: 'text', text: lines.join('\n') }];
      },
    },
    timeoutMs: 180_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as {
        manifestPath: string;
        mode?: 'judge' | 'scan' | 'both';
        maxVisibleSharpMm?: number;
        cellMm?: number;
        views?: number;
        visibilityThreshold?: number;
        minFeatureMm?: number;
        budgetPath?: string;
        baselineRunId?: string;
      };
      const project = await allStores(exec);
      const { store, runStore, cwd } = project;

      // Baseline for the repair loop: an earlier appearance run. Validated up
      // front so a bad id fails before the expensive worker call.
      let baselineReport: AppearanceReportLike | null = null;
      if (a.baselineRunId) {
        const entry = await readRun(runStore, a.baselineRunId);
        if (!entry) {
          throw argError('check_appearance', 'baselineRunId', 'no such run',
            'the id of an earlier appearance run in this project', { received: a.baselineRunId });
        }
        if (entry.kind !== 'appearance') {
          throw argError('check_appearance', 'baselineRunId', 'the run is not an appearance run',
            'a run written by check_appearance', { received: `${a.baselineRunId} (${entry.kind})` });
        }
        const reportPath = runFilePath(runStore, a.baselineRunId, 'report.json');
        try {
          baselineReport = JSON.parse(await readFile(reportPath!, 'utf8')) as AppearanceReportLike;
        } catch {
          throw argError('check_appearance', 'baselineRunId', 'the run has no readable report.json',
            'an appearance run that kept its report (every check_appearance run does)', { received: a.baselineRunId });
        }
        if (!baselineReport?.judgement) {
          throw argError('check_appearance', 'baselineRunId', 'the run report has no judgement',
            'an appearance run whose report.json carries `judgement`', { received: a.baselineRunId });
        }
      }
      const resolved = await resolveAssemblyManifestPath(a.manifestPath, {
        workspace: cwd,
        dataRoot: store.root,
      });
      let manifest: { name?: string; root?: any };
      try {
        manifest = JSON.parse(await readFile(resolved.path, 'utf8'));
      } catch (err) {
        throw argError('check_appearance', 'manifestPath', 'manifest is not readable JSON',
          'a JSON file matching schemas/assembly-manifest.schema.json', { received: String(err).slice(0, 160) });
      }
      const flat = flattenParts(manifest.root as any);
      if (flat.length < 2) {
        throw argError('check_appearance', 'manifestPath',
          'a single part has no appearance to judge',
          'a manifest with at least two parts; appearance is a relation (proportion, alignment, repetition)',
          { received: flat.length });
      }

      const REFERENCE_HINTS = ['外购', '螺钉', '螺母', '螺栓', '销', 'M3', 'screw', 'nut', 'bolt'];
      const roleOf = (node: any, id: string): 'printed' | 'purchased' | 'reference' => {
        if (node?.role) return node.role;
        if (node?.source === 'stock') return 'purchased';
        const label = `${node?.name ?? ''} ${node?.part ?? ''} ${id}`;
        return REFERENCE_HINTS.some((h) => label.includes(h)) ? 'purchased' : 'printed';
      };

      const parts: any[] = [];
      for (const fp of flat) {
        const version = fp.node.version;
        if (!version) continue; // stock part: no geometry to judge, and it is not an endpoint here
        const stl = join(store.root, 'versions', version, 'model.stl');
        if (!existsSync(stl)) {
          throw argError('check_appearance', 'manifestPath', 'a cited version has no model.stl',
            'a manifest whose every version exists in the store', { received: `${version} (part ${fp.id})` });
        }
        parts.push({
          id: fp.id, version, path: stl,
          transform: fp.transform ?? {},
          group: fp.node.group,
          role: roleOf(fp.node, fp.id),
          // a guessed role must stay legible in the report, or "13 printed parts"
          // silently includes the screws the heuristic failed to catch
          roleAssumed: !fp.node.role && fp.node.source !== 'stock',
        });
      }
      if (parts.length < 2) {
        throw argError('check_appearance', 'manifestPath', 'fewer than two parts carry geometry',
          'a set, not a single part', { received: parts.length });
      }

      // The budget file is read first: `symmetry` is declared there and the worker
      // needs it before it can sweep the silhouettes.
      let budgetSpec: any = null;
      let budgetAbs = '';
      // The CRITERION this run judged against, kept with the run.
      //
      // A hash alone is not enough: the project workspace is NOT required to be a
      // git repository (it is any directory a user binds), so "look up the bytes by
      // hash" would be an assumption borrowed from this repo's own checkout. The
      // snapshot below is what makes a verdict reproducible later and lets an audit
      // diff the criterion a run used against the file as it is now.
      let budgetEvidence: { hash: string; modifiedAt: string; content: any } | null = null;
      // Default to the budget next to the manifest when one exists: the skeleton
      // write_assembly creates is only useful if the check reads it without the
      // caller remembering a second path. An explicit budgetPath still wins, and a
      // missing sibling means "no declared criterion" — never an invented one.
      const budgetFile = budgetPathFor(resolved.path, a.budgetPath, cwd);
      if (budgetFile) {
        budgetAbs = budgetFile;
        try {
          const budgetText = await readFile(budgetAbs, 'utf8');
          budgetSpec = JSON.parse(budgetText);
          budgetEvidence = {
            hash: `sha256:${createHash('sha256').update(budgetText).digest('hex')}`,
            modifiedAt: (await stat(budgetAbs)).mtime.toISOString(),
            content: budgetSpec,
          };
        } catch (err) {
          throw argError('check_appearance', 'budgetPath', 'budget file is not readable JSON',
            'a JSON file like assembly/budget.json', { received: String(err).slice(0, 120) });
        }
      }

      const worker = await ensurePythonWorker();
      const raw = await worker.request<any>('check_appearance', {
        parts,
        cellMm: a.cellMm,
        views: a.views,
        visibilityThreshold: a.visibilityThreshold,
        minFeatureMm: a.minFeatureMm,
        symmetry: budgetSpec?.symmetry,
      });

      const j = raw.judgement ?? {};

      // ---- declared size limit (brief.limits): SIZE vs SIZE ----------------
      // `brief.limits` is an EXTENT (hi - lo), not a coordinate range: the user can
      // answer "it must fit a 600 mm drawer", while a range would also pin an
      // assembly origin the user never chose. Measured from the whole SCENE bbox,
      // so a purchased part sticking out counts too (G17).
      const declaredLimits = (manifest as any)?.root?.brief?.limits;
      let sizeLimit: any = null;
      if (declaredLimits && declaredLimits.source !== 'none' && Array.isArray(raw.sceneBBoxMm)) {
        const [[lx, ly, lz], [hx, hy, hz]] = raw.sceneBBoxMm as number[][];
        const extents = { x: Math.round((hx - lx) * 10) / 10, y: Math.round((hy - ly) * 10) / 10, z: Math.round((hz - lz) * 10) / 10 };
        const asked: any = { x: declaredLimits.maxX, y: declaredLimits.maxY, z: declaredLimits.maxZ };
        const acceptedRows = Array.isArray(budgetSpec?.overruns) ? budgetSpec.overruns : [];
        const overruns: any[] = [];
        for (const axis of ['x', 'y', 'z'] as const) {
          const max = asked[axis];
          if (typeof max !== 'number') continue; // an omitted axis is unconstrained, not zero
          const overMm = Math.round((extents[axis] - max) * 10) / 10;
          if (overMm <= 0) continue;
          // A size over-run is accepted the same way a budget over-run is: a written
          // reason plus a human `acceptedBy` under group "整机".
          const hit = acceptedRows.find((o: any) => String(o?.group ?? '').trim() === '整机'
            && String(o?.axis ?? '').trim() === axis && String(o?.direction ?? '').trim() === 'above');
          const reason = String(hit?.reason ?? '').trim();
          const status = !hit || !reason ? 'unjustified'
            : (String(hit?.status) === 'accepted' && String(hit?.acceptedBy ?? '').trim()) ? 'accepted' : 'pending';
          overruns.push({
            axis, direction: 'above', overMm, measuredMm: extents[axis], budgetMm: max,
            status, reason: reason || null, acceptedBy: hit ? (String(hit.acceptedBy ?? '').trim() || null) : null,
          });
        }
        sizeLimit = {
          declared: { x: asked.x ?? null, y: asked.y ?? null, z: asked.z ?? null },
          actual: extents,
          sceneBBoxMm: raw.sceneBBoxMm,
          overruns,
          verdict: overruns.length ? 'over' : 'within',
          note: 'limits are SIZES: measured extent (hi − lo) against maxX/maxY/maxZ. Being over is a decision, not a failure — it needs a reason and an acceptedBy under group "整机" in budget.json.',
        };
      }

      const delta = baselineReport && a.baselineRunId
        ? computeAppearanceDelta(a.baselineRunId, baselineReport, raw as AppearanceReportLike)
        : null;
      let verdict: 'excluded' | 'not-excluded' | 'check' = 'check';
      let note = '没有声明 maxVisibleSharpMm —— 缺一个阈值不等于通过，这只是读数。';

      // ---- declared exposure vs measured visibility ---------------------------
      // "Appearance part vs structural part" is not a part label (2026-12-01): the
      // declaration lives on a functional group, the measurement lives on geometry.
      // This only REPORTS a mismatch; it must not change the verdict in P0.
      const exposureGroups = Array.isArray(budgetSpec?.groups)
        ? budgetSpec.groups
            .map((g: any) => ({ id: String(g?.id ?? '').trim(), exposure: g?.exposure }))
            .filter((g: any) => g.id)
        : [];
      const exposure = exposureGroups.length
        ? reconcileExposure(exposureGroups, parts.map((p) => ({ id: p.id, group: p.group })), j.findings ?? [])
        : null;

      // ---- group envelopes (budget) ------------------------------------------
      // A group is a set of PARTS; its envelope is the union of their bboxes. The
      // budget is a claim about proportions, and a proportion that nothing measures
      // is exactly how a 259 mm machine gets designed against a 190 mm intent.
      let budget: any = null;
      if (budgetSpec) {
        const spec: any = budgetSpec;
        // An axis that is not declared must stay null, never ±Infinity: Infinity is
        // not lossless JSON (it serializes to null), so the tool-output contract
        // rejects the whole value — which is exactly how a skeleton budget with no
        // envelopes at all used to crash the check.
        const pair = (v: any) => (Array.isArray(v) && v.length === 2
          && v.every((n: any) => typeof n === 'number' && Number.isFinite(n)))
          ? [v[0], v[1]] as [number, number]
          : null;
        const box = (b: any) => ({ x: pair(b?.x), y: pair(b?.y), z: pair(b?.z) });
        /** null when no axis is declared: an empty envelope judges nothing. */
        const declaredBox = (b: any) => {
          const env = box(b);
          return env.x || env.y || env.z ? env : null;
        };
        const unionOf = (list: any[]) => {
          const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
          for (const f of list) {
            const bb = f.bboxMm;
            if (!bb) continue;
            for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], bb[0][k]); hi[k] = Math.max(hi[k], bb[1][k]); }
          }
          return [lo, hi];
        };
        const over = (env: any, act: number[][]) => {
          const axes: any = { x: null, y: null, z: null };
          let any = false;
          for (const [k, i] of [['x', 0], ['y', 1], ['z', 2]] as const) {
            const declared = env[k];
            if (!declared) continue; // undeclared axis: not judged, and not "within" either
            const loOver = Math.max(0, Math.round((declared[0] - act[0][i]) * 10) / 10);
            const hiOver = Math.max(0, Math.round((act[1][i] - declared[1]) * 10) / 10);
            axes[k] = [loOver, hiOver];
            if (loOver > 0 || hiOver > 0) any = true;
          }
          return { overBy: axes, over: any };
        };
        const findings = j.findings ?? [];
        const groups = (spec.groups ?? []).map((g: any) => {
          const members = parts.filter((pt) => pt.group === g.id);
          const memberFindings = findings.filter((f: any) => members.some((m) => m.id === f.part));
          const act = unionOf(memberFindings);
          const typed = { id: g.id, parts: members.map((m) => m.id) };
          const env = declaredBox(g.envelope);
          if (!Number.isFinite(act[0][0])) {
            return { ...typed, measured: false, declared: Boolean(env),
                     note: 'no judged member carried a bbox (purchased/reference members are not measured)' };
          }
          const actual = { x: [act[0][0], act[1][0]], y: [act[0][1], act[1][1]], z: [act[0][2], act[1][2]] };
          if (!env) {
            // A group with no envelope was never judged; saying "within" would be
            // the same false all-clear as an empty budget.
            return { ...typed, measured: true, declared: false, envelope: null, actual, overBy: null, verdict: 'undeclared' };
          }
          const res = over(env, act);
          return { ...typed, measured: true, declared: true, envelope: env, actual,
                   overBy: res.overBy, verdict: res.over ? 'over' : 'within' };
        });
        // The whole-machine actual comes from the SCENE bbox when the worker sends
        // it: unionOf(findings) only covers the judged (printed) parts, so a bought
        // motor sticking out would have been invisible (G17).
        const all = Array.isArray(raw.sceneBBoxMm) ? raw.sceneBBoxMm as number[][] : unionOf(findings);
        const overallEnv = declaredBox(spec.envelope);
        const overall = Number.isFinite(all[0][0]) && overallEnv ? (() => {
          const res = over(overallEnv, all);
          return { envelope: overallEnv, actual: { x: [all[0][0], all[1][0]], y: [all[0][1], all[1][1]], z: [all[0][2], all[1][2]] },
                   overBy: res.overBy, verdict: res.over ? 'over' : 'within' };
        })() : null;
        const unassigned = parts.filter((pt) => !pt.group).map((pt) => pt.id);
        // A group the manifest declares but the budget does not list is in NO
        // comparison below: it is not "unassigned" either (that list only holds
        // parts without a group). Before this it was silently unmeasured while the
        // verdict said "all groups within" — a pass for work nobody did.
        const budgetGroupIds = new Set((spec.groups ?? []).map((g: any) => String(g?.id ?? '').trim()).filter(Boolean));
        const manifestGroupIds = [...new Set(parts.map((pt) => pt.group).filter(Boolean))] as string[];
        const unbudgeted = manifestGroupIds.filter((g) => !budgetGroupIds.has(g));

        // ---- overrun state machine ------------------------------------------
        // within | unjustified | pending | accepted. An over-run is ALLOWED, but only
        // once someone wrote down why (reason) and someone accepted it (acceptedBy).
        // A declaration without a reason is not a justification, and a proposal the
        // machine filed against itself is not an acceptance — that would make the
        // budget a formality nobody reads.
        const declared = Array.isArray(spec.overruns) ? spec.overruns : [];
        const txt = (v: unknown) => String(v ?? '').trim();
        const overruns: any[] = [];
        const pushOver = (gid: string, axis: string, dir: 'above' | 'below', over: number,
                          measured: number, limit: number) => {
          const hit = declared.find((o: any) => txt(o.group) === gid && txt(o.axis) === axis && txt(o.direction) === dir);
          const reason = hit ? txt(hit.reason) : '';
          const status = !hit || !reason ? 'unjustified'
            : (txt(hit.status) === 'accepted' && txt(hit.acceptedBy)) ? 'accepted' : 'pending';
          overruns.push({
            group: gid, axis, direction: dir, overMm: over, measuredMm: measured, budgetMm: limit,
            status, reason: reason || null, evidence: hit?.evidence ?? [],
            acceptedBy: hit ? (txt(hit.acceptedBy) || null) : null,
          });
        };
        for (const g of groups) {
          if (g.verdict !== 'over') continue;
          for (const axis of ['x', 'y', 'z'] as const) {
            const o = g.overBy?.[axis] ?? [0, 0];
            if (o[0] > 0) pushOver(g.id, axis, 'below', o[0], g.actual[axis][0], g.envelope?.[axis]?.[0] ?? 0);
            if (o[1] > 0) pushOver(g.id, axis, 'above', o[1], g.actual[axis][1], g.envelope?.[axis]?.[1] ?? 0);
          }
        }
        if (overall?.verdict === 'over') {
          for (const axis of ['x', 'y', 'z'] as const) {
            const o = overall.overBy?.[axis] ?? [0, 0];
            if (o[0] > 0) pushOver('整机', axis, 'below', o[0], overall.actual[axis][0], overall.envelope?.[axis]?.[0] ?? 0);
            if (o[1] > 0) pushOver('整机', axis, 'above', o[1], overall.actual[axis][1], overall.envelope?.[axis]?.[1] ?? 0);
          }
        }
        const blocking = overruns.filter((o) => o.status !== 'accepted');
        // "Compared" means an envelope was DECLARED and something was measured
        // against it. A group with no envelope is not a comparison.
        const compared = overall !== null
          || groups.some((g: any) => g.declared === true && g.measured !== false);
        budget = {
          file: budgetAbs,
          hash: budgetEvidence?.hash ?? null,
          modifiedAt: budgetEvidence?.modifiedAt ?? null,
          product: overall, groups, unassigned, unbudgeted, compared, overruns,
          blocking: blocking.length,
          verdict: overruns.length ? 'over' : (compared ? 'within' : 'undeclared'),
          note: 'a group is a set of parts; its envelope is the union of its members. An over-run is a decision, ' +
                'not a failure: it needs a reason (overruns[].reason) and an acceptance (status:"accepted" + acceptedBy).',
        };
        // One place decides: an overrun needs a reason + a human acceptance, and
        // "within" also requires that something was actually compared and that
        // every manifest group was covered (see appearance-budget.ts).
        const decision = budgetVerdict({ statuses: overruns.map((o: any) => o.status), compared, unbudgeted });
        verdict = decision.verdict;
        note = decision.note;
      }

      // A size over-run is the one hard criterion this premise gives. It can turn a
      // check into an exclusion; being WITHIN never turns check into a pass (that
      // would read as "the appearance is fine" when only the box was measured).
      if (sizeLimit?.overruns?.length) {
        const blockingSize = sizeLimit.overruns.filter((o: any) => o.status !== 'accepted').length;
        if (blockingSize > 0 && verdict !== 'excluded') {
          verdict = 'excluded';
          note = `外廓超界 ${sizeLimit.overruns.length} 项（未批准 ${blockingSize}）——详见 sizeLimit。`;
        } else if (blockingSize === 0 && verdict === 'not-excluded') {
          note = `${note} 另：${sizeLimit.overruns.length} 项外廓超界已批准。`;
        }
      }

      if (verdict === 'check' && typeof a.maxVisibleSharpMm === 'number') {
        verdict = (j.visibleSharpMm ?? 0) > a.maxVisibleSharpMm ? 'excluded' : 'not-excluded';
        note = `声明预算 ${a.maxVisibleSharpMm} mm，实测 ${j.visibleSharpMm} mm。`;
      }
      const value: any = {
        scope: 'assembly',
        manifest: resolved.path,
        parts: raw.parts,
        verdict,
        note,
      };
      if (a.mode !== 'scan') value.judgement = raw.judgement;
      if (a.mode !== 'judge') value.attention = raw.attention;
      if (budget) value.budget = budget;
      if (sizeLimit) value.sizeLimit = sizeLimit;
      if (exposure) value.exposure = exposure;
      if (delta) value.delta = delta;

      const run = await beginRun(runStore, {
        kind: 'appearance',
        title: `外观检查 · ${manifest.name ?? resolved.path}`,
      });
      await run.json('report.json', raw);
      // Keep the criterion, not a pointer to it: the run must be reproducible in a
      // workspace that is not a git repo.
      if (budgetEvidence) await run.json('budget-snapshot.json', { path: budgetAbs, ...budgetEvidence });
      // The declared-vs-measured ownership is part of the run's evidence: a future
      // audit must be able to see which groups were declared and what was measured.
      if (exposure) await run.json('exposure.json', exposure);
      await run.commit({
        sourceVersionIds: [...new Set(parts.map((p) => p.version))],
        judgement: verdict === 'excluded' ? 'excluded' : verdict === 'not-excluded' ? 'not-excluded' : 'difficult',
        status: verdict === 'excluded' ? 'fail' : verdict === 'not-excluded' ? 'pass' : 'check',
        summary: `可见锐边 ${j.visibleSharpMm} mm · 密度 ${j.visibleSharpPerKmm2} · 平端面 ${(raw.attention?.items ?? []).filter((i: any) => i.kind === 'termination').length}` +
          (budgetEvidence ? ` · 预算 ${budgetEvidence.hash.slice(7, 15)}` : '') +
          (budget
            ? (budget.overruns ?? []).length
              ? ` · 包络超 ${budget.overruns.length} 项` + (budget.blocking ? `（未批准 ${budget.blocking}）` : '（全部已批准）')
              : (budget.unbudgeted ?? []).length
                ? ` · ${budget.unbudgeted.length} 组未在预算内`
                : budget.compared ? ' · 包络合规' : ' · 无可判包络'
            : '') +
          (sizeLimit
            ? sizeLimit.overruns.length
              ? ` · 外廓超 ${sizeLimit.overruns.length} 项`
              : ' · 外廓在声明尺寸内'
            : '') +
          (exposure?.conflicts?.length
            ? ` · 归属冲突 ${exposure.conflicts.length}（只报告）`
            : exposure?.declaredGroups ? ' · 归属无冲突' : '') +
          (delta?.overall.visibleSharpMm.delta != null
            ? ` · Δ ${delta.overall.visibleSharpMm.delta > 0 ? '+' : ''}${delta.overall.visibleSharpMm.delta} mm（${delta.baselineRunId}）`
            : ''),
        subject: `manifest:${relativeSubject(project, resolved.path)}`,
      });

      return value;
    },
  }), { id: 'cad_check', action: 'appearance' });

  // --- assembly manifest v1: executable interface contracts (L0) ---
  // Shared by the check_assembly tool (LLM-initiated) and the manual
  // POST /api/cad/assembly/run route — identical report shape either way.
  //
  // The manifest is a file the AGENT authors, so a relative path resolves
  // against the session workspace first and the plugin data root second; see
  // resolveAssemblyManifestPath() for why the order is that way round.
  async function runAssemblyCheckJob(
    manifestPath: string | undefined,
    project: ProjectStores,
    opts: { adjacencyThresholdMm?: number } = {},
  ): Promise<{ report: Awaited<ReturnType<typeof import('./assembly-check.ts').runAssemblyCheck>>; manifestFile: string; origin: string }> {
    const { store, runStore } = project;
    const { runAssemblyCheck, saveAssemblyCheckPointer } = await import('./assembly-check.ts');
    const resolved = await resolveAssemblyManifestPath(manifestPath, {
      workspace: project.cwd,
      dataRoot: store.root,
    });
    const path = resolved.path;
    // The runs are what a motion-clearance interface cites as its evidence, so
    // the checker has to see them (see assembly-check.ts).
    const runs = await listRuns(runStore);
    const report = await runAssemblyCheck(store, path, {
      adjacencyThresholdMm: opts.adjacencyThresholdMm,
      runs,
    });

    // Declared features are CHECK-ONLY: verify them against the same versions,
    // never generate geometry from them. A part without a version is BOM-only;
    // its features are reported skipped, not passed.
    const featureResults = await checkManifestFeatures(store.root, path);
    if (featureResults.length > 0) {
      report.features = featureResults;
      const featurePass = featureResults.filter((f) => f.verdict === 'pass').length;
      const featureFail = featureResults.filter((f) => f.verdict === 'fail').length;
      const featureSkipped = featureResults.filter((f) => f.verdict === 'skipped').length;
      report.summary.features = {
        total: featureResults.length, pass: featurePass, fail: featureFail, skipped: featureSkipped,
      };
      if (featureFail > 0) report.overallStatus = 'fail';
      else if (featureSkipped > 0 && report.overallStatus === 'pass') report.overallStatus = 'check';
    }

    // Printed-in-place pairs (2026-12-10): one printed object, so the gap must
    // clear the process minimum or the printer fuses it. A failing gap is a hard
    // failure: the part cannot come out, so it can never be an assembly step.
    const { checkManifestPrintInPlace } = await import('./print-in-place.ts');
    const printInPlace = await checkManifestPrintInPlace(store, path);
    if (printInPlace.length > 0) {
      report.printInPlace = printInPlace;
      const pass = printInPlace.filter((p) => p.verdict === 'pass').length;
      const fail = printInPlace.filter((p) => p.verdict === 'fail').length;
      const skipped = printInPlace.filter((p) => p.verdict === 'skipped').length;
      report.summary.printInPlace = { total: printInPlace.length, pass, fail, skipped };
      if (fail > 0) report.overallStatus = 'fail';
      else if (skipped > 0 && report.overallStatus === 'pass') report.overallStatus = 'check';
    }

    // Declared insertion paths (2026-12-10). The same contract, one more pass:
    // slide each declared part along its own datum from outside to the assembled
    // pose. `blocked` is a hard violation — "cannot go in" means the design has
    // to change, so it turns the run red (and the delivery gate already blocks a
    // red latest assembly-check). `blocked-until` is NOT a defect: the removal
    // sequence reaches it in a different order.
    const { checkManifestInsertionsDetailed, applyInsertionResults } = await import('./insertions.ts');
    const insertionCheck = await checkManifestInsertionsDetailed(store, path);
    applyInsertionResults(
      report as Parameters<typeof applyInsertionResults>[0],
      insertionCheck.results,
      insertionCheck.coverage,
      insertionCheck.assemblySequence,
      insertionCheck.assemblyLevels,
    );

    // Provenance: manifest part nodes name their version, so the check is tied
    // to exactly the versions it audited.
    let sourceVersionIds: string[] = [];
    try {
      const manifest = JSON.parse(await readFile(path, 'utf8')) as { root?: unknown };
      const found = new Set<string>();
      const walk = (node: any) => {
        if (!node || typeof node !== 'object') return;
        if (typeof node.version === 'string') found.add(node.version);
        for (const child of node.children ?? []) walk(child);
      };
      walk(manifest.root);
      sourceVersionIds = [...found];
    } catch { /* manifest unreadable — the report already carries the error */ }

    const run = await beginRun(runStore, {
      kind: 'assembly-check',
      title: `装配清单检查 · ${report.manifestName}`,
    });
    await run.json('report.json', report);
    await run.commit({
      sourceVersionIds,
      // The canonical judgement (same derivation as the tool's reply): a hard violation
      // is a witness; a skipped/intent interface is "nobody evaluated it" -> difficult.
      judgement: ((report.features ?? []).some((f) => f.verdict === 'fail') || (report.insertions ?? []).some((i) => i.verdict === 'blocked') || (report.assemblySequence?.issues?.length ?? 0) > 0 || report.results.some((r) => r.verdict === 'hard-violation') || (report.operatorAccess ?? []).some((r) => r.verdict === 'fail'))
        ? 'excluded'
        : (report.results.length === 0 ||
           report.results.some((r) => r.verdict === 'skipped' || r.verdict === 'intent-flag') ||
           (report.features ?? []).some((f) => f.verdict === 'skipped') ||
           (report.insertions ?? []).some((i) => i.verdict === 'skipped') ||
           (report.operatorAccess ?? []).some((r) => r.verdict === 'skipped') ||
           (report.insertionCoverage?.missing ?? 0) > 0 ||
           (report.insertionCoverage?.waived ?? 0) > 0)
          ? 'difficult'
          : 'not-excluded',
      status: report.overallStatus,
      summary: `${report.summary.interfaces} 接口 · 通过 ${report.summary.pass} · ` +
        `硬冲突 ${report.summary.hardViolations} · 未声明 ${report.summary.undeclared}` +
        (report.summary.features
          ? ` · 特征 ${report.summary.features.pass}/${report.summary.features.total}` +
            (report.summary.features.fail ? `（失败 ${report.summary.features.fail}）` : '') +
            (report.summary.features.skipped ? `（跳过 ${report.summary.features.skipped}）` : '')
          : '') +
        (report.summary.insertions
          ? ` · 装入 ${report.summary.insertions.free} 可插 / ${report.summary.insertions.blockedUntil} 需换序 / ` +
            `${report.summary.insertions.blocked} 堵死` +
            (report.summary.insertions.skipped ? ` / ${report.summary.insertions.skipped} 跳过` : '') +
            (report.summary.insertions.warnings ? ` / ${report.summary.insertions.warnings} 压装警告` : '') +
            (report.summary.insertions.waived ? ` / ${report.summary.insertions.waived} 豁免` : '') +
            (report.summary.insertions.grouped ? ` / ${report.summary.insertions.grouped} 随组` : '') +
            (report.summary.insertions.units ? ` / ${report.summary.insertions.units} 子装配` : '') +
            (report.summary.insertions.missing ? ` / ${report.summary.insertions.missing} 缺路径` : '') +
            (report.summary.printInPlace ? ` / 套打 ${report.summary.printInPlace.pass}过 ${report.summary.printInPlace.fail}败` : '')
          : '') +
        (report.summary.operatorAccess
          ? ` · 操控可达 ${report.summary.operatorAccess.pass}/${report.summary.operatorAccess.total}` +
            (report.summary.operatorAccess.fail ? `（阻挡 ${report.summary.operatorAccess.fail}）` : '') +
            (report.summary.operatorAccess.skipped ? `（跳过 ${report.summary.operatorAccess.skipped}）` : '')
          : ''),
      // The manifest IS the subject of a contract check: re-running it after a
      // design change replaces the previous verdict, while a negative control
      // (a different manifest) stays a separate, still-meaningful record.
      subject: `manifest:${relativeSubject(project, path)}`,
      // The premise: which manifest hash and sealed-contract revision this
      // verdict audited. A change to either makes the run historical evidence.
      witness: {
        dependsOn: {
          manifest: {
            ...(report.manifestHash ? { hash: report.manifestHash } : {}),
            ...(report.contractRevision !== undefined ? { contractRevision: report.contractRevision } : {}),
            ...(report.contractHash ? { contractHash: report.contractHash } : {}),
          },
        },
      },
    });
    // ONE authority: the run holds the report; the file next to the manifest is a
    // pointer that names it (2026-10-23 audit, FIX-C1).
    await saveAssemblyCheckPointer(path, {
      runId: run.id,
      checkedAt: report.checkedAt,
      manifestPath: path,
      manifestHash: report.manifestHash,
      contractRevision: report.contractRevision,
      contractHash: report.contractHash,
      contractStatus: report.contractStatus,
      schema: 'assembly-check-pointer/v1',
    });
    return { report, manifestFile: path, origin: resolved.origin };
  }

  registerTool(defineTool({
    name: 'check_assembly',
    description:
      'Validate the assembly manifest (BOM + interface contracts): distance (datum-kind aware: plane/plane → perpendicular distance, plane/point → point-to-plane, otherwise point-to-point), diameter-match and coaxial (axis-to-axis offset between datum_axis/datum_cyl endpoints) checks, motion-clearance (static distance plus the motion run you cite in params.runId), spring-preload (stiffness × deflection from the measured installed length), spring-behaviour (axial spring: installed/free/deflection/force with an order-of-magnitude band, direction, solid-height, travel, force at the travel endpoint, buckling attention, optional standardId from the seed catalog, and a USER-DECLARED forceBudgetN/tolerance comparison; no built-in product thresholds), snap-fit (卡扣: lobe beam model → radial force, wedge-model insertion, root strain, self-lock; L1 headline + worst + nextLook, L2 via detail: "checks"; all limits user-declared), plus a discovery pass for undeclared near-touching pairs. Declared `features` (v1: hole-pattern) are CHECKED against the version mesh — never generated from the declaration; a missing/off-PCD/wrong-diameter hole is a feature failure, and the feature of a BOM-only stock part is skipped (not a pass). Insertion paths are a REQUIRED disposition (2026-12-11): every part node needs EXACTLY ONE `insertions` entry (a part-local datum `along`, or a world `axis` for a version without an axis/cylinder datum) or an `insertionWaived` exception. A part with neither makes the check `fail`; more than one path is a structural error (search alternatives with plan_paths, then write the chosen one). Each declared path is swept from outside to the assembled pose and comes back free / blocked-until (clear only at a later removal step, i.e. a valid order exists) / blocked (the design must change) / skipped (no version, pose, missing datum, travel shorter than the part). Printed-in-place parts are covered automatically and cannot declare a path. `attachedTo` groups a member onto a host: the check unions host+members into one rigid body and counts the member as `grouped` (no top-level path). `by` says who asserted a path (absent = assumed; the audit lists assumed/agent paths). A `twistDeg` rotates the part about the same axis (8 sampled angles, the turn itself is checked) before the pull; `unseatMm` moves it along the axis first; `retract` moves it along a SECOND direction first (two-phase: e.g. a radial detent pulled out before the axial pull; mutually exclusive with unseatMm, the retract pose itself is checked, and the main sweep starts there); `snapFit` tolerates a declared transient interference during the turn (strain not verified). The verdict is a NECESSARY condition only (rigid, static): order optimality, tolerances, flex, force and gravity are not tested. Use plan_paths to batch-search candidates before declaring one. The removal sequence itself uses the DECLARED path of each part (twist/unseat/snap/press), so a part behind a twist-open door becomes blocked-until instead of blocked. Nodes accept transform.pose {datum, angleDeg} to rotate a part about its own datum axis (assembly/meshing pose) with the datums following. Interfaces with no implementable operator OR no declared tolerance come back in `skipped` with what would make them checkable — a missing criterion is not a pass. Top-level `operatorAccess[]` declares manual controls (part, grip datum/cylinder, hand radial/axial clearance, forearm direction/radius, revolute/prismatic sweep). Each is checked by exact Manifold boolean over sampled poses: the hand annulus and the outside-reaching forearm corridor, both minus the declared grip cylinder, must not intersect any placed part; pass/fail/skipped is reported per control and is a NECESSARY condition only (no finger/force/comfort/body-size model). It is separate from simulate_motion. A structurally invalid manifest is rejected with path-addressed issues and a minimal example (schema: schemas/assembly-manifest.schema.json). mm, z-up. A relative manifestPath resolves against the session workspace first, then the plugin data root.',
    parameters: {
      manifestPath: {
        type: 'string',
        description:
          'Path to the assembly manifest JSON. Relative paths are tried against the session workspace ' +
          '(e.g. "assembly/assembly.json" → <workspace>/assembly/assembly.json, which the agent can write) ' +
          'and then against the plugin data root; an absolute path is used as given. Defaults to "assembly/assembly.json".',
      },
      adjacencyThresholdMm: {
        type: 'number',
        description:
          'How close counts as "near" in the undeclared-adjacency discovery pass, mm. Default 0.75. ' +
          'Raise it (1.5–2) when the design keeps deliberate clearance gaps you want to see listed; ' +
          'a pair is reported when it interferes OR its gap is below this value.',
      },
      detail: {
        type: 'string',
        enum: ['summary', 'checks'],
        description:
          'Default summary: one headline + worst + nextLook per interface (the attention layer). ' +
          'checks: append the L2 utilization rows (insertion/retention/strain/self-lock) for snap-fit. ' +
          'Raw beam inputs/outputs stay in the run report.',
      },
      includeDetails: {
        type: 'boolean',
        description: 'Facade only: return every violation/skip/undeclared row. Default false — the facade caps each list at maxItems and reports *Omitted.',
      },
      maxItems: {
        type: 'integer',
        description: 'Facade only: rows kept per list by default (1–100; default 20). Ignored when includeDetails is true.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          overallStatus: { type: 'string', required: true },
          // The canonical judgement (src/shared/judgement.ts). Declared HERE because the
          // body returns it HERE — 0849989 put these two lines on validate_assembly by
          // mistake, which made both tools violate their own output contract (the runtime
          // rejects the value before the model ever sees it).
          judgement: { type: 'string', required: true, description: 'The canonical judgement: excluded | difficult | not-excluded. Read THIS, not overallStatus.' },
          judgedBy: {
            type: 'object', required: true, additionalProperties: true,
            description: 'The counts the judgement was derived from. A skipped interface is "unevaluable" and must never read as a pass.',
          },
          manifestPath: { type: 'string' },
          contractRevision: { type: 'integer', description: 'Current sealed-contract revision; pass it to write_assembly. Absent for a legacy/unlocked contract.' },
          contractHash: { type: 'string', description: 'Current sealed-contract payload hash.' },
          adjacencyThresholdMm: { type: 'number' },
          summary: {
            type: 'object', additionalProperties: false, required: true,
            properties: {
              interfaces: { type: 'integer', required: true },
              pass: { type: 'integer', required: true },
              hardViolations: { type: 'integer', required: true },
              intentFlags: { type: 'integer', required: true },
              skipped: { type: 'integer', required: true },
              undeclared: { type: 'integer', required: true },
              features: {
                type: 'object', additionalProperties: false,
                description: 'Declared feature checks (v1 hole-pattern), when the manifest declares any.',
                properties: {
                  total: { type: 'integer', required: true },
                  pass: { type: 'integer', required: true },
                  fail: { type: 'integer', required: true },
                  skipped: { type: 'integer', required: true },
                },
              },
              printInPlace: {
                type: 'object', additionalProperties: false,
                description: 'Printed-in-place pair gap checks, when the manifest declares any.',
                properties: {
                  total: { type: 'integer', required: true },
                  pass: { type: 'integer', required: true },
                  fail: { type: 'integer', required: true },
                  skipped: { type: 'integer', required: true },
                },
              },
              insertions: {
                type: 'object', additionalProperties: false,
                description: 'Insertion-path summary. `total` counts declarations; `parts`/`declared`/`waived`/`missing` count PART nodes. A missing part fails the check.',
                properties: {
                  total: { type: 'integer', required: true },
                  free: { type: 'integer', required: true },
                  blockedUntil: { type: 'integer', required: true },
                  blocked: { type: 'integer', required: true },
                  skipped: { type: 'integer', required: true },
                  warnings: { type: 'integer', required: true },
                  parts: { type: 'integer' },
                  declared: { type: 'integer' },
                  waived: { type: 'integer' },
                  grouped: { type: 'integer' },
                  units: { type: 'integer' },
                  missing: { type: 'integer' },
                },
              },
              operatorAccess: {
                type: 'object', additionalProperties: false,
                description: 'Declared manual-control accessibility results (MOT-01): hand/forearm clearance over the declared sweep. A skipped result is unevaluable, not a pass.',
                properties: {
                  total: { type: 'integer', required: true },
                  pass: { type: 'integer', required: true },
                  fail: { type: 'integer', required: true },
                  skipped: { type: 'integer', required: true },
                },
              },
            },
          },
          features: {
            type: 'array',
            description: 'Per-feature check results. CHECK-ONLY: the declaration never generates geometry. A skipped feature (e.g. BOM-only stock, missing Python) is not a pass.',
            items: {
              type: 'object', additionalProperties: true,
              properties: {
                partId: { type: 'string', required: true },
                partName: { type: 'string', required: true },
                versionId: { type: 'string' },
                featureIndex: { type: 'integer', required: true },
                kind: { type: 'string', required: true },
                verdict: { type: 'string', required: true },
                matched: { type: 'integer', required: true },
                detail: { type: 'string', required: true },
              },
            },
          },
          printInPlace: {
            type: 'array',
            description: 'Printed-in-place pairs: not assembly steps; the measured gap must clear the declared process minimum or the pair fuses. skipped = unevaluable (no version, posed part).',
            items: {
              type: 'object', additionalProperties: true,
              properties: {
                a: { type: 'string', required: true },
                b: { type: 'string', required: true },
                gapMinMm: { type: 'number', required: true },
                gapMm: { type: 'number' },
                verdict: { type: 'string', required: true },
                reason: { type: 'string' },
              },
            },
          },
          insertions: {
            type: 'array',
            description: 'Declared insertion paths. free = clear at the assembled pose; blocked-until = clear only after the declared removal order (a valid order exists, NOT a defect); blocked = the design must change; skipped = unevaluable (no version, pose, missing datum, travel too short). Scope: rigid, static, declared paths (straight/twist/unseat); free is NECESSARY ONLY. blockedAt/clearedAt are sampled at 0.5mm steps; contactAt/clearAt (plan_paths) refine the last step.',
            items: {
              type: 'object', additionalProperties: true,
              properties: {
                part: { type: 'string', required: true },
                levelId: { type: 'string', description: 'Assembly level node id whose direct-child step this row belongs to (root id for top-level rows). Absent in legacy reports.' },
                along: { type: 'string' },
                axis: { type: 'array', items: { type: 'number' } },
                by: { type: 'string' },
                verdict: { type: 'string', required: true },
                travelMm: { type: 'number', required: true },
                axisWorld: { type: 'array', items: { type: 'number' } },
                entrySides: { type: 'array', items: { type: 'string' } },
                clearedAt: { type: 'number' },
                removalDirection: { type: 'array', items: { type: 'number' } },
                order: { type: 'object', additionalProperties: true },
                reason: { type: 'string' },
              },
            },
          },
          insertionCoverage: {
            type: 'object', additionalProperties: false,
            description: 'Per-body coverage. missing>0 fails the check; waived parts are decisions, not passes; grouped parts (attachedTo) travel with their host; units are non-root assembly nodes whose internal paths are checked at their own level. printed parts are not an assembly step.',
            properties: {
              parts: { type: 'integer', required: true },
              declared: { type: 'integer', required: true },
              waived: { type: 'integer', required: true },
              grouped: { type: 'integer', required: true },
              units: { type: 'integer', required: true },
              unitHosts: { type: 'array', items: { type: 'string' } },
              unitParts: { type: 'array', items: { type: 'string' } },
              groupedParts: { type: 'array', items: { type: 'string' } },
              groups: { type: 'array', items: { type: 'object', additionalProperties: true } },
              missing: { type: 'integer', required: true },
              missingParts: { type: 'array', items: { type: 'string' } },
              missingDetails: { type: 'array', items: { type: 'object', additionalProperties: true } },
              waivedParts: { type: 'array', items: { type: 'object', additionalProperties: true } },
              notAnAssemblyStep: { type: 'array', items: { type: 'string' } },
            },
          },
          insertionScope: { type: 'string' },
          assemblySequence: {
            type: 'object', additionalProperties: false,
            description: 'Installation order for this manifest level. source:declared = the manifest assemblySequence passed validation; source:check = derived from the validated removal sequence (reverse). steps are 1-based; issues non-empty means a declared order was rejected and the check fails.',
            properties: {
              source: { type: 'string', required: true },
              steps: {
                type: 'array', required: true,
                items: {
                  type: 'object', additionalProperties: false,
                  properties: {
                    step: { type: 'integer', required: true },
                    part: { type: 'string', required: true },
                  },
                },
              },
              issues: { type: 'array', items: { type: 'string' } },
            },
          },
          assemblyLevels: {
            type: 'array',
            description: 'Per-level assembly hierarchy (root first, then nested assembly units in DFS order). Every level has its direct children and its own order; insertions[].levelId names the level id that owns a row. Old reports without this field are legacy root-level fallback.',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                id: { type: 'string', required: true },
                parent: { type: 'string' },
                children: { type: 'array', required: true, items: { type: 'string' } },
                assemblySequence: {
                  type: 'object', additionalProperties: false,
                  properties: {
                    source: { type: 'string', required: true },
                    steps: {
                      type: 'array', required: true,
                      items: {
                        type: 'object', additionalProperties: false,
                        properties: {
                          step: { type: 'integer', required: true },
                          part: { type: 'string', required: true },
                        },
                      },
                    },
                    issues: { type: 'array', items: { type: 'string' } },
                  },
                },
              },
            },
          },
          operatorAccess: {
            type: 'array',
            description: 'Declared manual controls (operatorAccess[]) checked geometrically: grip cylinder + hand/forearm clearance swept over the declared motion. pass = the declared rigid clearance gauge did not intersect any part at any sampled pose; fail = blocked (firstCollision); skipped = missing geometry/datum, never a pass. This is separate from simulate_motion and is a NECESSARY condition only.',
            items: {
              type: 'object', additionalProperties: true,
              properties: {
                id: { type: 'string', required: true },
                part: { type: 'string', required: true },
                verdict: { type: 'string', required: true },
                detail: { type: 'string', required: true },
                samples: { type: 'integer' },
                maxStep: { type: 'number' },
                firstCollision: { type: 'object', additionalProperties: true },
                collisionCount: { type: 'integer' },
              },
            },
          },
          hardViolations: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                interfaceId: { type: 'string', required: true },
                a: { type: 'string', required: true },
                b: { type: 'string', required: true },
                verdict: { type: 'string', required: true },
                measured: { type: 'number' },
                detail: { type: 'string', required: true },
              },
            },
          },
          intentFlags: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                interfaceId: { type: 'string', required: true },
                a: { type: 'string', required: true },
                b: { type: 'string', required: true },
                verdict: { type: 'string', required: true },
                measured: { type: 'number' },
                detail: { type: 'string', required: true },
              },
            },
          },
          skipped: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                interfaceId: { type: 'string', required: true },
                a: { type: 'string', required: true },
                b: { type: 'string', required: true },
                verdict: { type: 'string', required: true },
                // `verdictFor` sets `measured` on every skipped item too (the
                // "missing criterion is not a pass" verdicts still carry the
                // number they measured). Omitting it here rejected the tool's
                // own value on tolerance-less manifests while the run had
                // already committed — the worst half of both worlds.
                measured: { type: 'number' },
                detail: { type: 'string', required: true },
              },
            },
          },
          undeclared: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                partA: { type: 'string', required: true },
                partB: { type: 'string', required: true },
                minDistance: { type: 'number', required: true },
                intersectionVolume: { type: 'number', required: true },
              },
            },
          },
        },
      },
      render: (_args: unknown, value: unknown) => [{
        type: 'text',
        text: JSON.stringify(value),
      }],
    },
    async execute(args: unknown, exec: unknown) {
      const a = args as { manifestPath?: string; adjacencyThresholdMm?: number; detail?: 'summary' | 'checks' };
      const { report, manifestFile } = await runAssemblyCheckJob(a.manifestPath, await allStores(exec), {
        adjacencyThresholdMm: a.adjacencyThresholdMm,
      });
      const trim = (r: InterfaceCheckResult) => {
        const l2 = a.detail === 'checks' && r.snapFit ? ` | checks: ${formatSnapFitChecks(r.snapFit)}` : '';
        return {
          interfaceId: r.interfaceId, a: r.a, b: r.b,
          verdict: r.verdict,
          // A skipped interface may have no measurement (e.g. spring-preload
          // without freeLength/stiffness). An `undefined` property is not
          // lossless JSON and the output guard rejects the whole value — the run
          // had already committed, so the caller lost both the value and the
          // reason. Omit the key instead of writing `undefined`.
          ...(Number.isFinite(r.measured) ? { measured: r.measured } : {}),
          detail: `${r.detail}${l2}`,
        };
      };
      return {
        overallStatus: report.overallStatus,
        // Which file was actually audited: the agent can no longer tell from the
        // path it passed (workspace vs data root), and the answer matters when a
        // stale copy is the reason a check disagrees with the source of truth.
        manifestPath: manifestFile,
        ...(Number.isInteger(report.contractRevision) ? { contractRevision: report.contractRevision } : {}),
        ...(report.contractHash ? { contractHash: report.contractHash } : {}),
        adjacencyThresholdMm: report.adjacencyThresholdMm,
        summary: report.summary,
        ...(report.features ? { features: report.features as unknown as never } : {}),
        ...(report.printInPlace ? { printInPlace: report.printInPlace as unknown as never } : {}),
        ...(report.insertions ? { insertions: report.insertions as unknown as never } : {}),
        ...(report.insertionCoverage ? { insertionCoverage: report.insertionCoverage as unknown as never } : {}),
        ...(report.assemblySequence ? { assemblySequence: report.assemblySequence as unknown as never } : {}),
        ...(report.assemblyLevels ? { assemblyLevels: report.assemblyLevels as unknown as never } : {}),
        ...(report.operatorAccess ? { operatorAccess: report.operatorAccess as unknown as never } : {}),
        ...(report.insertionScope ? { insertionScope: report.insertionScope } : {}),
        hardViolations: report.results.filter((r) => r.verdict === 'hard-violation').map(trim),
        intentFlags: report.results.filter((r) => r.verdict === 'intent-flag').map(trim),
        // The canonical judgement (src/shared/judgement.ts). Derived, not re-decided:
        //   hard-violation -> excluded   (a witness contradicts the contract)
        //   skipped/intent -> difficult  (an interface nobody evaluated, or a soft signal:
        //                                 a skipped check is exactly "unevaluable", and it
        //                                 must never read as pass — microscope2 had two)
        //   none           -> not-excluded
        judgement: ((report.features ?? []).some((f) => f.verdict === 'fail') ||
          (report.insertions ?? []).some((i) => i.verdict === 'blocked') ||
          (report.assemblySequence?.issues?.length ?? 0) > 0 ||
          (report.operatorAccess ?? []).some((r) => r.verdict === 'fail') ||
          report.results.some((r) => r.verdict === 'hard-violation'))
          ? 'excluded'
          : (report.results.length === 0 ||
             report.results.some((r) => r.verdict === 'skipped' || r.verdict === 'intent-flag') ||
             (report.features ?? []).some((f) => f.verdict === 'skipped') ||
             (report.insertions ?? []).some((i) => i.verdict === 'skipped') ||
             (report.operatorAccess ?? []).some((r) => r.verdict === 'skipped') ||
             (report.insertionCoverage?.missing ?? 0) > 0 ||
             (report.insertionCoverage?.waived ?? 0) > 0)
            ? 'difficult'   // an EMPTY contract is an unevaluated one, not a satisfied one
            : 'not-excluded',
        judgedBy: {
          hardViolations: report.results.filter((r) => r.verdict === 'hard-violation').length,
          intentFlags: report.results.filter((r) => r.verdict === 'intent-flag').length,
          skipped: report.results.filter((r) => r.verdict === 'skipped').length,
          undeclared: (report.undeclared ?? []).length,
          ...(report.summary.features ? { features: report.summary.features } : {}),
          ...(report.summary.insertions ? { insertions: report.summary.insertions } : {}),
          ...(report.summary.operatorAccess ? { operatorAccess: report.summary.operatorAccess } : {}),
        },
        // The skips carry the instructions for how to make them checkable; a
        // bare count let "overallStatus: pass" read as "everything was verified"
        // (the microscope2 run had two interfaces nobody ever evaluated).
        skipped: report.results.filter((r) => r.verdict === 'skipped').map(trim),
        undeclared: report.undeclared,
      };
    },
  }), {
    id: 'cad_assembly',
    action: 'check',
    trim: trimAssemblyCheck,
  });

  // --- plan_paths: the ENGINE half of agent assembly planning -----------------
  //
  // The agent proposes candidates (axis/datum, side, twist, unseat); this tests
  // them in ONE worker call and returns free/blocked, the measured distance, the
  // blockers and the twist peak. It writes nothing: the agent reads the table,
  // picks a path, and writes it into the contract. `free` is necessary only
  // (rigid, static); strain, force and sequence optimality are not verified.
  registerTool(defineTool({
    name: 'plan_paths',
    description:
      'Batch-search candidate assembly paths for a manifest: for each spec {part, along|axis, sides?, travelMm, twistDeg?, unseatMm?, snapMaxMm3?, poses?[]} (transform.pose parts are baked like check_assembly) ' +
      'the engine tests the candidate in ONE call and returns per-candidate free/blocked, clearedAt/blockedAt, the blockers at the first ' +
      'blocking step, and the twist collision peak. This is the ENGINE half of agent planning: the agent proposes axes/sides/twist/unseat and ' +
      'reads the table; the engine owns the continuous parameters. A `poses` entry moves ANOTHER part aside (rotate/translate) as a hypothetical service pose. It writes nothing. free is NECESSARY ONLY (rigid, static, single segment ' +
      'or twist/unseat); strain, force, gravity, fixtures and order optimality are NOT verified. After choosing, declare the path with ' +
      'cad_assembly write and re-run the check. Use part:"*" to expand to every part that still lacks a path or waiver, and every root-level subassembly unit that lacks one (backfill mode; one call returns candidates for the whole assembly). `attachedTo` groups and subassembly units are searched as one union at their own level; a leaf spec is routed to its direct parent assembly. A subassembly unit has no datum: pass axis, not along.',
    parameters: {
      manifestPath: {
        type: 'string',
        description: 'Assembly manifest path; same resolution as check_assembly. Defaults to "assembly/assembly.json".',
      },
      specs: {
        type: 'array', required: true,
        description: 'Candidates to test. `along` names a datum on the part (preferred); `axis` is a world direction when no datum exists.',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            part: { type: 'string', required: true, description: 'Part id in the manifest, or "*" for every part that still needs a path/waiver (backfill).' },
            along: { type: 'string', description: 'Datum name on the part (axis/cylinder).' },
            axis: { type: 'array', items: { type: 'number' }, description: 'World axis when no datum exists.' },
            point: { type: 'array', items: { type: 'number' }, description: 'World point on the axis (needed for a twist without `along`).' },
            sides: { type: 'array', items: { type: 'string' }, description: 'Which sides to test: ["+","-"] (default both) or ["+"].' },
            travelMm: { type: 'number', required: true, description: 'Sweep distance cap, mm.' },
            twistDeg: { type: 'number', description: 'Twist about the same axis before the pull (degrees).' },
            unseatMm: { type: 'number', description: 'Pre-travel along the axis (positive out, negative in).' },
            snapMaxMm3: { type: 'number', description: 'Declared elastic snap: transient interference allowed during the twist.' },
            poses: {
              type: 'array', description: 'Hypothetical service poses: move OTHER parts out of the way (rotate/translate) before testing this candidate.',
              items: {
                type: 'object', additionalProperties: false,
                properties: {
                  part: { type: 'string', required: true },
                  along: { type: 'string', description: 'Datum on the posed part (axis/cylinder).' },
                  axis: { type: 'array', items: { type: 'number' } },
                  point: { type: 'array', items: { type: 'number' } },
                  angleDeg: { type: 'number' },
                  translateMm: { type: 'number' },
                },
              },
            },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          paths: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: true,
              properties: {
                part: { type: 'string', required: true },
                axis: { type: 'array', required: true, items: { type: 'number' } },
                verdict: { type: 'string', required: true },
                clearedAt: { type: 'number' },
                blockedAt: { type: 'number' },
                stepMm: { type: 'number', description: 'Sampling step of blockedAt/clearedAt (default 0.5mm).' },
                contactAt: { type: 'number', description: 'Refined first-contact distance within the last step (blocked candidates).' },
                clearAt: { type: 'number', description: 'Refined first-clear distance within the last step (free candidates).' },
                by: { type: 'string' },
                blockers: { type: 'array', items: { type: 'string' } },
                twistDeg: { type: 'number' },
                unseatMm: { type: 'number' },
                twistCollisionMm3: { type: 'number' },
                twistAtDeg: { type: 'number' },
                warning: { type: 'string' },
                reason: { type: 'string' },
                snapMeasuredMm3: { type: 'number' },
                poses: { type: 'array', items: { type: 'object', additionalProperties: true } },
              },
            },
          },
          scope: { type: 'string', required: true, description: 'What these verdicts do and do not prove.' },
        },
      },
      render: (_args: unknown, value: unknown) => [{
        type: 'text',
        text: (value as { paths?: unknown[]; scope?: string }).paths
          ? `${(value as { paths: unknown[] }).paths.length} candidate(s)\n${JSON.stringify(value, null, 2)}`
          : JSON.stringify(value, null, 2),
      }],
    },
    timeoutMs: 300_000,
    async execute(args: unknown, exec: unknown) {
      const a = args as { manifestPath?: string; specs?: Parameters<typeof import('./plan-paths.ts').planPaths>[2] };
      if (!Array.isArray(a.specs) || a.specs.length === 0) {
        throw new Error('plan_paths needs a non-empty specs array');
      }
      const stores = await allStores(exec);
      const { path } = await resolveAssemblyManifestPath(a.manifestPath, {
        workspace: stores.cwd,
        dataRoot: stores.root,
      });
      const { planPaths } = await import('./plan-paths.ts');
      const paths = await planPaths(stores.store, path, a.specs);
      return {
        paths,
        scope:
          'engine search for candidate paths; free is NECESSARY ONLY (rigid, static, single straight/twist/unseat segment). '
          + 'strain, force, gravity, fixtures, assembly order and tolerances are NOT verified. '
          + 'Write the chosen path into the contract and re-run the assembly check.',
      } as never;
    },
  }), {
    id: 'cad_assembly',
    action: 'plan_paths',
    summary: 'batch-search candidate assembly paths (engine-side); free is necessary only',
  });

  // --- recall_reference_image: bring a pruned user attachment back into vision ---
  //
  // WHY: the image-offload policy is OLDEST-FIRST with no user-image exemption
  // (verified against the stock dsh 0.2.0 — DESIGN §15.1), so the user's
  // reference image is always the FIRST occurrence pruned once the budget
  // fires. The route leaves a text placeholder naming the attachment and its
  // local path; this tool turns that name back into a visible image block on
  // the CURRENT tool result — the newest image in the request, so it survives
  // pruning for the following rounds. Bytes are re-committed through the
  // content-addressed attachment store, so a recall of an already-stored
  // image dedupes to the same object; nothing is duplicated.
  type RecallArgs = { attachmentId?: string; path?: string; name?: string };
  type RecallRef = { ref: unknown; label: string };
  const pendingRecallRefs = new Map<string, RecallRef>();

  /** Sniff the media type from magic bytes; null when not a supported image. */
  function sniffImageType(b: Uint8Array): string | null {
    if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) return 'image/webp';
    return null;
  }

  registerTool(defineTool({
    name: 'recall_reference_image',
    description:
      'Re-attach a user-uploaded reference image (or any earlier attachment) as a fresh image on this tool result. ' +
      'Use it when a reference image has been pruned from context (its placeholder reads "image omitted; <name>; path=<path>") ' +
      'and the task depends on seeing it again — comparing a build against a reference, matching proportions or colors. ' +
      'Pass the `path` from the placeholder, or the `attachmentId`. The recalled image becomes the NEWEST image in context, ' +
      'so it survives pruning for the following rounds; recall again when needed.',
    parameters: {
      path: {
        type: 'string',
        description: 'Local file path of the pruned image, exactly as the "image omitted" placeholder names it (preferred).',
      },
      attachmentId: {
        type: 'string',
        description: 'Durable attachment id (sha256:…) if the placeholder or history named one instead of a path.',
      },
      name: {
        type: 'string',
        description: 'Display name to keep for the recalled image; defaults to the file name or the attachment id.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          recalled: { type: 'boolean', required: true },
          source: { type: 'string', required: true, description: 'Where the bytes came from.' },
          mediaType: { type: 'string', required: true },
          bytes: { type: 'integer', required: true },
          attached: { type: 'boolean', required: true, description: 'Whether an image block rides on this result.' },
          recallToken: { type: 'string', description: 'Internal token consumed by finalizeContent; stripped from the rendered JSON.' },
        },
      },
      render: (_args: unknown, value: unknown) => [{
        type: 'text',
        text: JSON.stringify(value, (k, v) => (k === 'recallToken' ? undefined : v)),
      }],
    },
    timeoutMs: 30_000,
    async execute(args: unknown, exec: unknown): Promise<{ recalled: boolean; source: string; mediaType: string; bytes: number; attached: boolean }> {
      const a = args as RecallArgs;
      let data: Uint8Array;
      let source: string;
      let fallbackName: string;
      if (a.attachmentId) {
        const ref = { attachmentId: a.attachmentId };
        try {
          data = new Uint8Array(await (ctx.attachments as any).readImage(ref));
        } catch (e) {
          throw new Error(
            `attachment ${a.attachmentId} could not be read (${String((e as Error)?.message ?? e)}). ` +
            'If the pruned-image placeholder named a path, pass `path` instead.');
        }
        source = `attachment ${a.attachmentId}`;
        fallbackName = a.attachmentId.slice(0, 19);
      } else if (a.path) {
        // Bounded read with a magic-byte check: the bytes must decode as an
        // image we actually serve, and stay far below any request limit.
        const MAX = 20 * 1024 * 1024;
        const st = await readFile(a.path).then(
          (b) => b,
          () => { throw new Error(`path ${a.path} does not exist on the host — copy it from the "image omitted" placeholder verbatim`); },
        );
        if (st.byteLength > MAX) throw new Error(`image at ${a.path} is ${st.byteLength} bytes; over the 20 MiB recall cap`);
        const type = sniffImageType(st);
        if (!type) throw new Error(`file at ${a.path} is not a PNG/JPEG/WebP image (magic bytes)`);
        data = st;
        source = `path ${a.path}`;
        fallbackName = basename(a.path);
      } else {
        throw new Error('recall_reference_image needs `path` (from the "image omitted" placeholder) or `attachmentId`');
      }
      const mediaType = (sniffImageType(data) ?? 'image/png') as never;
      const [ref] = await ctx.attachments.saveImages([{
        data, mediaType, name: a.name?.trim() || fallbackName,
      }]);
      if (!ref) throw new Error('attachment store returned no reference for the recalled image');
      const token = randomUUID();
      pendingRecallRefs.set(token, { ref, label: a.name?.trim() || fallbackName });
      return {
        recalled: true, source, mediaType,
        bytes: data.byteLength,
        attached: true,
        // consumed by finalizeContent (stripped from the rendered JSON below)
        recallToken: token,
      } as never;
    },
    finalizeContent(_exec, result) {
      const value = (result as { value?: { attached?: boolean; recallToken?: string } & Record<string, unknown> }).value;
      if (!value?.attached || !value.recallToken) return undefined;
      const entry = pendingRecallRefs.get(value.recallToken);
      if (!entry) return undefined;
      pendingRecallRefs.delete(value.recallToken);
      const { ref, label } = entry;
      return [
        {
          type: 'text',
          text: `Recalled reference image "${label}" — this is the newest image in context now. ` +
            'If it is pruned again later, call cad_see({ action: "reference" }) once more with the same path/id.',
        },
        { type: 'image', attachment: ref },
      ] as never;
    },
  }), { id: 'cad_see', action: 'reference' });

  // --- version preview routes for the client panel (web profiles only) ---
  // The connection service may activate after this plugin, so poll for it
  // instead of declaring an inject dependency (headless never has one).
  const registerWhenReady = (attempt = 0) => {
    const connection = ctx.reflect.get('connection');
    if (!connection) {
      if (attempt < 30) setTimeout(() => registerWhenReady(attempt + 1), 2000);
      return;
    }

    // What the host decided about tool visibility, profile-wide. The panel needs
    // it to tell a human "this session has no CAD tools" instead of showing an
    // innocent empty part list while the agent silently cannot make anything
    // (the two halves of this plugin are scoped differently on purpose: routes
    // are global, tools are per preset).
    void connection.fetch.register({
      path: '/api/cad/scope',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async () => {
        const presets = [...(scope?.presets ?? [])];
        // Display names, so the panel can say 「营造模式」而不是「cad」. Read
        // through reflect (no inject requirement): the roster service may not be
        // active when this plugin applies, but it is by the time anyone asks.
        const names: Record<string, string> = {};
        try {
          const roster = await ctx.reflect.get('agentPresets')?.list?.();
          for (const preset of roster ?? []) {
            if (presets.includes(preset?.id) && typeof preset?.name === 'string') names[preset.id] = preset.name;
          }
        } catch { /* ids alone still identify the situation */ }
        const runtime = await pythonRuntimeStatus();
        const backend = readBackendConfig();
        // Two cheap facts the panel needs to name a broken environment instead
        // of showing an innocent empty part list. No spawn: a panel refresh must
        // not pay an `openscad --version` subprocess.
        const openscadReady = Boolean(openscadBinaryPathSync());
        const cadqueryPack = (await cadqueryPackStatus()).installed;
        return new Response(JSON.stringify({
          toolScope: scope?.toolScope === 'preset' ? 'preset' : 'global',
          presets,
          names,
          runtime: { state: runtime.state, mode: runtime.mode, error: runtime.error },
          backend: { kernel: backend.config.kernel, compileBackend: backend.config.compileBackend },
          openscadReady,
          cadqueryPack,
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    });

    void connection.fetch.register({
      path: '/api/cad/jobs',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const project = requestStores(request);
        return new Response(JSON.stringify({ jobs: listJobs(openJobStore(project.root)) }), {
          status: 200, headers: { 'content-type': 'application/json' },
        });
      },
    });

    void connection.fetch.register({
      path: '/api/cad/jobs/compile',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        try {
          const project = requestStores(request);
          const body = await request.json().catch(() => ({})) as { versionId?: string; timeoutMs?: number };
          if (!body.versionId) {
            return new Response(JSON.stringify({ error: classifyError(new Error('versionId is required'), 'job') }), {
              status: 400, headers: { 'content-type': 'application/json' },
            });
          }
          const job = await startCompileJob({
            store: openJobStore(project.root), versions: project.store,
            project: project.cwd, versionId: body.versionId, timeoutMs: body.timeoutMs,
          });
          return new Response(JSON.stringify({ job }), { status: 202, headers: { 'content-type': 'application/json' } });
        } catch (error) {
          return new Response(JSON.stringify({ error: classifyError(error, 'job') }), {
            status: 400, headers: { 'content-type': 'application/json' },
          });
        }
      },
    });

    void connection.fetch.register({
      path: '/api/cad/jobs/cancel',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const project = requestStores(request);
        const body = await request.json().catch(() => ({})) as { id?: string };
        if (!body.id) {
          return new Response(JSON.stringify({ error: classifyError(new Error('id is required'), 'job') }), {
            status: 400, headers: { 'content-type': 'application/json' },
          });
        }
        const job = await cancelJob(openJobStore(project.root), body.id);
        return new Response(JSON.stringify({ job }), {
          status: job ? 200 : 404, headers: { 'content-type': 'application/json' },
        });
      },
    });

    void connection.fetch.register({
      path: '/api/cad/jobs/one',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const project = requestStores(request);
        const id = new URL(request.url).searchParams.get('id') ?? '';
        const job = getJob(openJobStore(project.root), id);
        return new Response(JSON.stringify({ job }), {
          status: job ? 200 : 404, headers: { 'content-type': 'application/json' },
        });
      },
    });

    void connection.fetch.register({
      path: '/api/cad/usage',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async () => new Response(JSON.stringify(await usageReport(), null, 2), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    });

    void connection.fetch.register({
      path: '/api/cad/manifest',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const { store } = requestStores(request);
        const { readManifest } = await import('./version.ts');
        const manifest = await readManifest(store);
        return new Response(JSON.stringify(manifest), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });

    // --- products: the one browse axis the panel uses (versions + runs) ------
    // A version is a part artifact; a run is a validation artifact that names
    // the version(s) it was computed on. The panel picks a product and lets its
    // `type` decide the presentation — there is no mode to choose first.
    void connection.fetch.register({
      path: '/api/cad/products',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        // ONE read port (src/host/store.ts): it owns the snapshot cache, the
        // change sequence and the address grammar. This route no longer reads
        // three manifests itself.
        const project = requestStores(request);
        const cadStore = storeFor(project);
        const url = new URL(request.url);
        const since = Number(url.searchParams.get('since') ?? NaN);
        const { wire, seq, stamp } = await cadStore.snapshot();
        // The ETag is the manifests' content stamp, so a reconnecting client can
        // revalidate even after the host restarted (the seq resets with it).
        const etag = `W/"${stamp.replace(/[^\w.:-]/g, '_')}"`;
        const inm = request.headers.get('if-none-match');
        if ((inm && inm === etag) || (Number.isFinite(since) && since === seq)) {
          return new Response(null, { status: 304, headers: { etag, 'cache-control': 'no-cache' } });
        }
        // `project` rides the payload so a panel that switched projects can
        // discard the reply of the one it just left. Wire shape: every run once
        // + `runIds` per part; the panel inflates with `coerceProducts`.
        const payload = { ...wire, project: project.cwd, seq };
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'content-type': 'application/json', etag, 'cache-control': 'no-cache' },
        });
      },
    });

    // --- session binding: which corpus THIS conversation is bound to ----------
    // The `@` picker needs it: a conversation bound to a sub-project must list
    // that sub-project's parts, not its cwd's. Read-only, one small JSON.
    connection.fetch.register({
      path: '/api/cad/binding',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const session = new URL(request.url).searchParams.get('session') ?? '';
        const record = session ? readSessionBindingRecord(session) : undefined;
        return new Response(JSON.stringify({ projectRoot: record?.projectRoot ?? null }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
        });
      },
    });

    // --- attention pins: the panel's 待关注 list -----------------------------
    // `cad_deliver invite` writes these; the panel reads and acknowledges them.
    // Per SESSION, not per project: the tab is per conversation, and each pin
    // carries its own resolved project. `session` is the same id the panel
    // already uses for its file addresses.
    void connection.fetch.register({
      path: '/api/cad/attention-pins',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const session = new URL(request.url).searchParams.get('session')?.trim() ?? '';
        if (!session) return new Response('missing session', { status: 400 });
        const { readAttention } = await import('./attention.ts');
        return new Response(JSON.stringify(await readAttention(session)), {
          status: 200,
          headers: { 'content-type': 'application/json', 'cache-control': 'no-cache' },
        });
      },
    });

    void connection.fetch.register({
      path: '/api/cad/attention-pins/spend',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const body = await request.json().catch(() => null) as { session?: unknown; key?: unknown } | null;
        const session = typeof body?.session === 'string' ? body.session.trim() : '';
        const key = typeof body?.key === 'string' ? body.key.trim() : '';
        if (!session || !key) return new Response('missing session or key', { status: 400 });
        const { spendAttention } = await import('./attention.ts');
        return new Response(JSON.stringify({ spent: await spendAttention(session, key) }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });

    // --- unregistered geometry: the panel's 未登记 category -------------------
    // The SAME scan `delivery_audit` blocks on, so the human sees the machine's
    // list (one implementation, two readers). Read-only: the bytes come from
    // /api/cad/file below, and nothing here can create a version.
    void connection.fetch.register({
      path: '/api/cad/unregistered',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const project = requestStores(request);
        const { readManifest } = await import('./version.ts');
        const { scanUnregistered } = await import('./unregistered.ts');
        const manifest = await readManifest(project.store);
        const scan = await scanUnregistered({
          project,
          workspace: project.cwd,
          scanPaths: ['.'],
          versions: manifest.versions,
        });
        // `project` rides the payload so a panel that switched projects can
        // discard a stale reply (same rule as /api/cad/products).
        return new Response(JSON.stringify({ ...scan, project: project.cwd }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });

    // --- the review queue: badge, decisions, and the ONE write it can cause --
    //
    // Reading the queue is cheap and idempotent; changing an item's status is the
    // human saying "seen it" / "no"; approving a rollback is the only action that
    // touches the corpus, and it does so by ADDING a version (never rewriting).
    void connection.fetch.register({
      path: '/api/cad/review/queue',
      methods: ['GET'],
      fetch: async (request: Request) => {
        const project = requestStores(request);
        const state = await readQueue(project.root);
        return new Response(JSON.stringify({
          items: state.items,
          unread: state.items.filter((i) => i.status === 'unread').length,
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    });
    void connection.fetch.register({
      path: '/api/cad/review/status',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const body = await request.json() as { id?: string; status?: string };
        const status = body?.status;
        if (!body?.id || (status !== 'unread' && status !== 'read' && status !== 'dismissed')) {
          return new Response(JSON.stringify({ error: 'id and status (unread|read|dismissed) are required' }),
            { status: 400, headers: { 'content-type': 'application/json' } });
        }
        const project = requestStores(request);
        const item = await setReviewStatus(project.root, body.id, status);
        return item
          ? new Response(JSON.stringify({ item }), { status: 200, headers: { 'content-type': 'application/json' } })
          : new Response(JSON.stringify({ error: `unknown queue item "${body.id}"` }),
            { status: 404, headers: { 'content-type': 'application/json' } });
      },
    });
    void connection.fetch.register({
      path: '/api/cad/review/approve',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const body = await request.json() as { id?: string };
        if (!body?.id) {
          return new Response(JSON.stringify({ error: 'id is required' }), { status: 400, headers: { 'content-type': 'application/json' } });
        }
        const project = requestStores(request);
        const state = await readQueue(project.root);
        const item = state.items.find((i) => i.id === body.id) ?? null;
        if (!item) {
          return new Response(JSON.stringify({ error: `unknown queue item "${body.id}"` }), { status: 404, headers: { 'content-type': 'application/json' } });
        }
        if (item.kind !== 'revert') {
          return new Response(JSON.stringify({ error: 'this item is not a rollback proposal' }), { status: 400, headers: { 'content-type': 'application/json' } });
        }
        const target = String(item.target ?? '');
        if (!/^v\d{3,}$/.test(target)) {
          return new Response(JSON.stringify({ error: 'the proposal has no version target' }), { status: 400, headers: { 'content-type': 'application/json' } });
        }
        try {
          // Immutable: the rollback is a NEW version whose parent is the head.
          const versionId = await revertVersionHelper(project.store, target, { reason: item.title });
          await setReviewStatus(project.root, item.id, 'read', versionId);
          return new Response(JSON.stringify({ versionId, from: target }), { status: 200, headers: { 'content-type': 'application/json' } });
        } catch (e: any) {
          return new Response(JSON.stringify({ error: String(e?.message ?? e) }), { status: 409, headers: { 'content-type': 'application/json' } });
        }
      },
    });

    // A workspace file's geometry, tessellated for PREVIEW: the same readers as
    // import (STL as-is, STEP/3MF through the worker), nothing stored. The
    // storage policies (closed solid, one object) are suspended here on purpose —
    // a human deciding whether to import needs to SEE the broken plate.
    void connection.fetch.register({
      path: '/api/cad/file',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const project = requestStores(request);
        const wanted = new URL(request.url).searchParams.get('path') ?? '';
        const { previewGeometry } = await import('./import.ts');
        try {
          const preview = await previewGeometry({ file: wanted, cwd: project.cwd });
          return new Response(preview.stl as unknown as BodyInit, {
            status: 200,
            headers: {
              'content-type': 'model/stl',
              'x-cad-format': preview.format,
              // 'file' = an STL's numbers are whatever its author used; the panel
              // must not print "mm" over a unit nobody declared.
              'x-cad-units': preview.unitsMm ? 'mm' : 'file',
              'x-cad-solid': preview.solid ? '1' : '0',
              'x-cad-shells': String(preview.shells),
              'x-cad-size': preview.boundingBoxMm.size.map((v) => v.toFixed(3)).join(','),
              'x-cad-warnings': encodeURIComponent(preview.warnings.join(' | ')),
              'cache-control': 'no-store',
            },
          });
        } catch (error) {
          const message = String((error as Error)?.message ?? error);
          return new Response(JSON.stringify({ error: message }), {
            status: 400,
            headers: { 'content-type': 'application/json' },
          });
        }
      },
    });

    // --- workspaces: which corpora the panel may VIEW ------------------------
    // The write side stays bound to the session cwd; this endpoint only answers
    // "what else is here to look at". `root` is an absolute workspace root (the
    // session cwd), so a project with components/ or examples/ exposes them
    // without anyone opening a session inside each one.
    void connection.fetch.register({
      path: '/api/cad/projects',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const q = new URL(request.url).searchParams;
        const { cwd } = requestStores(request);
        const rootParam = q.get('root')?.trim();
        // Only an absolute path names a discovery root; a relative or missing
        // value falls back to the corpus already being viewed. Discovery reads
        // shallowly and never creates anything, so this cannot escape the demo.
        const requested = rootParam && isAbsolute(rootParam) ? rootParam : cwd;
        // A member project lists its SIBLINGS: normalize to the nearest
        // cad-workspace.json. Without a workspace marker this is the old behavior.
        const root = workspaceRootOf(requested);
        const workspaces = await discoverWorkspaces(root);
        return new Response(JSON.stringify({ root, workspaces }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });

    // One run's metadata + artifacts, addressed by run id — so a playback never
    // again means "whatever ran last".
    const runQuery = (request: Request) => {
      const q = new URL(request.url).searchParams;
      return { id: q.get('id') ?? '', q };
    };
    const runFileRoute = (
      routePath: string,
      file: (q: URLSearchParams) => string,
      missing: string,
      contentType: string,
      download?: (q: URLSearchParams, id: string) => string,
    ) =>
      void connection.fetch.register({
        path: routePath,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: async (request: Request) => {
          const { runStore } = requestStores(request);
          const { id, q } = runQuery(request);
          const path = runFilePath(runStore, id, file(q));
          if (!path) return new Response('bad run id', { status: 400 });
          try {
            const buf = await readFile(path);
            // A run id is immutable: its artifacts can be cached forever. This is
            // what stops "leave the playback, come back" from re-downloading the
            // same part STLs (the client also keeps a session LRU).
            const headers: Record<string, string> = {
              'content-type': contentType,
              'cache-control': 'public, max-age=31536000, immutable',
            };
            // A saved artifact must say WHAT it is: `r098_B01.stl`, not `stl`.
            if (download) headers['content-disposition'] = contentDisposition(download(q, id));
            return new Response(buf as unknown as BodyInit, { status: 200, headers });
          } catch {
            return new Response(missing, { status: 404 });
          }
        },
      });

    void connection.fetch.register({
      path: '/api/cad/run',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const { runStore } = requestStores(request);
        const { id } = runQuery(request);
        const entry = await readRun(runStore, id);
        return entry
          ? new Response(JSON.stringify(entry), {
              status: 200,
              headers: {
                'content-type': 'application/json',
                'content-disposition': contentDisposition(downloadName([id, 'run'], 'json')),
              },
            })
          : new Response('no such run', { status: 404 });
      },
    });
    runFileRoute('/api/cad/run/report', () => 'report.json', 'no report for this run', 'application/json',
      (_q, id) => downloadName([id, 'report'], 'json'));
    // The panel's heatmap source: per-sample values for the attention field, written by
    // check_printability. Kept OUT of the tool reply (a 700-point field is noise to the
    // model and the whole picture to a human) and served to the browser instead.
    runFileRoute('/api/cad/run/attention', () => 'attention.json', 'no attention field for this run', 'application/json',
      (_q, id) => downloadName([id, 'attention'], 'json'));
    runFileRoute('/api/cad/run/trajectory', () => 'trajectory.json', 'no trajectory for this run', 'application/json',
      (_q, id) => downloadName([id, 'trajectory'], 'json'));
    runFileRoute('/api/cad/run/fluid-manifest', () => 'fluid-manifest.json', 'not a fluid run', 'application/json',
      (_q, id) => downloadName([id, 'fluid-manifest'], 'json'));
    runFileRoute('/api/cad/run/field', (q) => `field/${q.get('name') ?? 'NONE'}`, 'no such field in this run',
      'application/octet-stream', (q, id) => downloadName([id, (q.get('name') ?? 'field').split('/').pop() ?? 'field'], 'bin'));
    runFileRoute('/api/cad/run/stl', (q) => {
      const part = safePart(q.get('part'));
      return `parts/${part ?? 'NONE'}.stl`;
    }, 'no such part in this run', 'model/stl',
      (q, id) => downloadName([id, safePart(q.get('part')) ?? 'part'], 'stl'));
    runFileRoute('/api/cad/run/image', (q) => `frames/${q.get('name') ?? 'NONE'}`, 'no such frame in this run', 'image/png',
      (q, id) => downloadName([id, (q.get('name') ?? 'image').split('/').pop() ?? 'image'], 'png'));
    void connection.fetch.register({
      path: '/api/cad/run/frame',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const { runStore } = requestStores(request);
        const { id, q } = runQuery(request);
        const i = Number(q.get('i') ?? '0');
        const manifestPath = runFilePath(runStore, id, 'fluid-manifest.json');
        if (!manifestPath) return new Response('bad run id', { status: 400 });
        try {
          const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { frames: { file: string }[] };
          const entry = manifest.frames[i];
          const path = entry ? runFilePath(runStore, id, `frames/${entry.file}`) : null;
          if (!path) return new Response('frame index out of range', { status: 404 });
          const bin = await readFile(path);
          return new Response(bin as unknown as BodyInit, {
            status: 200,
            headers: {
              'content-type': 'application/octet-stream',
              'cache-control': 'public, max-age=31536000, immutable',
            },
          });
        } catch {
          return new Response('no fluid frames for this run', { status: 404 });
        }
      },
    });

    // Assembly-manifest check report (distinct schema from validate_assembly's
    // assembly-report.json which the panel parses). The report is written beside
    // whichever manifest was audited, so it is looked up the same way.
    void connection.fetch.register({
      path: '/api/cad/assembly/check',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const project = requestStores(request);
        try {
          const { path } = await resolveAssemblyManifestPath(
            new URL(request.url).searchParams.get('manifestPath') ?? undefined,
            { workspace: project.cwd, dataRoot: project.root },
          );
          const raw = await readFile(join(path, '..', 'assembly-check-report.json'), 'utf8');
          // That file is a POINTER to the immutable run (FIX-C1). Follow it, and say which
          // run the answer came from — a consumer must be able to cite it. Old corpora
          // still hold a full report there; those are returned as-is.
          let parsed: { schema?: string; runId?: string } | null = null;
          try { parsed = JSON.parse(raw) as { schema?: string; runId?: string }; } catch { parsed = null; }
          if (parsed?.schema === 'assembly-check-pointer/v1' && typeof parsed.runId === 'string') {
            const reportPath = runFilePath(project.runStore, parsed.runId, 'report.json');
            if (!reportPath) return new Response('pointer names an unsafe run id', { status: 500 });
            const report = JSON.parse(await readFile(reportPath, 'utf8')) as Record<string, unknown>;
            return new Response(JSON.stringify({ ...report, runId: parsed.runId }), {
              status: 200,
              headers: {
                'content-type': 'application/json',
                'content-disposition': contentDisposition(downloadName([parsed.runId, 'check'], 'json')),
              },
            });
          }
          return new Response(raw, {
            status: 200,
            headers: {
              'content-type': 'application/json',
              'content-disposition': contentDisposition(downloadName([basename(path).replace(/\.[^.]+$/, ''), 'check'], 'json')),
            },
          });
        } catch {
          return new Response('no assembly check report yet', { status: 404 });
        }
      },
    });
    void connection.fetch.register({
      path: '/api/cad/assembly/manifest',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const project = requestStores(request);
        try {
          const { path } = await resolveAssemblyManifestPath(
            new URL(request.url).searchParams.get('manifestPath') ?? undefined,
            { workspace: project.cwd, dataRoot: project.root },
          );
          const raw = await readFile(path, 'utf8');
          return new Response(raw, {
            status: 200,
            headers: {
              'content-type': 'application/json',
              'content-disposition': contentDisposition(downloadName([basename(path).replace(/\.[^.]+$/, '')], 'json')),
            },
          });
        } catch {
          return new Response('no assembly manifest yet', { status: 404 });
        }
      },
    });

    // Purchase status for the panel's BOM/status surface. Same implementation as
    // cad_deliver.purchase: the menu is user-level and the approvals are project-level.
    void connection.fetch.register({
      path: '/api/cad/purchase',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const project = requestStores(request);
        try {
          const context = await loadPurchaseContext(project);
          return new Response(JSON.stringify({
            project: project.cwd,
            items: context.items,
            byNode: purchaseByNode(context.items),
            counts: purchaseCounts(context.items),
            warnings: context.warnings,
          }, null, 2), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        } catch (error) {
          return new Response(`purchase status failed: ${String((error as Error)?.message ?? error)}`, { status: 500 });
        }
      },
    });

    // The panel's audit view (U19): the SAME judgement the delivery_audit tool
    // returns, served read-only. A panel that recomputed the audit from the index
    // would be a second implementation, and the two would disagree the first time
    // one of them learned a new finding.
    void connection.fetch.register({
      path: '/api/cad/deliver/audit',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const project = requestStores(request);
        try {
          // No claims are passed: a claim is a CALLER's declaration, and the panel
          // has none. It sees the audit of the corpus as it stands.
          const value = await deliveryAuditValue(project, {});
          return new Response(JSON.stringify(value, null, 2), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        } catch (error) {
          return new Response(`audit failed: ${String((error as Error)?.message ?? error)}`, { status: 500 });
        }
      },
    });

    // Manual initiation path ②: same runAssemblyCheckJob as the tool.
    void connection.fetch.register({
      path: '/api/cad/assembly/run',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const project = requestStores(request);
        try {
          const body = await request.json().catch(() => ({}) as { manifestPath?: string });
          const { report, manifestFile } = await runAssemblyCheckJob(body.manifestPath, project);
          return new Response(JSON.stringify({ ...report, manifestPath: manifestFile }, null, 2), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        } catch (e) {
          return new Response(`assembly check failed: ${String((e as Error).message ?? e)}`, { status: 500 });
        }
      },
    });

    const EXPORT_FORMATS: Record<string, string> = {
      stl: 'model/stl', step: 'application/step', '3mf': 'model/3mf', obj: 'text/plain', off: 'text/plain', wrl: 'model/vrml',
    };
    void connection.fetch.register({
      path: '/api/cad/export',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const project = requestStores(request);
        const { store } = project;
        const url = new URL(request.url);
        const v = url.searchParams.get('v');
        const format = (url.searchParams.get('format') ?? 'stl').toLowerCase();
        if (!v) return new Response('missing v', { status: 400 });
        if (!/^v\d{3,}$/.test(v)) return new Response('invalid version id', { status: 400 });
        if (!EXPORT_FORMATS[format]) return new Response(`unsupported format: ${format}`, { status: 400 });
        const known = await listVersions(store);
        if (!known.some((entry) => entry.id === v)) return new Response('unknown version', { status: 404 });

        let gate = await auditExportForVersion(project, v);
        const verifiedProject = await loadVerifyProject(project.cwd).catch(() => null);
        if (!verifiedProject?.currentVersionSet.includes(v)) {
          gate = {
            ...gate,
            verdict: 'blocked',
            findings: [...gate.findings, {
              severity: 'blocked',
              code: 'version.not-in-assembly',
              detail: `version ${v} is not in the current assembly; exporting it requires confirm and is marked unverified`,
            }],
          };
        }
        const confirmed = url.searchParams.get('confirm') === '1';
        const reason = (url.searchParams.get('reason') ?? '').trim();
        if (gate.unexplained.length > 0) {
          return new Response(JSON.stringify({
            code: 'warnings-unexplained',
            message: 'warnings must be explained in evidence-exceptions.json (finding + reason + expiresAt) before any delivery',
            warnings: gate.unexplained,
          }, null, 2), { status: 409, headers: { 'content-type': 'application/json' } });
        }
        if (gate.verdict === 'blocked' && !confirmed) {
          return new Response(JSON.stringify({
            kind: 'export-blocked',
            verdict: gate.verdict,
            message: '交付审计未通过；确认后文件名会带 _UNVERIFIED，并留下导出记录。',
            findings: gate.findings,
            nextLook: gate.nextLook,
            confirm: { required: true, reason: true },
          }, null, 2), { status: 409, headers: { 'content-type': 'application/json' } });
        }
        if (gate.verdict === 'blocked' && !reason) {
          return new Response('confirm=1 requires a non-empty reason', { status: 400 });
        }

        // The saved file must name the part, not just `model_v031`: a download is
        // read out of context, and `v031` alone does not say "碳原子 C".
        try {
        let exported;
        try {
          exported = await exportVersionBytes(project, v, format);
        } catch (error) {
          if (error instanceof VersionExportError) {
            return new Response(JSON.stringify({
              code: error.code,
              message: error.message,
              ...(error.fix ? { fix: error.fix } : {}),
            }, null, 2), { status: 409, headers: { 'content-type': 'application/json' } });
          }
          throw error;
        }
        const bytes = exported.bytes;
        const rawName = exported.name;
        const exportId = newExportId();
          const name = gate.verdict === 'blocked' ? annotateDownloadName(rawName) : rawName;
          const manifest = buildExportManifest({
            exportId,
            project,
            format,
            gate,
            files: [{ path: name, bytes }],
            versions: [v],
            override: gate.verdict === 'blocked' ? { reason, surface: 'web' } : undefined,
          });
          if (gate.verdict !== 'pass') {
            await writeExportRecord(project, manifest, gate.verdict === 'blocked' ? buildUnverifiedReadme(manifest) : undefined);
          }
          if (gate.verdict !== 'blocked') {
            try {
              await writeDeliveryReceipt(project.cwd, await deliveryRevision(project.cwd), 'export', exportReceiptExtra(gate, exportId, name, bytes));
            } catch {
              // A receipt is an audit aid; a failed write must not fail a valid export.
            }
          }
          return new Response(bytes as unknown as BodyInit, {
            status: 200,
            headers: {
              'content-type': EXPORT_FORMATS[format]!,
              'content-disposition': contentDisposition(name),
              'x-cad-verdict': gate.verdict,
              'x-cad-export-id': exportId,
            },
          });
        } catch (e: any) {
          const error = classifyError(e, 'export');
          return new Response(JSON.stringify({ kind: 'export-error', error }, null, 2), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          });
        }
      },
    });

    // Whole-project hand-off: the export above is one revision; this is the
    // corpus. `zip` = parts/<name>_<version>.stl + assembly manifest + README
    // (+ placed assembly.stl). `stl` = the assembly at its declared placements.
    void connection.fetch.register({
      path: '/api/cad/project/export',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const project = requestStores(request);
        const url = new URL(request.url);
        const format = (url.searchParams.get('format') ?? 'zip').toLowerCase();
        if (format !== 'zip' && format !== 'stl') {
          return new Response(`unsupported project format: ${format} (use zip or stl)`, { status: 400 });
        }

        const gate = await auditExport(project);
        const confirmed = url.searchParams.get('confirm') === '1';
        const reason = (url.searchParams.get('reason') ?? '').trim();
        if (gate.unexplained.length > 0) {
          return new Response(JSON.stringify({
            code: 'warnings-unexplained',
            message: 'warnings must be explained in evidence-exceptions.json (finding + reason + expiresAt) before any delivery',
            warnings: gate.unexplained,
          }, null, 2), { status: 409, headers: { 'content-type': 'application/json' } });
        }
        if (gate.verdict === 'blocked' && !confirmed) {
          return new Response(JSON.stringify({
            kind: 'export-blocked',
            verdict: gate.verdict,
            message: '交付审计未通过；确认后文件名会带 _UNVERIFIED，并留下导出记录。',
            findings: gate.findings,
            nextLook: gate.nextLook,
            confirm: { required: true, reason: true },
          }, null, 2), { status: 409, headers: { 'content-type': 'application/json' } });
        }
        if (gate.verdict === 'blocked' && !reason) {
          return new Response('confirm=1 requires a non-empty reason', { status: 400 });
        }

        const stem = basename(project.cwd) || 'project';
        try {
          const plan = await planProjectExport(project);
          if (plan.files.length === 0) {
            return new Response('这个项目还没有可导出的零件版本', { status: 404 });
          }
          const exportId = newExportId();
          if (format === 'zip') {
            const rawName = downloadName([stem, 'assembly'], 'zip');
            const name = gate.verdict === 'blocked' ? annotateDownloadName(rawName) : rawName;
            const manifest = buildExportManifest({
              exportId,
              project,
              format,
              gate,
              files: plan.files.map((file) => ({ path: `parts/${file.stem}.stl`, bytes: file.stl })),
              versions: [...new Set(plan.files.map((file) => file.versionId))],
              override: gate.verdict === 'blocked' ? { reason, surface: 'web' } : undefined,
            });
            const extras = gate.verdict === 'blocked'
              ? [
                  { name: 'export-manifest.json', data: new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`) },
                  { name: 'UNVERIFIED.md', data: new TextEncoder().encode(buildUnverifiedReadme(manifest)) },
                ]
              : [];
            const bytes = await buildProjectZip(plan, extras);
            if (gate.verdict !== 'pass') {
              await writeExportRecord(project, manifest, gate.verdict === 'blocked' ? buildUnverifiedReadme(manifest) : undefined);
            }
            if (gate.verdict !== 'blocked') {
              try {
                await writeDeliveryReceipt(project.cwd, await deliveryRevision(project.cwd), 'export', exportReceiptExtra(gate, exportId, name, bytes));
              } catch {
                // A receipt is an audit aid; a failed write must not fail a valid export.
              }
            }
            return new Response(bytes as unknown as BodyInit, {
              status: 200,
              headers: {
                'content-type': 'application/zip',
                'content-disposition': contentDisposition(name),
                'x-cad-export-parts': String(plan.files.length),
                'x-cad-verdict': gate.verdict,
                'x-cad-export-id': exportId,
              },
            });
          }

          const rawName = downloadName([stem, 'assembly'], 'stl');
          const name = gate.verdict === 'blocked' ? annotateDownloadName(rawName) : rawName;
          const bytes = buildAssemblyStl(plan);
          const manifest = buildExportManifest({
            exportId,
            project,
            format,
            gate,
            files: [{ path: name, bytes }],
            versions: [...new Set(plan.instances.map((instance) => instance.versionId))],
            override: gate.verdict === 'blocked' ? { reason, surface: 'web' } : undefined,
          });
          if (gate.verdict !== 'pass') {
            await writeExportRecord(project, manifest, gate.verdict === 'blocked' ? buildUnverifiedReadme(manifest) : undefined);
          }
          if (gate.verdict !== 'blocked') {
            try {
              await writeDeliveryReceipt(project.cwd, await deliveryRevision(project.cwd), 'export', exportReceiptExtra(gate, exportId, name, bytes));
            } catch {
              // A receipt is an audit aid; a failed write must not fail a valid export.
            }
          }
          return new Response(bytes as unknown as BodyInit, {
            status: 200,
            headers: {
              'content-type': 'model/stl',
              'content-disposition': contentDisposition(name),
              'x-cad-export-parts': String(plan.instances.length),
              'x-cad-verdict': gate.verdict,
              'x-cad-export-id': exportId,
            },
          });
        } catch (e: any) {
          // A missing manifest is the one expected refusal: it is a state of the
          // project, not a server fault, and the message names the way out.
          const message = String(e?.message ?? e);
          const missingManifest = message.includes('assembly.json');
          if (missingManifest) return new Response(`project export failed: ${message}`, { status: 400 });
          const error = classifyError(e, 'export');
          return new Response(JSON.stringify({ kind: 'export-error', error }, null, 2), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          });
        }
      },
    });

    // docs/archive/M4-PREP.md §4.6 manual-initiation path ②: import an external file without
    // going through the LLM. Body = import_part args. The file path is resolved
    // server-side against the project directory (or may be absolute), so this is
    // the door a script, a Makefile or a colleague's hand-off uses.
    void connection.fetch.register({
      path: '/api/cad/import',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        try {
          const body = await request.json() as ImportPartArgs;
          if (!body?.file) return new Response('bad request: file required', { status: 400 });
          const project = requestStores(request);
          await ensureProjectDir(project);
          const result = await importPartJob(body, project);
          return new Response(JSON.stringify(result), { status: 200, headers: { 'content-type': 'application/json' } });
        } catch (e: any) {
          return new Response(`import failed: ${String(e?.message ?? e)}`, { status: 400 });
        }
      },
    });

    // docs/archive/M4-PREP.md §4.6 manual-initiation path ②: run a mechanism motion job
    // without going through the LLM. Body = simulate_motion tool args.
    void connection.fetch.register({
      path: '/api/cad/motion/run',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        try {
          const body = await request.json() as Parameters<typeof runMotionJob>[0];
          if (!body?.parts || !body?.drive) return new Response('bad request: parts and drive required', { status: 400 });
          const result = await runMotionJob(body, requestStores(request));
          return new Response(JSON.stringify(result), { status: 200, headers: { 'content-type': 'application/json' } });
        } catch (e: any) {
          return new Response(`motion run failed: ${String((e as Error)?.message ?? e)}`, { status: 500 });
        }
      },
    });

    // N15: the same fluid run, as a JOB — progress while it runs, cancel that kills
    // the worker. The synchronous route below stays for scripts; the panel uses
    // this one because 161 s with no percentage is what "looks dead" meant.
    //
    // POST (start) and GET (poll) share ONE registration: DSH keys exact Fetch
    // routes by PATH alone — `fetchRoutes` is a Map<path, {methods}>, and
    // registerFetchRoute throws when the path is already present, even for a
    // disjoint method set. Two registrations therefore killed the whole host at
    // boot with "exact Fetch route ... is already registered" (2026-11-27), which
    // is why the method is dispatched inside the handler instead.
    const fluidJobs = new FluidJobRegistry();
    void connection.fetch.register({
      path: '/api/cad/fluid/job',
      methods: ['POST', 'GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        if (request.method === 'GET') {
          const id = new URL(request.url).searchParams.get('id') ?? '';
          const record = fluidJobs.get(id);
          if (!record) return new Response('no such fluid job', { status: 404 });
          return new Response(JSON.stringify(record), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        try {
          const body = await request.json() as FluidToolArgs & { engine?: string };
          if (!body?.pipeScad && !body?.versionId) return new Response('bad request: pipeScad or versionId required', { status: 400 });
          const project = requestStores(request);
          const engine = body.engine === 'lbm' ? 'lbm' : 'mpm';
          const id = fluidJobs.start({
            ...(body.versionId ? { versionId: body.versionId } : {}),
            run: (onProgress) => engine === 'lbm'
              ? runLbmFluidJob(body as LbmFluidArgs, project, onProgress)
              : runFluidJob(body, project, { onProgress }),
            // Cancelling is KILLING the worker: the solve runs in that process, and a
            // promise that merely stops being awaited would leave it burning a core
            // — the orphan this registry exists to prevent.
            cancel: () => resetPythonWorker(),
          });
          return new Response(JSON.stringify({ id }), { status: 200, headers: { 'content-type': 'application/json' } });
        } catch (e: any) {
          return new Response(`fluid job failed to start: ${String(e?.message ?? e)}`, { status: 500 });
        }
      },
    });
    void connection.fetch.register({
      path: '/api/cad/fluid/job/cancel',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const body = await request.json().catch(() => ({}) as { id?: string });
        const id = typeof body?.id === 'string' ? body.id : '';
        const cancelled = fluidJobs.cancel(id);
        return new Response(JSON.stringify({ cancelled }), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    });

    // U14: re-run a CHECK from the panel, on the CURRENT version.
    //
    // The run store keeps the answer, not the question, so only the kinds whose
    // inputs the corpus can rebuild are executed (printability, assembly-check);
    // stress/motion/physics come back as 409 with the exact missing inputs rather
    // than a run of invented defaults. `check-rerun.ts` owns that classification.
    void connection.fetch.register({
      path: '/api/cad/check/rerun',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        try {
          const body = await request.json().catch(() => ({})) as { kind?: string; partId?: string };
          const project = requestStores(request);
          const versions = (await listVersions(project.store))
            .map((entry) => ({ id: entry.id, partId: entry.partId ?? '' }));
          const runs = (await listRuns(project.runStore))
            .map((entry) => ({ id: entry.id, kind: entry.kind, sourceVersionIds: entry.sourceVersionIds ?? [] }));
          const manifest = await projectStoresHasManifest(project);
          const plans = planCheckRerun({ versions, runs, hasManifest: manifest });
          const wanted = typeof body.kind === 'string' ? body.kind as CheckKind : null;
          if (!wanted) {
            return new Response(JSON.stringify({ plans }), { status: 200, headers: { 'content-type': 'application/json' } });
          }
          const plan = plans.find((entry) => entry.kind === wanted);
          if (!plan) return new Response(`unknown check kind ${wanted}`, { status: 400 });
          const allowed = canExecute(plan);
          if (!allowed.ok) {
            return new Response(JSON.stringify({ refused: true, kind: wanted, needs: allowed.needs, reason: allowed.reason }),
              { status: 409, headers: { 'content-type': 'application/json' } });
          }
          if (plan.mode === 'replay') {
            // Same question, current geometry: the saved request is re-pinned by
            // `repinRequest`, and the job runs through the SAME body the tool uses.
            const args = plan.args as Record<string, unknown>;
            if (plan.kind === 'stress') {
              const result = await runStressJob(args as unknown as StressToolArgs, project) as { runId?: string } | undefined;
              return new Response(JSON.stringify({ kind: plan.kind, runId: (result as any)?.runId ?? null, mode: 'replay', from: plan.lastRunId }),
                { status: 200, headers: { 'content-type': 'application/json' } });
            }
            if (plan.kind === 'motion') {
              const result = await runMotionJob(args as Parameters<typeof runMotionJob>[0], project) as { runId?: string } | undefined;
              return new Response(JSON.stringify({ kind: plan.kind, runId: (result as any)?.runId ?? null, mode: 'replay', from: plan.lastRunId }),
                { status: 200, headers: { 'content-type': 'application/json' } });
            }
            if (plan.kind === 'physics') {
              const result = await runPhysicsJob(args as unknown as PhysicsToolArgs, project) as { runId?: string } | undefined;
              return new Response(JSON.stringify({ kind: plan.kind, runId: (result as any)?.runId ?? null, mode: 'replay', from: plan.lastRunId }),
                { status: 200, headers: { 'content-type': 'application/json' } });
            }
          }
          if (plan.mode !== 'direct') return new Response('unreachable', { status: 500 });
          // Pin the run to the CURRENT version — that is what "re-run on the current
          // version" means; a run citing an older version would answer a stale question.
          if (plan.kind === 'printability') {
            const result = await screenVersionJob({ versionId: plan.currentVersionId }, project) as { runId?: string };
            return new Response(JSON.stringify({ kind: plan.kind, runId: result?.runId ?? null, versionId: plan.currentVersionId }),
              { status: 200, headers: { 'content-type': 'application/json' } });
          }
          await runAssemblyCheckJob(new URL(request.url).searchParams.get('manifestPath') ?? undefined, project);
          // The assembly check records its own run; read the newest one back rather
          // than guessing at a field the report type does not carry.
          const newest = (await listRuns(project.runStore)).filter((entry) => entry.kind === 'assembly-check').at(-1) ?? null;
          return new Response(JSON.stringify({ kind: plan.kind, runId: newest?.id ?? null }),
            { status: 200, headers: { 'content-type': 'application/json' } });
        } catch (e: any) {
          return new Response(`check rerun failed: ${String(e?.message ?? e)}`, { status: 500 });
        }
      },
    });

    // docs/archive/M4-PREP.md §4.6 manual-initiation path ②: fluid run without the LLM
    void connection.fetch.register({
      path: '/api/cad/fluid/run',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        try {
          const body = await request.json() as FluidToolArgs;
          if (!body?.pipeScad && !body?.versionId) return new Response('bad request: pipeScad or versionId required', { status: 400 });
          const result = await runFluidJob(body, requestStores(request));
          return new Response(JSON.stringify(result), { status: 200, headers: { 'content-type': 'application/json' } });
        } catch (e: any) {
          return new Response(`fluid run failed: ${String(e?.message ?? e)}`, { status: 500 });
        }
      },
    });

    // manual-initiation path ② for rigid-body physics
    void connection.fetch.register({
      path: '/api/cad/physics/run',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        try {
          const body = await request.json() as PhysicsToolArgs;
          if (!body?.parts || body.parts.length < 1) return new Response('bad request: parts required', { status: 400 });
          const result = await runPhysicsJob(body, requestStores(request));
          return new Response(JSON.stringify(result), { status: 200, headers: { 'content-type': 'application/json' } });
        } catch (e: any) {
          return new Response(`physics run failed: ${String(e?.message ?? e)}`, { status: 500 });
        }
      },
    });

    // --- legacy aliases: "latest run of kind X" ------------------------------
    // The panel addresses runs by id now; these stay so older consumers and any
    // script that hit the old URLs keep working.
    const latestFileRoute = (routePath: string, kinds: RunKind[], file: string, missing: string, contentType: string) =>
      void connection.fetch.register({
        path: routePath,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: async (request: Request) => {
          const { runStore } = requestStores(request);
          const run = await latestRun(runStore, kinds);
          const path = run ? runFilePath(runStore, run.id, file) : null;
          if (!path) return new Response(missing, { status: 404 });
          try {
            const buf = await readFile(path);
            return new Response(buf as unknown as BodyInit, { status: 200, headers: { 'content-type': contentType } });
          } catch {
            return new Response(missing, { status: 404 });
          }
        },
      });

    latestFileRoute('/api/cad/assembly', ['assembly'], 'report.json', 'no assembly report yet', 'application/json');
    latestFileRoute('/api/cad/physics', ['physics'], 'report.json', 'no physics report yet', 'application/json');
    latestFileRoute('/api/cad/motion', ['motion'], 'report.json', 'no motion report yet', 'application/json');
    latestFileRoute('/api/cad/fluid', ['fluid'], 'report.json', 'no fluid report yet', 'application/json');
    latestFileRoute('/api/cad/motion/trajectory', ['motion', 'physics'], 'trajectory.json', 'no motion trajectory yet', 'application/json');
    latestFileRoute('/api/cad/physics/trajectory', ['physics'], 'trajectory.json', 'no physics trajectory yet', 'application/json');
    latestFileRoute('/api/cad/fluid/manifest', ['fluid'], 'fluid-manifest.json', 'no fluid frames yet', 'application/json');
    latestFileRoute('/api/cad/fluid/wall', ['fluid'], 'parts/wall.stl', 'no fluid wall yet', 'model/stl');

    // part names are constrained to the run's own compiled files (no traversal)
    const partRoute = (routePath: string, kinds: RunKind[]) => void connection.fetch.register({
      path: routePath,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const { runStore } = requestStores(request);
        const part = safePart(new URL(request.url).searchParams.get('part'));
        const run = await latestRun(runStore, kinds);
        const path = run && part ? runFilePath(runStore, run.id, `parts/${part}.stl`) : null;
        if (!path) return new Response('no such stl', { status: 404 });
        try {
          const stl = await readFile(path);
          return new Response(stl as unknown as BodyInit, { status: 200, headers: { 'content-type': 'model/stl' } });
        } catch {
          return new Response('no such stl', { status: 404 });
        }
      },
    });
    partRoute('/api/cad/motion/stl', ['motion']);
    partRoute('/api/cad/physics/stl', ['physics']);

    void connection.fetch.register({
      path: '/api/cad/fluid/frame',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const { runStore } = requestStores(request);
        const i = Number(new URL(request.url).searchParams.get('i') ?? '0');
        const run = await latestRun(runStore, ['fluid']);
        const manifestPath = run ? runFilePath(runStore, run.id, 'fluid-manifest.json') : null;
        if (!manifestPath) return new Response('no fluid frames yet', { status: 404 });
        try {
          const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { frames: { file: string }[] };
          const entry = manifest.frames[i];
          const path = entry && run ? runFilePath(runStore, run.id, `frames/${entry.file}`) : null;
          if (!path) return new Response('frame index out of range', { status: 404 });
          const bin = await readFile(path);
          return new Response(bin as unknown as BodyInit, {
            status: 200,
            headers: {
              'content-type': 'application/octet-stream',
              'cache-control': 'public, max-age=31536000, immutable',
            },
          });
        } catch {
          return new Response('no fluid frames yet', { status: 404 });
        }
      },
    });

    // The attention field for a VERSION (not a run): the newest printability run that
    // measured it. The panel asks by version because that is what its preview shows;
    // asking it to know run ids would be the client guessing at server bookkeeping.
    void connection.fetch.register({
      path: '/api/cad/attention',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const { store, runStore } = requestStores(request);
        const params = new URL(request.url).searchParams;
        // `?id=<runId>` pins the field to the artifact the human selected (DESIGN §6.9b:
        // the product is the subject). `?v=<versionId>` keeps the old "newest field for
        // this version" behaviour for the version view, and the response names the run.
        const pinnedId = params.get('id');
        if (pinnedId) {
          if (!/^r\d{3,}$/.test(pinnedId)) return new Response('bad run id', { status: 400 });
          const pinnedPath = runFilePath(runStore, pinnedId, 'attention.json');
          if (!pinnedPath) return new Response('bad run id', { status: 400 });
          try {
            const body = await readFile(pinnedPath);
            const run = (await listRuns(runStore)).find((r) => r.id === pinnedId);
            const field = JSON.parse(body.toString('utf8')) as Record<string, unknown>;
            return new Response(JSON.stringify({
              ...field,
              source: { runId: pinnedId, kind: run?.kind ?? 'unknown', timestamp: run?.timestamp ?? '', title: run?.title },
            }), { status: 200, headers: { 'content-type': 'application/json' } });
          } catch {
            return new Response(`run ${pinnedId} has no attention field`, { status: 404 });
          }
        }
        const wanted = params.get('v');
        if (!wanted) return new Response('missing v (or id)', { status: 400 });
        const runs = await listRuns(runStore);
        const candidates = runs
          .filter((r) => (r.kind === 'printability' || r.kind === 'stress' || r.kind === 'analyze') && (r.sourceVersionIds ?? []).includes(wanted))
          .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
        for (const run of candidates) {
          const path = runFilePath(runStore, run.id, 'attention.json');
          if (!path) continue;
          try {
            const body = await readFile(path);
            const field = JSON.parse(body.toString('utf8')) as Record<string, unknown>;
            // WHICH run this field came from is part of the picture: several runs can
            // carry a field for the same version (press/stress/analyze) and the newest
            // wins here, so a legend that does not name its source is unattributable
            // (2026-10-23 audit, FIX-E5). The client renders this.
            const payload = {
              ...field,
              source: { runId: run.id, kind: run.kind, timestamp: run.timestamp, title: run.title },
            };
            return new Response(JSON.stringify(payload), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            });
          } catch { /* try the next one */ }
        }
        return new Response(`no attention field for ${wanted}`, { status: 404 });
      },
    });

    void connection.fetch.register({
      path: '/api/cad/stl',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const { store } = requestStores(request);
        const { listVersions } = await import('./version.ts');
        const wanted = new URL(request.url).searchParams.get('v');
        const versions = await listVersions(store);
        const target = versions.find((v) => v.id === wanted)
          ?? versions.find((v) => v.status !== 'rejected');
        if (!target) return new Response('no versions', { status: 404 });
        // A version is immutable, so an EXPLICIT ?v= can be cached forever. The
        // fallback ("newest") must not be: it changes when a new version lands.
        const explicit = Boolean(wanted && versions.some((v) => v.id === wanted));
        try {
          // The panel is a visual consumer: library versions display their
          // catalogue visual LOD, never a runtime LOD choice by the agent.
          const stl = await readFile(await displayStlPath(store, target.id));
          return new Response(stl as unknown as BodyInit, {
            status: 200,
            headers: {
              'content-type': 'model/stl',
              // Visual mapping can change with a catalogue update, so only
              // non-library version files get the immutable cache.
              'cache-control': explicit && !target.libraryRef ? 'public, max-age=31536000, immutable' : 'no-cache',
            },
          });
        } catch {
          return new Response(`no stl for ${target.id}`, { status: 404 });
        }
      },
    });
  };
  // --- run_python / python_runtime: the bundled Python runtime --------------
  //
  // Registered through the same helper as every other CAD tool, so the preset
  // scope filter hides them from sessions that never named the CAD preset. The
  // runtime itself is an artifact this plugin ships (DECISION-LOG 2026-10-08),
  // not a capability we assume the host machine has.
  registerPythonTools(registerTool, ctx.logger);

  registerWhenReady();
  return registered;
}
