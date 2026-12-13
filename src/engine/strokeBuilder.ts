import { distance } from '../math/vec2';
import type { Stroke, StrokePoint, StrokeStyle } from './types';

/**
 * Minimum spacing between stored samples, in world units.
 *
 * High-frequency pointers (and coalesced pointer events) can deliver several samples per pixel.
 * Samples closer than this add storage and rendering cost without changing the visible curve.
 */
export const DEFAULT_MIN_POINT_DISTANCE = 0.75;

/**
 * Accumulates input samples for a stroke that is being drawn.
 *
 * Applies distance-based decimation: a sample is stored only if it is at least `minDistance`
 * from the previously stored one. The most recent rejected sample is remembered so the finished
 * stroke ends exactly where the input ended, rather than up to `minDistance` short of it.
 */
export class StrokeBuilder {
  readonly style: StrokeStyle;
  readonly startedAt: number;
  private readonly minDistance: number;
  private readonly accepted: StrokePoint[] = [];
  private trailing: StrokePoint | null = null;

  constructor(
    style: StrokeStyle,
    startedAt: number,
    minDistance: number = DEFAULT_MIN_POINT_DISTANCE,
  ) {
    this.style = style;
    this.startedAt = startedAt;
    this.minDistance = minDistance;
  }

  /** Stored samples, excluding a trailing sample that has not yet moved far enough. */
  get points(): readonly StrokePoint[] {
    return this.accepted;
  }

  /** Adds a sample. Returns true if it was stored, false if it was decimated. */
  add(point: StrokePoint): boolean {
    const last = this.accepted.at(-1);
    if (last !== undefined && distance(last, point) < this.minDistance) {
      this.trailing = point;
      return false;
    }
    this.accepted.push(point);
    this.trailing = null;
    return true;
  }

  /** Produces the immutable committed stroke. */
  build(id: string, layerId: string): Stroke {
    const points = this.trailing === null ? [...this.accepted] : [...this.accepted, this.trailing];
    return {
      id,
      layerId,
      startedAt: this.startedAt,
      brush: this.style.brush,
      color: this.style.color,
      width: this.style.width,
      opacity: this.style.opacity,
      points,
    };
  }
}
