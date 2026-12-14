import { clamp } from '../math/scalar';
import {
  EmaFilter,
  KalmanFilter,
  OneEuroFilter,
  PassThroughFilter,
  type EmaOptions,
  type KalmanOptions,
  type OneEuroOptions,
  type SignalFilter,
} from './filters';

/**
 * User-facing smoothing settings: a filter kind and one strength in [0, 1], mapped to each
 * filter's parameters. Positions are expected in image heights ("H": the camera image's height
 * is 1), so speeds are in H/s. The mapping was tuned with the synthetic benchmark
 * (`npm run bench:filters`, results in docs/benchmarks/filter-benchmark.md).
 */

export type SmoothingKind = 'off' | 'ema' | 'one-euro' | 'kalman';

export const SMOOTHING_KINDS: readonly SmoothingKind[] = ['off', 'ema', 'one-euro', 'kalman'];

export interface SmoothingSettings {
  readonly kind: SmoothingKind;
  /** 0 = lightest, 1 = strongest. */
  readonly strength: number;
}

export const DEFAULT_SMOOTHING: SmoothingSettings = { kind: 'one-euro', strength: 0.5 };

export type FilterParameters =
  | { readonly kind: 'off' }
  | ({ readonly kind: 'ema' } & EmaOptions)
  | ({ readonly kind: 'one-euro' } & OneEuroOptions)
  | ({ readonly kind: 'kalman' } & Required<KalmanOptions>);

/** Geometric interpolation: equal slider steps give equal ratios. */
function logLerp(from: number, to: number, t: number): number {
  return from * (to / from) ** t;
}

/** Ranges for strength 0 → 1. */
export const SMOOTHING_RANGES = {
  ema: { timeConstantMs: [20, 180] },
  oneEuro: { minCutoffHz: [3, 0.15], beta: 20, derivativeCutoffHz: 1.5 },
  kalman: { accelerationNoise: [0.3, 0.001], measurementNoise: 0.002, initialVelocityStd: 1 },
} as const;

export function filterParameters(settings: SmoothingSettings): FilterParameters {
  const t = clamp(settings.strength, 0, 1);
  switch (settings.kind) {
    case 'off':
      return { kind: 'off' };
    case 'ema': {
      const [from, to] = SMOOTHING_RANGES.ema.timeConstantMs;
      return { kind: 'ema', timeConstantMs: logLerp(from, to, t) };
    }
    case 'one-euro': {
      const range = SMOOTHING_RANGES.oneEuro;
      return {
        kind: 'one-euro',
        minCutoffHz: logLerp(range.minCutoffHz[0], range.minCutoffHz[1], t),
        beta: range.beta,
        derivativeCutoffHz: range.derivativeCutoffHz,
      };
    }
    case 'kalman': {
      const range = SMOOTHING_RANGES.kalman;
      return {
        kind: 'kalman',
        accelerationNoise: logLerp(range.accelerationNoise[0], range.accelerationNoise[1], t),
        measurementNoise: range.measurementNoise,
        initialVelocityStd: range.initialVelocityStd,
      };
    }
  }
}

export function createFilter(parameters: FilterParameters): SignalFilter {
  switch (parameters.kind) {
    case 'off':
      return new PassThroughFilter();
    case 'ema':
      return new EmaFilter(parameters);
    case 'one-euro':
      return new OneEuroFilter(parameters);
    case 'kalman':
      return new KalmanFilter(parameters);
  }
}

export function createSmoothingFilter(settings: SmoothingSettings): SignalFilter {
  return createFilter(filterParameters(settings));
}

function formatNumber(value: number): string {
  if (value >= 100) {
    return value.toFixed(0);
  }
  if (value >= 10) {
    return value.toFixed(1);
  }
  return value.toPrecision(2);
}

/** A one-line, human-readable summary of the parameters (shown in the panel). */
export function describeParameters(parameters: FilterParameters): string {
  switch (parameters.kind) {
    case 'off':
      return 'Raw landmark positions';
    case 'ema':
      return `Time constant ${formatNumber(parameters.timeConstantMs)} ms`;
    case 'one-euro':
      return (
        `Min cutoff ${formatNumber(parameters.minCutoffHz)} Hz · β ${formatNumber(parameters.beta)} · ` +
        `speed cutoff ${formatNumber(parameters.derivativeCutoffHz)} Hz`
      );
    case 'kalman':
      return (
        `Acceleration noise ${formatNumber(parameters.accelerationNoise)} H²/s³ · ` +
        `measurement σ ${formatNumber(parameters.measurementNoise)} H`
      );
  }
}
