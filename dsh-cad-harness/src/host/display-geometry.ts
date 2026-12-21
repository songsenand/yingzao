// Display geometry for library standard parts:
//   * every visual consumer (panel, render_part, review_visual, import preview,
//     assembly render) reads the catalogue `visual` artifact automatically,
//     independent of the LOD the agent chose for the version;
//   * simulation, checks and the delivery gate use the version the agent
//     chose (fit by default, or an explicitly imported visual version).

import { join } from 'node:path';
import { readVersionEntry, type VersionStore } from './version.ts';
import { libraryVisualModelPath } from './library.ts';

export function versionModelStlPath(store: VersionStore, versionId: string): string {
  return join(store.root, 'versions', versionId, 'model.stl');
}

/** Visual geometry for display; falls back to model.stl for non-library parts. */
export async function displayStlPath(store: VersionStore, versionId: string): Promise<string> {
  try {
    const entry = await readVersionEntry(store, versionId);
    const visual = libraryVisualModelPath(entry?.libraryRef, 'stl');
    if (visual) return visual;
  } catch { /* missing entry/renderer fallback is the version file */ }
  return versionModelStlPath(store, versionId);
}

/** The visual STL for a library version, or null for a non-library version. */
export async function libraryVisualStlPath(store: VersionStore, versionId: string): Promise<string | null> {
  try {
    const entry = await readVersionEntry(store, versionId);
    return libraryVisualModelPath(entry?.libraryRef, 'stl');
  } catch {
    return null;
  }
}
