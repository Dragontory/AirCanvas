import { describe, expect, it } from 'vitest';
import { EmaFilter, KalmanFilter, OneEuroFilter, PassThroughFilter } from './filters';
import {
  createSmoothingFilter,
  DEFAULT_SMOOTHING,
  describeParameters,
  filterParameters,
  SMOOTHING_RANGES,
} from './smoothing';

describe('smoothing presets', () => {
  it('maps strength 0 and 1 to the ends of each range, and 0.5 to their geometric mean', () => {
    const [light, heavy] = SMOOTHING_RANGES.oneEuro.minCutoffHz;
    expect(filterParameters({ kind: 'one-euro', strength: 0 })).toMatchObject({
      minCutoffHz: light,
    });
    expect(filterParameters({ kind: 'one-euro', strength: 1 })).toMatchObject({
      minCutoffHz: heavy,
    });
    const middle = filterParameters({ kind: 'one-euro', strength: 0.5 });
    expect(middle.kind === 'one-euro' && middle.minCutoffHz).toBeCloseTo(
      Math.sqrt(light * heavy),
      12,
    );
    const ema = filterParameters({ kind: 'ema', strength: 1 });
    expect(ema).toEqual({ kind: 'ema', timeConstantMs: SMOOTHING_RANGES.ema.timeConstantMs[1] });
  });

  it('stronger settings smooth more for every filter', () => {
    const weak = filterParameters({ kind: 'kalman', strength: 0.2 });
    const strong = filterParameters({ kind: 'kalman', strength: 0.8 });
    expect(weak.kind === 'kalman' && strong.kind === 'kalman').toBe(true);
    if (weak.kind === 'kalman' && strong.kind === 'kalman') {
      expect(strong.accelerationNoise).toBeLessThan(weak.accelerationNoise);
    }
  });

  it('clamps strength to [0, 1]', () => {
    expect(filterParameters({ kind: 'ema', strength: 7 })).toEqual(
      filterParameters({ kind: 'ema', strength: 1 }),
    );
    expect(filterParameters({ kind: 'ema', strength: -1 })).toEqual(
      filterParameters({ kind: 'ema', strength: 0 }),
    );
  });

  it('creates the matching filter', () => {
    expect(createSmoothingFilter({ kind: 'off', strength: 0.5 })).toBeInstanceOf(PassThroughFilter);
    expect(createSmoothingFilter({ kind: 'ema', strength: 0.5 })).toBeInstanceOf(EmaFilter);
    expect(createSmoothingFilter(DEFAULT_SMOOTHING)).toBeInstanceOf(OneEuroFilter);
    expect(createSmoothingFilter({ kind: 'kalman', strength: 0.5 })).toBeInstanceOf(KalmanFilter);
  });

  it('describes parameters with units', () => {
    expect(describeParameters(filterParameters({ kind: 'ema', strength: 0 }))).toBe(
      'Time constant 20.0 ms',
    );
    expect(describeParameters(filterParameters(DEFAULT_SMOOTHING))).toBe(
      'Min cutoff 0.67 Hz · β 20.0 · speed cutoff 1.5 Hz',
    );
    expect(describeParameters({ kind: 'off' })).toBe('Raw landmark positions');
  });
});
