// KEPT (2026-12-02): the pearl EXECUTOR (run/execute/template/contract/repair)
// was deleted; this file stays only because a V1 `verify` path still imports it.
// WHY: `verify/rows.ts` imports `observeBrief` / `observeMake`; the six-row ledger is the V1 evidence read.
// TODO(refactor): replace this import with a verify-owned observer, then delete
// this file. See docs/archive/PEARL-PLAN.md for the old design.
// E0's profile-freshness criterion (2026-12-16) is the one behavior added here
// before that refactor, because this is still the only make observer verify calls.

// Read-only six-pearl ledger. It never runs a tool: it maps existing runs/files
// to a status, and every missing evidence is `unobserved`, never a pass.

import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadAssemblyManifest, flattenParts } from '../manifest.ts';
import { projectStores } from '../project.ts';
import { listParts } from '../parts.ts';
import { listVersions } from '../version.ts';
import { isRunRetired, listRuns } from '../runs.ts';
import { premiseStaleRunIds } from '../evidence/profiles.ts';
import { manufacturingRoute, type ManufacturingRoute } from '../manufacturing-route.ts';
import { manifestLocation, type PearlFailure } from './failure.ts';
import { observeModel, type ModelObservation } from './model.ts';
import { observeFit, type FitObservation, type FitTemplate } from './observe.ts';
import type { RulePackMake } from './rulepack.ts';

export type PearlStatus = 'pass' | 'warn' | 'fail' | 'blocked' | 'unobserved' | 'not-applicable';

export interface LedgerEntry {
  status: PearlStatus;
  failures: PearlFailure[];
  evidence: Record<string, unknown>;
  note?: string;
}

export interface PearlLedger {
  brief: LedgerEntry;
  model: LedgerEntry;
  fit: LedgerEntry;
  make: LedgerEntry;
  review: LedgerEntry;
  deliver: LedgerEntry;
  /** All failures flattened for the run gate. */
  failures: PearlFailure[];
  overall: PearlStatus;
}

interface RunEntry {
  id: string;
  kind: string;
  timestamp: string;
  status?: string;
  judgement?: string;
  summary?: string;
  sourceVersionIds?: string[];
  retiredAt?: string;
  retiredReason?: string;
}
interface RunManifest { runs: RunEntry[] }

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

async function readRuns(projectRoot: string): Promise<RunEntry[]> {
  try { return (await readJson<RunManifest>(join(projectRoot, 'cad-data/runs/manifest.json'))).runs; }
  catch { return []; }
}

interface CurrentVersion {
  id: string;
  version: string;
  name: string;
  /** Declared process on the assembly node (`process.id`), when there is one. */
  processId?: string;
}

async function currentVersions(projectRoot: string): Promise<CurrentVersion[]> {
  try {
    const manifest = await loadAssemblyManifest(join(projectRoot, 'assembly/assembly.json'));
    const out: CurrentVersion[] = [];
    // `ManifestNode.process` is the part's process or the assembly default for
    // its children; the make observer must inherit it like the audit does.
    const walk = (node: any, inheritedProcess?: string): void => {
      const processId = typeof node?.process?.id === 'string' && node.process.id
        ? node.process.id as string
        : inheritedProcess;
      if (node?.kind === 'part' && node.source !== 'stock' && typeof node.version === 'string' && node.version) {
        out.push({
          id: String(node.id),
          version: node.version,
          name: String(node.name ?? node.id),
          ...(processId ? { processId } : {}),
        });
      }
      for (const child of node?.children ?? []) {
        walk(child, node?.kind === 'assembly' ? processId : inheritedProcess);
      }
    };
    walk((manifest as any).root ?? manifest, typeof (manifest as any).root?.process?.id === 'string'
      ? (manifest as any).root.process.id as string : undefined);
    return out;
  } catch {
    return [];
  }
}

