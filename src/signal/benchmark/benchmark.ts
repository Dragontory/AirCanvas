import { DEFAULT_HAND_CURSOR_OPTIONS } from '../../hands/handCursor';
import type { Vec2 } from '../../math/vec2';
import { traceSmoothPath } from '../../render/strokePath';
import { simplifyIndices } from '../curves';
import type { SignalFilter } from '../filters';
import { createSmoothingFilter, type SmoothingKind, type SmoothingSettings } from '../smoothing';
import { conditionStroke, type TimedPoint } from '../strokeConditioner';
import {
  circleDistance,
  estimateLag,
  overshoot,
  pathDeviation,
  polylineDistance,
  rmsError,
  runFilter,
  settleTime,
  type FilteredSample,
  type PathDistance,
} from './metrics';
import {
  CIRCLE,
  DEFAULT_SAMPLING,
  DROPOUT_GAP,
  FLICK,
  sampleScenario,
  scenario,
  ZIGZAG_VERTICES,
  type SamplingOptions,
} from './scenarios';

/** Pixels per image height at 720p: the unit the report uses for distances. */
export const PX_PER_H = 720;

export const BENCHMARK_SEEDS = Array.from({ length: 30 }, (_, index) => index + 1);

export const FILTER_LABELS: Readonly<Record<SmoothingKind, string>> = {
  off: 'Raw (off)',
  ema: 'EMA',
  'one-euro': 'One Euro',
  kalman: 'Kalman (CV)',
};

