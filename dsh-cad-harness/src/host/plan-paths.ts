import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { flattenParts, loadAssemblyManifest } from './manifest.ts';
import { readVersionDatums, type VersionStore } from './version.ts';
import { ensurePythonWorker } from './python-worker.ts';
import { rotateVec } from './assembly-check.ts';

/**
 * Batch path search: one worker call, many candidates. This is the ENGINE half
 * of agent path planning — the agent proposes axes/sides/twist/unseat, this
 * answers "free / blocked, how far, who blocks, what does the twist sweep
 * through". The agent must not guess the continuous parameters; this returns
 * them.
 */
export interface PlanPathSpec {
  /** Part id in the manifest. */
  part: string;
  /** Datum name on the part (axis/cylinder) — preferred: it has a point + dir. */
  along?: string;
  /**
   * World axis when no datum exists. A twist needs a point; without `along`
   * pass `point` explicitly or the twist is rejected.
   */
  axis?: [number, number, number];
  point?: [number, number, number];
  /** Which sides to test; default both. */
  sides?: ('+' | '-')[];
  travelMm: number;
  twistDeg?: number;
  unseatMm?: number;
  snapMaxMm3?: number;
}

export interface PlannedPath {
  part: string;
  axis: [number, number, number];
  twistDeg?: number;
  unseatMm?: number;
  verdict: 'free' | 'blocked' | 'unobserved' | 'error';
  clearedAt?: number;
  blockedAt?: number;
  by?: string;
  blockers?: string[];
  twistCollisionMm3?: number;
  twistAtDeg?: number;
  warning?: string;
  reason?: string;
}

const norm = (v: readonly number[]): [number, number, number] => {
  const n = Math.hypot(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0) || 1;
  return [(v[0] ?? 0) / n, (v[1] ?? 0) / n, (v[2] ?? 0) / n];
};
const add = (a: readonly number[], b: readonly number[]): [number, number, number] =>
  [(a[0] ?? 0) + (b[0] ?? 0), (a[1] ?? 0) + (b[1] ?? 0), (a[2] ?? 0) + (b[2] ?? 0)];

export async function planPaths(
  store: VersionStore,
  manifestPath: string,
  specs: readonly PlanPathSpec[],
): Promise<PlannedPath[]> {
  const manifest = await loadAssemblyManifest(manifestPath);
  const flats = flattenParts(manifest.root);
  const byId = new Map(flats.map((f) => [f.node.id, f]));

  const parts: { name: string; path: string; rotate: number[]; translate: number[] }[] = [];
  for (const flat of flats) {
    const version = flat.node.version;
    if (!version) continue;
    const path = join(store.root, 'versions', version, 'model.stl');
    if (!existsSync(path)) continue;
    parts.push({
      name: flat.node.id,
      path,
      rotate: (flat.transform?.rotate ?? [0, 0, 0]) as number[],
      translate: (flat.transform?.translate ?? [0, 0, 0]) as number[],
    });
  }

  const candidates: Record<string, unknown>[] = [];
  const errors: PlannedPath[] = [];
  for (const spec of specs) {
    const flat = byId.get(spec.part);
    if (!flat?.node.version) {
      errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: 'part has no version' });
      continue;
    }
    let dir: [number, number, number] | null = null;
    let point: [number, number, number] = spec.point ?? [0, 0, 0];
    if (spec.along) {
      const raw = await readVersionDatums(store, flat.node.version);
      const hit = raw.axes.find((d) => d.name === spec.along) ?? raw.cylinders.find((d) => d.name === spec.along);
      if (!hit) {
        errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: `datum "${spec.along}" not found` });
        continue;
      }
      const rot = (flat.transform?.rotate ?? [0, 0, 0]) as [number, number, number];
      const tr = (flat.transform?.translate ?? [0, 0, 0]) as [number, number, number];
      dir = norm(rotateVec(hit.dir as unknown as [number, number, number], rot));
      point = add(rotateVec(hit.point as unknown as [number, number, number], rot), tr);
    } else if (spec.axis) {
      dir = norm(spec.axis);
      if (spec.twistDeg !== undefined && !spec.point) {
        errors.push({ part: spec.part, axis: dir, verdict: 'error', reason: 'a twist needs a point on the axis' });
        continue;
      }
    }
    if (!dir) {
      errors.push({ part: spec.part, axis: [0, 0, 0], verdict: 'error', reason: 'pass along (datum) or axis' });
      continue;
    }
    for (const side of spec.sides ?? ['+', '-']) {
      const signed = dir.map((x) => (side === '-' ? -x : x)) as [number, number, number];
      candidates.push({
        part: spec.part,
        axis: signed,
        point,
        travelMm: spec.travelMm,
        ...(spec.twistDeg !== undefined ? { twistDeg: spec.twistDeg } : {}),
        ...(spec.unseatMm !== undefined ? { unseatMm: spec.unseatMm } : {}),
        ...(spec.snapMaxMm3 !== undefined ? { snapMaxMm3: spec.snapMaxMm3 } : {}),
      });
    }
  }

  if (candidates.length === 0) return errors;
  const worker = await ensurePythonWorker();
  const result = await worker.request('retention', {
    parts,
    candidates,
    stepMm: 0.5,
    marginMm: 0,
    contactEpsMm3: 0.5,
  }) as { candidates?: PlannedPath[] };
  // The worker reports absent measurements as null; the tool output schema (and
  // JSON in general) should not see a null where the field means "not measured".
  const clean = (r: PlannedPath): PlannedPath =>
    Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null && v !== undefined)) as unknown as PlannedPath;
  return [...errors.map(clean), ...(result.candidates ?? []).map(clean)];
}
