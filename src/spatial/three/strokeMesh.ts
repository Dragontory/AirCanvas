import {
  CatmullRomCurve3,
  MeshStandardMaterial,
  SphereGeometry,
  TubeGeometry,
  Vector3,
  type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SpatialStroke } from '../types';

/** Sides of the tube's cross-section. */
export const RADIAL_SEGMENTS = 10;
/** Tube segments per input sample (the curve passes through every sample). */
const SEGMENTS_PER_SAMPLE = 3;
const MAX_TUBE_SEGMENTS = 3000;
/** Consecutive samples closer than this are merged (a zero-length span has no direction). */
const MIN_SPACING = 1e-4;

/** The samples as vectors, without coincident neighbours. */
export function curvePoints(stroke: SpatialStroke): Vector3[] {
  const points: Vector3[] = [];
  for (const point of stroke.points) {
    const vector = new Vector3(point.x, point.y, point.z);
    const last = points[points.length - 1];
    if (last === undefined || last.distanceTo(vector) >= MIN_SPACING) {
      points.push(vector);
    }
  }
  return points;
}

/**
 * The stroke's surface: a tube along a centripetal Catmull-Rom curve through the samples (no
 * loops or overshoot at uneven spacing), with round caps; a single sample is a ball.
 */
export function strokeGeometry(stroke: SpatialStroke): BufferGeometry {
  const radius = stroke.width / 2;
  const points = curvePoints(stroke);
  const first = points[0] ?? new Vector3();
  const cap = (at: Vector3): BufferGeometry =>
    new SphereGeometry(radius, RADIAL_SEGMENTS, Math.ceil(RADIAL_SEGMENTS / 2)).translate(
      at.x,
      at.y,
      at.z,
    );
  if (points.length < 2) {
    return cap(first);
  }
  const curve = new CatmullRomCurve3(points, false, 'centripetal');
  const segments = Math.min(MAX_TUBE_SEGMENTS, Math.max(4, points.length * SEGMENTS_PER_SAMPLE));
  const tube = new TubeGeometry(curve, segments, radius, RADIAL_SEGMENTS, false);
  const caps = [cap(first), cap(points[points.length - 1]!)];
  const merged = mergeGeometries([tube, ...caps], false);
  for (const part of caps) {
    part.dispose();
  }
  if (merged === null) {
    return tube;
  }
  tube.dispose();
  return merged;
}

/** Satin plastic: shaded enough to read depth, without reflections that need an environment. */
export function strokeMaterial(stroke: SpatialStroke): MeshStandardMaterial {
  const translucent = stroke.opacity < 1;
  return new MeshStandardMaterial({
    color: stroke.color,
    roughness: 0.5,
    metalness: 0,
    transparent: translucent,
    opacity: stroke.opacity,
    depthWrite: !translucent,
  });
}
