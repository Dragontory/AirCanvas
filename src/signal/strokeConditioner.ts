import {
  catmullRomPoint,
  CENTRIPETAL,
  DEFAULT_CORNER_ANGLE,
  findCorners,
  isCorner,
  phantom,
  simplifyIndices,
  type CornerOptions,
} from './curves';

/** A stroke sample. Structurally compatible with the engine's `StrokePoint`. */
export interface TimedPoint {
  readonly x: number;
  readonly y: number;
  /** Time (ms). */
  readonly t: number;
  readonly pressure: number;
}

export interface ConditionerOptions extends CornerOptions {
  /** Largest distance between consecutive output points (same units as the input). */
  readonly maxSpacing: number;
  /** Upper bound on points inserted per input segment. */
  readonly maxStepsPerSegment: number;
  readonly alpha: number;
}

export const DEFAULT_CONDITIONER_OPTIONS: ConditionerOptions = {
  maxSpacing: 2,
  maxStepsPerSegment: 32,
  alpha: CENTRIPETAL,
  cornerAngle: DEFAULT_CORNER_ANGLE,
  minCornerSegment: 1.5,
};

export interface ConditionerUpdate {
  /** Points appended to the final output by this sample (they will not change again). */
  readonly stable: readonly TimedPoint[];
  /**
   * The provisional end of the stroke after the last stable point, drawn with the newest sample
   * as an endpoint. It is replaced by the next update (show it for live feedback, don't store it).
   */
  readonly tail: readonly TimedPoint[];
}

/**
 * Turns sparse samples into a dense, smooth stroke incrementally.
 *
 * - Each segment is a centripetal Catmull-Rom curve, which passes through every sample (unlike
 *   midpoint-Bézier smoothing, which cuts between them) and never forms loops or cusps.
 * - At corners (sharp turns between segments long enough not to be jitter) the curve is split, so
 *   corners stay sharp instead of being rounded or overshooting.
 * - A segment depends on the sample after it, so output becomes final one sample late; until then
 *   `tail` provides the provisional curve to the newest sample, so feedback is never delayed.
 *
 * Timestamps and pressure are interpolated linearly along each segment.
 */
export class StrokeConditioner {
  private readonly options: ConditionerOptions;
  private readonly samples: TimedPoint[] = [];
  private readonly corners: boolean[] = [];
  private readonly output: TimedPoint[] = [];
  private finalizedSegments = 0;

  constructor(options: Partial<ConditionerOptions> = {}) {
    this.options = { ...DEFAULT_CONDITIONER_OPTIONS, ...options };
  }

  /** Every stable output point so far. */
  get points(): readonly TimedPoint[] {
    return this.output;
  }

  push(sample: TimedPoint): ConditionerUpdate {
    const last = this.samples.at(-1);
    if (last !== undefined && last.x === sample.x && last.y === sample.y) {
      return { stable: [], tail: this.tail() };
    }
    this.samples.push(sample);
    this.corners.push(false);
    const count = this.samples.length;
    if (count === 1) {
      this.output.push(sample);
      return { stable: [sample], tail: [] };
    }
    if (count >= 3) {
      this.corners[count - 2] = isCorner(
        this.samples[count - 3]!,
        this.samples[count - 2]!,
        this.samples[count - 1]!,
        this.options,
      );
    }
    const stable: TimedPoint[] = [];
    // Segment k needs the corner flags at k and k + 1, known once sample k + 2 exists.
    while (this.finalizedSegments <= count - 3) {
      stable.push(...this.segment(this.finalizedSegments, false));
      this.finalizedSegments += 1;
    }
    this.output.push(...stable);
    return { stable, tail: this.tail() };
  }

  /** Finalises the last segment and returns the complete output. */
  finish(): readonly TimedPoint[] {
    while (this.finalizedSegments < this.samples.length - 1) {
      this.output.push(...this.segment(this.finalizedSegments, true));
      this.finalizedSegments += 1;
    }
    return this.output;
  }

  private tail(): TimedPoint[] {
    const segments: TimedPoint[] = [];
    for (let index = this.finalizedSegments; index < this.samples.length - 1; index += 1) {
      segments.push(...this.segment(index, true));
    }
    return segments;
  }

  /** Points of segment k (sample k → k + 1), excluding its start point. */
  private segment(k: number, openEnd: boolean): TimedPoint[] {
    const samples = this.samples;
    const p1 = samples[k]!;
    const p2 = samples[k + 1]!;
    const before = samples[k - 1];
    const after = samples[k + 2];
    const p0 = before === undefined || this.corners[k] === true ? phantom(p1, p2) : before;
    const p3 =
      after === undefined || (openEnd && k + 2 >= samples.length) || this.corners[k + 1] === true
        ? phantom(p2, p1)
        : after;
    const length = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const steps = Math.min(
      this.options.maxStepsPerSegment,
      Math.max(1, Math.ceil(length / this.options.maxSpacing)),
    );
    const points: TimedPoint[] = [];
    for (let step = 1; step < steps; step += 1) {
      const u = step / steps;
      const point = catmullRomPoint(p0, p1, p2, p3, u, this.options.alpha);
      points.push({
        x: point.x,
        y: point.y,
        t: p1.t + (p2.t - p1.t) * u,
        pressure: p1.pressure + (p2.pressure - p1.pressure) * u,
      });
    }
    points.push(p2);
    return points;
  }
}

/** Conditions a complete stroke at once (identical to pushing every sample, then `finish`). */
export function conditionStroke(
  samples: readonly TimedPoint[],
  options: Partial<ConditionerOptions> = {},
): readonly TimedPoint[] {
  const conditioner = new StrokeConditioner(options);
  for (const sample of samples) {
    conditioner.push(sample);
  }
  return conditioner.finish();
}

/**
 * Removes samples that do not change the stroke's shape by more than `tolerance`, always keeping
 * the endpoints and corners. Kept samples are originals, so their timestamps stay exact.
 */
export function simplifyStroke<T extends TimedPoint>(
  samples: readonly T[],
  tolerance: number,
  corners: CornerOptions = DEFAULT_CONDITIONER_OPTIONS,
): T[] {
  const keep = findCorners(samples, corners);
  return simplifyIndices(samples, tolerance, keep).map((index) => samples[index]!);
}
