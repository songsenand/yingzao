// Process-profile resolution shared by tools and evidence criteria.
//
// The shipped example profiles live in BOTH build layouts: `src/host/` when a
// script imports the source, `lib/` when the bundled plugin runs. Keeping this
// resolver in a small module lets Evidence Core re-check a recorded profile
// hash without importing the tool registry (and closing an import cycle).

import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { builtinDefaultProfile, validateProfile, type ProcessProfile } from './process-profile.ts';

/**
 * Where the shipped example profiles live, from BOTH build layouts: `src/host/` when a
 * script imports the source, `lib/` when the bundled plugin runs.
 */
const PROFILE_DIR_CANDIDATES = [
  new URL('../../schemas/examples/', import.meta.url),
  new URL('../schemas/examples/', import.meta.url),
];

/** Names of the shipped example profiles (without `.json`). Used by the compact
 *  tool guide so a caller can pick a `profileIds` value without reading source. */
export async function listShippedProfiles(): Promise<string[]> {
  for (const dir of PROFILE_DIR_CANDIDATES) {
    try {
      const names = await readdir(dir);
      return names.filter((name) => name.endsWith('.json')).map((name) => name.replace(/\.json$/i, '')).sort();
    } catch { /* try the next build layout */ }
  }
  return [];
}

/**
 * Resolve the profiles a call declared. NO SILENT DEFAULT: with nothing declared the
 * answer is the built-in fallback, and the caller is TOLD so (its id and hash go into
 * the report). An invalid profile is refused with the offending rule named — never
 * repaired, never partially applied.
 */
export async function resolveProcessProfiles(
  a: { profileIds?: string[]; profilesJson?: string },
  extraDirs: string[] = [],
): Promise<{ profiles: ProcessProfile[]; source: 'declared' | 'builtin-default'; errors: string[] }> {
  const errors: string[] = [];
  const profiles: ProcessProfile[] = [];
  if (a.profilesJson !== undefined) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(a.profilesJson);
    } catch (e) {
      errors.push(`profilesJson is not valid JSON: ${(e as Error).message}`);
      parsed = undefined;
    }
    if (parsed !== undefined) {
      for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
        const v = validateProfile(item);
        if (v.ok) profiles.push(v.profile);
        else errors.push(...v.errors);
      }
    }
  }
  // Project-local profiles first: an authored `profiles/cnc-3axis-alu.json`
  // used to be rejected ("no shipped profile") even though the file sat in the
  // project, so the only path was pasting the whole JSON into every call.
  const localDirs = extraDirs.filter(Boolean);
  for (const id of a.profileIds ?? []) {
    const clean = id.replace(/\.json$/i, '');
    let file: string | null = null;
    for (const dir of localDirs) {
      const candidate = join(dir, `${clean}.json`);
      if (existsSync(candidate)) { file = candidate; break; }
    }
    if (!file) {
      const dir = PROFILE_DIR_CANDIDATES.find((u) => existsSync(u));
      if (dir) {
        const candidate = new URL(`${clean}.json`, dir);
        if (existsSync(candidate)) file = candidate.pathname;
      }
    }
    if (!file) {
      errors.push(`no profile "${id}" — looked for ${clean}.json in ${[...localDirs, 'schemas/examples/'].join(', ')}`);
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(file, 'utf8'));
    } catch (e) {
      errors.push(`${clean}.json is not readable JSON: ${(e as Error).message}`);
      continue;
    }
    const v = validateProfile(raw);
    if (v.ok) profiles.push(v.profile);
    else errors.push(...v.errors.map((m) => `${clean}: ${m}`));
  }
  if (profiles.length === 0 && errors.length === 0) {
    return { profiles: [builtinDefaultProfile()], source: 'builtin-default', errors };
  }
  return { profiles, source: 'declared', errors };
}

