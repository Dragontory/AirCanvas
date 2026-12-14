import { distanceToSegment, type Vec2 } from '../../math/vec2';
import type { SignalFilter } from '../filters';
import type { Sample } from './scenarios';

export interface FilteredSample extends Sample {
  readonly estimate: Vec2;
}

/**
 * Runs `filter` over the samples the way `HandCursorTracker` does: a gap longer than
 * `resetGapMs` restarts the filter.
 */
export function runFilter(
  samples: readonly Sample[],
  filter: SignalFilter,
  resetGapMs: number,
): FilteredSample[] {
  filter.reset();
  let lastTime: number | null = null;
  return samples.map((sample) => {
    if (lastTime !== null && sample.t - lastTime > resetGapMs) {
      filter.reset();
    }
    lastTime = sample.t;
    const [x, y] = filter.filter([sample.measured.x, sample.measured.y], sample.t);
    return { ...sample, estimate: { x: x!, y: y! } };
  });
}

function rms(values: readonly number[]): number {
  if (values.length === 0) {
    return Number.NaN;
  }
  return Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);
}

const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

/** RMS distance between estimate and truth for samples with `from ≤ t < to`. */
export function rmsError(
  samples: readonly FilteredSample[],
  from = -Infinity,
  to = Infinity,
  pick: (sample: FilteredSample) => Vec2 = (sample) => sample.estimate,
): number {
  return rms(
    samples
      .filter((sample) => sample.t >= from && sample.t < to)
      .map((sample) => distance(pick(sample), sample.truth)),
  );
}

export interface LagEstimate {
  /** Time shift τ (ms) that best aligns the estimate with the truth delayed by τ. */
  readonly lagMs: number;
  /** RMS error remaining after removing that delay: noise and shape error, without lag. */
  readonly residual: number;
}

/**
 * Lag = argmin over τ of RMS‖estimate(t) − truth(t − τ)‖ (to 0.01 ms). For a filter
 * that only delays the signal this recovers the delay exactly; for others it is the delay that
 * explains most of the error.
 */
export function estimateLag(
  samples: readonly FilteredSample[],
  truth: (t: number) => Vec2,
  from: number,
  range: readonly [number, number] = [-100, 400],
): LagEstimate {
  const used = samples.filter((sample) => sample.t >= from);
  const error = (tau: number) =>
    rms(used.map((sample) => distance(sample.estimate, truth(sample.t - tau))));
  // Coarse grid, then golden-section search around the best grid point (the error is unimodal
  // near its minimum; for straight lines it is exactly quadratic in τ).
  let bestTau = range[0];
  let bestError = Infinity;
  for (let tau = range[0]; tau <= range[1]; tau += 10) {
    const value = error(tau);
    if (value < bestError) {
      bestTau = tau;
      bestError = value;
    }
  }
  const ratio = (Math.sqrt(5) - 1) / 2;
  let low = bestTau - 10;
  let high = bestTau + 10;
  let a = high - ratio * (high - low);
  let b = low + ratio * (high - low);
  let errorA = error(a);
  let errorB = error(b);
  while (high - low > 0.01) {
    if (errorA < errorB) {
      high = b;
      b = a;
      errorB = errorA;
      a = high - ratio * (high - low);
      errorA = error(a);
    } else {
      low = a;
      a = b;
      errorA = errorB;
      b = low + ratio * (high - low);
      errorB = error(b);
    }
  }
  const lagMs = (low + high) / 2;
  return { lagMs, residual: error(lagMs) };
}

/** Dense polyline of the true path, for shape metrics that ignore timing. */
export function truthPolyline(truth: (t: number) => Vec2, durationMs: number, stepMs = 1): Vec2[] {
  const points: Vec2[] = [];
  for (let t = 0; t <= durationMs; t += stepMs) {
    points.push(truth(t));
  }
  return points;
}

/** Distance from `point` to the nearest point of `polyline`. */
export function distanceToPolyline(point: Vec2, polyline: readonly Vec2[]): number {
  if (polyline.length === 1) {
    return distance(point, polyline[0]!);
  }
  let best = Infinity;
  for (let index = 1; index < polyline.length; index += 1) {
    best = Math.min(best, distanceToSegment(point, polyline[index - 1]!, polyline[index]!));
  }
  return best;
}

export interface PathDeviation {
  readonly mean: number;
  readonly max: number;
}

/** Distance from a point to a path: the function form lets circles use the exact formula. */
export type PathDistance = (point: Vec2) => number;

export function polylineDistance(polyline: readonly Vec2[]): PathDistance {
  return (point) => distanceToPolyline(point, polyline);
}

export function circleDistance(center: Vec2, radius: number): PathDistance {
  return (point) => Math.abs(Math.hypot(point.x - center.x, point.y - center.y) - radius);
}

/** How far points stray from the true path, regardless of when they get there. */
export function pathDeviation(points: readonly Vec2[], path: PathDistance): PathDeviation {
  if (points.length === 0) {
    return { mean: Number.NaN, max: Number.NaN };
  }
  let sum = 0;
  let max = 0;
  for (const point of points) {
    const deviation = path(point);
    sum += deviation;
    max = Math.max(max, deviation);
  }
  return { mean: sum / points.length, max };
}

/**
 * Time after `fromMs` until the estimate is within `threshold` of `target` and stays there;
 * null if it never settles.
 */
export function settleTime(
  samples: readonly FilteredSample[],
  target: Vec2,
  fromMs: number,
  threshold: number,
): number | null {
  const after = samples.filter((sample) => sample.t >= fromMs);
  let settledAt: number | null = null;
  for (const sample of after) {
    if (distance(sample.estimate, target) < threshold) {
      settledAt ??= sample.t;
    } else {
      settledAt = null;
    }
  }
  return settledAt === null ? null : settledAt - fromMs;
}

/** Furthest the estimate goes past `to` along the direction from → to (0 if never). */
export function overshoot(
  samples: readonly FilteredSample[],
  from: Vec2,
  to: Vec2,
  fromMs: number,
): number {
  const length = distance(from, to);
  const direction = { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
  let worst = 0;
  for (const sample of samples) {
    if (sample.t >= fromMs) {
      const beyond =
        (sample.estimate.x - to.x) * direction.x + (sample.estimate.y - to.y) * direction.y;
      worst = Math.max(worst, beyond);
    }
  }
  return worst;
}