/**
 * Assembly parts that are actually fabricated. Stock/purchased/research parts
 * are declared either in `cad-data/parts/manifest.json` (role) or on the
 * assembly node (`source: "stock"` / `role: "purchased"`). Both must be honored:
 * a project that writes only one of them used to have the make row demand FDM
 * evidence for a bought motor (and the plan count it as an unassigned printed
 * part). A project may also omit both, in which case printed is the default.
 */
async function currentPrintedVersions(projectRoot: string): Promise<CurrentVersion[]> {
  const current = await currentVersions(projectRoot);
  try {
    const stores = projectStores(projectRoot);
    const [parts, versions] = await Promise.all([listParts(stores.partStore), listVersions(stores.store)]);
    const roleByPart = new Map(parts.map((p) => [p.id, p.role ?? 'printed']));
    const partByVersion = new Map(versions.map((v) => [v.id, v.partId]));
    return current.filter((p) => {
      const partId = partByVersion.get(p.version);
      if (!partId) return true;
      return (roleByPart.get(partId) ?? 'printed') === 'printed';
    });
  } catch {
    return current;
  }
}

type MakeKind = 'printability' | 'sheet2d' | 'turning' | 'machinability';

/**
 * Which evaluator actually decides this part's make evidence. The process is
 * declared on the assembly node; without a process we keep the historical FDM
 * fallback (the audit also treats an undeclared process as printed). A declared
 * sheet/turning/CNC part must NOT be judged by the FDM wall rule, and a custom
 * or unbuilt process is an explicit handoff, not a fallback.
 */
function makeRoute(processId: string | undefined): ManufacturingRoute {
  return manufacturingRoute(processId);
}

function missing(code: string, what: string, why: string[]): PearlFailure {
  return {
    code, severity: 'warn', what, why,
    location: manifestLocation('assembly/assembly.json', 'no evidence artifact for this pearl'),
    evidence: {},
    next: ['produce/record the evidence this pearl needs'],
  };
}

export async function observeBrief(projectRoot: string): Promise<LedgerEntry> {
  const path = join(projectRoot, 'PROMPT.md');
  // We only check that the requirements artifact exists; its quality is human.
  try {
    await access(path);
    return { status: 'pass', failures: [], evidence: { prompt: 'PROMPT.md' }, note: 'requirements artifact present; quality not machine-judged' };
  } catch {
    return { status: 'unobserved', failures: [missing('brief.missing', 'no PROMPT.md/brief artifact', ['requirements were not written down'])], evidence: { prompt: 'PROMPT.md' } };
  }
}

