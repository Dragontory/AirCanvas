import { PINCH_RELEASE_FACTOR, PINCH_THRESHOLD_RANGE } from '../gestures/settings';
import {
  REACH_RANGE,
  mapToViewport,
  regionRect,
  toDisplayed,
  type RegionSettings,
} from '../gestures/interactionRegion';
import type { Handedness } from '../hands/landmarks';
import { clamp } from '../math/scalar';
import type { Vec2 } from '../math/vec2';
import type { AnalyzedFrame, AnalyzedHand } from '../tracking/handTrackingSession';

/**
 * The calibration wizard's logic, independent of React and the camera: it is fed analysed
 * frames and reports what to show. See `docs/gesture-recognition.md` (Calibration).
 *
 * 1. position   the hand is in view, at a workable distance, for a moment
 * 2. open-hand  an open palm held towards the camera: which hand draws, and its open pinch ratio
 * 3. pinch      thumb and index held together: the closed pinch ratio
 * 4. release    the pinch let go: the relaxed ratio; the pinch threshold is set between the two
 * 5. region     the finger moved around the comfortable area: the interaction region
 * 6. test       the cursor (with the new region) reaches targets in the corners of the canvas
 *
 * Every step can be skipped; a skipped step leaves its setting as it was. The thresholds below
 * are initial values chosen from hand geometry, not measured accuracy figures.
 */

export type CalibrationStepId = 'position' | 'open-hand' | 'pinch' | 'release' | 'region' | 'test';

export const CALIBRATION_STEPS: readonly CalibrationStepId[] = [
  'position',
  'open-hand',
  'pinch',
  'release',
  'region',
  'test',
];

/** Palm length (wrist to middle-finger base) as a fraction of the image height. */
export const PALM_SIZE_RANGE = [0.07, 0.36] as const;
/** The palm centre must be this far from the image edges. */
const EDGE_MARGIN = 0.08;
const POSITION_HOLD_MS = 800;
const OPEN_HOLD_MS = 1000;
const PINCH_HOLD_MS = 700;
const RELEASE_HOLD_MS = 500;
/** Hand-visible time spent tracing the comfortable area. */
export const REGION_TRACE_MS = 5000;
/** The traced area must span at least this much of the image (each axis). */
const MIN_TRACE_SPAN = 0.12;
/** How long the result of a step stays on screen before the next one starts. */
export const STEP_DONE_PAUSE_MS = 700;
/** A gap without the hand restarts a hold. */
const HOLD_GAP_MS = 200;

/** Test targets, in normalised canvas coordinates. */
export const TEST_TARGETS: readonly Vec2[] = [
  { x: 0.14, y: 0.18 },
  { x: 0.86, y: 0.2 },
  { x: 0.84, y: 0.82 },
  { x: 0.16, y: 0.8 },
  { x: 0.5, y: 0.5 },
];
/** Target radius as a fraction of the canvas height. */
export const TEST_TARGET_RADIUS = 0.09;
const TEST_DWELL_MS = 300;

export interface CalibrationResult {
  readonly hand: Handedness | null;
  readonly openRatio: number | null;
  readonly closedRatio: number | null;
  readonly releasedRatio: number | null;
  readonly pinchThreshold: number | null;
  readonly region: RegionSettings | null;
}

const EMPTY_RESULT: CalibrationResult = {
  hand: null,
  openRatio: null,
  closedRatio: null,
  releasedRatio: null,
  pinchThreshold: null,
  region: null,
};

export interface CalibrationView {
  readonly step: CalibrationStepId | 'finished';
  /** 0–1: how far the current hold or trace has got. */
  readonly progress: number;
  /** The step has its measurement and the next one starts shortly. */
  readonly done: boolean;
  /** What to do differently, if anything ("Move closer"…). */
  readonly hint: string | null;
  /** Why the step is being repeated, until it succeeds. */
  readonly notice: string | null;
  readonly handVisible: boolean;
  /** Test step: the cursor in normalised canvas coordinates (null without a hand). */
  readonly cursor: Vec2 | null;
  /** Test step: which targets have been reached. */
  readonly targetsHit: readonly boolean[];
  /** Region step: the traced points so far (displayed image coordinates), for drawing. */
  readonly trace: readonly Vec2[];
  readonly result: CalibrationResult;
}

