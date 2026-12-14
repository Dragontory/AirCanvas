import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../math/random';
import { gaussian } from './benchmark/scenarios';
import {
  EmaFilter,
  KalmanFilter,
  OneEuroFilter,
  oneEuroAlpha,
  PassThroughFilter,
  type SignalFilter,
} from './filters';

/** RMS of filtered output for a noisy, stationary 2D signal at 30 fps (after 0.5 s). */
function stationaryRms(filter: SignalFilter, noise = 0.002, seed = 7): number {
  const normal = gaussian(mulberry32(seed));
  let sum = 0;
  let count = 0;
  for (let frame = 0; frame < 300; frame += 1) {
    const [x, y] = filter.filter([normal() * noise, normal() * noise], frame * (1000 / 30));
    if (frame >= 15) {
      sum += x! * x! + y! * y!;
      count += 1;
    }
  }
  return Math.sqrt(sum / count);
}

/** Steady-state distance behind a ramp at `speed` units/s, sampled every `dt` ms. */
function rampLag(filter: SignalFilter, speed: number, dt = 1000 / 30, frames = 120): number {
  let output = 0;
  let t = 0;
  for (let frame = 0; frame < frames; frame += 1) {
    t = frame * dt;
    output = filter.filter([(speed * t) / 1000], t)[0]!;
  }
  return (speed * t) / 1000 - output;
}

describe('PassThroughFilter', () => {
  it('returns a copy of its input', () => {
    const input = [1, 2];
    const output = new PassThroughFilter().filter(input);
    expect(output).toEqual(input);
    expect(output).not.toBe(input);
  });
});

describe('EmaFilter', () => {
  it('passes the first sample through and covers 63% of a step after one time constant', () => {
    const filter = new EmaFilter({ timeConstantMs: 50 });
    expect(filter.filter([0], 0)).toEqual([0]);
    expect(filter.filter([1], 50)[0]).toBeCloseTo(1 - Math.exp(-1), 12);
  });

  it('gives the same step response at any frame rate', () => {
    const response = (dt: number) => {
      const filter = new EmaFilter({ timeConstantMs: 40 });
      filter.filter([0], 0);
      let output = 0;
      for (let t = dt; t <= 120; t += dt) {
        output = filter.filter([1], t)[0]!;
      }
      return output;
    };
    expect(response(10)).toBeCloseTo(response(40), 12);
    expect(response(10)).toBeCloseTo(1 - Math.exp(-3), 12);
  });

  it('lags a ramp by Δt / (e^(Δt/τ) − 1), close to τ − Δt/2', () => {
    const dt = 1000 / 30;
    const tau = 60;
    const lagMs = (rampLag(new EmaFilter({ timeConstantMs: tau }), 1, dt) / 1) * 1000;
    expect(lagMs).toBeCloseTo(dt / (Math.exp(dt / tau) - 1), 6);
    expect(lagMs).toBeCloseTo(tau - dt / 2, -0.5);
  });

  it('holds its estimate for a repeated timestamp and restarts after reset', () => {
    const filter = new EmaFilter({ timeConstantMs: 50 });
    filter.filter([0], 0);
    const estimate = filter.filter([1], 20);
    expect(filter.filter([5], 20)).toEqual(estimate);
    filter.reset();
    expect(filter.filter([3], 30)).toEqual([3]);
  });
});

describe('OneEuroFilter', () => {
  const options = { minCutoffHz: 1, beta: 10, derivativeCutoffHz: 1.5 };

  it('uses the first-order low-pass smoothing factor r / (r + 1), r = 2π·fc·Δt', () => {
    expect(oneEuroAlpha(1, 1 / 30)).toBeCloseTo((2 * Math.PI) / 30 / ((2 * Math.PI) / 30 + 1), 12);
    expect(oneEuroAlpha(0, 0.1)).toBe(0);
  });

  it('removes most jitter when still', () => {
    const raw = stationaryRms(new PassThroughFilter());
    const filtered = stationaryRms(new OneEuroFilter(options));
    expect(filtered / raw).toBeLessThan(0.4);
  });

  it('raises its cutoff with speed, so lag shrinks as motion speeds up', () => {
    const slow = rampLag(new OneEuroFilter(options), 0.25) / 0.25;
    const fast = rampLag(new OneEuroFilter(options), 3) / 3;
    expect(fast).toBeLessThan(slow / 4);
    const filter = new OneEuroFilter(options);
    rampLag(filter, 3);
    expect(filter.speed).toBeCloseTo(3, 1);
    expect(filter.cutoffHz).toBeCloseTo(options.minCutoffHz + options.beta * filter.speed, 9);
  });

  it('treats every direction alike (one cutoff from the speed vector)', () => {
    const lagAlong = (angle: number) => {
      const filter = new OneEuroFilter(options);
      let output: number[] = [];
      let t = 0;
      for (let frame = 0; frame < 90; frame += 1) {
        t = frame * (1000 / 30);
        const d = t / 1000;
        output = filter.filter([d * Math.cos(angle), d * Math.sin(angle)], t);
      }
      const d = t / 1000;
      return Math.hypot(d * Math.cos(angle) - output[0]!, d * Math.sin(angle) - output[1]!);
    };
    expect(lagAlong(Math.PI / 4)).toBeCloseTo(lagAlong(0), 12);
  });

  it('seeds its speed from the first interval', () => {
    const filter = new OneEuroFilter(options);
    filter.filter([0, 0], 0);
    filter.filter([0.1, 0], 100);
    expect(filter.speed).toBeCloseTo(1, 12);
  });

  it('ignores repeated or out-of-order timestamps, and restarts after reset', () => {
    const filter = new OneEuroFilter(options);
    filter.filter([0], 0);
    const estimate = filter.filter([1], 33);
    expect(filter.filter([9], 33)).toEqual(estimate);
    expect(filter.filter([9], 10)).toEqual(estimate);
    filter.reset();
    expect(filter.filter([4], 50)).toEqual([4]);
    expect(filter.cutoffHz).toBe(options.minCutoffHz);
  });
});

describe('KalmanFilter', () => {
  const options = { accelerationNoise: 0.01, measurementNoise: 0.002 };

  it('follows constant-velocity motion without lag once converged', () => {
    const filter = new KalmanFilter(options);
    expect(Math.abs(rampLag(filter, 1, 1000 / 30, 300))).toBeLessThan(1e-4);
    expect(filter.velocity![0]).toBeCloseTo(1, 3);
  });

  it('reduces stationary noise', () => {
    const raw = stationaryRms(new PassThroughFilter());
    expect(stationaryRms(new KalmanFilter(options)) / raw).toBeLessThan(0.8);
  });

  it('stays finite and consistent with irregular intervals', () => {
    const filter = new KalmanFilter(options);
    const random = mulberry32(3);
    let t = 0;
    for (let frame = 0; frame < 500; frame += 1) {
      t += 5 + random() * 120;
      const [x] = filter.filter([Math.sin(t / 300)], t);
      expect(Number.isFinite(x)).toBe(true);
      expect(Math.abs(x! - Math.sin(t / 300))).toBeLessThan(0.5);
    }
  });

  it('passes the first sample through and restarts after reset', () => {
    const filter = new KalmanFilter(options);
    expect(filter.filter([0.3, 0.4], 0)).toEqual([0.3, 0.4]);
    expect(filter.velocity).toEqual([0, 0]);
    filter.reset();
    expect(filter.velocity).toBeNull();
  });
});
