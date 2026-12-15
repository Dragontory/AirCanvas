import { describe, expect, it } from 'vitest';
import { PINCH_RELEASE_FACTOR, PINCH_THRESHOLD_RANGE } from '../gestures/settings';
import { mapToViewport, regionRect, toDisplayed } from '../gestures/interactionRegion';
import type { GestureKind } from '../gestures/gestures';
import type { Vec2 } from '../math/vec2';
import type { AnalyzedFrame, AnalyzedHand } from '../tracking/handTrackingSession';
import {
  CalibrationRun,
  pinchThresholdFor,
  regionFromTrace,
  REGION_TRACE_MS,
  STEP_DONE_PAUSE_MS,
  TEST_TARGETS,
  type CalibrationView,
} from './calibrationRun';

const IMAGE = { width: 1280, height: 720 };
const VIEWPORT_ASPECT = 16 / 10;

interface HandPose {
  readonly gesture?: GestureKind;
  readonly pinchRatio?: number;
  /** Palm length as a fraction of the image height. */
  readonly palmSize?: number;
  readonly palm?: Vec2;
  /** Index fingertip, unmirrored image coordinates. */
  readonly tip?: Vec2;
  readonly handedness?: 'left' | 'right';
  readonly id?: number;
}

function hand(pose: HandPose = {}): AnalyzedHand {
  const tip = pose.tip ?? { x: 0.5, y: 0.5 };
  const palm = pose.palm ?? { x: 0.5, y: 0.55 };
  return {
    tracked: { id: pose.id ?? 1, handedness: pose.handedness ?? 'left' },
    analysis: {
      pinchRatio: pose.pinchRatio ?? 0.9,
      imagePalmSize: (pose.palmSize ?? 0.18) * IMAGE.height,
      palmCenter: { ...palm, z: 0 },
      palmFacing: 0.9,
    },
    cursor: { raw: { ...tip, t: 0 }, filtered: { ...tip, t: 0 }, palm: { ...palm, t: 0 } },
    gesture: pose.gesture ?? 'open-palm',
  } as unknown as AnalyzedHand;
}

function frame(hands: readonly AnalyzedHand[], timestamp = 0): AnalyzedFrame {
  return {
    source: 'camera',
    timestamp,
    imageWidth: IMAGE.width,
    imageHeight: IMAGE.height,
    hands,
    control: null,
  };
}

/** Feeds a pose (or no hand) at 30 fps for `ms`, starting at `clock.now`. */
function feed(
  run: CalibrationRun,
  clock: { now: number },
  ms: number,
  pose: HandPose | null | ((t: number) => HandPose),
): CalibrationView {
  let view = run.view();
  const end = clock.now + ms;
  for (; clock.now < end; clock.now += 33) {
    const current = typeof pose === 'function' ? pose(clock.now) : pose;
    view = run.update(frame(current === null ? [] : [hand(current)], clock.now), clock.now);
  }
  return view;
}

function newRun() {
  return new CalibrationRun({
    mirror: true,
    region: { reach: 0.7, centerX: 0.5, centerY: 0.5 },
    viewportAspect: VIEWPORT_ASPECT,
  });
}

