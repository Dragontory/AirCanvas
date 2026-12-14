import type { SignalFilter } from '../signal/filters';
import {
  createSmoothingFilter,
  DEFAULT_SMOOTHING,
  type SmoothingSettings,
} from '../signal/smoothing';
import type { TrackedHand } from './handIdentity';
import { LANDMARK, PALM_LANDMARKS } from './landmarks';

/** A point in normalised image coordinates (unmirrored, [0, 1] across width and height). */
export interface CursorPoint {
  readonly x: number;
  readonly y: number;
  /** Frame timestamp (ms). */
  readonly t: number;
}

export interface HandCursor {
  /** The index fingertip as tracked. */
  readonly raw: CursorPoint;
  /** The index fingertip after smoothing. */
  readonly filtered: CursorPoint;
  /** The palm centre (wrist and finger bases) after smoothing: the grip point for panning. */
  readonly palm: CursorPoint;
  /** Recent positions, oldest first (for the developer overlay). */
  readonly rawTrail: readonly CursorPoint[];
  readonly filteredTrail: readonly CursorPoint[];
}

export interface HandCursorOptions {
  /** How much history the trails keep. */
  readonly trailMs: number;
  /** A gap longer than this restarts the hand's filter instead of gliding across it. */
  readonly resetGapMs: number;
}

export const DEFAULT_HAND_CURSOR_OPTIONS: HandCursorOptions = { trailMs: 1000, resetGapMs: 250 };

interface CursorState {
  readonly filter: SignalFilter;
  readonly palmFilter: SignalFilter;
  lastTime: number;
  rawTrail: CursorPoint[];
  filteredTrail: CursorPoint[];
}

function trim(trail: CursorPoint[], now: number, keepMs: number): CursorPoint[] {
  let first = 0;
  while (first < trail.length && now - trail[first]!.t > keepMs) {
    first += 1;
  }
  return first === 0 ? trail : trail.slice(first);
}

/**
 * Smooths each tracked hand's cursor (its index fingertip) with its own filter, keyed by the
 * hand's stable id.
 *
 * Filtering happens in image-height units — x scaled by the aspect ratio — so a filter behaves
 * the same horizontally and vertically, and speeds are in image heights per second (H/s), the
 * units the smoothing presets are tuned in.
 */
export class HandCursorTracker {
  private readonly options: HandCursorOptions;
  private settings: SmoothingSettings;
  private states = new Map<number, CursorState>();

  constructor(
    settings: SmoothingSettings = DEFAULT_SMOOTHING,
    options: Partial<HandCursorOptions> = {},
  ) {
    this.settings = settings;
    this.options = { ...DEFAULT_HAND_CURSOR_OPTIONS, ...options };
  }

  /** Changes the filter; every hand restarts from its next sample. */
  setSettings(settings: SmoothingSettings): void {
    this.settings = settings;
    this.reset();
  }

  reset(): void {
    this.states.clear();
  }

  /**
   * Filters the cursors of the hands in one frame. Hands that are absent keep their state until
   * the gap exceeds `resetGapMs`; then their state is dropped.
   */
  update(
    hands: readonly TrackedHand[],
    timestamp: number,
    imageWidth: number,
    imageHeight: number,
  ): Map<number, HandCursor> {
    const aspect = imageHeight > 0 ? imageWidth / imageHeight : 1;
    const result = new Map<number, HandCursor>();
    const seen = new Set<number>();
    for (const hand of hands) {
      const tip = hand.observation.landmarks[LANDMARK.indexTip];
      if (tip === undefined) {
        continue;
      }
      seen.add(hand.id);
      let state = this.states.get(hand.id);
      if (
        state !== undefined &&
        (timestamp < state.lastTime || timestamp - state.lastTime > this.options.resetGapMs)
      ) {
        state = undefined; // Time went backwards (looped playback) or the hand was gone too long.
      }
      if (state === undefined) {
        state = {
          filter: createSmoothingFilter(this.settings),
          palmFilter: createSmoothingFilter(this.settings),
          lastTime: timestamp,
          rawTrail: [],
          filteredTrail: [],
        };
        this.states.set(hand.id, state);
      }
      state.lastTime = timestamp;
      const [fx, fy] = state.filter.filter([tip.x * aspect, tip.y], timestamp);
      const raw: CursorPoint = { x: tip.x, y: tip.y, t: timestamp };
      const filtered: CursorPoint = { x: fx! / aspect, y: fy!, t: timestamp };
      const palmPoints = PALM_LANDMARKS.map((index) => hand.observation.landmarks[index]);
      let palmX = 0;
      let palmY = 0;
      for (const point of palmPoints) {
        palmX += point?.x ?? tip.x;
        palmY += point?.y ?? tip.y;
      }
      const [px, py] = state.palmFilter.filter(
        [(palmX / palmPoints.length) * aspect, palmY / palmPoints.length],
        timestamp,
      );
      const palm: CursorPoint = { x: px! / aspect, y: py!, t: timestamp };
      state.rawTrail = trim([...state.rawTrail, raw], timestamp, this.options.trailMs);
      state.filteredTrail = trim(
        [...state.filteredTrail, filtered],
        timestamp,
        this.options.trailMs,
      );
      result.set(hand.id, {
        raw,
        filtered,
        palm,
        rawTrail: state.rawTrail,
        filteredTrail: state.filteredTrail,
      });
    }
    for (const [id, state] of this.states) {
      if (!seen.has(id) && timestamp - state.lastTime > this.options.resetGapMs) {
        this.states.delete(id);
      }
    }
    return result;
  }
}
