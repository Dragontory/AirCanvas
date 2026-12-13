import { describe, expect, it } from 'vitest';
import { boundsIntersect, boundsOfPoints, expandBounds, unionBounds } from './bounds';
import { pointInPolygon } from './polygon';
import { mulberry32 } from './random';
import { distanceToSegment, segmentsIntersect } from './vec2';

describe('segment geometry', () => {
  it('measures distance to the closest point of a segment', () => {
    const a = { x: 0, y: 0 };
    const b = { x: 10, y: 0 };
    expect(distanceToSegment({ x: 5, y: 3 }, a, b)).toBe(3);
    expect(distanceToSegment({ x: -3, y: 4 }, a, b)).toBe(5); // beyond the start: endpoint
    expect(distanceToSegment({ x: 2, y: 2 }, a, a)).toBeCloseTo(Math.SQRT2 * 2);
  });

  it('detects crossing, touching and separate segments', () => {
    const o = { x: 0, y: 0 };
    expect(segmentsIntersect(o, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 })).toBe(true);
    expect(segmentsIntersect(o, { x: 10, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 5 })).toBe(true);
    expect(segmentsIntersect(o, { x: 10, y: 0 }, { x: 5, y: 0 }, { x: 15, y: 0 })).toBe(true);
    expect(segmentsIntersect(o, { x: 10, y: 0 }, { x: 0, y: 1 }, { x: 10, y: 1 })).toBe(false);
    expect(segmentsIntersect(o, { x: 10, y: 0 }, { x: 11, y: 0 }, { x: 20, y: 0 })).toBe(false);
  });
});

describe('pointInPolygon', () => {
  const concave = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
    { x: 5, y: 4 },
    { x: 0, y: 10 },
  ];

  it('handles concave polygons', () => {
    expect(pointInPolygon({ x: 2, y: 2 }, concave)).toBe(true);
    expect(pointInPolygon({ x: 5, y: 8 }, concave)).toBe(false); // inside the notch
    expect(pointInPolygon({ x: 20, y: 5 }, concave)).toBe(false);
  });

  it('agrees with an axis-aligned box test for random points', () => {
    const square = [
      { x: -1, y: -1 },
      { x: 1, y: -1 },
      { x: 1, y: 1 },
      { x: -1, y: 1 },
    ];
    const random = mulberry32(9);
    for (let trial = 0; trial < 500; trial += 1) {
      const p = { x: (random() - 0.5) * 4, y: (random() - 0.5) * 4 };
      expect(pointInPolygon(p, square)).toBe(Math.abs(p.x) < 1 && Math.abs(p.y) < 1);
    }
  });
});

describe('bounds', () => {
  it('computes, expands, unions and intersects boxes', () => {
    const a = boundsOfPoints([
      { x: 1, y: 5 },
      { x: 3, y: 2 },
    ])!;
    expect(a).toEqual({ minX: 1, minY: 2, maxX: 3, maxY: 5 });
    expect(expandBounds(a, 1)).toEqual({ minX: 0, minY: 1, maxX: 4, maxY: 6 });
    const b = { minX: 4, minY: 0, maxX: 6, maxY: 1 };
    expect(unionBounds(a, b)).toEqual({ minX: 1, minY: 0, maxX: 6, maxY: 5 });
    expect(boundsIntersect(a, b)).toBe(false);
    expect(boundsIntersect(expandBounds(a, 1), b)).toBe(true);
    expect(boundsOfPoints([])).toBeNull();
  });
});

describe('mulberry32', () => {
  it('is deterministic for a seed and uniform in [0, 1)', () => {
    const first = mulberry32(42);
    const second = mulberry32(42);
    let sum = 0;
    for (let index = 0; index < 10_000; index += 1) {
      const value = first();
      expect(value).toBe(second());
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      sum += value;
    }
    expect(sum / 10_000).toBeCloseTo(0.5, 1);
  });
});