export interface CalibrationOptions {
  readonly mirror: boolean;
  /** The region in use now (kept if the region step is skipped). */
  readonly region: RegionSettings;
  /** Width / height of the drawing viewport (the region has this shape). */
  readonly viewportAspect: number;
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export function percentile(values: readonly number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const index = clamp(Math.round(fraction * (sorted.length - 1)), 0, sorted.length - 1);
  return sorted[index]!;
}

/**
 * The pinch threshold between a held pinch (`closed`) and a relaxed hand (`released`), both in
 * palm sizes: a third of the way up from closed, low enough that the release threshold
 * (threshold × {@link PINCH_RELEASE_FACTOR}) is still clearly below the relaxed hand. Null when the
 * two are too close to tell apart reliably.
 */
export function pinchThresholdFor(closed: number, released: number): number | null {
  let threshold = closed + (released - closed) / 3;
  threshold = Math.min(threshold, (0.9 * released) / PINCH_RELEASE_FACTOR);
  if (threshold < closed * 1.2 + 0.02) {
    return null;
  }
  return clamp(threshold, PINCH_THRESHOLD_RANGE[0], PINCH_THRESHOLD_RANGE[1]);
}

/**
 * The interaction region that fits inside the traced area (5th to 95th percentile of the finger
 * positions, so a stray sample does not stretch it), centred on it. Null when the trace is too
 * small to be a deliberate movement.
 */
export function regionFromTrace(
  points: readonly Vec2[],
  imageAspect: number,
  viewportAspect: number,
): RegionSettings | null {
  if (points.length < 10) {
    return null;
  }
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = percentile(xs, 0.05);
  const maxX = percentile(xs, 0.95);
  const minY = percentile(ys, 0.05);
  const maxY = percentile(ys, 0.95);
  if (maxX - minX < MIN_TRACE_SPAN && maxY - minY < MIN_TRACE_SPAN) {
    return null;
  }
  // Region size is proportional to reach: measure it at reach 1, then scale to fit the trace.
  const full = regionRect({ reach: 1, centerX: 0.5, centerY: 0.5 }, imageAspect, viewportAspect);
  const reach = clamp(
    Math.min((maxX - minX) / full.width, (maxY - minY) / full.height),
    REACH_RANGE[0],
    REACH_RANGE[1],
  );
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return {
    reach: round(reach),
    centerX: round((minX + maxX) / 2),
    centerY: round((minY + maxY) / 2),
  };
}

/**
 * A condition that must hold for a while. Lapses shorter than {@link HOLD_GAP_MS} (a frame
 * misclassified, the hand lost for an instant) pause the hold instead of restarting it.
 */
class Hold {
  private since: number | null = null;
  private lastOk = -Infinity;
  samples: number[] = [];

  /** Returns progress 0–1. */
  update(ok: boolean, now: number, duration: number, sample?: number): number {
    if (ok) {
      // A gap, or time running backwards (a recording that loops), restarts the hold.
      if (this.since === null || now - this.lastOk > HOLD_GAP_MS || now < this.lastOk) {
        this.since = now;
        this.samples = [];
      }
      this.lastOk = now;
      if (sample !== undefined) {
        this.samples.push(sample);
      }
    } else if (this.since !== null && now - this.lastOk > HOLD_GAP_MS) {
      this.since = null;
      this.samples = [];
    }
    return this.since === null ? 0 : clamp((this.lastOk - this.since) / duration, 0, 1);
  }

  reset(): void {
    this.since = null;
    this.lastOk = -Infinity;
    this.samples = [];
  }
}

export class CalibrationRun {
  private index = 0;
  private result: CalibrationResult = EMPTY_RESULT;
  private readonly hold = new Hold();
  private handId: number | null = null;
  private doneAt: number | null = null;
  private hint: string | null = null;
  private notice: string | null = null;
  private progress = 0;
  private trace: Vec2[] = [];
  private traceTime = 0;
  private lastTraceAt: number | null = null;
  private cursor: Vec2 | null = null;
  private targetsHit: boolean[] = TEST_TARGETS.map(() => false);
  private targetSince: number | null = null;
  private imageAspect = 4 / 3;
  private readonly options: CalibrationOptions;

  constructor(options: CalibrationOptions) {
    this.options = options;
  }

  get step(): CalibrationStepId | 'finished' {
    return CALIBRATION_STEPS[this.index] ?? 'finished';
  }

  get calibration(): CalibrationResult {
    return this.result;
  }

  /** The region the test step uses: the calibrated one, or the current one if skipped. */
  get testRegion(): RegionSettings {
    return this.result.region ?? this.options.region;
  }

