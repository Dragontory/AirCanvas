import { describe, expect, it } from 'vitest';
import type { Vec2 } from '../math/vec2';
import {
  distanceToEllipse,
  ellipseFromMoments,
  fitCircle,
  fitLine,
  intersectLines,
  pathLength,
  polygonArea,
  resample,
  simplifyClosed,
  totalTurning,
} from './fitting';
import { densify, ellipsePoints } from './syntheticStrokes';

const square: Vec2[] = densify([
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
  { x: 0, y: 0 },
]).slice(0, -1);

describe('resample', () => {
  it('spaces points evenly along the path, keeping both ends', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1.5, y: 0 },
      { x: 10, y: 0 },
    ];
    const result = resample(points, 11);
    expect(result).toHaveLength(11);
    result.forEach((point, index) => {
      expect(point.x).toBeCloseTo(index, 9);
      expect(point.y).toBe(0);
    });
  });

  it('handles a stroke with no length', () => {
    expect(resample([{ x: 3, y: 4 }], 2)).toEqual([
      { x: 3, y: 4 },
      { x: 3, y: 4 },
    ]);
    expect(
      resample(
        [
          { x: 3, y: 4 },
          { x: 3, y: 4 },
        ],
        3,
      ),
    ).toEqual([
      { x: 3, y: 4 },
      { x: 3, y: 4 },
      { x: 3, y: 4 },
    ]);
  });
});

describe('fitLine (total least squares)', () => {
  it('fits a vertical line, which ordinary y = ax + b regression cannot', () => {
    const fit = fitLine([
      { x: 5, y: 0 },
      { x: 5, y: 10 },
      { x: 5, y: 20 },
    ]);
    expect(Math.abs(fit.direction.x)).toBeCloseTo(0, 9);
    expect(fit.rms).toBeCloseTo(0, 9);
    expect(fit.center).toEqual({ x: 5, y: 10 });
  });

  it('reports the RMS perpendicular distance', () => {
    const fit = fitLine([
      { x: 0, y: 1 },
      { x: 10, y: -1 },
      { x: 20, y: -1 },
      { x: 30, y: 1 },
    ]);
    expect(fit.rms).toBeCloseTo(1, 9);
    expect(Math.abs(fit.direction.y)).toBeCloseTo(0, 9);
  });
});

describe('fitCircle (Kåsa)', () => {
  it('recovers an exact circle', () => {
    const points = ellipsePoints({ x: 30, y: -20 }, 50, 50, 0, 1).slice(0, -1);
    const fit = fitCircle(points)!;
    expect(fit.center.x).toBeCloseTo(30, 6);
    expect(fit.center.y).toBeCloseTo(-20, 6);
    expect(fit.radius).toBeCloseTo(50, 6);
  });

  it('rejects collinear points', () => {
    expect(
      fitCircle([
        { x: 0, y: 0 },
        { x: 1, y: 1 },
        { x: 2, y: 2 },
      ]),
    ).toBeNull();
  });
});

describe('ellipseFromMoments', () => {
  it('recovers the axes, centre and rotation of an ellipse', () => {
    const contour = ellipsePoints({ x: 10, y: 20 }, 80, 30, 0.6, 1).slice(0, -1);
    const fit = ellipseFromMoments(contour)!;
    expect(fit.center.x).toBeCloseTo(10, 4);
    expect(fit.center.y).toBeCloseTo(20, 4);
    expect(fit.a).toBeCloseTo(80, 0);
    expect(fit.b).toBeCloseTo(30, 0);
    expect(fit.rotation).toBeCloseTo(0.6, 3);
  });

  it('does not depend on the direction the contour was drawn in', () => {
    const contour = ellipsePoints({ x: 0, y: 0 }, 60, 20, -0.4, 1).slice(0, -1);
    const forward = ellipseFromMoments(contour)!;
    const backward = ellipseFromMoments([...contour].reverse())!;
    expect(backward.a).toBeCloseTo(forward.a, 9);
    expect(backward.b).toBeCloseTo(forward.b, 9);
    expect(backward.rotation).toBeCloseTo(forward.rotation, 9);
  });

  it('measures the distance to the ellipse exactly on circles', () => {
    const circle = { center: { x: 0, y: 0 }, a: 10, b: 10, rotation: 0 };
    expect(distanceToEllipse({ x: 13, y: 0 }, circle)).toBeCloseTo(3, 9);
    expect(distanceToEllipse({ x: 0, y: -6 }, circle)).toBeCloseTo(4, 9);
  });
});

describe('polygon helpers', () => {
  it('computes signed areas and path lengths', () => {
    expect(Math.abs(polygonArea(square))).toBeCloseTo(10_000, 6);
    expect(pathLength(square, true)).toBeCloseTo(400, 6);
  });

  it('finds the four corners of a square contour', () => {
    const corners = simplifyClosed(square, 2).map((index) => square[index]!);
    expect(corners).toHaveLength(4);
    for (const expected of [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ]) {
      expect(corners).toContainEqual(expected);
    }
  });

  it('intersects lines, and refuses parallel ones', () => {
    expect(intersectLines({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 5, y: -5 }, { x: 0, y: 1 })).toEqual(
      { x: 5, y: 0 },
    );
    expect(
      intersectLines({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 2, y: 0 }),
    ).toBeNull();
  });

  it('measures total turning: 2π for a loop, 0 for a figure eight, 4π for two loops', () => {
    const circle = ellipsePoints({ x: 0, y: 0 }, 50, 50, 0, 1).slice(0, -1);
    expect(Math.abs(totalTurning(circle))).toBeCloseTo(2 * Math.PI, 6);
    const eight = Array.from({ length: 200 }, (_, index) => {
      const t = (index / 200) * 2 * Math.PI;
      return { x: 100 * Math.sin(t), y: 50 * Math.sin(2 * t) };
    });
    expect(Math.abs(totalTurning(eight))).toBeLessThan(0.1);
    const twice = ellipsePoints({ x: 0, y: 0 }, 50, 50, 0, 2).slice(0, -1);
    expect(Math.abs(totalTurning(twice))).toBeCloseTo(4 * Math.PI, 1);
  });
});
