// Version-currency helpers shared by the evidence loader and the interface ledger.
// A version with no partId is never "superseded": its part is unknown.

import type { PartEntry } from '../parts.ts';
import { newestVersionPerPart } from '../latest.ts';
import type { VersionManifestEntry } from '../version.ts';

export function supersededVersionIdsFor(
  versions: readonly VersionManifestEntry[],
  parts: readonly Pick<PartEntry, 'id' | 'retiredAt'>[],
): string[] {
  const newest = newestVersionPerPart(versions);
  const partById = new Map(parts.map((p) => [p.id, p]));
  return versions
    .filter((v) => {
      if (!v.partId) return false;
      const part = partById.get(v.partId);
      if (!part) return false;
      if (part.retiredAt) return true;
      return newest.get(v.partId) !== v.id;
    })
    .map((v) => v.id);
}
