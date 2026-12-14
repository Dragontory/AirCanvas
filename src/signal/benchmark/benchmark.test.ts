import { describe, expect, it } from 'vitest';
import committedReport from '../../../docs/benchmarks/filter-benchmark.md?raw';
import { mulberry32 } from '../../math/random';
import { PassThroughFilter } from '../filters';
import { measureSmoothing } from './benchmark';
import {
  estimateLag,
  overshoot,
  rmsError,
  runFilter,
  settleTime,
  type FilteredSample,
} from './metrics';
import { renderFilterBenchmark } from './report';
import { DEFAULT_SAMPLING, gaussian, sampleScenario, scenario } from './scenarios';

const line = (t: number) => ({ x: t / 1000, y: 0 });

function delayed(delayMs: number): FilteredSample[] {
  return Array.from({ length: 60 }, (_, index) => {
    const t = index * 33;
    return { t, truth: line(t), measured: line(t), estimate: line(t - delayMs) };
  });
}

describe('benchmark metrics', () => {
  it('recovers a pure delay as the lag, with no residual error', () => {
    const lag = estimateLag(delayed(37), line, 0);
    expect(lag.lagMs).toBeCloseTo(37, 1);
    expect(lag.residual).toBeLessThan(1e-6);
  });

  it('measures settling and overshoot of a step', () => {
    const target = { x: 1, y: 0 };
    const samples: FilteredSample[] = [0, 0.5, 1.2, 1.05, 1.0, 1.0].map((x, index) => ({
      t: index * 10,
      truth: target,
      measured: target,
      estimate: { x, y: 0 },
    }));
    expect(overshoot(samples, { x: 0, y: 0 }, target, 0)).toBeCloseTo(0.2, 12);
    expect(settleTime(samples, target, 0, 0.1)).toBe(30);
    expect(settleTime(samples, target, 0, 0.01)).toBe(40);
    expect(settleTime(samples, { x: 5, y: 0 }, 0, 0.1)).toBeNull();
  });

  it('generates standard normal noise', () => {
    const normal = gaussian(mulberry32(1));
    const values = Array.from({ length: 20_000 }, normal);
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
    expect(Math.abs(mean)).toBeLessThan(0.03);
    expect(variance).toBeCloseTo(1, 1);
  });

  it('samples scenarios reproducibly, honouring gaps and noise', () => {
    const dropout = scenario('dropout');
    const a = sampleScenario(dropout, { ...DEFAULT_SAMPLING, seed: 3 });
    expect(sampleScenario(dropout, { ...DEFAULT_SAMPLING, seed: 3 })).toEqual(a);
    expect(sampleScenario(dropout, { ...DEFAULT_SAMPLING, seed: 4 })).not.toEqual(a);
    expect(a.some((sample) => sample.t >= 1000 && sample.t < 1400)).toBe(false);
    const raw = runFilter(a, new PassThroughFilter(), 250);
    expect(rmsError(raw) / DEFAULT_SAMPLING.noise).toBeCloseTo(Math.SQRT2, 0);
  });
});

describe('benchmark results', () => {
  it('shows the trade-offs the presets were tuned for', () => {
    const raw = measureSmoothing({ kind: 'off', strength: 0.5 });
    const ema = measureSmoothing({ kind: 'ema', strength: 0.5 });
    const oneEuro = measureSmoothing({ kind: 'one-euro', strength: 0.5 });
    const kalman = measureSmoothing({ kind: 'kalman', strength: 0.5 });

    expect(Math.abs(raw.lagMediumMs)).toBeLessThan(1);
    // One Euro: most of the jitter removed, little lag at drawing speeds, no worse shape than raw.
    expect(oneEuro.jitterReduction).toBeGreaterThan(0.6);
    expect(oneEuro.lagMediumMs).toBeLessThan(10);
    expect(oneEuro.lagFastMs).toBeLessThan(oneEuro.lagMediumMs);
    expect(oneEuro.zigzagMaxPx).toBeLessThan(raw.zigzagMaxPx);
    expect(oneEuro.flickOvershootPx).toBeLessThan(raw.flickOvershootPx);
    // EMA: the same delay at every speed.
    expect(ema.lagFastMs).toBeCloseTo(ema.lagSlowMs, -1);
    expect(oneEuro.jitterReduction).toBeGreaterThan(ema.jitterReduction);
    expect(oneEuro.lagMediumMs).toBeLessThan(ema.lagMediumMs);
    // Kalman: no lag at constant speed, but overshoots sudden moves.
    expect(Math.abs(kalman.lagMediumMs)).toBeLessThan(1);
    expect(kalman.flickOvershootPx).toBeGreaterThan(5 * raw.flickOvershootPx);
  });

  it('matches the committed results file (run `npm run bench:filters` after changing filters)', () => {
    expect(renderFilterBenchmark()).toBe(committedReport);
  });
});
