// One version → bytes for a delivery/export format.
//
// Both the HTTP export route and the CAD-owned `present` channel must produce
// the exact same bytes and name; duplicating the conversion in two places is a
// second fact waiting to drift. This helper owns the conversion, the STEP hash
// check and the download name; callers only decide what to do with the bytes.

import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { downloadName } from '../shared/download-name.ts';
import type { ProjectStores } from './project.ts';
import { storeFor } from './store.ts';
import { readVersionEntry } from './version.ts';

export class VersionExportError extends Error {
  readonly code: string;
  readonly fix?: string;

  constructor(code: string, message: string, fix?: string) {
    super(message);
    this.name = 'VersionExportError';
    this.code = code;
    this.fix = fix;
  }
}

export interface VersionExport {
  bytes: Uint8Array;
  /** Download-safe name derived from the part name + version + format. */
  name: string;
  sha256: string;
}

export async function exportVersionBytes(
  project: ProjectStores,
  versionId: string,
  format: string,
): Promise<VersionExport> {
  const resolved = await storeFor(project).resolve(versionId);
  const partName = resolved?.kind === 'version' ? resolved.partName : null;
  const versionDir = join(project.store.root, 'versions', versionId);

  let bytes: Uint8Array;
  if (format === 'stl') {
    try {
      bytes = await readFile(join(versionDir, 'model.stl'));
    } catch {
      throw new VersionExportError('stl_missing', `version ${versionId} has no model.stl`, 'compile or import the version first');
    }
  } else if (format === 'step') {
    try {
      bytes = await readFile(join(versionDir, 'model.step'));
    } catch {
      throw new VersionExportError('step_missing', `version ${versionId} has no model.step`, 'compile a CadQuery version with step:true; this route never invents a STEP');
    }
    const entry = await readVersionEntry(project.store, versionId);
    if (entry?.stepSha256) {
      const expected = entry.stepSha256.replace(/^sha256:/i, '').toLowerCase();
      const actual = createHash('sha256').update(bytes).digest('hex');
      if (expected !== actual) {
        throw new VersionExportError(
          'step_hash_mismatch',
          `version ${versionId} records ${entry.stepSha256}, but model.step hashes to sha256:${actual}`,
          're-export the STEP from the same source revision; this route never serves an artifact that disagrees with its manifest',
        );
      }
    }
  } else {
    const { exportScad } = await import('./compile.ts');
    // An imported version has no model.scad, but the mesh is still the truth —
    // wrap it in the smallest source that reproduces it. Conversion happens in a
    // scratch directory: never write into the immutable version directory.
    const entry = await readVersionEntry(project.store, versionId);
    const sourceFile = entry?.sourceFile
      ?? (entry?.backend?.kernel === 'cadquery' ? 'model.py' : 'model.scad');
    const scratch = await mkdtemp(join(tmpdir(), 'cad-export-'));
    try {
      let source = join(versionDir, sourceFile);
      if (sourceFile.endsWith('.scad')) {
        try {
          await readFile(source);
        } catch {
          source = '';
        }
      } else {
        source = '';
      }
      if (!source) {
        source = join(scratch, 'source.scad');
        await writeFile(source, `import("${join(versionDir, 'model.stl')}");\n`, 'utf8');
      }
      const out = join(scratch, `model.${format}`);
      bytes = await exportScad(source, out, format);
      if (!bytes) throw new VersionExportError('export_failed', `export ${format} produced no bytes`);
    } finally {
      await rm(scratch, { recursive: true, force: true }).catch(() => {});
    }
  }

  return {
    bytes,
    name: downloadName([partName, versionId], format, `model_${versionId}`),
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}