export async function observeMake(projectRoot: string, policy?: RulePackMake): Promise<LedgerEntry> {
  if (policy?.kind === 'wood') {
    const cutlistPath = join(projectRoot, policy.cutlist ?? 'assembly/cutlist.json');
    let cutlist: any;
    try { cutlist = await readJson<any>(cutlistPath); }
    catch {
      return { status: 'unobserved', failures: [missing('make.no-cutlist', 'no wood cutlist', ['cutlist was never produced', 'the project is not a wood build'])], evidence: { cutlist: cutlistPath } };
    }
    if (!policy.stockMm) {
      return { status: 'unobserved', failures: [missing('make.no-stock', 'no declared stock size', ['rule pack did not declare stockMm'])], evidence: { cutlist: cutlistPath } };
    }
    const stock = [...policy.stockMm].sort((a, b) => b - a);
    const oversized: { name: string; rough: number[]; over: number[] }[] = [];
    const parts = Array.isArray(cutlist.parts) ? cutlist.parts : [];
    for (const part of parts) {
      const rough = Array.isArray(part?.rough) ? part.rough : null;
      if (!rough || rough.length < 3) continue;
      const r = rough.slice(0, 3).sort((a: number, b: number) => b - a);
      const over = r.map((n: number, i: number) => n - stock[i]);
      if (over.some((d: number) => d > 0)) oversized.push({ name: String(part.name ?? '?'), rough: r, over });
    }
    if (oversized.length > 0) {
      return {
        status: 'fail',
        failures: oversized.map((o) => ({
          code: 'make.stock', severity: 'hard' as const,
          what: `${o.name}: rough ${o.rough.join('×')} exceeds stock ${stock.join('×')}`,
          why: ['stock size is too small', 'rough allowance is too generous', 'cutlist is not reconciled with the design'],
          location: { kind: 'part' as const, parts: [o.name], approximate: true as const, note: `over by ${o.over.join('/')} mm` },
          evidence: { rough: o.rough, stockMm: stock },
          next: ['shrink the part or declare a larger stock'],
        })),
        evidence: { cutlist: cutlistPath, stockMm: stock, oversized },
      };
    }
    return { status: 'pass', failures: [], evidence: { cutlist: cutlistPath, stockMm: stock, parts: parts.length }, note: 'rough stock fits; grain/joinery not judged' };
  }

  // A retired run is history: the make row used to read `runs/manifest.json`
  // raw, so a retired FDM failure on a sheet-metal part kept the delivery gate
  // blocked forever. Filter it here, like the audit and the plan already do.
  const runs = (await listRuns(projectStores(projectRoot).runStore)).filter((r) => !isRunRetired(r));
  const premiseStale = await premiseStaleRunIds(projectRoot, runs, (runId) =>
    readJson(join(projectRoot, 'cad-data/runs', runId, 'report.json')));
  const current = [...new Map((await currentPrintedVersions(projectRoot)).map((p) => [p.version, p])).values()];
  if (current.length === 0) {
    return { status: 'unobserved', failures: [missing('make.no-parts', 'no current fabricated parts', ['assembly manifest missing or all parts stock'])], evidence: {} };
  }
  const failures: PearlFailure[] = [];
  let status: PearlStatus = 'pass';
  const reports: Record<string, unknown> = {};
  let anyRun = false;
  for (const p of current) {
    const route = makeRoute(p.processId);
    if (route.kinds.length === 0) {
      if (status === 'pass') status = 'warn';
      failures.push({
        code: 'make.handoff', severity: 'warn',
        what: `${p.id} ${p.version}: no evaluator for ${p.processId ?? 'the declared process'}`,
        why: [route.why ?? 'the process has no built evaluator', 'this is a manual/other-tool handoff, not a pass'],
        location: { kind: 'part', parts: [p.id], approximate: true, note: `version ${p.version}` },
        evidence: { part: p.id, version: p.version, process: p.processId },
        next: ['implement/attach the named evaluator, or record a manual check'],
      });
      continue;
    }
    const kinds = route.kinds;
    const candidates = runs
      .filter((r) => (kinds as string[]).includes(r.kind) && (r.sourceVersionIds ?? []).includes(p.version))
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    const staleCandidates = candidates.filter((r) => premiseStale.has(r.id));
    const currentCandidates = candidates.filter((r) => !premiseStale.has(r.id));
    let picked: RunEntry | undefined = currentCandidates[0];
    let pickedReport: any = null;
    // Prefer the printability run screened against the DECLARED process profile.
    // Taking the newest run blindly let a later built-in-default fallback hide
    // the calibrated run that actually answered the process question. Other
    // acceptable built-in kinds have no profile id to match.
    if (p.processId) {
      for (const candidate of currentCandidates) {
        if (candidate.kind !== 'printability') continue;
        const report = await readJson<any>(join(projectRoot, 'cad-data/runs', candidate.id, 'report.json')).catch(() => null);
        const profiles = (report?.profiles ?? []).map((x: any) => x.profileId);
        if (profiles.includes(p.processId)) {
          picked = candidate;
          pickedReport = report;
          break;
        }
      }
    }
    if (!picked) {
      if (staleCandidates.length > 0) {
        if (status === 'pass') status = 'warn';
        anyRun = true;
        const stale = staleCandidates[0];
        const staleIds = premiseStale.get(stale.id) ?? [];
        const staleProfiles = staleIds.filter((id) => id.startsWith('profile:')).map((id) => id.slice('profile:'.length));
        const otherPremises = staleIds.filter((id) => !id.startsWith('profile:'));
        const profileOnly = staleProfiles.length > 0 && otherPremises.length === 0;
        const staleKind = stale.kind;
        failures.push({
          code: profileOnly ? 'make.profile-stale' : 'make.premise-stale', severity: 'warn',
          what: profileOnly
            ? `${p.id} ${p.version}: ${staleKind} run ${stale.id} used profile(s) ${staleProfiles.join('/')} whose content hash changed`
            : `${p.id} ${p.version}: ${staleKind} run ${stale.id} rests on premise(s) ${[...staleIds].join('/')} that are no longer current`,
          why: profileOnly
            ? ['the verdict was measured against an older profile content', 'a profile change can change the verdict']
            : ['the checker implementation or audited contract changed after this run', 'the verdict is no longer evidence about the current project'],
          location: { kind: 'part', parts: [p.id], approximate: true, note: `run ${stale.id}` },
          evidence: { run: stale.id, version: p.version, process: p.processId, kind: staleKind, staleProfiles, stalePremises: otherPremises },
          next: [profileOnly
            ? `re-run check_${staleKind} on the current profile${p.processId ? ` with profileIds:["${p.processId}"]` : ''}`
            : `re-run check_${staleKind} under the current checker`],
        });
        continue;
      }
      if (status === 'pass') status = 'warn';
      failures.push({
        code: 'make.coverage', severity: 'warn',
        what: `${p.id} ${p.version} has no ${kinds.join('/')} run${p.processId ? ` for ${p.processId}` : ''}`,
        why: [`${kinds.map((k) => `check_${k}`).join(' / ')} was not run for this version`, 'the part was revised after the last check'],
        location: { kind: 'part', parts: [p.id], approximate: true, note: `version ${p.version}` },
        evidence: { part: p.id, version: p.version, process: p.processId, kinds },
        next: [`run one of ${kinds.map((k) => `check_${k}`).join(' / ')} on the current version${p.processId ? ` with profileIds:["${p.processId}"]` : ''}`],
      });
      continue;
    }
    anyRun = true;
    if (!pickedReport) pickedReport = await readJson<any>(join(projectRoot, 'cad-data/runs', picked.id, 'report.json')).catch(() => null);
    const report = pickedReport ?? {};
    const verdict = report.verdict ?? picked.judgement;
    const kind = picked.kind;
    reports[p.version] = { run: picked.id, verdict, process: p.processId, kind, minWallMm: report.minWallMm, minWallAtMm: report.minWallAtMm };
    const fallback = kind === 'printability' && report.profileSource === 'builtin-default';
    if (verdict === 'excluded') {
      status = 'fail';
      failures.push({
        code: `make.${kind}`, severity: 'hard',
        what: `${p.id} ${p.version}: ${verdict} (${picked.id}${p.processId ? `, ${p.processId}` : ''})`,
        why: [
          kind === 'printability' ? 'wall/overhang below the declared process profile' : `${kind} screen found a witness below the declared limits`,
          ...(fallback ? ['evaluated under the built-in fallback, not the declared process profile'] : []),
          'the declared process is not the one this run measured',
        ],
        location: { kind: 'part', parts: [p.id], point: report.minWallAtMm, center: report.minWallAtMm, approximate: true, note: `reported by ${picked.id}` },
        evidence: { run: picked.id, version: p.version, verdict, process: p.processId, kind, minWallMm: report.minWallMm, findings: report.findings },
        next: [`inspect the reported ${kind} finding`, 'change orientation/profile or declare an exemption'],
      });
    } else if (verdict === 'difficult' || (Array.isArray(report.unevaluable) && report.unevaluable.length > 0)) {
      if (status === 'pass') status = 'warn';
      failures.push({
        code: `make.${kind}`, severity: 'warn',
        what: `${p.id} ${p.version}: difficult (${picked.id}${p.processId ? `, ${p.processId}` : ''})`,
        why: [
          kind === 'printability' ? 'thin wall/overhang may need support or reorientation' : `${kind} screen left a criterion unevaluable`,
          ...(fallback ? ['evaluated under the built-in fallback, not the declared process profile'] : []),
        ],
        location: { kind: 'part', parts: [p.id], point: report.minWallAtMm, center: report.minWallAtMm, approximate: true, note: `reported by ${picked.id}` },
        evidence: { run: picked.id, version: p.version, verdict, process: p.processId, kind, minWallMm: report.minWallMm, findings: report.findings, unevaluable: report.unevaluable },
        next: [`inspect the reported ${kind} finding`],
      });
    }
  }
  if (!anyRun && failures.length === 0) {
    return {
      status: 'unobserved',
      failures: [missing('make.no-evidence', 'no manufacturing run for the current fabricated parts', ['no check of the declared process was run', 'run the evaluator named by each part process'])],
      evidence: { currentVersions: current.map((p) => p.version) },
    };
  }
  return {
    status: anyRun ? status : 'unobserved',
    failures,
    evidence: { reports, currentVersions: current.map((p) => p.version) },
  };
}

