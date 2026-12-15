import { percentiles, RateMeter, RollingStats, type Percentiles } from '../tracking/stats';

/** What a renderer reports after drawing one frame. */
export type FrameListener = (durationMs: number, at: number) => void;

export interface FrameMetrics {
  /** Frames drawn per second over the last second (0 when idle: rendering is on demand). */
  readonly fps: number;
  /** Main-thread time spent drawing a frame (median and 95th percentile of recent frames). */
  readonly renderMs: Percentiles | null;
  /** Frames drawn since the monitor was created or reset. */
  readonly frames: number;
}

/**
 * Counts and times the frames a renderer draws. Renderers call {@link FrameMonitor.record} at
 * the end of each frame with the time the frame took on the main thread (JavaScript and canvas
 * command recording; the GPU's own work and compositing happen later and are not included).
 * See `docs/performance.md`.
 */
export class FrameMonitor {
  private readonly rate = new RateMeter(1000, 2000);
  private readonly durations = new RollingStats(240);
  private count = 0;
  private readonly now: () => number;

  constructor(now: () => number = () => performance.now()) {
    this.now = now;
  }

  readonly record: FrameListener = (durationMs, at) => {
    this.count += 1;
    this.rate.tick(at);
    this.durations.add(durationMs);
  };

  metrics(): FrameMetrics {
    return {
      fps: this.rate.rate(this.now()),
      renderMs: percentiles(this.durations),
      frames: this.count,
    };
  }

  reset(): void {
    this.rate.reset();
    this.durations.reset();
    this.count = 0;
  }
}

/** Frames of the visible drawing surface: the 2D canvas or the 3D view, whichever is shown. */
export const canvasFrames = new FrameMonitor();
