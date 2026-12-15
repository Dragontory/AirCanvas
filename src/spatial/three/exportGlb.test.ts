import { describe, expect, it } from 'vitest';
import { Box3, Color, Vector3 } from 'three';
import type { SpatialStroke } from '../types';
import { exportGlb, GLB_METRES_PER_UNIT } from './exportGlb';
import { curvePoints, strokeGeometry, strokeMaterial } from './strokeMesh';

const stroke = (
  id: string,
  points: [number, number, number][],
  extra: Partial<SpatialStroke> = {},
): SpatialStroke => ({
  id,
  color: '#f26b5b',
  width: 0.2,
  opacity: 1,
  startedAt: 0,
  points: points.map(([x, y, z], index) => ({ x, y, z, t: index * 16 })),
  ...extra,
});

const ARC = stroke(
  'arc',
  Array.from({ length: 30 }, (_, index) => {
    const angle = (index / 29) * Math.PI;
    return [Math.cos(angle) * 2, Math.sin(angle) * 2, index * 0.05];
  }),
);

describe('strokeGeometry', () => {
  it('wraps the samples in a tube of the stroke width with round caps', () => {
    const geometry = strokeGeometry(ARC);
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    const expected = new Box3().setFromPoints(curvePoints(ARC)).expandByScalar(0.1);
    // The curve passes through the samples; between them it may bulge a little.
    expect(box.min.distanceTo(expected.min)).toBeLessThan(0.05);
    expect(box.max.distanceTo(expected.max)).toBeLessThan(0.05);
    // Every vertex is at the tube radius from the curve (sampled check against the samples).
    const position = geometry.getAttribute('position');
    const samples = curvePoints(ARC);
    for (let index = 0; index < position.count; index += 97) {
      const vertex = new Vector3().fromBufferAttribute(position, index);
      const nearest = Math.min(...samples.map((sample) => sample.distanceTo(vertex)));
      expect(nearest).toBeLessThan(0.1 + 0.08);
    }
  });

  it('draws a single sample as a ball and merges coincident samples', () => {
    const dot = strokeGeometry(stroke('dot', [[1, 2, 3]]));
    dot.computeBoundingSphere();
    expect(dot.boundingSphere!.center.distanceTo(new Vector3(1, 2, 3))).toBeLessThan(1e-6);
    expect(dot.boundingSphere!.radius).toBeCloseTo(0.1);
    expect(
      curvePoints(
        stroke('twice', [
          [0, 0, 0],
          [0, 0, 0],
          [1, 0, 0],
        ]),
      ),
    ).toHaveLength(2);
  });

  it('makes translucent strokes transparent without depth writes', () => {
    expect(strokeMaterial(ARC).transparent).toBe(false);
    const material = strokeMaterial({ ...ARC, opacity: 0.5 });
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(material.color.getHexString()).toBe('f26b5b');
  });
});

/** Splits a GLB into its JSON chunk (the binary chunk holds the vertex data). */
function readGlb(buffer: ArrayBuffer) {
  const view = new DataView(buffer);
  const magic = String.fromCharCode(...new Uint8Array(buffer, 0, 4));
  const version = view.getUint32(4, true);
  const length = view.getUint32(8, true);
  const jsonLength = view.getUint32(12, true);
  const jsonType = String.fromCharCode(...new Uint8Array(buffer, 16, 4));
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength))) as {
    asset: { version: string };
    scenes: { name?: string; nodes: number[] }[];
    nodes: { name?: string; mesh?: number; scale?: number[]; children?: number[] }[];
    meshes: { primitives: { material: number }[] }[];
    materials: { pbrMetallicRoughness: { baseColorFactor: number[] }; alphaMode?: string }[];
  };
  return { magic, version, length, jsonType, json };
}

describe('exportGlb', () => {
  it('writes a valid GLB with one mesh and material per stroke, scaled to metres', async () => {
    const translucent = stroke(
      'b',
      [
        [0, 0, 0],
        [0, 3, 0],
      ],
      { color: '#5aa9f5', opacity: 0.5 },
    );
    const buffer = await exportGlb([ARC, translucent], 'Harbour study');
    const { magic, version, length, jsonType, json } = readGlb(buffer);
    expect(magic).toBe('glTF');
    expect(version).toBe(2);
    expect(length).toBe(buffer.byteLength);
    expect(jsonType).toBe('JSON');
    expect(json.asset.version).toBe('2.0');
    expect(json.meshes).toHaveLength(2);
    expect(json.materials).toHaveLength(2);
    const group = json.nodes.find((node) => node.name === 'Drawing')!;
    expect(group.scale).toEqual([GLB_METRES_PER_UNIT, GLB_METRES_PER_UNIT, GLB_METRES_PER_UNIT]);
    expect(json.nodes.filter((node) => node.mesh !== undefined).map((node) => node.name)).toEqual([
      'Stroke 1',
      'Stroke 2',
    ]);
    // glTF colours are linear; the material keeps the stroke's sRGB colour.
    const linear = new Color('#f26b5b');
    const [r, g, b, a] = json.materials[0]!.pbrMetallicRoughness.baseColorFactor;
    expect(r).toBeCloseTo(linear.r, 4);
    expect(g).toBeCloseTo(linear.g, 4);
    expect(b).toBeCloseTo(linear.b, 4);
    expect(a).toBe(1);
    expect(json.materials[1]!.alphaMode).toBe('BLEND');
    expect(json.materials[1]!.pbrMetallicRoughness.baseColorFactor[3]).toBeCloseTo(0.5);
  });

  it('exports an empty drawing as a valid file without meshes', async () => {
    const { magic, json } = readGlb(await exportGlb([], 'Empty'));
    expect(magic).toBe('glTF');
    expect(json.meshes ?? []).toHaveLength(0);
  });
});
