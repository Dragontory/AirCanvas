import { mulberry32 } from '../../math/random';
import type { Vec2 } from '../../math/vec2';

/**
 * Synthetic fingertip trajectories with known ground truth, in image heights (H; a 720p image is
 * 720 px tall and 1280/720 ≈ 1.78 H wide). Everything is seeded, so every run of the benchmark
 * produces identical numbers.
 */

export interface Scenario {
  readonly id: string;
  readonly title: string;
  readonly durationMs: number;
  /** Ground-truth position at time t (ms); defined for t < 0 too (needed by the lag search). */
  readonly truth: (t: number) => Vec2;
  /** Samples before this time are excluded from metrics (the filter's start-up transient). */
  readonly warmupMs: number;
  /** Intervals [start, end) in which tracking is lost (no samples). */
  readonly gaps: readonly (readonly [number, number])[];
  /** Fraction of frames dropped at random. */
  readonly dropRate: number;
  /** Constant speed (H/s) where the motion has one; used to report lag in distance as well. */
  readonly speed: number | null;
}

/** Standard normal deviates from a uniform PRNG (Box–Muller). */
export function gaussian(random: () => number): () => number {
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const value = spare;
      spare = null;
      return value;
    }
    let u = 0;
    while (u === 0) {
      u = random();
    }
    const v = random();
    const radius = Math.sqrt(-2 * Math.log(u));
    spare = radius * Math.sin(2 * Math.PI * v);
    return radius * Math.cos(2 * Math.PI * v);
  };
}

export interface Sample {
  readonly t: number;
  readonly truth: Vec2;
  readonly measured: Vec2;
}

export interface SamplingOptions {
  readonly fps: number;
  /** Uniform timestamp jitter ± this many ms (camera timing is never perfectly regular). */
  readonly timingJitterMs: number;
  /** Standard deviation of the measurement noise per axis (H). */
  readonly noise: number;
  readonly seed: number;
}

export const DEFAULT_SAMPLING: Omit<SamplingOptions, 'seed'> = {
  fps: 30,
  timingJitterMs: 2,
  noise: 0.002,
};

/** Simulated tracker output: truth at jittered frame times, plus white Gaussian noise. */
export function sampleScenario(scenario: Scenario, options: SamplingOptions): Sample[] {
  const random = mulberry32(options.seed);
  const normal = gaussian(random);
  const interval = 1000 / options.fps;
  const samples: Sample[] = [];
  for (let frame = 0; frame * interval <= scenario.durationMs; frame += 1) {
    const jitter = frame === 0 ? 0 : (random() * 2 - 1) * options.timingJitterMs;
    const t = frame * interval + jitter;
    const dropped = frame > 0 && random() < scenario.dropRate;
    const noiseX = normal() * options.noise;
    const noiseY = normal() * options.noise;
    const inGap = scenario.gaps.some(([start, end]) => t >= start && t < end);
    if (dropped || inGap) {
      continue;
    }
    const truth = scenario.truth(t);
    samples.push({ t, truth, measured: { x: truth.x + noiseX, y: truth.y + noiseY } });
  }
  return samples;
}

function line(start: Vec2, speed: number, angleDeg: number): (t: number) => Vec2 {
  const angle = (angleDeg * Math.PI) / 180;
  const vx = (speed * Math.cos(angle)) / 1000;
  const vy = (speed * Math.sin(angle)) / 1000;
  return (t) => ({ x: start.x + vx * t, y: start.y + vy * t });
}

/** Minimum-jerk position profile from 0 to 1 over u ∈ [0, 1] (smooth start and stop). */
function minimumJerk(u: number): number {
  const s = Math.min(Math.max(u, 0), 1);
  return s * s * s * (10 - 15 * s + 6 * s * s);
}

/** A polyline traversed at constant speed (sharp corners). */
function polylinePath(vertices: readonly Vec2[], speed: number): (t: number) => Vec2 {
  const lengths = vertices.slice(1).map((vertex, index) => {
    const previous = vertices[index]!;
    return Math.hypot(vertex.x - previous.x, vertex.y - previous.y);
  });
  return (t) => {
    let distance = (speed * t) / 1000;
    if (distance <= 0) {
      const [a, b] = [vertices[0]!, vertices[1]!];
      const length = lengths[0]!;
      return {
        x: a.x + ((b.x - a.x) * distance) / length,
        y: a.y + ((b.y - a.y) * distance) / length,
      };
    }
    for (let index = 0; index < lengths.length; index += 1) {
      const length = lengths[index]!;
      if (distance <= length || index === lengths.length - 1) {
        const a = vertices[index]!;
        const b = vertices[index + 1]!;
        const u = Math.min(distance / length, 1);
        return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
      }
      distance -= length;
    }
    return vertices.at(-1)!;
  };
}

