// Whole-machine simulation coverage.
//
// The denominator is the manifest's geometry part NODES (part nodes carrying a
// version), not all versions in the store and not a hand-picked "moving parts"
// list. A run covers a node when it cites that node's pinned version. A run is
// whole-machine evidence only when every geometry node is covered.

export interface SimulationCoverage {
  /** Geometry part nodes whose pinned version the run cites. */
  covered: number;
  /** All geometry part nodes in the manifest. */
  total: number;
  complete: boolean;
}

export function simulationCoverage(
  sourceVersionIds: readonly string[],
  geometryNodeVersionIds: readonly string[],
): SimulationCoverage {
  const cited = new Set(sourceVersionIds);
  const geometry = geometryNodeVersionIds.filter((version) => typeof version === 'string' && version.length > 0);
  let covered = 0;
  for (const version of geometry) {
    if (cited.has(version)) covered++;
  }
  const total = geometry.length;
  return { covered, total, complete: total > 0 && covered === total };
}