export interface FilterMetrics {
  /** RMS error while still (px). */
  readonly stillJitterPx: number;
  /** 1 − filtered / raw RMS error while still. */
  readonly jitterReduction: number;
  readonly lagSlowMs: number;
  readonly lagMediumMs: number;
  readonly lagFastMs: number;
  /** Error left at 1 H/s once the lag is removed (px). */
  readonly residualMediumPx: number;
  /** Mean distance from the true circle (px). */
  readonly circlePathPx: number;
  readonly circleIrregularPathPx: number;
  /** Largest distance from the zigzag (px): corner cutting or overshoot. */
  readonly zigzagMaxPx: number;
  /** Time after a quick move until the estimate stays within 7.2 px (0.01 H) of the target. */
  readonly flickSettleMs: number | null;
  /** Furthest past the target after the quick move, noise included (px). */
  readonly flickOvershootPx: number;
  /** RMS error in the first 150 ms after tracking resumes (px). */
  readonly reacquirePx: number;
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Mean over seeds, or null if any run never settled. */
function meanOrNull(values: readonly (number | null)[]): number | null {
  return values.some((value) => value === null) ? null : mean(values as number[]);
}

function run(
  id: string,
  createFilter: () => SignalFilter,
  sampling: SamplingOptions,
): { samples: FilteredSample[]; truth: (t: number) => Vec2; warmupMs: number; durationMs: number } {
  const definition = scenario(id);
  const samples = runFilter(
    sampleScenario(definition, sampling),
    createFilter(),
    DEFAULT_HAND_CURSOR_OPTIONS.resetGapMs,
  );
  return {
    samples,
    truth: definition.truth,
    warmupMs: definition.warmupMs,
    durationMs: definition.durationMs,
  };
}

const CIRCLE_DISTANCE = circleDistance(CIRCLE.center, CIRCLE.radius);
const ZIGZAG_DISTANCE = polylineDistance(ZIGZAG_VERTICES);

/** The exact true path of the scenarios whose shape is measured. */
function pathFor(id: string): PathDistance {
  return id === 'zigzag' ? ZIGZAG_DISTANCE : CIRCLE_DISTANCE;
}

/** Runs every scenario for one smoothing setting, averaging each metric over the seeds. */
export function measureSmoothing(
  settings: SmoothingSettings,
  sampling: Omit<SamplingOptions, 'seed'> = DEFAULT_SAMPLING,
  seeds: readonly number[] = BENCHMARK_SEEDS,
): FilterMetrics {
  return measureFilter(() => createSmoothingFilter(settings), sampling, seeds);
}

/** Runs every scenario with filters from `createFilter`, averaging each metric over the seeds. */
export function measureFilter(
  createFilter: () => SignalFilter,
  sampling: Omit<SamplingOptions, 'seed'> = DEFAULT_SAMPLING,
  seeds: readonly number[] = BENCHMARK_SEEDS,
): FilterMetrics {
  const perSeed = seeds.map((seed) => {
    const options = { ...sampling, seed };
    const still = run('stationary', createFilter, options);
    const stillRaw = rmsError(still.samples, still.warmupMs, Infinity, (sample) => sample.measured);
    const stillError = rmsError(still.samples, still.warmupMs);
    const lag = (id: string) => {
      const result = run(id, createFilter, options);
      return estimateLag(result.samples, result.truth, result.warmupMs);
    };
    const medium = lag('line-medium');
    const shape = (id: string) => {
      const result = run(id, createFilter, options);
      return pathDeviation(
        result.samples.filter((sample) => sample.t >= result.warmupMs).map((s) => s.estimate),
        pathFor(id),
      );
    };
    const flick = run('flick', createFilter, options);
    const moveEnd = FLICK.startMs + FLICK.moveMs;
    const dropout = run('dropout', createFilter, options);
    return {
      stillJitterPx: stillError * PX_PER_H,
      jitterReduction: 1 - stillError / stillRaw,
      lagSlowMs: lag('line-slow').lagMs,
      lagMediumMs: medium.lagMs,
      lagFastMs: lag('line-fast').lagMs,
      residualMediumPx: medium.residual * PX_PER_H,
      circlePathPx: shape('circle').mean * PX_PER_H,
      circleIrregularPathPx: shape('circle-irregular').mean * PX_PER_H,
      zigzagMaxPx: shape('zigzag').max * PX_PER_H,
      flickSettleMs: settleTime(flick.samples, FLICK.to, moveEnd, 0.01),
      flickOvershootPx: overshoot(flick.samples, FLICK.from, FLICK.to, FLICK.startMs) * PX_PER_H,
      reacquirePx: rmsError(dropout.samples, DROPOUT_GAP[1], DROPOUT_GAP[1] + 150) * PX_PER_H,
    };
  });
  const average = (key: Exclude<keyof FilterMetrics, 'flickSettleMs'>) =>
    mean(perSeed.map((metrics) => metrics[key]));
  return {
    stillJitterPx: average('stillJitterPx'),
    jitterReduction: average('jitterReduction'),
    lagSlowMs: average('lagSlowMs'),
    lagMediumMs: average('lagMediumMs'),
    lagFastMs: average('lagFastMs'),
    residualMediumPx: average('residualMediumPx'),
    circlePathPx: average('circlePathPx'),
    circleIrregularPathPx: average('circleIrregularPathPx'),
    zigzagMaxPx: average('zigzagMaxPx'),
    flickSettleMs: meanOrNull(perSeed.map((metrics) => metrics.flickSettleMs)),
    flickOvershootPx: average('flickOvershootPx'),
    reacquirePx: average('reacquirePx'),
  };
}

// ---------------------------------------------------------------------------------------------
// Curves through sparse samples

export type CurveMethod = 'polyline' | 'midpoint' | 'catmull-rom' | 'catmull-rom-corners';

export const CURVE_LABELS: Readonly<Record<CurveMethod, string>> = {
  polyline: 'Straight segments',
  midpoint: 'Midpoint quadratic Bézier (pointer strokes today)',
  'catmull-rom': 'Centripetal Catmull-Rom, no corner detection',
  'catmull-rom-corners': 'Centripetal Catmull-Rom with corner detection',
};

/** Dense points of the curve each method draws through `samples` (H units). */
export function traceCurve(samples: readonly TimedPoint[], method: CurveMethod): Vec2[] {
  switch (method) {
    case 'polyline':
      return densify(samples);
    case 'midpoint': {
      const points: Vec2[] = [];
      let current: Vec2 = samples[0]!;
      traceSmoothPath(
        {
          moveTo: (x, y) => {
            current = { x, y };
            points.push(current);
          },
          lineTo: (x, y) => {
            points.push(...densify([current, { x, y }]).slice(1));
            current = { x, y };
          },
          quadraticCurveTo: (cx, cy, x, y) => {
            const start = current;
            for (let step = 1; step <= 32; step += 1) {
              const u = step / 32;
              const a = (1 - u) * (1 - u);
              const b = 2 * u * (1 - u);
              const c = u * u;
              points.push({
                x: a * start.x + b * cx + c * x,
                y: a * start.y + b * cy + c * y,
              });
            }
            current = { x, y };
          },
        },
        samples,
      );
      return points;
    }
    case 'catmull-rom':
      return [...conditionStroke(samples, { ...CURVE_CONDITIONER, cornerAngle: Math.PI + 1 })];
    case 'catmull-rom-corners':
      return [...conditionStroke(samples, CURVE_CONDITIONER)];
  }
}

/** Conditioner settings in H units: ~0.4 px spacing at 720p, corners need 7 px segments. */
const CURVE_CONDITIONER = { maxSpacing: 0.0005, maxStepsPerSegment: 256, minCornerSegment: 0.01 };

function densify(points: readonly Vec2[]): Vec2[] {
  const result: Vec2[] = [];
  points.forEach((point, index) => {
    const previous = points[index - 1];
    if (previous !== undefined) {
      for (let step = 1; step < 32; step += 1) {
        const u = step / 32;
        result.push({
          x: previous.x + (point.x - previous.x) * u,
          y: previous.y + (point.y - previous.y) * u,
        });
      }
    }
    result.push(point);
  });
  return result;
}

/** Noise-free 30 Hz samples of a path (the sparse input a hand stroke provides). */
function sparseSamples(truth: (t: number) => Vec2, durationMs: number, offsetMs = 0): TimedPoint[] {
  const samples: TimedPoint[] = [];
  for (let t = offsetMs; t <= durationMs; t += 1000 / 30) {
    samples.push({ ...truth(t), t, pressure: 0.5 });
  }
  return samples;
}

export interface CurveCase {
  readonly id: string;
  readonly title: string;
  /** Error of each method: mean and max distance from the true path (px). */
  readonly results: Readonly<Record<CurveMethod, { mean: number; max: number }>>;
}

const METHODS: readonly CurveMethod[] = [
  'polyline',
  'midpoint',
  'catmull-rom',
  'catmull-rom-corners',
];

function circlePath(periodMs: number): (t: number) => Vec2 {
  return (t) => {
    const angle = (2 * Math.PI * t) / periodMs;
    return {
      x: CIRCLE.center.x + CIRCLE.radius * Math.cos(angle),
      y: CIRCLE.center.y + CIRCLE.radius * Math.sin(angle),
    };
  };
}

function curveCase(
  id: string,
  title: string,
  truth: (t: number) => Vec2,
  path: PathDistance,
  durationMs: number,
  offsets: readonly number[],
): CurveCase {
  const results = Object.fromEntries(
    METHODS.map((method) => {
      const deviations = offsets.map((offset) =>
        pathDeviation(traceCurve(sparseSamples(truth, durationMs, offset), method), path),
      );
      return [
        method,
        {
          mean: mean(deviations.map((deviation) => deviation.mean)) * PX_PER_H,
          max: mean(deviations.map((deviation) => deviation.max)) * PX_PER_H,
        },
      ];
    }),
  ) as Record<CurveMethod, { mean: number; max: number }>;
  return { id, title, results };
}

/** Sampling phase offsets (ms): where the 30 Hz samples fall relative to the path's features. */
const PHASES = [0, 4, 8, 12, 16, 20, 24, 28];

export function measureCurves(): CurveCase[] {
  const zigzag = scenario('zigzag');
  return [
    curveCase(
      'circle',
      'Circle r = 0.15 H at 0.79 H/s',
      circlePath(1200),
      CIRCLE_DISTANCE,
      1200,
      PHASES,
    ),
    curveCase(
      'circle-fast',
      'Circle r = 0.15 H at 2.4 H/s',
      circlePath(400),
      CIRCLE_DISTANCE,
      400,
      PHASES,
    ),
    curveCase(
      'zigzag-on-samples',
      'Zigzag, 90° corners at 0.85 H/s, a sample on every corner',
      zigzag.truth,
      ZIGZAG_DISTANCE,
      zigzag.durationMs,
      [0],
    ),
    curveCase(
      'zigzag-between-samples',
      'Zigzag, corners between samples (7 sampling phases)',
      zigzag.truth,
      ZIGZAG_DISTANCE,
      zigzag.durationMs,
      PHASES.slice(1),
    ),
  ];
}

export interface SimplificationResult {
  readonly tolerancePx: number;
  readonly before: number;
  readonly after: number;
  readonly maxDeviationPx: number;
}

/** A two-turn spiral from r = 0.05 H to 0.2 H, drawn in 2.4 s. */
function spiral(t: number): Vec2 {
  const u = t / 2400;
  const radius = 0.05 + 0.15 * u;
  const angle = 4 * Math.PI * u;
  return {
    x: CIRCLE.center.x + radius * Math.cos(angle),
    y: CIRCLE.center.y + radius * Math.sin(angle),
  };
}

/** RDP on a densely conditioned spiral stroke: how many points each tolerance keeps. */
export function measureSimplification(): SimplificationResult[] {
  const samples = sparseSamples(spiral, 2400);
  const dense = conditionStroke(samples, CURVE_CONDITIONER);
  return [0.25, 0.5, 1, 2].map((tolerancePx) => {
    const kept = simplifyIndices(dense, tolerancePx / PX_PER_H).map((index) => dense[index]!);
    const deviation = pathDeviation(dense, polylineDistance(kept));
    return {
      tolerancePx,
      before: dense.length,
      after: kept.length,
      maxDeviationPx: deviation.max * PX_PER_H,
    };
  });
}
