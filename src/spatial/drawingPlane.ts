import { addScaled3, dot3, pointOnRay, vec3, type Ray3, type Vec3 } from '../math/vec3';
import type { OrbitView } from './orbitView';

/**
 * Where 3D ink goes: a plane in front of the camera, at a depth the user controls.
 *
 * A webcam cannot measure how far a hand is from the screen (MediaPipe's z is relative to the
 * wrist and not metric), so depth is never read from the hand. Instead the cursor is cast as a
 * ray from the camera and meets this plane. The plane:
 *
 * - is **vertical and faces the camera's heading** while the view looks roughly horizontally
 *   (|elevation| ≤ 50°): orbiting sideways turns it with the view, looking a little up or down
 *   does not tilt it, so strokes stay upright;
 * - is **horizontal** (parallel to the ground) when looking from steeply above or below;
 * - passes through the orbit target, moved along its normal by `depth`: positive is farther
 *   from the camera, negative nearer.
 */
export interface DrawingPlane {
  /** Unit normal, pointing towards the camera's side. */
  readonly normal: Vec3;
  /** The plane's centre: the target moved by the depth. */
  readonly origin: Vec3;
  readonly orientation: 'vertical' | 'horizontal';
}

/** Beyond this elevation the plane lies flat. */
export const HORIZONTAL_PLANE_ELEVATION = (50 * Math.PI) / 180;

/** The depth range (world units either side of the target). */
export const MAX_DEPTH = 10;
/** One wheel notch or key press moves the plane this far. */
export const DEPTH_STEP = 0.25;

export const clampDepth = (depth: number): number =>
  Math.round(Math.min(MAX_DEPTH, Math.max(-MAX_DEPTH, depth)) * 1000) / 1000;

export function drawingPlane(view: OrbitView, depth: number): DrawingPlane {
  const horizontal = Math.abs(view.elevation) > HORIZONTAL_PLANE_ELEVATION;
  const normal = horizontal
    ? vec3(0, Math.sign(view.elevation), 0)
    : vec3(Math.sin(view.azimuth), 0, Math.cos(view.azimuth));
  return {
    normal,
    origin: addScaled3(view.target, normal, -depth),
    orientation: horizontal ? 'horizontal' : 'vertical',
  };
}

/** The plane moved to another depth, keeping its orientation (used during a stroke). */
export function withDepth(plane: DrawingPlane, target: Vec3, depth: number): DrawingPlane {
  return { ...plane, origin: addScaled3(target, plane.normal, -depth) };
}

/**
 * Where a ray meets the plane, or null when it runs parallel to it or the plane is behind the
 * camera (looking away from it).
 */
export function intersectPlane(ray: Ray3, plane: DrawingPlane): Vec3 | null {
  const denominator = dot3(ray.direction, plane.normal);
  if (Math.abs(denominator) < 1e-6) {
    return null;
  }
  const t = (dot3(plane.origin, plane.normal) - dot3(ray.origin, plane.normal)) / denominator;
  return t > 0 ? pointOnRay(ray, t) : null;
}

/** The depth as shown to the user: signed, two decimals ("+1.25", "−0.50", "0.00"). */
export function formatDepth(depth: number): string {
  const rounded = Math.round(depth * 100) / 100;
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : '';
  return `${sign}${Math.abs(rounded).toFixed(2)}`;
}
