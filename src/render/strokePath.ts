import { boxCorners } from '../engine/shapes';
import type { ShapeDescriptor } from '../engine/types';
import type { Vec2 } from '../math/vec2';

/** The subset of the Canvas path API shared by `CanvasRenderingContext2D` and `Path2D`. */
export interface PathSink {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
}

/** Path API needed to trace exact shapes. */
export interface ShapePathSink extends PathSink {
  closePath(): void;
  ellipse(
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    rotation: number,
    startAngle: number,
    endAngle: number,
  ): void;
}

/**
 * Traces a smooth curve through freehand samples with the midpoint quadratic Bézier method.
 *
 * Joining raw samples with straight segments produces visible corners at every sample. Instead,
 * each interior sample pᵢ is used as the *control point* of a quadratic Bézier that runs from
 * the midpoint mᵢ₋₁ = (pᵢ₋₁ + pᵢ)/2 to mᵢ = (pᵢ + pᵢ₊₁)/2:
 *
 *     B(t) = (1−t)² mᵢ₋₁ + 2t(1−t) pᵢ + t² mᵢ,   t ∈ [0, 1]
 *
 * The derivative at the end of one segment, 2(mᵢ − pᵢ) = pᵢ₊₁ − pᵢ, equals the derivative at the
 * start of the next, 2(pᵢ₊₁ − mᵢ) = pᵢ₊₁ − pᵢ, so the curve is C¹-continuous (no kinks) while
 * staying within the convex hull of the samples (no overshoot). The first segment starts at p₀
 * and a final straight segment reaches the last sample, so the curve covers the full input.
 *
 * Cost is O(n) with no allocation, so it is cheap enough to re-run every frame for live strokes.
 */
export function traceSmoothPath(sink: PathSink, points: readonly Vec2[]): void {
  const count = points.length;
  const first = points[0];
  if (first === undefined) {
    return;
  }
  sink.moveTo(first.x, first.y);
  if (count === 1) {
    sink.lineTo(first.x, first.y);
    return;
  }
  for (let index = 1; index < count - 1; index += 1) {
    const control = points[index]!;
    const next = points[index + 1]!;
    sink.quadraticCurveTo(control.x, control.y, (control.x + next.x) / 2, (control.y + next.y) / 2);
  }
  const last = points[count - 1]!;
  sink.lineTo(last.x, last.y);
}

/** Traces a shape exactly (true ellipse arcs, sharp rectangle and polygon corners). */
export function traceShape(sink: ShapePathSink, shape: ShapeDescriptor): void {
  if (shape.kind === 'polygon') {
    const [first, ...rest] = shape.points;
    if (first === undefined) {
      return;
    }
    sink.moveTo(first.x, first.y);
    for (const vertex of rest) {
      sink.lineTo(vertex.x, vertex.y);
    }
    sink.closePath();
    return;
  }
  if (shape.kind === 'line') {
    sink.moveTo(shape.start.x, shape.start.y);
    sink.lineTo(shape.end.x, shape.end.y);
    return;
  }
  if (shape.kind === 'rectangle') {
    const [first, ...rest] = boxCorners(shape);
    sink.moveTo(first!.x, first!.y);
    for (const corner of rest) {
      sink.lineTo(corner.x, corner.y);
    }
    sink.closePath();
    return;
  }
  sink.ellipse(
    shape.center.x,
    shape.center.y,
    Math.max(0, shape.halfWidth),
    Math.max(0, shape.halfHeight),
    shape.rotation,
    0,
    Math.PI * 2,
  );
  sink.closePath();
}
