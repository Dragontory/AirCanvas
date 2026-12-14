/**
 * Low-pass filters for noisy, irregularly sampled vector signals (e.g. a fingertip position).
 *
 * All filters take the sample time in milliseconds and adapt to the actual interval between
 * samples, so they behave the same at 15, 30 or 60 fps and across dropped frames. Derivations and
 * tuning: docs/signal-processing.md.
 */

export interface SignalFilter {
  /** Filters `value` observed at `timeMs` and returns the estimate (a new array). */
  filter(value: readonly number[], timeMs: number): number[];
  /** Forgets all state; the next sample passes through unchanged. */
  reset(): void;
}

function norm(values: readonly number[]): number {
  let sum = 0;
  for (const value of values) {
    sum += value * value;
  }
  return Math.sqrt(sum);
}

/** Passes samples through unchanged (smoothing off). */
export class PassThroughFilter implements SignalFilter {
  filter(value: readonly number[]): number[] {
    return [...value];
  }

  reset(): void {}
}

export interface EmaOptions {
  /**
   * Time constant τ in ms: the estimate covers 63% of a step after τ. At constant speed, sampled
   * every Δt, the estimate lags by Δt / (e^(Δt/τ) − 1) ≈ τ − Δt/2.
   */
  readonly timeConstantMs: number;
}

/**
 * Exponential moving average with a time-based smoothing factor `α = 1 − exp(−Δt/τ)`: the exact
 * discretisation of a first-order low-pass filter with time constant τ (cutoff 1/(2πτ)).
 */
export class EmaFilter implements SignalFilter {
  private readonly timeConstantMs: number;
  private estimate: number[] | null = null;
  private lastTime = 0;

  constructor(options: EmaOptions) {
    this.timeConstantMs = Math.max(options.timeConstantMs, 0);
  }

  filter(value: readonly number[], timeMs: number): number[] {
    const previous = this.estimate;
    if (previous === null || previous.length !== value.length) {
      this.estimate = [...value];
      this.lastTime = timeMs;
      return [...value];
    }
    const dt = Math.max(timeMs - this.lastTime, 0);
    this.lastTime = Math.max(timeMs, this.lastTime);
    const alpha = this.timeConstantMs === 0 ? 1 : 1 - Math.exp(-dt / this.timeConstantMs);
    const next = previous.map((estimate, index) => estimate + alpha * (value[index]! - estimate));
    this.estimate = next;
    return [...next];
  }

  reset(): void {
    this.estimate = null;
  }
}

export interface OneEuroOptions {
  /** Cutoff at rest (Hz). Lower = less jitter when still, more lag when moving slowly. */
  readonly minCutoffHz: number;
  /** Cutoff increase per unit of speed (Hz per unit/s). Higher = less lag when moving fast. */
  readonly beta: number;
  /** Cutoff of the low-pass filter on the speed estimate (Hz). */
  readonly derivativeCutoffHz: number;
}

/** Smoothing factor of a first-order low-pass at `cutoffHz` for an interval `dtSeconds`. */
export function oneEuroAlpha(cutoffHz: number, dtSeconds: number): number {
  const r = 2 * Math.PI * cutoffHz * dtSeconds;
  return r / (r + 1);
}

/**
 * The 1€ filter (Casiez, Roussel and Vogel, CHI 2012): an exponential smoother whose cutoff
 * rises with the signal's speed, `fc = minCutoff + β·|v̂|`, so it smooths heavily when the
 * signal is nearly still (jitter) and lightly when it moves fast (lag).
 *
 * For vectors, the speed is the Euclidean norm of the smoothed velocity, so all components share
 * one cutoff and diagonal motion is treated like horizontal motion (per-axis speeds would not be).
 */
export class OneEuroFilter implements SignalFilter {
  private readonly options: OneEuroOptions;
  private estimate: number[] | null = null;
  private previousRaw: number[] = [];
  private velocity: number[] = [];
  private velocityKnown = false;
  private lastTime = 0;
  private lastCutoff: number;

  constructor(options: OneEuroOptions) {
    this.options = options;
    this.lastCutoff = options.minCutoffHz;
  }

  /** The cutoff (Hz) used for the most recent sample; useful for diagnostics. */
  get cutoffHz(): number {
    return this.lastCutoff;
  }

  /** Magnitude of the smoothed velocity (units per second). */
  get speed(): number {
    return norm(this.velocity);
  }