describe('calibration', () => {
  it('walks through every step with a cooperative hand and measures it', () => {
    const run = newRun();
    const clock = { now: 1000 };
    expect(run.step).toBe('position');

    // 1. Position: too far away first.
    let view = feed(run, clock, 300, { palmSize: 0.04 });
    expect(view.hint).toMatch(/move closer/);
    view = feed(run, clock, 900, { palmSize: 0.18 });
    expect(view.done).toBe(true);
    feed(run, clock, STEP_DONE_PAUSE_MS, { palmSize: 0.18 });
    expect(run.step).toBe('open-hand');

    // 2. Open hand: the right hand, open ratio 1.1.
    view = feed(run, clock, 300, { gesture: 'point', handedness: 'right' });
    expect(view.hint).toMatch(/Spread your fingers/);
    feed(run, clock, 1100, { gesture: 'open-palm', pinchRatio: 1.1, handedness: 'right' });
    feed(run, clock, STEP_DONE_PAUSE_MS, null);
    expect(run.step).toBe('pinch');
    expect(run.calibration.hand).toBe('right');
    expect(run.calibration.openRatio).toBeCloseTo(1.1);

    // 3. Pinch: closed ratio 0.12; a single noisy frame does not restart the hold.
    feed(run, clock, 400, { gesture: 'pinch', pinchRatio: 0.12 });
    feed(run, clock, 33, { gesture: 'pinch', pinchRatio: 0.9 });
    feed(run, clock, 400, { gesture: 'pinch', pinchRatio: 0.12 });
    expect(run.view().done).toBe(true);
    feed(run, clock, STEP_DONE_PAUSE_MS, null);
    expect(run.calibration.closedRatio).toBeCloseTo(0.12);

    // 4. Release to a relaxed 0.75: threshold between, release threshold below relaxed.
    feed(run, clock, 600, { gesture: 'point', pinchRatio: 0.75 });
    feed(run, clock, STEP_DONE_PAUSE_MS, null);
    const threshold = run.calibration.pinchThreshold!;
    expect(threshold).toBeGreaterThan(0.12 * 1.2);
    expect(threshold * PINCH_RELEASE_FACTOR).toBeLessThan(0.75);
    expect(run.step).toBe('region');

    // 5. Region: trace an ellipse in the left half of the (mirrored) picture.
    feed(run, clock, REGION_TRACE_MS + 400, (t) => ({
      tip: { x: 0.65 + 0.2 * Math.cos(t / 300), y: 0.5 + 0.25 * Math.sin(t / 300) },
    }));
    feed(run, clock, STEP_DONE_PAUSE_MS, null);
    const region = run.calibration.region!;
    // Displayed coordinates are mirrored: x = 1 − 0.65.
    expect(region.centerX).toBeCloseTo(0.35, 1);
    expect(region.centerY).toBeCloseTo(0.5, 1);
    expect(run.step).toBe('test');

    // 6. Test: reach every target through the calibrated region.
    const rect = regionRect(region, IMAGE.width / IMAGE.height, VIEWPORT_ASPECT);
    for (const target of TEST_TARGETS) {
      // The fingertip position (unmirrored) that maps onto the target.
      const displayed = { x: rect.x + target.x * rect.width, y: rect.y + target.y * rect.height };
      const tip = toDisplayed(displayed, true);
      expect(mapToViewport(toDisplayed(tip, true), rect, { width: 1, height: 1 }).x).toBeCloseTo(
        target.x,
      );
      feed(run, clock, 400, { tip });
    }
    expect(run.view().targetsHit.every(Boolean)).toBe(true);
    feed(run, clock, STEP_DONE_PAUSE_MS + 33, null);
    expect(run.step).toBe('finished');
  });

  it('measures the pinch again when pinched and open cannot be told apart', () => {
    const run = newRun();
    const clock = { now: 0 };
    run.goTo('pinch');
    feed(run, clock, 800, { pinchRatio: 0.4 }); // closed relative to the default reference (1)
    feed(run, clock, STEP_DONE_PAUSE_MS, null);
    expect(run.step).toBe('release');
    feed(run, clock, 600, { pinchRatio: 0.72 });
    expect(run.step).toBe('pinch');
    expect(run.view().notice).toMatch(/too alike/);
    expect(run.calibration.pinchThreshold).toBeNull();
  });

  it('asks for a larger trace when the hand barely moved', () => {
    const run = newRun();
    const clock = { now: 0 };
    run.goTo('region');
    feed(run, clock, REGION_TRACE_MS + 200, (t) => ({
      tip: { x: 0.5 + 0.01 * Math.cos(t / 200), y: 0.5 },
    }));
    expect(run.step).toBe('region');
    expect(run.view().notice).toMatch(/small/);
    expect(run.calibration.region).toBeNull();
  });

  it('can skip any step, leaving its setting unmeasured', () => {
    const run = newRun();
    for (let i = 0; i < 6; i += 1) {
      run.skip();
    }
    expect(run.step).toBe('finished');
    expect(run.calibration).toEqual({
      hand: null,
      openRatio: null,
      closedRatio: null,
      releasedRatio: null,
      pinchThreshold: null,
      region: null,
    });
    // The test step falls back to the current region.
    expect(run.testRegion).toEqual({ reach: 0.7, centerX: 0.5, centerY: 0.5 });
  });

  it('keeps calibrating the same hand when a second one appears', () => {
    const run = newRun();
    const clock = { now: 0 };
    run.goTo('open-hand');
    for (; clock.now < 1300; clock.now += 33) {
      run.update(
        frame(
          [
            hand({ id: 1, handedness: 'right', palmSize: 0.2, pinchRatio: 1 }),
            hand({ id: 2, handedness: 'left', palmSize: 0.1, pinchRatio: 1.4 }),
          ],
          clock.now,
        ),
        clock.now,
      );
    }
    expect(run.calibration.hand).toBe('right');
    expect(run.calibration.openRatio).toBe(1);
  });

  describe('helpers', () => {
    it('places the pinch threshold within the allowed range, or refuses', () => {
      expect(pinchThresholdFor(0.1, 0.8)).toBeCloseTo(0.1 + 0.7 / 3);
      expect(pinchThresholdFor(0.02, 0.3)).toBe(PINCH_THRESHOLD_RANGE[0]);
      expect(pinchThresholdFor(0.5, 0.6)).toBeNull();
    });

    it('fits the region inside the traced area, ignoring stray samples', () => {
      const points: Vec2[] = [];
      for (let i = 0; i < 200; i += 1) {
        points.push({
          x: 0.3 + (0.4 * ((i * 37) % 100)) / 100,
          y: 0.3 + (0.3 * ((i * 53) % 100)) / 100,
        });
      }
      points.push({ x: 0.99, y: 0.01 }); // one wild sample
      const region = regionFromTrace(points, 16 / 9, 16 / 10)!;
      const rect = regionRect(region, 16 / 9, 16 / 10);
      expect(rect.x).toBeGreaterThanOrEqual(0.3 - 0.02);
      expect(rect.x + rect.width).toBeLessThanOrEqual(0.7 + 0.02);
      expect(rect.y + rect.height).toBeLessThanOrEqual(0.6 + 0.02);
      expect(regionFromTrace(points.slice(0, 5), 16 / 9, 16 / 10)).toBeNull();
    });
  });
});