  view(): CalibrationView {
    return {
      step: this.step,
      progress: this.progress,
      done: this.doneAt !== null,
      hint: this.hint,
      notice: this.notice,
      handVisible: this.handId !== null,
      cursor: this.cursor,
      targetsHit: this.targetsHit,
      trace: this.trace,
      result: this.result,
    };
  }

  /** Moves on without measuring (the step's setting stays as it was). */
  skip(): void {
    this.advance();
  }

  /** Goes back to the start of a step (the measurement is retaken). */
  goTo(step: CalibrationStepId): void {
    this.index = CALIBRATION_STEPS.indexOf(step);
    this.resetStep();
  }

  /** `now`: the frame's timestamp (ms), the clock the gesture machine also uses. */
  update(frame: AnalyzedFrame | null, now: number): CalibrationView {
    if (frame !== null && frame.imageHeight > 0) {
      this.imageAspect = frame.imageWidth / frame.imageHeight;
    }
    if (this.doneAt !== null) {
      if (now - this.doneAt >= STEP_DONE_PAUSE_MS || now < this.doneAt) {
        this.advance();
      } else {
        return this.view();
      }
    }
    const hand = this.pickHand(frame);
    this.handId = hand?.tracked.id ?? null;
    switch (this.step) {
      case 'position':
        this.position(frame, hand, now);
        break;
      case 'open-hand':
        this.openHand(hand, now);
        break;
      case 'pinch':
        this.pinch(hand, now);
        break;
      case 'release':
        this.release(hand, now);
        break;
      case 'region':
        this.region(hand, now);
        break;
      case 'test':
        this.test(hand, now);
        break;
      case 'finished':
        break;
    }
    return this.view();
  }

  // --- Steps ------------------------------------------------------------------------------------

  private position(frame: AnalyzedFrame | null, hand: AnalyzedHand | null, now: number): void {
    if (frame === null || hand === null) {
      this.hint = null;
      this.progress = this.hold.update(false, now, POSITION_HOLD_MS);
      return;
    }
    const size = hand.analysis.imagePalmSize / Math.max(1, frame.imageHeight);
    const palm = hand.analysis.palmCenter;
    let hint: string | null = null;
    if (size < PALM_SIZE_RANGE[0]) {
      hint = 'Your hand looks small: move closer to the camera.';
    } else if (size > PALM_SIZE_RANGE[1]) {
      hint = 'Your hand is very close: move back a little.';
    } else if (
      palm.x < EDGE_MARGIN ||
      palm.x > 1 - EDGE_MARGIN ||
      palm.y < EDGE_MARGIN ||
      palm.y > 1 - EDGE_MARGIN
    ) {
      hint = 'Bring your hand towards the middle of the picture.';
    }
    this.hint = hint;
    this.progress = this.hold.update(hint === null, now, POSITION_HOLD_MS);
    if (this.progress >= 1) {
      this.finishStep(now);
    }
  }

  private openHand(hand: AnalyzedHand | null, now: number): void {
    const open = hand !== null && hand.gesture === 'open-palm' && hand.analysis.palmFacing > 0.4;
    this.hint =
      hand !== null && !open ? 'Spread your fingers with your palm towards the camera.' : null;
    this.progress = this.hold.update(open, now, OPEN_HOLD_MS, hand?.analysis.pinchRatio);
    if (this.progress >= 1 && hand !== null) {
      this.result = {
        ...this.result,
        hand: hand.tracked.handedness,
        openRatio: median(this.hold.samples),
      };
      this.finishStep(now);
    }
  }

  private pinch(hand: AnalyzedHand | null, now: number): void {
    const reference = this.result.openRatio ?? 1;
    const ratio = hand?.analysis.pinchRatio ?? Infinity;
    const closed = hand !== null && ratio < reference * 0.55;
    this.hint =
      hand !== null && !closed ? 'Touch the tips of your thumb and index finger together.' : null;
    this.progress = this.hold.update(closed, now, PINCH_HOLD_MS, ratio);
    if (this.progress >= 1) {
      this.result = { ...this.result, closedRatio: median(this.hold.samples) };
      this.finishStep(now);
    }
  }

