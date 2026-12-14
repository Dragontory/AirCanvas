import { describe, expect, it } from 'vitest';
import { linePoints, makeStroke, point } from '../test/fixtures';
import {
  contentBounds,
  findTopmostStrokeAt,
  hitTestStroke,
  strokeBounds,
  strokeIntersectsPolygon,
  strokesBounds,
  translateStroke,
} from './geometry';
import { shapeOutline } from './shapes';
import type { ShapeDescriptor, Stroke } from './types';

function shapeStroke(shape: ShapeDescriptor, width = 4): Stroke {
  return makeStroke({
    width,
    shape,
    points: shapeOutline(shape).map(({ x, y }) => point(x, y)),
  });
}

const square = (minX: number, minY: number, size: number) => [
  { x: minX, y: minY },
  { x: minX + size, y: minY },
  { x: minX + size, y: minY + size },
  { x: minX, y: minY + size },
];

describe('stroke geometry', () => {
  it('includes half the stroke width in the bounds', () => {
    const stroke = makeStroke({ width: 10, points: linePoints(3, 5) }); // x 0..10, y 0
    expect(strokeBounds(stroke)).toEqual({ minX: -5, minY: -5, maxX: 15, maxY: 5 });
    expect(strokesBounds([])).toBeNull();
  });

  it('fits only visible content, ignoring eraser strokes', () => {
    const ink = makeStroke({ width: 2, points: [point(0, 0), point(10, 0)] });
    const eraser = makeStroke({ brush: 'eraser', width: 2, points: [point(500, 500)] });
    expect(contentBounds([ink, eraser])).toEqual({ minX: -1, minY: -1, maxX: 11, maxY: 1 });
    expect(contentBounds([eraser])).toBeNull();
  });

  it('hits within half the width plus the tolerance', () => {
    const stroke = makeStroke({ width: 10, points: linePoints(3, 5) });
    expect(hitTestStroke(stroke, { x: 5, y: 7 }, 2)).toBe(true);
    expect(hitTestStroke(stroke, { x: 5, y: 7.5 }, 2)).toBe(false);
    expect(hitTestStroke(stroke, { x: 13, y: 0 }, 0)).toBe(true); // within the round cap
  });

  it('hits a single-point stroke as a dot', () => {
    const dot = makeStroke({ width: 6, points: [point(50, 50)] });
    expect(hitTestStroke(dot, { x: 52, y: 52 }, 0)).toBe(true);
    expect(hitTestStroke(dot, { x: 54, y: 54 }, 0)).toBe(false);
  });

  it('treats polygons (recognised triangles and polygons) as closed outlines', () => {
    const triangle = shapeStroke({
      kind: 'polygon',
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 50, y: 80 },
      ],
    });
    expect(hitTestStroke(triangle, { x: 25, y: 40 }, 1)).toBe(true); // closing edge
    expect(hitTestStroke(triangle, { x: 50, y: 30 }, 1)).toBe(false); // inside
    const moved = translateStroke(triangle, 10, 5);
    expect(moved.shape).toEqual({
      kind: 'polygon',
      points: [
        { x: 10, y: 5 },
        { x: 110, y: 5 },
        { x: 60, y: 85 },
      ],
    });
    expect(strokeBounds(moved)).toEqual({ minX: 8, minY: 3, maxX: 112, maxY: 87 });
  });

  it('hits closed shapes on the outline, including the closing edge, but not inside', () => {
    const rectangle = shapeStroke({
      kind: 'rectangle',
      center: { x: 50, y: 50 },
      halfWidth: 40,
      halfHeight: 20,
      rotation: 0,
    });
    expect(hitTestStroke(rectangle, { x: 10, y: 50 }, 1)).toBe(true); // left edge closes the loop
    expect(hitTestStroke(rectangle, { x: 50, y: 50 }, 1)).toBe(false);
  });

  it('finds the topmost selectable stroke, skipping eraser strokes', () => {
    const bottom = makeStroke({ points: linePoints(5) });
    const top = makeStroke({ points: linePoints(5) });
    const eraser = makeStroke({ brush: 'eraser', points: linePoints(5) });
    expect(findTopmostStrokeAt([bottom, top, eraser], { x: 5, y: 1 }, 2)).toBe(top);
    expect(findTopmostStrokeAt([bottom, top], { x: 5, y: 50 }, 2)).toBeNull();
  });

  it('intersects a marquee when a vertex is inside or a segment crosses an edge', () => {
    const stroke = makeStroke({ points: [point(0, 0), point(100, 0)] });
    expect(strokeIntersectsPolygon(stroke, square(-5, -5, 10))).toBe(true); // vertex inside
    expect(strokeIntersectsPolygon(stroke, square(40, -5, 10))).toBe(true); // crossing only
    expect(strokeIntersectsPolygon(stroke, square(40, 5, 10))).toBe(false);
  });

  it('selects a shape whose outline crosses the marquee but not one that merely contains it', () => {
    const ellipse = shapeStroke({
      kind: 'ellipse',
      center: { x: 0, y: 0 },
      halfWidth: 100,
      halfHeight: 100,
      rotation: 0,
    });
    expect(strokeIntersectsPolygon(ellipse, square(90, -5, 20))).toBe(true);
    expect(strokeIntersectsPolygon(ellipse, square(-5, -5, 10))).toBe(false);
  });

  it('translates points and the shape descriptor together', () => {
    const line = shapeStroke({ kind: 'line', start: { x: 0, y: 0 }, end: { x: 10, y: 0 } });
    const moved = translateStroke(line, 3, 4);
    expect(moved.points.map(({ x, y }) => [x, y])).toEqual([
      [3, 4],
      [13, 4],
    ]);
    expect(moved.shape).toEqual({ kind: 'line', start: { x: 3, y: 4 }, end: { x: 13, y: 4 } });
    expect(moved.id).toBe(line.id);
  });
});
