// UI acceptance for hierarchical assembly (ASM-01): build a tiny throwaway
// corpus with root + two components (engine / stand), run the sandbox UI
// assertion, and delete the corpus afterwards.
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const tmp = await mkdtemp(join(ROOT, '.tmp-assembly-hierarchy-'));
const data = join(tmp, 'cad-data');

function boxStl(sx, sy, sz) {
  const x = sx / 2, y = sy / 2, z = sz / 2;
  const v = [
    [-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0],
    [-x, -y, sz], [x, -y, sz], [x, y, sz], [-x, y, sz],
  ];
  const faces = [
    [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7],
    [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5],
    [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
  ];
  const buf = Buffer.alloc(84 + faces.length * 50);
  buf.write('fixture box', 0, 'utf8');
  buf.writeUInt32LE(faces.length, 80);
  let off = 84;
  for (const [a, b, c] of faces) {
    for (const p of [v[a], v[b], v[c]]) {
      buf.writeFloatLE(p[0], off); buf.writeFloatLE(p[1], off + 4); buf.writeFloatLE(p[2], off + 8);
      off += 12;
    }
    buf.writeUInt16LE(0, off);
    off += 2;
  }
  return buf;
}

try {
  await mkdir(join(data, 'parts'), { recursive: true });
  await mkdir(join(data, 'runs', 'r001'), { recursive: true });
  await mkdir(join(tmp, 'assembly'), { recursive: true });
  const stl = boxStl(10, 10, 8);
  const names = ['转子', '端盖', '底座', '支脚', '垫圈', '螺钉'];
  const versions = [];
  const parts = [];
  for (let i = 1; i <= 6; i++) {
    const vid = `v${String(i).padStart(3, '0')}`;
    await mkdir(join(data, 'versions', vid), { recursive: true });
    await writeFile(join(data, 'versions', vid, 'model.stl'), stl);
    const ts = `2026-12-21T10:00:0${i}.000Z`;
    versions.push({ id: vid, timestamp: ts, parentVersion: null, partId: `p${String(i).padStart(3, '0')}`, status: 'draft', userIntent: `fixture ${vid}` });
    parts.push({ id: `p${String(i).padStart(3, '0')}`, name: names[i - 1], nameSource: 'agent', createdAt: ts, lastActiveAt: ts, versionIds: [vid] });
  }
  await writeFile(join(data, 'manifest.json'), JSON.stringify({ versions }, null, 2));
  await writeFile(join(data, 'parts', 'manifest.json'), JSON.stringify({ schemaVersion: 1, parts }, null, 2));
  await writeFile(join(data, 'project.json'), JSON.stringify({
    schemaVersion: 1, cwd: tmp, key: 'asm-hierarchy', title: '分层夹具', createdAt: '2026-12-21T10:00:00.000Z',
  }));

  const manifest = {
    schemaVersion: 1, name: '分层夹具', unit: 'mm', up: 'z',
    root: {
      id: 'root', kind: 'assembly', children: ['engine', 'stand', 'screwA', 'screwB'],
      assemblySequence: ['engine', 'stand', 'screwA', 'screwB'],
      brief: { processes: ['fdm'], verify: ['assembly'], buyVsMake: [] },
      children: [
        {
          id: 'engine', name: '机芯', kind: 'assembly',
          insertions: [{ axis: [0, 0, 1], travelMm: 20, by: 'user', note: 'engine root path' }],
          assemblySequence: ['rotor', 'cap'],
          children: [
            { id: 'rotor', name: '转子', kind: 'part', version: 'v001', transform: { translate: [-18, 0, 0] }, insertions: [{ axis: [0, 0, 1], travelMm: 10, by: 'user', note: 'rotor path' }] },
            { id: 'cap', name: '端盖', kind: 'part', version: 'v002', transform: { translate: [-4, 0, 0] }, insertions: [{ axis: [0, 0, 1], travelMm: 8, by: 'user', note: 'cap path' }] },
          ],
        },
        {
          id: 'stand', name: '支架', kind: 'assembly',
          insertions: [{ axis: [0, 0, 1], travelMm: 20, by: 'user', note: 'stand root path' }],
          assemblySequence: ['base', 'foot'],
          children: [
            { id: 'base', name: '底座', kind: 'part', version: 'v003', transform: { translate: [12, 0, 0] }, insertions: [{ axis: [0, 0, 1], travelMm: 12, by: 'user', note: 'base path' }] },
            { id: 'foot', name: '支脚', kind: 'part', version: 'v004', transform: { translate: [28, 0, 0] }, insertions: [{ axis: [0, 0, 1], travelMm: 8, by: 'user', note: 'foot path' }] },
            { id: 'washer', name: '垫圈', kind: 'part', version: 'v005', transform: { translate: [12, 0, 10] }, attachedTo: 'base' },
          ],
        },
        { id: 'screwA', name: '螺钉 A', kind: 'part', version: 'v006', transform: { translate: [-8, 20, 0] }, insertions: [{ axis: [0, 0, 1], travelMm: 6, by: 'user', note: 'screw A path' }] },
        { id: 'screwB', name: '螺钉 B', kind: 'part', version: 'v006', transform: { translate: [8, 20, 0] }, insertions: [{ axis: [0, 0, 1], travelMm: 6, by: 'user', note: 'screw B path' }] },
      ],
    },
  };
  await writeFile(join(tmp, 'assembly', 'assembly.json'), JSON.stringify(manifest, null, 2));

  const ins = (part, level, clearedAt) => ({
    part, version: null, levelId: level, by: 'user', axisWorld: [0, 0, 1], travelMm: 20,
    verdict: 'free', entrySides: ['-'], clearedAt,
  });
  const rootSeq = { source: 'declared', steps: [{ step: 1, part: 'engine' }, { step: 2, part: 'stand' }, { step: 3, part: 'screwA' }, { step: 4, part: 'screwB' }] };
  const engineSeq = { source: 'declared', steps: [{ step: 1, part: 'rotor' }, { step: 2, part: 'cap' }] };
  const standSeq = { source: 'declared', steps: [{ step: 1, part: 'base' }, { step: 2, part: 'foot' }] };
  const report = {
    checkedAt: '2026-12-21T11:00:00.000Z',
    manifestPath: join(tmp, 'assembly', 'assembly.json'),
    manifestName: '分层夹具',
    results: [], undeclared: [], partWarnings: [],
    insertions: [
      ins('engine', 'root', 20), ins('stand', 'root', 20), ins('screwA', 'root', 6), ins('screwB', 'root', 6),
      ins('rotor', 'engine', 10), ins('cap', 'engine', 8), ins('base', 'stand', 12), ins('foot', 'stand', 8),
    ],
    insertionCoverage: {
      parts: 7, declared: 6, waived: 0, grouped: 1, groupedParts: ['washer'],
      groups: [{ host: 'base', members: ['washer'] }],
      units: 2, unitHosts: ['engine', 'stand'], unitParts: ['rotor', 'cap', 'base', 'foot', 'washer'],
      missing: 0, missingParts: [], missingDetails: [], waivedParts: [], notAnAssemblyStep: [],
    },
    insertionScope: 'fixture',
    assemblySequence: rootSeq,
    assemblyLevels: [
      { id: 'root', children: ['engine', 'stand', 'screwA', 'screwB'], assemblySequence: rootSeq },
      { id: 'engine', parent: 'root', children: ['rotor', 'cap'], assemblySequence: engineSeq },
      { id: 'stand', parent: 'root', children: ['base', 'foot', 'washer'], assemblySequence: standSeq },
    ],
    adjacencyThresholdMm: 0.75,
    summary: {
      interfaces: 0, pass: 0, hardViolations: 0, intentFlags: 0, skipped: 0, undeclared: 0,
      insertions: { total: 8, free: 8, blockedUntil: 0, blocked: 0, skipped: 0, warnings: 0, parts: 7, declared: 6, waived: 0, grouped: 1, units: 2, missing: 0 },
    },
    overallStatus: 'pass',
  };
  await writeFile(join(data, 'runs', 'r001', 'report.json'), JSON.stringify(report, null, 2));
  const run = {
    id: 'r001', kind: 'assembly-check', timestamp: '2026-12-21T11:00:00.000Z',
    title: '装配清单检查 · 分层夹具', status: 'pass', summary: '0 接口 · 通过 0',
    sourceVersionIds: ['v001', 'v002', 'v003', 'v004', 'v005', 'v006'],
    hasGeometry: false, parts: [], subject: 'manifest:assembly/assembly.json',
  };
  await writeFile(join(data, 'runs', 'r001', 'run.json'), JSON.stringify(run, null, 2));
  await writeFile(join(data, 'runs', 'manifest.json'), JSON.stringify({ schemaVersion: 1, runs: [run] }, null, 2));

  const runScenario = (name, extraEnv = {}) => {
    const res = spawnSync(process.execPath, [join(ROOT, 'scripts', 'accept-ui.mjs'), name, '--verbose'], {
      cwd: ROOT,
      env: {
        ...process.env,
        CAD_UI_DATA: data,
        CAD_UI_ASSEMBLY_HIERARCHY: '1',
        ...extraEnv,
      },
      stdio: 'inherit',
    });
    return res.status ?? 1;
  };
  let status = runScenario('assembly-hierarchy');
  if (status === 0) {
    // Second pass: strip hierarchy/order fields to emulate an old flat report.
    // Only leaf parts keep rows; their rows belong to root once levelId is gone.
    const flatParts = new Set(['rotor', 'cap', 'base', 'foot', 'screwA', 'screwB']);
    const legacyReport = {
      ...report,
      insertions: report.insertions
        .filter((row) => flatParts.has(row.part))
        .map(({ levelId: _drop, ...row }) => row),
      insertionCoverage: {
        ...report.insertionCoverage,
        declared: 6, units: 0, unitHosts: [], unitParts: [],
      },
      summary: {
        ...report.summary,
        insertions: { ...report.summary.insertions, total: 6, free: 6, declared: 6, units: 0 },
      },
    };
    delete legacyReport.assemblySequence;
    delete legacyReport.assemblyLevels;
    await writeFile(join(data, 'runs', 'r001', 'report.json'), JSON.stringify(legacyReport, null, 2));
    status = runScenario('assembly-legacy', { CAD_UI_NO_BUILD: '1' });
  }
  process.exitCode = status;
} finally {
  await rm(tmp, { recursive: true, force: true });
}
