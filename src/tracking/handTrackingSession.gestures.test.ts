import { describe, expect, it } from 'vitest';
import { DEFAULT_GESTURE_SETTINGS } from '../gestures/settings';
import { gesturePlayback } from '../test/gesturePlayback';
import type { AnalyzedFrame } from './handTrackingSession';

function record(playback: ReturnType<typeof gesturePlayback>) {
  const frames: AnalyzedFrame[] = [];
  playback.session.frame.subscribe((frame) => {
    if (frame !== null) {
      frames.push(frame);
    }
  });
  return frames;
}

const RIGHT = { x: 0.7, y: 0.8 };
const LEFT = { x: 0.3, y: 0.8 };

describe('HandTrackingSession: gesture control', () => {
  it('publishes the gesture state with every frame, and each hand its gesture', () => {
    const playback = gesturePlayback();
    const frames = record(playback);
    playback.play([
      { pose: 'point', durationMs: 200 },
      { pose: 'pinch', durationMs: 300 },
    ]);
    const last = frames.at(-1)!;
    expect(last.control).toMatchObject({ handId: 1, state: 'drawing', gesture: 'pinch' });
    expect(last.hands[0]!.gesture).toBe('pinch');
    expect(last.hands[0]!.features.pinchRatio).toBeLessThan(0.2);
    const begins = frames.flatMap((frame) => frame.control!.events);
    expect(begins).toMatchObject([{ type: 'begin', action: 'draw' }]);
  });

  it('publishes no control while hand control is off, and ends gestures when switched off', () => {
    const playback = gesturePlayback();
    const frames = record(playback);
    playback.play([
      { pose: 'point', durationMs: 200 },
      { pose: 'pinch', durationMs: 300 },
    ]);
    expect(playback.session.store.getState().preferences.gestures).toEqual(
      DEFAULT_GESTURE_SETTINGS,
    );
    playback.session.setGestureSettings({ enabled: false });
    const before = frames.length;
    playback.play([{ pose: 'pinch', durationMs: 200 }]);
    expect(frames.slice(before).every((frame) => frame.control === null)).toBe(true);

    // Switching back on needs a fresh pinch: the held pinch does not resume drawing.
    playback.session.setGestureSettings({ enabled: true });
    const resumed = frames.length;
    playback.play([{ pose: 'pinch', durationMs: 300 }]);
    expect(frames.slice(resumed).flatMap((frame) => frame.control!.events)).toEqual([]);
    expect(frames.at(-1)!.control!.blocked).toBe('rearm');
  });

  it('applies the pinch threshold to classification and the state machine', () => {
    const playback = gesturePlayback();
    const frames = record(playback);
    playback.play([
      { pose: 'point', durationMs: 200 },
      { pose: 'loose-pinch', durationMs: 300 },
    ]);
    expect(frames.at(-1)!.control!.state).toBe('hovering');
    playback.session.setGestureSettings({ pinchThreshold: 0.5 });
    playback.play([
      { pose: 'point', durationMs: 200 },
      { pose: 'loose-pinch', durationMs: 300 },
    ]);
    expect(frames.at(-1)!.control!.state).toBe('drawing');
  });

  it('keeps control with the first hand while two hands cross', () => {
    const playback = gesturePlayback();
    const frames = record(playback);
    playback.play([
      { pose: 'point', durationMs: 200, from: RIGHT },
      {
        pose: 'pinch',
        durationMs: 900,
        to: LEFT,
        // The other hand enters and sweeps the other way, crossing the controlling hand.
        second: { pose: 'point', from: LEFT, to: RIGHT },
      },
      { pose: 'point', durationMs: 200 },
    ]);
    expect(new Set(frames.map((frame) => frame.control!.handId))).toEqual(new Set([1]));
    const events = frames.flatMap((frame) => frame.control!.events);
    expect(events.map((event) => event.type)).toEqual(['begin', 'end']);
  });

  it('hands control to the remaining hand once the controller has been gone a while', () => {
    const playback = gesturePlayback();
    const frames = record(playback);
    playback.play([
      { pose: 'point', durationMs: 200, from: RIGHT, second: { pose: 'point', from: LEFT } },
      // The right hand stays; the left hand (listed first by the tracker) leaves.
      { pose: 'point', durationMs: 800 },
    ]);
    const idOf = (handedness: string) =>
      frames[0]!.hands.find((hand) => hand.tracked.handedness === handedness)!.tracked.id;
    // The lowest id (the first hand identified) controls.
    const first = Math.min(idOf('left'), idOf('right'));
    expect(frames[0]!.control!.handId).toBe(first);
    expect(first).toBe(idOf('left'));
    // While the controller is briefly gone, it keeps control (tracking lost)...
    const gone = frames.find((frame) => frame.timestamp > 300)!;
    expect(gone.control).toMatchObject({ handId: idOf('left'), state: 'tracking-lost' });
    // ...then the remaining hand takes over.
    expect(frames.at(-1)!.control).toMatchObject({ handId: idOf('right'), state: 'hovering' });
  });

  it('centres the interaction region on the hand, in displayed coordinates', () => {
    const playback = gesturePlayback();
    expect(playback.session.centreRegionOnHand()).toBe(false);
    playback.play([{ pose: 'open-palm', durationMs: 200, from: { x: 0.35, y: 0.7 } }]);
    expect(playback.session.centreRegionOnHand()).toBe(true);
    const region = playback.session.store.getState().preferences.gestures.region;
    const palm = playback.session.frame.get()!.hands[0]!.cursor.palm;
    // The preview is mirrored by default, so the region follows the mirrored image.
    expect(region.centerX).toBeCloseTo(1 - palm.x, 9);
    expect(region.centerY).toBeCloseTo(palm.y, 9);
    playback.session.resetInteractionRegion();
    expect(playback.session.store.getState().preferences.gestures.region).toEqual(
      DEFAULT_GESTURE_SETTINGS.region,
    );
  });
});
