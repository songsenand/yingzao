// Build script: host half (ESM) + client half (ModuleLoader factory CJS).
import * as esbuild from 'esbuild';
import { mkdirSync } from 'node:fs';
import { argv } from 'node:process';

mkdirSync('lib', { recursive: true });

const watch = argv.includes('--watch');

// Host half: plain ESM, loaded by the cordis loader in the dsh process.
const host = await esbuild.context({
  entryPoints: ['src/host/index.ts'],
  outfile: 'lib/index.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  external: ['@deepseek-ai/*', '@deepseek-ai/cordis', 'schemastery', 'manifold-3d'],
  sourcemap: true,
});

// External-trajectory import (`dsh-cad-import-run`): ships beside verify.js so a
// script can put its result into the panel on a clean install.
const importRunCli = await esbuild.context({
  entryPoints: ['src/host/import-run-cli.ts'],
  outfile: 'lib/import-run.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  external: ['@deepseek-ai/*', '@deepseek-ai/cordis', 'schemastery', 'manifold-3d'],
  sourcemap: true,
});

// Packaged evidence CLI: a clean install runs `dsh-cad-verify` without src/.
const verifyCli = await esbuild.context({
  entryPoints: ['src/host/verify/cli.ts'],
  outfile: 'lib/verify.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  external: ['@deepseek-ai/*', '@deepseek-ai/cordis', 'schemastery', 'manifold-3d'],
  sourcemap: true,
});

// Packaged custom-check CLI: `dsh-cad-check-register` must work on a clean
// install with no src/; scripts/check-register.mjs loads this bundle first.
const checkRegisterCli = await esbuild.context({
  entryPoints: ['src/host/verify/check-register.ts'],
  outfile: 'lib/check-register.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  external: ['@deepseek-ai/*', '@deepseek-ai/cordis', 'schemastery', 'manifold-3d'],
  sourcemap: true,
});

// Packaged contract CLI: `dsh-cad-contract` must work on a clean install with
// no src/; scripts/contract.mjs loads this bundle first.
const contractCli = await esbuild.context({
  entryPoints: ['src/host/contract-cli.ts'],
  outfile: 'lib/contract-cli.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  external: ['@deepseek-ai/*', '@deepseek-ai/cordis', 'schemastery', 'manifold-3d'],
  sourcemap: true,
});

// Packaged provisioning CLI: `dsh-cad-provision --python/--cadquery` must work
// on a clean install with no src/; scripts/provision.mjs loads this bundle.
const provisionCli = await esbuild.context({
  entryPoints: ['src/host/provision-cli.ts'],
  outfile: 'lib/provision.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  external: ['@deepseek-ai/*', '@deepseek-ai/cordis', 'schemastery', 'manifold-3d'],
  sourcemap: true,
});

// Client half: CJS factory registered via window.__ModuleLoader__.load(),
// mirroring the first-party bundle shape exactly. react/jsx-runtime are
// baseline platform modules resolved from the module table.
const clientBanner = `window.__ModuleLoader__.load({
  id: "dsh-cad-harness",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
`;
const clientFooter = `
    return module.exports;
  }
});
`;

const client = await esbuild.context({
  entryPoints: ['src/client/index.ts'],
  outfile: 'lib/client.js',
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  external: ['react', 'react/jsx-runtime', '@deepseek-ai/dsh-api-session-controller/client'],
  banner: { js: clientBanner },
  footer: { js: clientFooter },
  sourcemap: 'external',
  jsx: 'automatic',
});

if (watch) {
  await Promise.all([host.watch(), client.watch(), verifyCli.watch(), checkRegisterCli.watch(), importRunCli.watch(), contractCli.watch(), provisionCli.watch()]);
  console.log('[cad-harness] watching…');
} else {
  await Promise.all([host.rebuild(), client.rebuild(), verifyCli.rebuild(), checkRegisterCli.rebuild(), importRunCli.rebuild(), contractCli.rebuild(), provisionCli.rebuild()]);
  await Promise.all([host.dispose(), client.dispose(), verifyCli.dispose(), checkRegisterCli.dispose(), importRunCli.dispose(), contractCli.dispose(), provisionCli.dispose()]);
  console.log('[cad-harness] built lib/index.js + lib/client.js + lib/verify.js + lib/check-register.js + lib/contract-cli.js + lib/provision.js');
}