export const ZIGZAG_VERTICES: readonly Vec2[] = Array.from({ length: 7 }, (_, index) => ({
  x: 0.3 + index * 0.18,
  y: index % 2 === 0 ? 0.4 : 0.58,
}));

export const FLICK = {
  from: { x: 0.6, y: 0.5 },
  to: { x: 1.0, y: 0.5 },
  startMs: 600,
  moveMs: 150,
};

export const DROPOUT_GAP: readonly [number, number] = [1000, 1400];

export const CIRCLE = { center: { x: 0.9, y: 0.5 }, radius: 0.15, periodMs: 1200 };

function circle(t: number): Vec2 {
  const angle = (2 * Math.PI * t) / CIRCLE.periodMs;
  return {
    x: CIRCLE.center.x + CIRCLE.radius * Math.cos(angle),
    y: CIRCLE.center.y + CIRCLE.radius * Math.sin(angle),
  };
}

/** Each zigzag segment takes exactly 300 ms (9 frames at 30 fps). */
const ZIGZAG_SPEED = Math.hypot(0.18, 0.18) / 0.3;

export const SCENARIOS: readonly Scenario[] = [
  {
    id: 'stationary',
    title: 'Hand held still',
    durationMs: 3000,
    truth: () => ({ x: 0.9, y: 0.5 }),
    warmupMs: 300,
    gaps: [],
    dropRate: 0,
    speed: 0,
  },
  {
    id: 'line-slow',
    title: 'Straight line, 0.25 H/s',
    durationMs: 3000,
    truth: line({ x: 0.5, y: 0.3 }, 0.25, 30),
    warmupMs: 500,
    gaps: [],
    dropRate: 0,
    speed: 0.25,
  },
  {
    id: 'line-medium',
    title: 'Straight line, 1 H/s',
    durationMs: 1200,
    truth: line({ x: 0.3, y: 0.5 }, 1, 0),
    warmupMs: 300,
    gaps: [],
    dropRate: 0,
    speed: 1,
  },
  {
    id: 'line-fast',
    title: 'Straight line, 3 H/s',
    durationMs: 500,
    truth: line({ x: 0.15, y: 0.5 }, 3, 0),
    warmupMs: 150,
    gaps: [],
    dropRate: 0,
    speed: 3,
  },
  {
    id: 'circle',
    title: 'Circle, r = 0.15 H, 0.79 H/s',
    durationMs: 3000,
    truth: circle,
    warmupMs: 400,
    gaps: [],
    dropRate: 0,
    speed: (2 * Math.PI * CIRCLE.radius * 1000) / CIRCLE.periodMs,
  },
  {
    id: 'circle-irregular',
    title: 'Circle with 20% of frames dropped',
    durationMs: 3000,
    truth: circle,
    warmupMs: 400,
    gaps: [],
    dropRate: 0.2,
    speed: (2 * Math.PI * CIRCLE.radius * 1000) / CIRCLE.periodMs,
  },
  {
    id: 'zigzag',
    title: 'Zigzag with 90° corners, 0.85 H/s',
    durationMs: 1800,
    truth: polylinePath(ZIGZAG_VERTICES, ZIGZAG_SPEED),
    warmupMs: 200,
    gaps: [],
    dropRate: 0,
    speed: ZIGZAG_SPEED,
  },
  {
    id: 'flick',
    title: 'Rest, quick 0.4 H move in 150 ms, rest',
    durationMs: 1800,
    truth: (t) => {
      const u = minimumJerk((t - FLICK.startMs) / FLICK.moveMs);
      return {
        x: FLICK.from.x + (FLICK.to.x - FLICK.from.x) * u,
        y: FLICK.from.y + (FLICK.to.y - FLICK.from.y) * u,
      };
    },
    warmupMs: 300,
    gaps: [],
    dropRate: 0,
    speed: null,
  },
  {
    id: 'dropout',
    title: 'Line at 0.5 H/s, tracking lost for 400 ms',
    durationMs: 2400,
    truth: line({ x: 0.3, y: 0.4 }, 0.5, 10),
    warmupMs: 300,
    gaps: [DROPOUT_GAP],
    dropRate: 0,
    speed: 0.5,
  },
];

export function scenario(id: string): Scenario {
  const found = SCENARIOS.find((entry) => entry.id === id);
  if (found === undefined) {
    throw new Error(`Unknown scenario ${id}`);
  }
  return found;
}
