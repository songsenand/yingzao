// The project index: "which parts exist, and which version is current?"
//
// WHY this is separate from every report: the model needs a cheap way to orient
// itself in a project before it chooses a part or a version. Today that answer
// lives in `manifest.json` (40K / ~10k token for a 76-version project) and in
// `parts/manifest.json`; asking the model to read either is how the conversation
// becomes the project's memory.
//
// WHAT THIS IS NOT: it is not a digest and it must not become one. It carries no
// verdict, no gate state, no run list and no per-version rows — only IDs, names,
// counts and the latest version's status. It is computed from disk on every call
// and is never written anywhere, so it cannot go stale and cannot become a second
// source of truth.
//
// WHY IT DOES NOT READ `parts[].versionIds`: that field is a second, non-healing
// index (the version manifest heals itself from `versions/`; the part manifest
// does not). A stale `versionIds` would silently change the counts. The count
// comes from the version rows' `partId`, and the newest version comes from the
// one shared helper (`newestVersionPerPart`) the rest of the harness uses.
import type { PartEntry } from './parts.ts';
import type { VersionManifestEntry } from './version.ts';
import { newestVersionPerPart } from './latest.ts';

export type VersionStatus = VersionManifestEntry['status'];

export interface VersionsIndexRow {
  partId: string;
  name: string;
  /** Newest version id for this part; absent when it has no versions. */
  latest?: string;
  /** How many version rows cite this part (from the version manifest, not `versionIds`). */
  versions: number;
  /** Status of the latest version; absent when there is no version. */
  status?: VersionStatus;
  /** True when the part is retired (kept as evidence, not part of the current design). */
  retired?: boolean;
}

export interface VersionsIndex {
  scope: 'project';
  parts: VersionsIndexRow[];
  totals: {
    parts: number;
    versions: number;
    /**
     * Version rows that could not be attributed to a listed part: no `partId`,
     * or a `partId` absent from the parts manifest. Declared, not hidden.
     */
    unclassifiedVersions: number;
  };
}

/**
 * Build the projection. Pure: no filesystem, no clock, no writes.
 *
 * @param parts - part entries in the order the picker wants them (most recent activity first).
 * @param versions - version manifest rows (the self-healing index).
 */
export function buildVersionsIndex(
  parts: readonly PartEntry[],
  versions: readonly VersionManifestEntry[],
): VersionsIndex {
  const newest = newestVersionPerPart(versions);
  const byId = new Map(versions.map((v) => [v.id, v]));
  const known = new Set(parts.map((p) => p.id));
  const counts = new Map<string, number>();
  let attributed = 0;

  for (const version of versions) {
    if (!version.partId || !known.has(version.partId)) continue;
    attributed += 1;
    counts.set(version.partId, (counts.get(version.partId) ?? 0) + 1);
  }

  const rows = parts.map((part): VersionsIndexRow => {
    const latest = newest.get(part.id);
    const row: VersionsIndexRow = {
      partId: part.id,
      name: part.name,
      versions: counts.get(part.id) ?? 0,
    };
    // Absent, not null: the output schema declares these as strings, and the
    // output guard rejects null. Absence is also the truthful shape — a part
    // with no versions has no latest version and no status.
    if (latest) {
      row.latest = latest;
      const status = byId.get(latest)?.status;
      if (status) row.status = status;
    }
    if (part.retiredAt) row.retired = true;
    return row;
  });

  return {
    scope: 'project',
    parts: rows,
    totals: {
      parts: parts.length,
      versions: versions.length,
      unclassifiedVersions: versions.length - attributed,
    },
  };
}


/**
 * Terminal display width, not `string.length`: a CJK part name is two columns
 * per code point, and padding by length made the `latest` column drift right.
 * This is the minimal East-Asian-wide table; emoji/combining marks are rare in
 * part names and are not worth a Unicode table here.
 */
function displayWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    const wide = (cp >= 0x1100 && cp <= 0x115f)
      || cp === 0x2329 || cp === 0x232a
      || (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f)
      || (cp >= 0xac00 && cp <= 0xd7a3)
      || (cp >= 0xf900 && cp <= 0xfaff)
      || (cp >= 0xfe30 && cp <= 0xfe6f)
      || (cp >= 0xff00 && cp <= 0xff60)
      || (cp >= 0xffe0 && cp <= 0xffe6);
    width += wide ? 2 : 1;
  }
  return width;
}

function pad(text: string, width: number): string {
  return text + ' '.repeat(Math.max(0, width - displayWidth(text)));
}

/**
 * Render the index as one line per part.
 *
 * The status column is omitted when every latest version is `draft`: on a
 * working corpus that column is a constant, and 20 copies of "draft" are pure
 * noise. A non-draft status anywhere brings the column back for all rows.
 */
export function renderVersionsIndex(index: VersionsIndex): string {
  const totals = index.totals;
  const head = `${totals.parts} parts · ${totals.versions} versions` +
    (totals.unclassifiedVersions > 0 ? ` · ${totals.unclassifiedVersions} unclassified` : '');
  if (index.parts.length === 0) return `${head}\n  (no parts)`;

  const showStatus = index.parts.some((row) => row.status !== undefined && row.status !== 'draft');
  const nameWidth = Math.max(4, ...index.parts.map((row) => displayWidth(row.name)));
  const latestWidth = Math.max(6, ...index.parts.map((row) => (row.latest ?? '—').length));
  const countWidth = Math.max(8, ...index.parts.map((row) => String(row.versions).length));

  const lines = [head];
  lines.push(
    `  ${pad('part', nameWidth)}  ${'latest'.padEnd(latestWidth)}  ` +
    (showStatus ? `${'status'.padEnd(8)}  ` : '') +
    `${'versions'.padStart(countWidth)}`,
  );
  for (const row of index.parts) {
    const status = showStatus ? `${(row.status ?? '—').padEnd(8)}  ` : '';
    lines.push(
      `  ${pad(row.name, nameWidth)}  ${(row.latest ?? '—').padEnd(latestWidth)}  ` +
      `${status}${String(row.versions).padStart(countWidth)}` +
      (row.retired ? '  (retired)' : ''),
    );
  }
  return lines.join('\n');
}