  private release(hand: AnalyzedHand | null, now: number): void {
    const closed = this.result.closedRatio;
    const reference = this.result.openRatio ?? 1;
    const ratio = hand?.analysis.pinchRatio ?? -Infinity;
    const floor = closed === null ? reference * 0.6 : closed + (reference - closed) * 0.5;
    const released = hand !== null && ratio > floor;
    this.hint = hand !== null && !released ? 'Let go of the pinch and relax your hand.' : null;
    this.progress = this.hold.update(released, now, RELEASE_HOLD_MS, ratio);
    if (this.progress < 1) {
      return;
    }
    const releasedRatio = median(this.hold.samples);
    const threshold = closed === null ? null : pinchThresholdFor(closed, releasedRatio);
    if (closed !== null && threshold === null) {
      // Too close together to separate reliably: measure the pinch again.
      this.goTo('pinch');
      this.notice = 'Pinch and open looked too alike. Pinch firmly, then open your hand fully.';
      return;
    }
    this.result = { ...this.result, releasedRatio, pinchThreshold: threshold };
    this.finishStep(now);
  }

  private region(hand: AnalyzedHand | null, now: number): void {
    if (hand === null) {
      this.lastTraceAt = null;
      this.hint = null;
      return;
    }
    if (this.lastTraceAt !== null) {
      this.traceTime += clamp(now - this.lastTraceAt, 0, 100);
    }
    this.lastTraceAt = now;
    this.trace.push(toDisplayed(hand.cursor.raw, this.options.mirror));
    this.progress = clamp(this.traceTime / REGION_TRACE_MS, 0, 1);
    if (this.progress < 1) {
      return;
    }
    const region = regionFromTrace(this.trace, this.imageAspect, this.options.viewportAspect);
    if (region === null) {
      this.resetStep();
      this.notice =
        'That area was small. Trace the edges you can reach comfortably, in a big loop.';
      return;
    }
    this.result = { ...this.result, region };
    this.finishStep(now);
  }

  private test(hand: AnalyzedHand | null, now: number): void {
    if (hand === null) {
      this.cursor = null;
      this.targetSince = null;
      return;
    }
    const rect = regionRect(this.testRegion, this.imageAspect, this.options.viewportAspect);
    const displayed = toDisplayed(hand.cursor.filtered, this.options.mirror);
    this.cursor = mapToViewport(displayed, rect, { width: 1, height: 1 });
    const next = this.targetsHit.indexOf(false);
    const target = TEST_TARGETS[next];
    if (target === undefined) {
      return;
    }
    const aspect = this.options.viewportAspect;
    const distance = Math.hypot((this.cursor.x - target.x) * aspect, this.cursor.y - target.y);
    if (distance > TEST_TARGET_RADIUS) {
      this.targetSince = null;
      return;
    }
    this.targetSince ??= now;
    if (now - this.targetSince >= TEST_DWELL_MS) {
      this.targetsHit = this.targetsHit.map((hit, index) => hit || index === next);
      this.targetSince = null;
      this.progress = this.targetsHit.filter(Boolean).length / TEST_TARGETS.length;
      if (this.targetsHit.every(Boolean)) {
        this.finishStep(now);
      }
    }
  }

  // --- Helpers ----------------------------------------------------------------------------------

  /** The hand being calibrated: the one seen so far if still there, else the most prominent. */
  private pickHand(frame: AnalyzedFrame | null): AnalyzedHand | null {
    const hands = frame?.hands ?? [];
    if (hands.length === 0) {
      return null;
    }
    const same = hands.find((hand) => hand.tracked.id === this.handId);
    if (same !== undefined) {
      return same;
    }
    const wanted = this.result.hand;
    const candidates =
      wanted === null ? hands : hands.filter((hand) => hand.tracked.handedness === wanted);
    const pool = candidates.length > 0 ? candidates : hands;
    return pool.reduce((best, hand) =>
      hand.analysis.imagePalmSize > best.analysis.imagePalmSize ? hand : best,
    );
  }

  private finishStep(now: number): void {
    this.doneAt = now;
    this.progress = 1;
    this.hint = null;
    this.notice = null;
  }

  private advance(): void {
    this.index = Math.min(this.index + 1, CALIBRATION_STEPS.length);
    this.resetStep();
    this.notice = null;
  }

  private resetStep(): void {
    this.doneAt = null;
    this.hint = null;
    this.progress = 0;
    this.hold.reset();
    this.trace = [];
    this.traceTime = 0;
    this.lastTraceAt = null;
    this.cursor = null;
    this.targetsHit = TEST_TARGETS.map(() => false);
    this.targetSince = null;
  }
}