async function observeReview(projectRoot: string): Promise<LedgerEntry> {
  const current = await currentVersions(projectRoot);
  if (current.length === 0) return { status: 'unobserved', failures: [missing('review.no-parts', 'no current parts', ['assembly manifest missing'])], evidence: {} };
  const unique = [...new Map(current.map((p) => [p.version, p])).values()];
  const failures: PearlFailure[] = [];
  let reviewed = 0;
  for (const p of unique) {
    const path = join(projectRoot, 'cad-data/versions', p.version, 'visual-review.json');
    try {
      const r = await readJson<any>(path);
      const views = Array.isArray(r.views) ? r.views : [];
      const notes = Array.isArray(r.notes) ? r.notes : [];
      if (views.includes('top') && views.includes('iso') && notes.length > 0) reviewed++;
      else {
        failures.push({
          code: 'review.incomplete', severity: 'warn',
          what: `${p.version} review lacks top+iso or a note`,
          why: ['review was superficial', 'only one view was rendered'],
          location: { kind: 'part', parts: [p.id], approximate: true, note: `version ${p.version}` },
          evidence: { version: p.version, views, notes },
          next: ['render top+iso and add a substantive note'],
        });
      }
    } catch {
      failures.push({
        code: 'review.missing', severity: 'warn',
        what: `${p.version} has no visual-review record`,
        why: ['review_visual was never run on this version', 'the part was revised after review'],
        location: { kind: 'part', parts: [p.id], approximate: true, note: `version ${p.version}` },
        evidence: { version: p.version },
        next: ['run review_visual with top+iso and a note'],
      });
    }
  }
  if (reviewed === 0 && failures.length === 0) return { status: 'unobserved', failures: [missing('review.no-evidence', 'no visual-review records', ['review_visual was never run'])], evidence: {} };
  const status: PearlStatus = reviewed === unique.length ? 'pass' : reviewed === 0 ? 'unobserved' : 'warn';
  return { status, failures, evidence: { reviewed, total: unique.length } };
}

