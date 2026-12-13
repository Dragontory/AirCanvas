import {
  boundsIntersect,
  boundsOfPoints,
  expandBounds,
  unionBounds,
  type Bounds,
} from '../math/bounds';
import { pointInPolygon } from '../math/polygon';
import { distanceToSegment, segmentsIntersect, type Vec2 } from '../math/vec2';
import { translateShape } from './shapes';
import type { Stroke } from './types';

/**
 * Geometric queries on strokes: bounds, hit testing, marquee intersection and translation.
 * Strokes are treated as polylines through their stored points (closed for rectangles and
 * ellipses). The rendered midpoint-Bézier curve lies within the polyline's convex hull and
 * deviates from it by well under a stroke width, so polyline distance is an accurate hit test.
 */

const boundsCache = new WeakMap<Stroke, Bounds>();

/** Bounds including half the stroke width. Cached per (immutable) stroke object. */
export function strokeBounds(stroke: Stroke): Bounds {
  const cached = boundsCache.get(stroke);
  if (cached !== undefined) {
    return cached;
  }
  const bounds = expandBounds(
    boundsOfPoints(stroke.points) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    stroke.width / 2,
  );
  boundsCache.set(stroke, bounds);
  return bounds;
}

/** Union bounds of several strokes, or `null` when there are none. */
export function strokesBounds(strokes: Iterable<Stroke>): Bounds | null {
  let result: Bounds | null = null;
  for (const stroke of strokes) {
    const bounds = strokeBounds(stroke);
    result = result === null ? bounds : unionBounds(result, bounds);
  }
  return result;
}

function isClosed(stroke: Stroke): boolean {
  return stroke.shape !== undefined && stroke.shape.kind !== 'line';
}

/** Visits each segment of the stroke's polyline (including the closing edge of closed shapes). */
function forEachSegment(stroke: Stroke, visit: (a: Vec2, b: Vec2) => boolean): boolean {
  const points = stroke.points;
  for (let index = 0; index < points.length - 1; index += 1) {
    if (visit(points[index]!, points[index + 1]!)) {
      return true;
    }
  }
  if (isClosed(stroke) && points.length > 2) {
    return visit(points[points.length - 1]!, points[0]!);
  }
  return false;
}

/** Distance from p to the stroke's centreline. */
export function distanceToStroke(stroke: Stroke, p: Vec2): number {
  const first = stroke.points[0];
  if (first === undefined) {
    return Infinity;
  }
  if (stroke.points.length === 1) {
    return Math.hypot(p.x - first.x, p.y - first.y);
  }
  let minimum = Infinity;
  forEachSegment(stroke, (a, b) => {
    minimum = Math.min(minimum, distanceToSegment(p, a, b));
    return false;
  });
  return minimum;
}

/** Whether p is within the painted stroke, give or take `tolerance` world units. */
export function hitTestStroke(stroke: Stroke, p: Vec2, tolerance: number): boolean {
  const reach = stroke.width / 2 + tolerance;
  const bounds = expandBounds(strokeBounds(stroke), tolerance);
  if (p.x < bounds.minX || p.x > bounds.maxX || p.y < bounds.minY || p.y > bounds.maxY) {
    return false;
  }
  return distanceToStroke(stroke, p) <= reach;
}

/**
 * Bounds of the visible content: every stroke except eraser strokes (which only cut ink away).
 * Used for "zoom to fit". Returns `null` when there is nothing visible to fit.
 */
export function contentBounds(strokes: readonly Stroke[]): Bounds | null {
  return strokesBounds(strokes.filter(isSelectable));
}

/** Eraser strokes are invisible cuts; they are never selected or hit. */
export function isSelectable(stroke: Stroke): boolean {
  return stroke.brush !== 'eraser';
}

/** The topmost selectable stroke under p, scanning from the top of the paint order. */
export function findTopmostStrokeAt(
  strokes: readonly Stroke[],
  p: Vec2,
  tolerance: number,
): Stroke | null {
  for (let index = strokes.length - 1; index >= 0; index -= 1) {
    const stroke = strokes[index]!;
    if (isSelectable(stroke) && hitTestStroke(stroke, p, tolerance)) {
      return stroke;
    }
  }
  return null;
}

/**
 * Whether the stroke's centreline touches the polygon: any vertex inside it, or any stroke
 * segment crossing any polygon edge. The polygon is usually a marquee rectangle mapped into world
 * space, which is rotated when the view is.
 */
export function strokeIntersectsPolygon(stroke: Stroke, polygon: readonly Vec2[]): boolean {
  const polygonBounds = boundsOfPoints(polygon);
  if (polygonBounds === null || !boundsIntersect(strokeBounds(stroke), polygonBounds)) {
    return false;
  }
  if (stroke.points.some((point) => pointInPolygon(point, polygon))) {
    return true;
  }
  return forEachSegment(stroke, (a, b) =>
    polygon.some((corner, index) =>
      segmentsIntersect(a, b, corner, polygon[(index + 1) % polygon.length]!),
    ),
  );
}

/** Returns a translated copy of the stroke (points and shape descriptor). */
export function translateStroke(stroke: Stroke, dx: number, dy: number): Stroke {
  const points = stroke.points.map((point) => ({ ...point, x: point.x + dx, y: point.y + dy }));
  return stroke.shape === undefined
    ? { ...stroke, points }
    : { ...stroke, points, shape: translateShape(stroke.shape, dx, dy) };
}