  filter(value: readonly number[], timeMs: number): number[] {
    const previous = this.estimate;
    if (previous === null || previous.length !== value.length) {
      this.estimate = [...value];
      this.previousRaw = [...value];
      this.velocity = value.map(() => 0);
      this.velocityKnown = false;
      this.lastTime = timeMs;
      this.lastCutoff = this.options.minCutoffHz;
      return [...value];
    }
    const dt = (timeMs - this.lastTime) / 1000;
    if (dt <= 0) {
      // Duplicate or out-of-order timestamp: no new information about motion.
      return [...previous];
    }
    this.lastTime = timeMs;

    // The first interval seeds the speed estimate directly. (The reference implementation starts
    // it at 0, which makes a hand that reappears mid-motion lag until the estimate catches up.)
    const derivativeAlpha = this.velocityKnown
      ? oneEuroAlpha(this.options.derivativeCutoffHz, dt)
      : 1;
    this.velocityKnown = true;
    // Speed from consecutive raw samples, as in the reference implementation: differencing
    // against the (lagging) estimate instead would overstate it by the factor 1 + lag / Δt.
    this.velocity = value.map((component, index) => {
      const raw = (component - (this.previousRaw[index] ?? component)) / dt;
      const smoothed = this.velocity[index] ?? 0;
      return smoothed + derivativeAlpha * (raw - smoothed);
    });
    this.previousRaw = [...value];
    const cutoff = this.options.minCutoffHz + this.options.beta * norm(this.velocity);
    this.lastCutoff = cutoff;
    const alpha = oneEuroAlpha(cutoff, dt);
    const next = previous.map((estimate, index) => estimate + alpha * (value[index]! - estimate));
    this.estimate = next;
    return [...next];
  }

  reset(): void {
    this.estimate = null;
    this.velocity = [];
    this.lastCutoff = this.options.minCutoffHz;
  }
}

export interface KalmanOptions {
  /**
   * Spectral density of the white-noise acceleration (units²/s³): how much the velocity may
   * change. Lower = smoother, slower to follow changes in direction.
   */
  readonly accelerationNoise: number;
  /** Standard deviation of the measurement noise (units). */
  readonly measurementNoise: number;
  /** Prior standard deviation of the velocity when tracking starts (units/s). */
  readonly initialVelocityStd?: number;
}

/** Per-axis state of the constant-velocity Kalman filter. */
interface AxisState {
  position: number;
  velocity: number;
  /** Covariance [[pp, pv], [pv, vv]]. */
  pp: number;
  pv: number;
  vv: number;
}

/**
 * Constant-velocity Kalman filter, applied independently to each component. The state is
 * (position, velocity) and the process noise is continuous white-noise acceleration, discretised
 * for the actual interval Δt:
 *
 *   F = | 1 Δt |      Q = q · | Δt³/3  Δt²/2 |      H = | 1 0 |,  R = σ²
 *       | 0  1 |              | Δt²/2  Δt    |
 *
 * It has no steady-state lag for constant-velocity motion, but it overshoots when the motion
 * changes direction abruptly, which is why it is offered for comparison rather than by default.
 */
export class KalmanFilter implements SignalFilter {
  private readonly q: number;
  private readonly r: number;
  private readonly initialVelocityVariance: number;
  private axes: AxisState[] | null = null;
  private lastTime = 0;

  constructor(options: KalmanOptions) {
    this.q = Math.max(options.accelerationNoise, 0);
    this.r = Math.max(options.measurementNoise, 1e-12) ** 2;
    this.initialVelocityVariance = (options.initialVelocityStd ?? 1) ** 2;
  }

  filter(value: readonly number[], timeMs: number): number[] {
    if (this.axes === null || this.axes.length !== value.length) {
      this.axes = value.map((position) => ({
        position,
        velocity: 0,
        pp: this.r,
        pv: 0,
        vv: this.initialVelocityVariance,
      }));
      this.lastTime = timeMs;
      return [...value];
    }
    const dt = (timeMs - this.lastTime) / 1000;
    if (dt > 0) {
      this.lastTime = timeMs;
    }
    const step = Math.max(dt, 0);
    return this.axes.map((axis, index) => {
      // Predict: x = F x, P = F P Fᵀ + Q
      const position = axis.position + step * axis.velocity;
      const pp = axis.pp + 2 * step * axis.pv + step * step * axis.vv + (this.q * step ** 3) / 3;
      const pv = axis.pv + step * axis.vv + (this.q * step ** 2) / 2;
      const vv = axis.vv + this.q * step;
      // Update with the measured position: K = P Hᵀ (H P Hᵀ + R)⁻¹
      const innovation = value[index]! - position;
      const s = pp + this.r;
      const kp = pp / s;
      const kv = pv / s;
      axis.position = position + kp * innovation;
      axis.velocity = axis.velocity + kv * innovation;
      // P = (I − K H) P, in the symmetric form for the 2×2 case
      axis.pp = (1 - kp) * pp;
      axis.pv = (1 - kp) * pv;
      axis.vv = vv - kv * pv;
      return axis.position;
    });
  }

  /** Estimated velocity per component (units/s), or null before the first sample. */
  get velocity(): number[] | null {
    return this.axes?.map((axis) => axis.velocity) ?? null;
  }

  reset(): void {
    this.axes = null;
  }
}
