import { raySegmentDistance, vec3, type Ray3, type Vec3 } from '../math/vec3';
import { worldPerPixel, type Bounds3, type ViewportSize } from './orbitView';
import type { SpatialStroke } from './types';

/** Extra reach of the 3D eraser beyond the tube's surface, in screen pixels. */
export const SPATIAL_HIT_TOLERANCE_PX = 6;

const boundsCache = new WeakMap<SpatialStroke, Bounds3>();

/** The stroke's axis-aligned bounds, including the tube's radius (cached per stroke object). */
export function strokeBounds3(stroke: SpatialStroke): Bounds3 {
  const cached = boundsCache.get(stroke);
  if (cached !== undefined) {
    return cached;
  }
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const point of stroke.points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    minZ = Math.min(minZ, point.z);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
    maxZ = Math.max(maxZ, point.z);
  }
  const radius = stroke.width / 2;
  const bounds: Bounds3 = {
    min: vec3(minX - radius, minY - radius, minZ - radius),
    max: vec3(maxX + radius, maxY + radius, maxZ + radius),
  };
  boundsCache.set(stroke, bounds);
  return bounds;
}

/** The union of the strokes' bounds, or null for no strokes. */
export function sceneBounds(strokes: readonly SpatialStroke[]): Bounds3 | null {
  if (strokes.length === 0) {
    return null;
  }
  let min = vec3(Infinity, Infinity, Infinity);
  let max = vec3(-Infinity, -Infinity, -Infinity);
  for (const stroke of strokes) {
    const bounds = strokeBounds3(stroke);
    min = vec3(
      Math.min(min.x, bounds.min.x),
      Math.min(min.y, bounds.min.y),
      Math.min(min.z, bounds.min.z),
    );
    max = vec3(
      Math.max(max.x, bounds.max.x),
      Math.max(max.y, bounds.max.y),
      Math.max(max.z, bounds.max.z),
    );
  }
  return { min, max };
}

/** Whether the ray passes within `margin` of the box (slab test on the expanded box). */
export function rayNearBox(ray: Ray3, box: Bounds3, margin: number): boolean {
  let near = 0;
  let far = Infinity;
  for (const axis of ['x', 'y', 'z'] as const) {
    const origin = ray.origin[axis];
    const direction = ray.direction[axis];
    const low = box.min[axis] - margin;
    const high = box.max[axis] + margin;
    if (Math.abs(direction) < 1e-12) {
      if (origin < low || origin > high) {
        return false;
      }
      continue;
    }
    let t1 = (low - origin) / direction;
    let t2 = (high - origin) / direction;
    if (t1 > t2) {
      [t1, t2] = [t2, t1];
    }
    near = Math.max(near, t1);
    far = Math.min(far, t2);
    if (near > far) {
      return false;
    }
  }
  return true;
}

/**
 * Whether the ray (from the camera through a screen point) touches the stroke's tube, allowing
 * `tolerancePx` screen pixels beyond its surface at the depth where the ray passes.
 */
export function rayHitsStroke(
  ray: Ray3,
  stroke: SpatialStroke,
  viewport: ViewportSize,
  tolerancePx: number = SPATIAL_HIT_TOLERANCE_PX,
): boolean {
  const radius = stroke.width / 2;
  // Generous prefilter: tolerance at a far depth (the ray rarely travels beyond 200 units).
  if (!rayNearBox(ray, strokeBounds3(stroke), tolerancePx * worldPerPixel(200, viewport))) {
    return false;
  }
  const points = stroke.points;
  const reach = (t: number): number => radius + tolerancePx * worldPerPixel(t, viewport);
  const first = points[0];
  if (first === undefined) {
    return false;
  }
  if (points.length === 1) {
    const at: Vec3 = first;
    const hit = raySegmentDistance(ray, at, at);
    return hit.distance <= reach(hit.t);
  }
  for (let index = 1; index < points.length; index += 1) {
    const hit = raySegmentDistance(ray, points[index - 1]!, points[index]!);
    if (hit.distance <= reach(hit.t)) {
      return true;
    }
  }
  return false;
}

/** Ids of the strokes the ray touches, in document order. */
export function strokesHitByRay(
  strokes: readonly SpatialStroke[],
  ray: Ray3,
  viewport: ViewportSize,
  tolerancePx: number = SPATIAL_HIT_TOLERANCE_PX,
): string[] {
  return strokes
    .filter((stroke) => rayHitsStroke(ray, stroke, viewport, tolerancePx))
    .map((stroke) => stroke.id);
}
