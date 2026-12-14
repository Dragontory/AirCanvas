import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../math/random';
import { distanceToSegment, type Vec2 } from '../math/vec2';
import {
  catmullRomPoint,
  DEFAULT_CORNER_ANGLE,
  findCorners,
  isCorner,
  simplifyIndices,
  turningAngle,
} from './curves';

const p = (x: number, y: number): Vec2 => ({ x, y });

describe('catmullRomPoint', () => {
  it('passes through the inner control points', () => {
    const [a, b, c, d] = [p(0, 0), p(1, 2), p(3, 3), p(4, 0)];
    expect(catmullRomPoint(a, b, c, d, 0)).toEqual(expect.objectContaining({ x: 1, y: 2 }));
    const end = catmullRomPoint(a, b, c, d, 1);
    expect(end.x).toBeCloseTo(3, 12);
    expect(end.y).toBeCloseTo(3, 12);
  });

  it('stays on a straight line through evenly spaced collinear points', () => {
    for (let step = 0; step <= 10; step += 1) {
      const point = catmullRomPoint(p(0, 0), p(1, 1), p(2, 2), p(3, 3), step / 10);
      expect(point.x).toBeCloseTo(point.y, 12);
    }
  });

  it('centripetal parameterisation avoids the loop the uniform one forms', () => {
    // Two close samples whose neighbours are far away (a typical sharp, fast turn).
    const controls = [p(0, 0), p(1, 1), p(1.1, 1), p(2.1, 0)] as const;
    const trace = (alpha: number) =>
      Array.from({ length: 201 }, (_, index) => catmullRomPoint(...controls, index / 200, alpha));
    const monotonic = (points: Vec2[]) =>
      points.every((point, index) => index === 0 || point.x >= points[index - 1]!.x - 1e-12);
    const bulge = (points: Vec2[]) => Math.max(...points.map((point) => point.y)) - 1;
    expect(monotonic(trace(0))).toBe(false);
    expect(bulge(trace(0))).toBeGreaterThan(0.1);
    expect(monotonic(trace(0.5))).toBe(true);
    expect(bulge(trace(0.5))).toBeLessThan(0.02);
  });

  it('handles coincident control points without producing NaN', () => {
    const point = catmullRomPoint(p(1, 1), p(1, 1), p(2, 1), p(2, 1), 0.5);
    expect(point.x).toBeCloseTo(1.5, 6);
    expect(point.y).toBeCloseTo(1, 12);
  });
});

describe('corners', () => {
  it('measures the turning angle', () => {
    expect(turningAngle(p(0, 0), p(1, 0), p(2, 0))).toBeCloseTo(0, 12);
    expect(turningAngle(p(0, 0), p(1, 0), p(1, 1))).toBeCloseTo(Math.PI / 2, 12);
    expect(turningAngle(p(0, 0), p(1, 0), p(0, 0))).toBeCloseTo(Math.PI, 12);
  });

  it('ignores sharp turns between very short segments (jitter at rest)', () => {
    const options = { cornerAngle: DEFAULT_CORNER_ANGLE, minCornerSegment: 0.5 };
    expect(isCorner(p(0, 0), p(1, 0), p(1, 1), options)).toBe(true);
    expect(isCorner(p(0, 0), p(0.1, 0), p(0.1, 0.1), options)).toBe(false);
    expect(isCorner(p(0, 0), p(1, 0), p(2, 0.3), options)).toBe(false);
  });

  it('finds the corners of a zigzag', () => {
    const zigzag = [p(0, 0), p(1, 1), p(2, 0), p(3, 1), p(4, 0)];
    expect(findCorners(zigzag, { cornerAngle: DEFAULT_CORNER_ANGLE, minCornerSegment: 0 })).toEqual(
      [1, 2, 3],
    );
  });
});

describe('simplifyIndices (Ramer–Douglas–Peucker)', () => {
  it('keeps short inputs and both endpoints', () => {
    expect(simplifyIndices([p(0, 0)], 1)).toEqual([0]);
    expect(simplifyIndices([p(0, 0), p(5, 5)], 1)).toEqual([0, 1]);
    expect(simplifyIndices([p(0, 0), p(1, 0), p(2, 0), p(3, 0)], 0.1)).toEqual([0, 3]);
  });

  it('keeps the peaks of a zigzag and removes points on straight runs', () => {
    const points = [p(0, 0), p(0.5, 0.5), p(1, 1), p(1.5, 0.5), p(2, 0)];
    expect(simplifyIndices(points, 0.01)).toEqual([0, 2, 4]);
  });

  it('always keeps forced indices, such as corners', () => {
    const points = [p(0, 0), p(1, 0.001), p(2, 0), p(3, 0)];
    expect(simplifyIndices(points, 1)).toEqual([0, 3]);
    expect(simplifyIndices(points, 1, [1])).toEqual([0, 1, 3]);
  });

  it('never leaves a removed point further than the tolerance from the result', () => {
    const random = mulberry32(11);
    for (let trial = 0; trial < 20; trial += 1) {
      let x = 0;
      const points = Array.from({ length: 200 }, () => {
        x += random();
        return p(x, Math.sin(x / 5) * 10 + random());
      });
      const tolerance = 0.2 + random();
      const kept = simplifyIndices(points, tolerance);
      for (let index = 0; index < points.length; index += 1) {
        const after = kept.findIndex((value) => value >= index);
        const end = kept[after]!;
        const start = kept[Math.max(after - 1, 0)]!;
        const distance = distanceToSegment(points[index]!, points[start]!, points[end]!);
        expect(distance).toBeLessThanOrEqual(tolerance + 1e-12);
      }
    }
  });

  it('simplifies long, natural strokes quickly (iterative, so no stack limits)', () => {
    const random = mulberry32(5);
    const points = Array.from({ length: 50_000 }, (_, index) =>
      p(index * 0.1, Math.sin(index / 400) * 50 + random() * 0.2),
    );
    const started = performance.now();
    const kept = simplifyIndices(points, 0.5);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(kept[0]).toBe(0);
    expect(kept.at(-1)).toBe(points.length - 1);
    expect(kept.length).toBeLessThan(points.length / 20);
  });
});
