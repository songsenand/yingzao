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

import * as THREE from 'three';

interface EdgeRecord {
  readonly normal: THREE.Vector3;
  readonly ax: number;
  readonly ay: number;
  readonly az: number;
  readonly bx: number;
  readonly by: number;
  readonly bz: number;
}

/** Quantize a coordinate for the edge key (0.001 mm — far below any feature). */
const q = (v: number): number => Math.round(v * 1e3);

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
  const edges = new Map<string, EdgeRecord>();
  const out: number[] = [];

  const v = (i: number): [number, number, number] =>
    [position.getX(i), position.getY(i), position.getZ(i)];

  for (let t = 0; t < triangleCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    const a = v(i0), b = v(i1), c = v(i2);

    // Face normal (unnormalized ok for the dot-product test after normalize).
    const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
    const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz) || 1;
    const normal = new THREE.Vector3(nx / len, ny / len, nz / len);

    const corners: [number[], number[]][] = [
      [a, b], [b, c], [c, a],
    ];
    for (const [p, r] of corners) {
      const pKey = `${q(p[0]!)},${q(p[1]!)},${q(p[2]!)}`;
      const rKey = `${q(r[0]!)},${q(r[1]!)},${q(r[2]!)}`;
      const key = pKey < rKey ? `${pKey}|${rKey}` : `${rKey}|${pKey}`;
      const hit = edges.get(key);
      if (!hit) {
        edges.set(key, {
          normal,
          ax: p[0]!, ay: p[1]!, az: p[2]!,
          bx: r[0]!, by: r[1]!, bz: r[2]!,
        });
        continue;
      }
      // Second face for this edge: emit only if the two disagree enough.
      if (hit.normal.dot(normal) < cosLimit) {
        out.push(hit.ax, hit.ay, hit.az, hit.bx, hit.by, hit.bz);
      }
      // A third face on the same edge (non-manifold) cannot add anything; drop
      // the record so a degenerate mesh does not emit the same line twice.
      edges.delete(key);
    }
  }

  result.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  return result;
}
