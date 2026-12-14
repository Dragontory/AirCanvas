import {
  applySimilarity,
  applySimilarityToVector,
  normalizeAngle,
  type Similarity,
} from '../math/similarity';
import { distance, type Vec2 } from '../math/vec2';
import type { ShapeDescriptor, ShapeKind, Stroke, StrokePoint, StrokeStyle } from './types';

export interface DragModifiers {
  /** Shift: square / circle, or snap a line to 15° increments. */
  readonly constrain: boolean;
  /** Alt: the drag start is the shape's centre instead of a corner. */
  readonly fromCenter: boolean;
}

export const LINE_SNAP_ANGLE = Math.PI / 12; // 15°

/**
 * Builds a shape from a drag gesture, in the drag's own coordinate space (normally screen space,
 * so rectangles stay aligned with the screen even when the canvas view is rotated).
 */
export function shapeFromDrag(
  kind: ShapeKind,
  start: Vec2,
  end: Vec2,
  modifiers: DragModifiers,
): ShapeDescriptor {
  let dx = end.x - start.x;
  let dy = end.y - start.y;

  if (kind === 'line') {
    if (modifiers.constrain) {
      const length = Math.hypot(dx, dy);
      const angle = Math.round(Math.atan2(dy, dx) / LINE_SNAP_ANGLE) * LINE_SNAP_ANGLE;
      dx = Math.cos(angle) * length;
      dy = Math.sin(angle) * length;
    }
    const lineStart = modifiers.fromCenter ? { x: start.x - dx, y: start.y - dy } : start;
    return { kind, start: lineStart, end: { x: start.x + dx, y: start.y + dy } };
  }

  if (modifiers.constrain) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    dx = Math.sign(dx || 1) * side;
    dy = Math.sign(dy || 1) * side;
  }
  if (modifiers.fromCenter) {
    return { kind, center: start, halfWidth: Math.abs(dx), halfHeight: Math.abs(dy), rotation: 0 };
  }
  return {
    kind,
    center: { x: start.x + dx / 2, y: start.y + dy / 2 },
    halfWidth: Math.abs(dx) / 2,
    halfHeight: Math.abs(dy) / 2,
    rotation: 0,
  };
}

/** Maps a shape through a similarity transform (e.g. screen → world). */
export function transformShape(shape: ShapeDescriptor, transform: Similarity): ShapeDescriptor {
  if (shape.kind === 'polygon') {
    return {
      kind: 'polygon',
      points: shape.points.map((point) => applySimilarity(transform, point)),
    };
  }
  if (shape.kind === 'line') {
    return {
      kind: 'line',
      start: applySimilarity(transform, shape.start),
      end: applySimilarity(transform, shape.end),
    };
  }
  return {
    kind: shape.kind,
    center: applySimilarity(transform, shape.center),
    halfWidth: shape.halfWidth * transform.scale,
    halfHeight: shape.halfHeight * transform.scale,
    rotation: normalizeAngle(shape.rotation + transform.rotation),
  };
}

export function translateShape(shape: ShapeDescriptor, dx: number, dy: number): ShapeDescriptor {
  return transformShape(shape, { scale: 1, rotation: 0, tx: dx, ty: dy });
}

export function isClosedShape(kind: ShapeKind): boolean {
  return kind !== 'line';
}

/** True when the shape has no visible extent (smaller than `minSize` in every direction). */
export function isDegenerateShape(shape: ShapeDescriptor, minSize = 1e-6): boolean {
  if (shape.kind === 'polygon') {
    const xs = shape.points.map((point) => point.x);
    const ys = shape.points.map((point) => point.y);
    return (
      shape.points.length < 3 ||
      Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) < minSize
    );
  }
  if (shape.kind === 'line') {
    return distance(shape.start, shape.end) < minSize;
  }
  return Math.max(shape.halfWidth, shape.halfHeight) * 2 < minSize;
}

/** Corners of a rectangle (or of an ellipse's bounding box), clockwise from top-left. */
export function boxCorners(
  shape: Extract<ShapeDescriptor, { kind: 'rectangle' | 'ellipse' }>,
): Vec2[] {
  const frame: Similarity = {
    scale: 1,
    rotation: shape.rotation,
    tx: shape.center.x,
    ty: shape.center.y,
  };
  const { halfWidth: w, halfHeight: h } = shape;
  return [
    { x: -w, y: -h },
    { x: w, y: -h },
    { x: w, y: h },
    { x: -w, y: h },
  ].map((corner) => applySimilarity(frame, corner));
}

/** Number of segments used to sample an ellipse outline for hit testing. */
export const ELLIPSE_SAMPLES = 64;

/**
 * Polyline approximating the shape's outline (closed shapes do not repeat the first point).
 * Ellipse points are x = cx + a·cos φ·cos θ − b·sin φ·sin θ, y = cy + a·cos φ·sin θ + b·sin φ·cos θ.
 */
export function shapeOutline(shape: ShapeDescriptor): Vec2[] {
  if (shape.kind === 'polygon') {
    return [...shape.points];
  }
  if (shape.kind === 'line') {
    return [shape.start, shape.end];
  }
  if (shape.kind === 'rectangle') {
    return boxCorners(shape);
  }
  const axisX = applySimilarityToVector(
    { scale: 1, rotation: shape.rotation, tx: 0, ty: 0 },
    { x: 1, y: 0 },
  );
  const points: Vec2[] = [];
  for (let index = 0; index < ELLIPSE_SAMPLES; index += 1) {
    const phi = (index / ELLIPSE_SAMPLES) * Math.PI * 2;
    const u = Math.cos(phi) * shape.halfWidth;
    const v = Math.sin(phi) * shape.halfHeight;
    points.push({
      x: shape.center.x + u * axisX.x - v * axisX.y,
      y: shape.center.y + u * axisX.y + v * axisX.x,
    });
  }
  return points;
}

/**
 * In-progress shape stroke. Mirrors `StrokeBuilder`: the engine updates it while the user drags
 * and builds an immutable stroke on commit.
 */
export class ShapeBuilder {
  readonly style: StrokeStyle;
  readonly startedAt: number;
  private descriptor: ShapeDescriptor;
  private elapsed = 0;
  private outline: StrokePoint[];

  constructor(style: StrokeStyle, shape: ShapeDescriptor, startedAt: number) {
    this.style = style;
    this.startedAt = startedAt;
    this.descriptor = shape;
    this.outline = this.sampleOutline();
  }

  get shape(): ShapeDescriptor {
    return this.descriptor;
  }

  get points(): readonly StrokePoint[] {
    return this.outline;
  }

  update(shape: ShapeDescriptor, elapsedMs: number): void {
    this.descriptor = shape;
    this.elapsed = Math.max(0, elapsedMs);
    this.outline = this.sampleOutline();
  }

  build(id: string, layerId: string): Stroke {
    return {
      id,
      layerId,
      startedAt: this.startedAt,
      brush: this.style.brush,
      color: this.style.color,
      width: this.style.width,
      opacity: this.style.opacity,
      points: this.outline,
      shape: this.descriptor,
    };
  }

  private sampleOutline(): StrokePoint[] {
    // The whole outline appears when the drag ends, so every vertex shares that timestamp.
    return shapeOutline(this.descriptor).map(({ x, y }) => ({
      x,
      y,
      t: this.elapsed,
      pressure: 0.5,
    }));
  }
}
