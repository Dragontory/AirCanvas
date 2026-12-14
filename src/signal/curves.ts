import { distanceToSegment, type Vec2 } from '../math/vec2';

/**
 * Curve tools for turning sparse, filtered samples (about 30 per second from hand tracking) into
 * clean strokes: centripetal Catmull-Rom interpolation, corner detection and Ramer–Douglas–Peucker
 * simplification. Derivations: docs/signal-processing.md.
 */

/** 0.5 = centripetal: no cusps or self-intersections within a segment (Yuksel et al. 2011). */
export const CENTRIPETAL = 0.5;

const KNOT_EPSILON = 1e-12;

function knotInterval(a: Vec2, b: Vec2, alpha: number): number {
  return Math.max(Math.hypot(b.x - a.x, b.y - a.y) ** alpha, KNOT_EPSILON);
}

/**
 * Point on the Catmull-Rom segment between `p1` and `p2` at `u` ∈ [0, 1], using the Barry–Goldman
 * pyramidal formulation with knots spaced by `|Δp|^alpha`. Passes through p1 (u = 0) and
 * p2 (u = 1).
 */
export function catmullRomPoint(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  u: number,
  alpha = CENTRIPETAL,
): Vec2 {
  const t0 = 0;
  const t1 = t0 + knotInterval(p0, p1, alpha);
  const t2 = t1 + knotInterval(p1, p2, alpha);
  const t3 = t2 + knotInterval(p2, p3, alpha);
  const t = t1 + (t2 - t1) * u;

  const mix = (a: Vec2, b: Vec2, ta: number, tb: number): Vec2 => {
    const w = (t - ta) / (tb - ta);
    return { x: a.x + (b.x - a.x) * w, y: a.y + (b.y - a.y) * w };
  };
  const a1 = mix(p0, p1, t0, t1);
  const a2 = mix(p1, p2, t1, t2);
  const a3 = mix(p2, p3, t2, t3);
  const b1 = mix(a1, a2, t0, t2);
  const b2 = mix(a2, a3, t1, t3);
  return mix(b1, b2, t1, t2);
}

/** Reflection of `b` through `a`: a phantom control point that makes the end tangent a → b. */
export function phantom(a: Vec2, b: Vec2): Vec2 {
  return { x: 2 * a.x - b.x, y: 2 * a.y - b.y };
}

/** Angle (radians, [0, π]) by which the path turns at `b` when going a → b → c. */
export function turningAngle(a: Vec2, b: Vec2, c: Vec2): number {
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const vx = c.x - b.x;
  const vy = c.y - b.y;
  return Math.atan2(Math.abs(ux * vy - uy * vx), ux * vx + uy * vy);
}

export interface CornerOptions {
  /** Turning angle (radians) at or above which a point is a corner. */
  readonly cornerAngle: number;
  /** Both neighbouring segments must be at least this long (ignores jitter at rest). */
  readonly minCornerSegment: number;
}

export const DEFAULT_CORNER_ANGLE = (55 * Math.PI) / 180;

export function isCorner(a: Vec2, b: Vec2, c: Vec2, options: CornerOptions): boolean {
  const before = Math.hypot(b.x - a.x, b.y - a.y);
  const after = Math.hypot(c.x - b.x, c.y - b.y);
  if (before < options.minCornerSegment || after < options.minCornerSegment) {
    return false;
  }
  return turningAngle(a, b, c) >= options.cornerAngle;
}

/** Indices of the interior points that are corners. */
export function findCorners(points: readonly Vec2[], options: CornerOptions): number[] {
  const corners: number[] = [];
  for (let index = 1; index < points.length - 1; index += 1) {
    if (isCorner(points[index - 1]!, points[index]!, points[index + 1]!, options)) {
      corners.push(index);
    }
  }
  return corners;
}

/**
 * Ramer–Douglas–Peucker simplification. Returns the sorted indices of the points to keep: the
 * endpoints, every index in `keep` (e.g. corners), and the points needed so that every removed
 * point lies within `tolerance` of the simplified polyline. Iterative, so long strokes cannot
 * overflow the call stack.
 */
export function simplifyIndices(
  points: readonly Vec2[],
  tolerance: number,
  keep: Iterable<number> = [],
): number[] {
  const count = points.length;
  if (count <= 2) {
    return points.map((_, index) => index);
  }
  const kept = new Uint8Array(count);
  kept[0] = 1;
  kept[count - 1] = 1;
  for (const index of keep) {
    if (index > 0 && index < count - 1) {
      kept[index] = 1;
    }
  }
  // Forced points split the polyline into independent ranges.
  const stack: [number, number][] = [];
  let start = 0;
  for (let index = 1; index < count; index += 1) {
    if (kept[index] === 1) {
      stack.push([start, index]);
      start = index;
    }
  }
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    let farthest = -1;
    let farthestDistance = tolerance;
    for (let index = first + 1; index < last; index += 1) {
      const distance = distanceToSegment(points[index]!, points[first]!, points[last]!);
      if (distance > farthestDistance) {
        farthest = index;
        farthestDistance = distance;
      }
    }
    if (farthest !== -1) {
      kept[farthest] = 1;
      stack.push([first, farthest], [farthest, last]);
    }
  }
  const result: number[] = [];
  kept.forEach((flag, index) => {
    if (flag === 1) {
      result.push(index);
    }
  });
  return result;
}
