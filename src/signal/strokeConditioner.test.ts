import { describe, expect, it } from 'vitest';
import { distanceToSegment } from '../math/vec2';
import {
  conditionStroke,
  simplifyStroke,
  StrokeConditioner,
  type TimedPoint,
} from './strokeConditioner';

const sample = (x: number, y: number, t: number, pressure = 0.5): TimedPoint => ({
  x,
  y,
  t,
  pressure,
});

/** 30 Hz samples around a circle of radius 100 px. */
const circle = Array.from({ length: 25 }, (_, index) => {
  const angle = (index / 24) * Math.PI * 1.5;
  return sample(200 + 100 * Math.cos(angle), 200 + 100 * Math.sin(angle), index * 33.3);
});

describe('StrokeConditioner', () => {
  it('passes through every sample, in order', () => {
    const output = conditionStroke(circle);
    let cursor = 0;
    for (const input of circle) {
      cursor = output.indexOf(input, cursor);
      expect(cursor).toBeGreaterThanOrEqual(0);
    }
  });

  it('densifies to the requested spacing and lies close to the true circle', () => {
    const output = conditionStroke(circle, { maxSpacing: 2 });
    for (let index = 1; index < output.length; index += 1) {
      const a = output[index - 1]!;
      const b = output[index]!;
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(2.5);
    }
    const radialError = Math.max(
      ...output.map((point) => Math.abs(Math.hypot(point.x - 200, point.y - 200) - 100)),
    );
    expect(radialError).toBeLessThan(0.5);
  });

  it('produces the same result incrementally as in one batch', () => {
    const conditioner = new StrokeConditioner();
    const stable: TimedPoint[] = [];
    for (const input of circle) {
      stable.push(...conditioner.push(input).stable);
    }
    const final = conditioner.finish();
    expect(final.slice(0, stable.length)).toEqual(stable);
    expect(final).toEqual(conditionStroke(circle));
  });

  it('provides a provisional tail that always reaches the newest sample', () => {
    const conditioner = new StrokeConditioner();
    conditioner.push(circle[0]!);
    for (const input of circle.slice(1, 6)) {
      const { tail } = conditioner.push(input);
      expect(tail.at(-1)).toEqual(input);
    }
  });

  it('interpolates time and pressure monotonically', () => {
    const output = conditionStroke([
      sample(0, 0, 0, 0.2),
      sample(30, 0, 33, 0.4),
      sample(60, 10, 66, 0.8),
    ]);
    for (let index = 1; index < output.length; index += 1) {
      expect(output[index]!.t).toBeGreaterThan(output[index - 1]!.t);
      expect(output[index]!.pressure).toBeGreaterThanOrEqual(output[index - 1]!.pressure);
    }
  });

  it('keeps corners sharp: the curve is straight on both sides of a corner sample', () => {
    const zigzag = [
      sample(0, 0, 0),
      sample(20, 0, 33),
      sample(40, 0, 66),
      sample(40, 20, 99),
      sample(40, 40, 132),
    ];
    const near = (points: readonly TimedPoint[]) =>
      points.filter((point) => point.t > 33 && point.t < 99);
    const offPath = (points: readonly TimedPoint[]) =>
      Math.max(
        ...near(points).map((point) =>
          Math.min(
            distanceToSegment(point, zigzag[1]!, zigzag[2]!),
            distanceToSegment(point, zigzag[2]!, zigzag[3]!),
          ),
        ),
      );
    expect(offPath(conditionStroke(zigzag))).toBeLessThan(1e-9);
    expect(offPath(conditionStroke(zigzag, { cornerAngle: Math.PI + 1 }))).toBeGreaterThan(1);
  });

  it('ignores repeated positions and handles one or two samples', () => {
    expect(conditionStroke([sample(1, 1, 0)])).toEqual([sample(1, 1, 0)]);
    const two = conditionStroke([sample(0, 0, 0), sample(0, 0, 10), sample(10, 0, 20)]);
    expect(two[0]).toEqual(sample(0, 0, 0));
    expect(two.at(-1)).toEqual(sample(10, 0, 20));
    expect(two.every((point) => point.y === 0)).toBe(true);
  });
});

describe('simplifyStroke', () => {
  it('drops redundant samples but keeps endpoints and corners, with exact timestamps', () => {
    const line = Array.from({ length: 11 }, (_, index) => sample(index * 10, 0, index * 33));
    const corner = [...line, ...line.slice(1).map((point) => sample(100, point.x, 330 + point.t))];
    const simplified = simplifyStroke(corner, 100, {
      cornerAngle: Math.PI / 4,
      minCornerSegment: 1,
    });
    expect(simplified).toEqual([corner[0], corner[10], corner.at(-1)]);
  });
});
