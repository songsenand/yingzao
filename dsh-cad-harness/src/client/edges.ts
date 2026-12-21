// Interior crease edges for the viewport overlay.
//
// WHY NOT THREE.EdgesGeometry. It also emits BOUNDARY edges (an edge that belongs
// to only one triangle). On a closed mesh that is exactly the silhouette, and a
// 1-px un-antialiased line drawn along the silhouette re-introduces the very
// stair-step that the MSAA composer was added to remove — the line sits on top
// of the smoothed polygon edge and wins. This module keeps only the edges where
// TWO faces meet at more than the threshold, so the outline stays the renderer's
// job and the overlay only carries creases (a groove's rim, a step's shoulder).
//
// COST. One pass over the triangles, a hash lookup per edge, no allocation per
// vertex. The 23 776-triangle microscope assembly is ~ms; the map is keyed by
// quantized positions because STL has no shared index and identical corners are
// written as separate float triples.
//
// PERF (2026-12-16). Selecting a version rebuilds the scene, and this pass is a
// main-thread cost that scales with the triangle count. Keying by interpolated
// strings allocated a string (and a Vector3 + arrays) per triangle: a 430k-tri
// STL took ~1 s and ~50 MB of heap, freezing the click for a second. Keys are
// now 32-bit hashes of the quantized endpoints with an exact-coordinate check
// on collision, and the per-triangle temporaries are plain numbers. The result
// is byte-identical to the string-keyed version (differential test in
// scripts/accept-crease-edges.mjs, plus the real micro/macro STL fixtures).

import * as THREE from 'three';

interface EdgeRecord {
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  /** Canonical (lo, hi) quantized endpoints, for exact collision checks. */
  readonly lqx: number;
  readonly lqy: number;
  readonly lqz: number;
  readonly hqx: number;
  readonly hqy: number;
  readonly hqz: number;
  /** Endpoints in the order the first face saw them (what gets emitted). */
  readonly ax: number;
  readonly ay: number;
  readonly az: number;
  readonly bx: number;
  readonly by: number;
  readonly bz: number;
}

/** Quantize a coordinate for the edge key (0.001 mm — far below any feature). */
const q = (v: number): number => Math.round(v * 1e3);

const mix = (x: number, y: number, z: number, a: number): number =>
  (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791) ^ a) >>> 0;

/**
 * Line segment geometry for interior creases.
 *
 * @param geometry - the part's geometry (indexed or not).
 * @param thresholdDeg - faces meeting at a smaller angle than this are treated
 *   as a smooth surface; 24° keeps tessellated cylinders/fillets clean.
 */
export function creaseLineGeometry(geometry: THREE.BufferGeometry, thresholdDeg = 24): THREE.BufferGeometry {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  const result = new THREE.BufferGeometry();
  if (!position) return result;

  const index = geometry.getIndex();
  const triangleCount = index ? index.count / 3 : position.count / 3;
  const cosLimit = Math.cos((thresholdDeg * Math.PI) / 180);
  /** Hash → record, or a small list when two different edges share a hash. */
  const edges = new Map<number, EdgeRecord | EdgeRecord[]>();
  const out: number[] = [];

  const posX = (i: number) => position.getX(i);
  const posY = (i: number) => position.getY(i);
  const posZ = (i: number) => position.getZ(i);

  const sameEdge = (rec: EdgeRecord, lqx: number, lqy: number, lqz: number, hqx: number, hqy: number, hqz: number) =>
    rec.lqx === lqx && rec.lqy === lqy && rec.lqz === lqz
    && rec.hqx === hqx && rec.hqy === hqy && rec.hqz === hqz;

  const handle = (
    p: boolean, // true = record a first face, false = second face (test + drop)
    nx: number, ny: number, nz: number,
    aqx: number, aqy: number, aqz: number,
    bqx: number, bqy: number, bqz: number,
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
  ) => {
    // Canonical endpoint order for the hash/compare; the emit order stays a→b.
    let lqx = aqx, lqy = aqy, lqz = aqz, hqx = bqx, hqy = bqy, hqz = bqz;
    if (lqx > hqx || (lqx === hqx && (lqy > hqy || (lqy === hqy && lqz > hqz)))) {
      lqx = bqx; lqy = bqy; lqz = bqz;
      hqx = aqx; hqy = aqy; hqz = aqz;
    }
    const hash = mix(lqx, lqy, lqz, mix(hqx, hqy, hqz, 0));
    const hit = edges.get(hash);
    if (hit === undefined) {
      if (!p) return;
      edges.set(hash, { nx, ny, nz, lqx, lqy, lqz, hqx, hqy, hqz, ax, ay, az, bx, by, bz });
      return;
    }
    const found = (rec: EdgeRecord): boolean => sameEdge(rec, lqx, lqy, lqz, hqx, hqy, hqz);
    if (Array.isArray(hit)) {
      const at = hit.findIndex(found);
      if (at < 0) {
        if (p) hit.push({ nx, ny, nz, lqx, lqy, lqz, hqx, hqy, hqz, ax, ay, az, bx, by, bz });
        return;
      }
      const rec = hit[at]!;
      // Second face for this edge: emit only if the two disagree enough.
      if (rec.nx * nx + rec.ny * ny + rec.nz * nz < cosLimit) {
        out.push(rec.ax, rec.ay, rec.az, rec.bx, rec.by, rec.bz);
      }
      // A third face on the same edge cannot add anything: drop the record so a
      // degenerate mesh does not emit the same line twice.
      hit.splice(at, 1);
      if (hit.length === 0) edges.delete(hash);
      return;
    }
    if (found(hit)) {
      if (hit.nx * nx + hit.ny * ny + hit.nz * nz < cosLimit) {
        out.push(hit.ax, hit.ay, hit.az, hit.bx, hit.by, hit.bz);
      }
      edges.delete(hash);
      return;
    }
    // Hash collision with a different edge: keep both and look them up exactly.
    if (!p) return;
    edges.set(hash, [hit, { nx, ny, nz, lqx, lqy, lqz, hqx, hqy, hqz, ax, ay, az, bx, by, bz }]);
  };

  for (let t = 0; t < triangleCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    const ax = posX(i0), ay = posY(i0), az = posZ(i0);
    const bx = posX(i1), by = posY(i1), bz = posZ(i1);
    const cx = posX(i2), cy = posY(i2), cz = posZ(i2);

    // Face normal; the dot-product test only needs its direction.
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const nx0 = aby * acz - abz * acy;
    const ny0 = abz * acx - abx * acz;
    const nz0 = abx * acy - aby * acx;
    const len = Math.hypot(nx0, ny0, nz0) || 1;
    const nx = nx0 / len, ny = ny0 / len, nz = nz0 / len;

    const aqx = q(ax), aqy = q(ay), aqz = q(az);
    const bqx = q(bx), bqy = q(by), bqz = q(bz);
    const cqx = q(cx), cqy = q(cy), cqz = q(cz);

    handle(true, nx, ny, nz,
      aqx, aqy, aqz, bqx, bqy, bqz, ax, ay, az, bx, by, bz);
    handle(true, nx, ny, nz,
      bqx, bqy, bqz, cqx, cqy, cqz, bx, by, bz, cx, cy, cz);
    handle(true, nx, ny, nz,
      cqx, cqy, cqz, aqx, aqy, aqz, cx, cy, cz, ax, ay, az);
  }

  result.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  return result;
}
