// The square cut out of the parts bench as the assembly table.
//
// One visual, two consumers: the contract bench shows the reserved square
// before 装配 is clicked, and the assembly player draws the SAME square (same
// coordinates, same displayed scale) with the machine assembled on it. Keeping
// the drawing here means the hand-off cannot drift into two different tables.

import * as THREE from 'three';
import { SCENE } from './tokens.ts';
import type { BenchTable } from './contract-bench';

/** Same orientation as the placards: readable from the default bench camera. */
const TABLE_LABEL_YAW = Math.atan2(1.6, -1.2);
/** A tiny lift over the ground plane, matching the placards' z-fight guard. */
const TABLE_LIFT = 0.25;

export type AssemblyTableSpec = BenchTable;

function labelTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  let fontPx = 96;
  const font = (px: number) => `700 ${px}px "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`;
  ctx.font = font(fontPx);
  while (fontPx > 24 && ctx.measureText(text).width > canvas.width - 32) {
    fontPx -= 4;
    ctx.font = font(fontPx);
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = SCENE.benchInk;
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 4);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * A square tabletop lying on the ground, with a border and a "装配台" label.
 * The fill is translucent so the grid remains a ground reference; the label is
 * flat like the bench placards and reads from the default view.
 */
export function makeAssemblyTable(spec: AssemblyTableSpec, labelText: string): THREE.Group {
  const group = new THREE.Group();
  group.name = 'assembly-table';
  group.position.set(spec.x, spec.y, TABLE_LIFT);
  group.userData.assemblyTable = { ...spec };

  const fillGeo = new THREE.PlaneGeometry(spec.side, spec.side);
  const fill = new THREE.Mesh(fillGeo, new THREE.MeshBasicMaterial({
    color: SCENE.benchPlate,
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
  fill.name = 'assembly-table-surface';
  fill.renderOrder = 1;
  group.add(fill);

  const edgeGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(spec.side, spec.side));
  const edge = new THREE.LineSegments(edgeGeo, new THREE.LineBasicMaterial({
    color: SCENE.benchHover,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  }));
  edge.name = 'assembly-table-border';
  edge.position.z = 0.05;
  edge.renderOrder = 2;
  group.add(edge);

  const labelW = spec.side * 0.46;
  const labelMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(labelW, labelW / 3.2),
    new THREE.MeshBasicMaterial({
      map: labelTexture(labelText),
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  labelMesh.name = 'assembly-table-label';
  labelMesh.rotation.z = TABLE_LABEL_YAW;
  // Near edge (towards the default camera at +x/+y), so an assembled machine
  // in the middle of the table does not hide its name.
  labelMesh.position.set(spec.side * 0.26, spec.side * 0.26, 0.1);
  labelMesh.renderOrder = 3;
  group.add(labelMesh);

  return group;
}

/** Dispose the geometries, materials and label texture owned by the table. */
export function disposeAssemblyTable(group: THREE.Object3D): void {
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    mesh.geometry?.dispose?.();
    const mats = Array.isArray(mesh.material) ? mesh.material : (mesh.material ? [mesh.material] : []);
    for (const mat of mats) {
      const map = (mat as THREE.MeshBasicMaterial).map;
      map?.dispose?.();
      mat.dispose?.();
    }
  });
}
