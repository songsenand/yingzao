// F5: the solver-plugin manifest is a contract, not prose. Validate the shipped
// schema + XLB example without pulling a JSON-schema dependency.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const schema = JSON.parse(readFileSync(join(ROOT, 'schemas', 'fluid-solver.schema.json'), 'utf8'));
const example = JSON.parse(readFileSync(join(ROOT, 'schemas', 'examples', 'xlb.fluid-solver.json'), 'utf8'));
let fail = 0;
const check = (ok, label, detail = '') => {
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

check(schema.$schema?.includes('json-schema.org'), 'schema declares JSON Schema', schema.$schema);
check(Array.isArray(schema.required) && schema.required.includes('consent') && schema.required.includes('license'),
  'schema requires consent/license', String(schema.required));
check(schema.properties?.reportContract?.const === 'fluid/v1', 'schema fixes reportContract=fluid/v1');
check(schema.properties?.kind?.const === 'solver-plugin', 'schema fixes kind=solver-plugin');

for (const key of ['schema', 'id', 'name', 'version', 'kind', 'capabilities', 'entrypoint', 'reportContract', 'license', 'sizeMB', 'dependencies', 'consent']) {
  check(Object.prototype.hasOwnProperty.call(example, key), `example has ${key}`);
}
check(example.schema === 1 && /^[a-z][a-z0-9-]{1,31}$/.test(example.id), 'example id/schema valid', example.id);
check(example.kind === 'solver-plugin' && example.reportContract === 'fluid/v1', 'example kind/reportContract valid');
check(Array.isArray(example.capabilities) && example.capabilities.includes('lbm.channel'), 'example declares lbm.channel');
check(Boolean(example.entrypoint?.tool || example.entrypoint?.pythonModule || example.entrypoint?.service),
  'example has an entrypoint', JSON.stringify(example.entrypoint));
check(example.consent?.sizeMB === example.sizeMB && example.consent?.license === example.license,
  'example consent matches size/license', JSON.stringify(example.consent));
check(example.testOnly === true, 'XLB example is testOnly');
check(typeof example.dependencies?.lock === 'string' && existsSync(join(ROOT, example.dependencies.lock)),
  'example lock exists', example.dependencies?.lock);

console.log(fail ? `\n${fail} FAILURE(S)` : '\nOK');
process.exit(fail ? 1 : 0);
