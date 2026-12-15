import { Group, Mesh, Scene } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import type { SpatialStroke } from '../types';
import { strokeGeometry, strokeMaterial } from './strokeMesh';

/**
 * glTF is in metres; AirCanvas exports one scene unit as 10 cm, so the 20-unit ground grid is a
 * 2 m square and a drawing opens at a sensible size in model viewers.
 */
export const GLB_METRES_PER_UNIT = 0.1;

/**
 * The strokes as a binary glTF (GLB): one mesh per stroke (the same tube geometry the viewport
 * renders) with a PBR material of its colour and opacity, inside a "Drawing" group. The grid,
 * axes and cursor are not exported. Needs no WebGL.
 */
export async function exportGlb(
  strokes: readonly SpatialStroke[],
  name: string,
): Promise<ArrayBuffer> {
  const scene = new Scene();
  scene.name = name;
  const group = new Group();
  group.name = 'Drawing';
  group.scale.setScalar(GLB_METRES_PER_UNIT);
  strokes.forEach((stroke, index) => {
    const mesh = new Mesh(strokeGeometry(stroke), strokeMaterial(stroke));
    mesh.name = `Stroke ${index + 1}`;
    group.add(mesh);
  });
  scene.add(group);
  try {
    const result = await new GLTFExporter().parseAsync(scene, { binary: true, trs: true });
    if (!(result instanceof ArrayBuffer)) {
      throw new Error('The 3D exporter did not produce a binary file.');
    }
    return result;
  } finally {
    group.traverse((child) => {
      if (child instanceof Mesh) {
        (child.geometry as { dispose: () => void }).dispose();
        (child.material as { dispose: () => void }).dispose();
      }
    });
  }
}
