#!/usr/bin/env node
// postpack: restore the checkout's development preset (with its real skill
// path) after `prepack` stripped it for the tarball.
//
// The exact bytes prepack snapshotted win; regenerating is only the fallback
// for a pack that somehow ran without a snapshot.

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const PRESET = join(ROOT, 'presets/cad/preset.patch.yml');
const PRESET_BACKUP = join(ROOT, '.preset-dev.backup');

if (existsSync(PRESET_BACKUP)) {
  copyFileSync(PRESET_BACKUP, PRESET);
  rmSync(PRESET_BACKUP);
  console.log('postpack: checkout preset restored');
  process.exit(0);
}

const result = spawnSync(process.execPath, ['scripts/sync-cad-preset.mjs'], {
  cwd: ROOT,
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
