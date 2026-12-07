// Acceptance for the crease overlay's geometry (see src/client/edges.ts).
//
// The invariant: creaseLineGeometry keeps edges where TWO faces meet at more
// than the threshold, and drops BOUNDARY edges. That second half is the bug it
// exists to prevent — EdgesGeometry emits the silhouette too, and an un-antialiased
// 1-px line on top of an MSAA-smoothed silhouette is visible as stair-steps.
//
//   node scripts/accept-crease-edges.mjs

import * as THREE from 'three';
import { creaseLineGeometry } from '../src/client/edges.ts';

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

const segments = (g) => g.getAttribute('position')?.count ?? 0;

// --- a cube: 12 real creases, and nothing else ------------------------------
{
  const box = new THREE.BoxGeometry(10, 10, 10);
  const creases = creaseLineGeometry(box, 24);
  check(segments(creases) === 24,
    'a closed cube yields its 12 edges (24 vertices)',
    `${segments(creases) / 2} segments`);
  const stock = new THREE.EdgesGeometry(box, 24);
  check(segments(stock) === segments(creases),
    'on a closed box the result matches EdgesGeometry (no silhouette exists to drop)');
}

// --- an open plane: only boundary edges, so zero creases --------------------
{
  const plane = new THREE.PlaneGeometry(10, 10);
  const creases = creaseLineGeometry(plane, 24);
  const stock = new THREE.EdgesGeometry(plane, 24);
  check(segments(creases) === 0,
    'an open plane has no interior crease (its edges are silhouette, not shape)');
  check(segments(stock) === 8,
    'the stock EdgesGeometry DOES emit those 4 boundary edges — the difference this module exists for',
    `${segments(stock) / 2} segments`);
}

// --- two coplanar triangles: no crease -------------------------------------
{
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0, 1, 0, 0, 1, 1, 0,
    0, 0, 0, 1, 1, 0, 0, 1, 0,
  ], 3));
  check(segments(creaseLineGeometry(g, 24)) === 0,
    'two coplanar triangles meeting at 180° produce no line');
}

// --- a 90° fold: exactly one crease ---------------------------------------
{
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0, 1, 0, 0, 1, 1, 0,   // flat quad, first triangle
    0, 0, 0, 1, 1, 0, 0, 1, 0,   // flat quad, second triangle
    0, 0, 0, 0, 1, 0, 0, 0, 1,   // wall, shares the (0,0,0)-(0,1,0) edge
  ], 3));
  const creases = creaseLineGeometry(g, 24);
  check(segments(creases) === 2,
    'the shared edge of a 90° fold is emitted exactly once', `${segments(creases) / 2} segments`);
  const arr = creases.getAttribute('position');
  const ys = [arr.getY(0), arr.getY(1)];
  check(Math.abs(ys[0] - 1) < 1e-6 && Math.abs(ys[1] - 0) < 1e-6 || Math.abs(ys[0] - 0) < 1e-6 && Math.abs(ys[1] - 1) < 1e-6,
    'the emitted segment is the fold edge (y = 0..1 at x = 0), not a diagonal');
}

// --- a tessellated cylinder: rim creases only, no wall lines ----------------
{
  const cyl = new THREE.CylinderGeometry(5, 5, 10, 64, 1, false);
  const creases = creaseLineGeometry(cyl, 24);
  check(segments(creases) > 0, 'the cylinder rims are creases', `${segments(creases) / 2} segments`);
  const arr = creases.getAttribute('position');
  let allOnRims = true;
  for (let i = 0; i < arr.count; i++) {
    if (Math.abs(Math.abs(arr.getY(i)) - 5) > 1e-6) { allOnRims = false; break; }
  }
  check(allOnRims,
    'every emitted segment lies on a rim (the 5.6° wall facets are not creases)',
    `${segments(creases) / 2} segments`);
}

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`);
process.exit(failures === 0 ? 0 : 1);