export async function observeDeliver(projectRoot: string): Promise<LedgerEntry> {
  // delivery_audit returns a report but does not create a run in this corpus.
  // The first-class artifact is therefore an explicit JSON file when present;
  // a delivery-* run is accepted for future writers.
  let report: any = null;
  let source: string | null = null;
  for (const rel of ['assembly/delivery-audit.json', 'delivery-audit.json']) {
    try { report = await readJson<any>(join(projectRoot, rel)); source = rel; break; } catch { /* next */ }
  }
  if (!report) {
    const runs = await readRuns(projectRoot);
    const latest = runs.filter((r) => r.kind === 'delivery-audit').sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)).at(-1);
    if (latest) {
      report = await readJson<any>(join(projectRoot, 'cad-data/runs', latest.id, 'report.json'));
      source = `run:${latest.id}`;
    }
  }
  if (!report) {
    return {
      status: 'unobserved',
      failures: [missing('deliver.no-evidence', 'no delivery-audit artifact', [
        'run delivery_audit to write assembly/delivery-audit.json',
        'claims have no fresh witness',
      ])],
      evidence: {},
    };
  }
  const verdict = String(report.verdict ?? report.judgement ?? '');
  const blocked = Array.isArray(report.findings) ? report.findings.filter((f: any) => f.severity === 'blocked').length : 0;
  const warnings = Array.isArray(report.findings) ? report.findings.filter((f: any) => f.severity === 'warn').length : 0;
  const evidence = { source, verdict, blocked, warnings, summary: report.summary };
  if (blocked > 0 || verdict === 'excluded') {
    return {
      status: 'fail',
      failures: [{
        code: 'deliver.blocked', severity: 'hard',
        what: `delivery audit ${source}: ${blocked} blocked finding(s)`,
        why: ['a claim has no fresh witness', 'a required check is missing', 'a contract/evidence is stale'],
        location: manifestLocation('assembly/assembly.json', 'audit finding; inspect the audit artifact'),
        evidence,
        next: ['open the audit artifact and resolve each blocked finding'],
      }],
      evidence,
    };
  }
  if (warnings > 0 || verdict === 'difficult') {
    return {
      status: 'warn',
      failures: [{
        code: 'deliver.warn', severity: 'warn',
        what: `delivery audit ${source}: ${warnings} warning finding(s)`,
        why: ['a claim is backed by weaker evidence than requested', 'the corpus has an attention item'],
        location: manifestLocation('assembly/assembly.json', 'audit warning; inspect the audit artifact'),
        evidence,
        next: ['inspect the audit warnings before delivery'],
      }],
      evidence,
    };
  }
  return { status: 'pass', failures: [], evidence };
}

