import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { flattenParts, loadAssemblyManifest } from './manifest.ts';
import type { VersionStore } from './version.ts';
import { validateAssembly } from './assembly.ts';

/**
 * Printed-in-place pairs are ONE printed object: the pin must stay free in the
 * sleeve. The contract declares the process minimum (`gapMinMm`); this check
 * measures the pair's minimum distance and fails when printing would fuse them.
 *
 * This is also what makes a part NON-REMOVABLE: the insertion/retention pass is
 * told these names may never be removed, so a part blocked only by a printed
 * pair reads `blocked`, not `blocked-until`.
 */
export interface PrintInPlaceResult {
  a: string;
  b: string;
  gapMinMm: number;
  /** Measured surface-to-surface minimum distance; null when not measurable. */
  gapMm: number | null;
  verdict: 'pass' | 'fail' | 'skipped';
  reason?: string;
}

export async function checkManifestPrintInPlace(
  store: VersionStore,
  manifestPath: string,
): Promise<PrintInPlaceResult[]> {
  const manifest = await loadAssemblyManifest(manifestPath);
  if (!manifest.printInPlace?.length) return [];
  const flats = flattenParts(manifest.root);
  const byId = new Map(flats.map((f) => [f.node.id, f]));
  const results: PrintInPlaceResult[] = [];
  for (const pair of manifest.printInPlace) {
    const skip = (reason: string) =>
      results.push({ a: pair.a, b: pair.b, gapMinMm: pair.gapMinMm, gapMm: null, verdict: 'skipped', reason });
    const a = byId.get(pair.a);
    const b = byId.get(pair.b);
    if (!a || !b) { skip('one endpoint is not a part in this manifest'); continue; }
    if (a.transform?.pose || b.transform?.pose) {
      skip('a posed part cannot be measured in its printed pose (v1)');
      continue;
    }
    if (!a.node.version || !b.node.version) { skip('a part has no version (BOM-only)'); continue; }
    const pathA = join(store.root, 'versions', a.node.version, 'model.stl');
    const pathB = join(store.root, 'versions', b.node.version, 'model.stl');
    if (!existsSync(pathA) || !existsSync(pathB)) { skip('a version has no model.stl'); continue; }
    const report = await validateAssembly([
      { name: pair.a, stl: await readFile(pathA), transform: a.transform },
      { name: pair.b, stl: await readFile(pathB), transform: b.transform },
    ]);
    const measured = report.pairs.find(
      (p) => (p.partA === pair.a && p.partB === pair.b) || (p.partA === pair.b && p.partB === pair.a),
    );
    if (!measured) { skip('the pair did not appear in the measurement'); continue; }
    if (measured.intersectionVolume > 1e-3) {
      results.push({
        a: pair.a, b: pair.b, gapMinMm: pair.gapMinMm, gapMm: 0, verdict: 'fail',
        reason: `the pair intersects by ${measured.intersectionVolume.toFixed(2)}mm3 — printed as one lump, not a gap`,
      });
      continue;
    }
    const gapMm = measured.minDistance;
    if (gapMm + 1e-6 < pair.gapMinMm) {
      results.push({
        a: pair.a, b: pair.b, gapMinMm: pair.gapMinMm, gapMm, verdict: 'fail',
        reason: `gap ${gapMm.toFixed(3)}mm < declared process minimum ${pair.gapMinMm}mm — the printer will fuse it`,
      });
      continue;
    }
    results.push({ a: pair.a, b: pair.b, gapMinMm: pair.gapMinMm, gapMm, verdict: 'pass' });
  }
  return results;
}
