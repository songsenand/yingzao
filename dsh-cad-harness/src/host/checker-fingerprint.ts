// Current implementation fingerprint for evidence provenance.
//
// Evidence wins only while the checker that produced it is the checker the
// project will judge with now. A run records { version, hash } at commit time;
// the resolver compares that premise with the current implementation. The
// fingerprint is deliberately coarse (the harness build, not a per-kind line
// hash): any change to the host checker code invalidates older evidence rather
// than silently keeping a verdict produced by a different implementation.

import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface CheckerFingerprint {
  version: string;
  hash: string;
}

let cached: Promise<CheckerFingerprint> | null = null;

async function collectFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await collectFiles(path));
    else if (entry.isFile() && /\.(ts|mts|js|mjs)$/.test(entry.name)) out.push(path);
  }
  return out;
}

async function compute(): Promise<CheckerFingerprint> {
  const self = fileURLToPath(import.meta.url);
  const sourceMode = self.includes(`${sep}src${sep}host${sep}`);
  const root = sourceMode
    ? resolve(dirname(self), '..', '..')
    : resolve(dirname(self), '..');
  let version = 'unknown';
  try {
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { version?: string };
    version = String(pkg.version ?? version);
  } catch { /* keep unknown */ }
  const hash = createHash('sha256');
  hash.update(`version:${version}\n`);
  // Source runs hash the host source tree; the bundled plugin hashes its single
  // built entry. Both are the implementation actually executing now.
  if (sourceMode) {
    for (const path of await collectFiles(join(root, 'src', 'host'))) {
      hash.update(path.slice(root.length));
      hash.update(await readFile(path));
    }
    for (const path of await collectFiles(join(root, 'src', 'shared'))) {
      hash.update(path.slice(root.length));
      hash.update(await readFile(path));
    }
  } else {
    try { hash.update(await readFile(self)); } catch { /* entry unreadable: version only */ }
  }
  return { version, hash: hash.digest('hex').slice(0, 16) };
}

/** Fingerprint of the harness implementation currently executing this code. */
export function currentCheckerFingerprint(): Promise<CheckerFingerprint> {
  cached ??= compute();
  return cached;
}
