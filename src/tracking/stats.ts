/** Median and 95th percentile of a set of samples. */
export interface Percentiles {
  readonly p50: number;
  readonly p95: number;
}

/** The median and 95th percentile of the samples in `stats`, or null when it is empty. */
export function percentiles(stats: RollingStats): Percentiles | null {
  const p50 = stats.percentile(50);
  const p95 = stats.percentile(95);
  return p50 === null || p95 === null ? null : { p50, p95 };
}

/** Fixed-size window of recent samples with order statistics (for latency readouts). */
export class RollingStats {
  private readonly capacity: number;
  private readonly values: number[] = [];
  private next = 0;

  constructor(capacity = 120) {
    this.capacity = capacity;
  }

  add(value: number): void {
    if (!Number.isFinite(value)) {
      return;
    }
    if (this.values.length < this.capacity) {
      this.values.push(value);
    } else {
      this.values[this.next] = value;
    }
    this.next = (this.next + 1) % this.capacity;
  }

  get count(): number {
    return this.values.length;
  }

  get mean(): number | null {
    if (this.values.length === 0) {
      return null;
    }
    return this.values.reduce((sum, value) => sum + value, 0) / this.values.length;
  }

  /** Nearest-rank percentile, `p` in [0, 100]; null when empty. */
  percentile(p: number): number | null {
    if (this.values.length === 0) {
      return null;
    }
    const sorted = [...this.values].sort((a, b) => a - b);
    const rank = Math.ceil((Math.min(Math.max(p, 0), 100) / 100) * sorted.length);
    return sorted[Math.max(rank - 1, 0)] ?? null;
  }

  reset(): void {
    this.values.length = 0;
    this.next = 0;
  }
}

/**
 * Events per second over a sliding window. Streams slower than one event per window are measured
 * from their two latest events (as long as those are less than `maxIntervalMs` apart from now).
 */
export class RateMeter {
  private readonly windowMs: number;
  private readonly maxIntervalMs: number;
  private readonly times: number[] = [];

  constructor(windowMs = 1000, maxIntervalMs = 5000) {
    this.windowMs = windowMs;
    this.maxIntervalMs = maxIntervalMs;
  }

  tick(now: number): void {
    this.times.push(now);
    this.prune(now);
  }

  /** Events per second at `now`; 0 when there is too little data or the stream has stopped. */
  rate(now: number): number {
    this.prune(now);
    const count = this.times.length;
    if (count < 2) {
      return 0;
    }
    const first = this.times[0]!;
    const last = this.times[count - 1]!;
    const interval = Math.max(last - first, 1) / (count - 1);
    // Nothing for two typical intervals (and at least one window): the stream has stopped.
    if (now - last > Math.max(this.windowMs, 2 * interval)) {
      return 0;
    }
    return 1000 / interval;
  }

  reset(): void {
    this.times.length = 0;
  }

  private prune(now: number): void {
    while (this.times.length > 2 && now - this.times[0]! > this.windowMs) {
      this.times.shift();
    }
    while (this.times.length > 0 && now - this.times[0]! > this.maxIntervalMs) {
      this.times.shift();
    }
  }
}
