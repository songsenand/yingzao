// Forced geometry roles for library standard parts:
//   * contract / assembly / checks / measurements use the imported `fit` version;
//   * every visual consumer (panel, render_part, review_visual, import preview,
//     assembly render) reads the catalogue `visual` artifact automatically.
// There is no per-call LOD choice to pass. `library_part import` only creates
// fit versions; a legacy `visual` library version is refused by contracts and
// fit-consuming tools by name instead of being silently measured.

import { join } from 'node:path';
import type { ManifestNode } from './manifest.ts';
import { listVersions, readVersionEntry, type VersionStore } from './version.ts';
import { libraryVisualModelPath, type LibraryRef } from './library.ts';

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

export function visualLibraryRefError(ref: LibraryRef | null | undefined, what: string): string | null {
  if (!ref || ref.lod === 'fit') return null;
  return `${what} is a library "${ref.lod}" LOD version (${ref.specId}); ` +
    'assembly/contract/check/measurement may only use the fit LOD. Import the spec again — library import is always fit — ' +
    'and let rendering substitute the visual LOD automatically.';
}

/** Refuse a legacy visual-LOD library version wherever fit geometry is contract. */
export async function assertFitLibraryVersion(store: VersionStore, versionId: string): Promise<void> {
  const entry = await readVersionEntry(store, versionId);
  const message = visualLibraryRefError(entry?.libraryRef, `version ${versionId}`);
  if (message) throw new Error(message);
}

/**
 * Walk a manifest and return one error per node citing a non-fit library
 * version. Called by the contract writer and assembly check so a legacy visual
 * version cannot enter or stay in an assembly contract.
 */
export async function libraryContractErrors(store: VersionStore, root: ManifestNode): Promise<string[]> {
  const versions = new Map((await listVersions(store)).map((v) => [v.id, v]));
  const errors: string[] = [];
  const walk = (node: ManifestNode, path: string): void => {
    if (node.kind === 'part' && typeof node.version === 'string') {
      const entry = versions.get(node.version);
      const message = visualLibraryRefError(entry?.libraryRef, `part node ${path} (${node.version})`);
      if (message) errors.push(message);
    }
    for (const child of node.children ?? []) walk(child, `${path}/${child.id}`);
  };
  walk(root, root.id);
  return errors;
}