function overall(entries: PearlStatus[]): PearlStatus {
  for (const s of ['blocked', 'fail', 'warn', 'unobserved', 'pass'] as PearlStatus[]) if (entries.includes(s)) return s;
  return 'pass';
}

export interface LedgerOptions { template?: FitTemplate; strictUndeclared?: boolean; make?: RulePackMake; explainedUndeclared?: { a: string; b: string; reason: string }[] }

export async function observeLedger(projectRoot: string, options: LedgerOptions = {}): Promise<PearlLedger> {
  const [brief, model, fit, make, review, deliver] = await Promise.all([
    observeBrief(projectRoot),
    observeModel(projectRoot),
    observeFit(join(projectRoot, 'cad-data'), { template: options.template ?? 'static', requireUndeclaredZero: options.strictUndeclared === true, explainedUndeclared: options.explainedUndeclared }),
    observeMake(projectRoot, options.make),
    observeReview(projectRoot),
    observeDeliver(projectRoot),
  ]);
  const modelEntry: LedgerEntry = { status: model.status, failures: model.failures, evidence: { manifestPath: model.manifestPath, counts: model.counts } };
  const fitEntry: LedgerEntry = { status: fit.status, failures: fit.failures, evidence: { counts: fit.counts, sourceRuns: fit.sourceRuns } };
  return {
    brief, model: modelEntry, fit: fitEntry, make, review, deliver,
    failures: [brief, modelEntry, fitEntry, make, review, deliver].flatMap((e) => e.failures),
    overall: overall([brief.status, model.status, fit.status, make.status, review.status, deliver.status]),
  };
}
