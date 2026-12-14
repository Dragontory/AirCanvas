import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../math/random';
import { gaussian } from '../signal/benchmark/scenarios';
import { syntheticHand, translateHand } from '../test/syntheticHand';
import { HandCursorTracker } from './handCursor';
import { HandIdentityTracker, type TrackedHand } from './handIdentity';
import { LANDMARK, type HandObservation } from './landmarks';

const WIDTH = 1280;
const HEIGHT = 720;

/** Feeds frames through identity tracking; returns the tracked hands per frame. */
function track(frames: readonly (readonly HandObservation[])[], times: readonly number[]) {
  const identity = new HandIdentityTracker();
  return frames.map(
    (hands, index) =>
      identity.update({ timestamp: times[index]!, imageWidth: WIDTH, imageHeight: HEIGHT, hands })
        .hands,
  );
}

const tipOf = (hand: TrackedHand) => hand.observation.landmarks[LANDMARK.indexTip]!;

describe('HandCursorTracker', () => {
  it('passes the first sample through and smooths a jittery, still fingertip', () => {
    const normal = gaussian(mulberry32(4));
    const base = syntheticHand();
    const times = Array.from({ length: 60 }, (_, index) => index * 33);
    const frames = times.map(() => [translateHand(base, normal() * 0.002, normal() * 0.002)]);
    const tracker = new HandCursorTracker({ kind: 'one-euro', strength: 0.5 });
    let rawSpread = 0;
    let filteredSpread = 0;
    const target = base.landmarks[LANDMARK.indexTip]!;
    track(frames, times).forEach((hands, index) => {
      const cursor = tracker.update(hands, times[index]!, WIDTH, HEIGHT).get(hands[0]!.id)!;
      if (index === 0) {
        expect(cursor.filtered.x).toBe(cursor.raw.x);
      } else if (index >= 15) {
        rawSpread += (cursor.raw.x - target.x) ** 2;
        filteredSpread += (cursor.filtered.x - target.x) ** 2;
      }
    });
    expect(Math.sqrt(filteredSpread / rawSpread)).toBeLessThan(0.5);
  });

  it('reports positions in normalised image coordinates with smoothing off', () => {
    const tracker = new HandCursorTracker({ kind: 'off', strength: 0.5 });
    const [hands] = track([[syntheticHand()]], [0]);
    const cursor = tracker.update(hands!, 0, WIDTH, HEIGHT).get(hands![0]!.id)!;
    const tip = tipOf(hands![0]!);
    expect(cursor.raw).toEqual({ x: tip.x, y: tip.y, t: 0 });
    // Filtering runs in image-height units (x × aspect), so allow for the round trip.
    expect(cursor.filtered.x).toBeCloseTo(cursor.raw.x, 12);
    expect(cursor.filtered.y).toBe(cursor.raw.y);
  });

  it('filters in image-height units, so horizontal and vertical motion behave alike', () => {
    const lagFor = (dx: number, dy: number) => {
      const times = Array.from({ length: 20 }, (_, index) => index * 33);
      const frames = times.map((_, index) => [
        translateHand(syntheticHand(), (dx * index) / (WIDTH / HEIGHT), dy * index),
      ]);
      const tracker = new HandCursorTracker({ kind: 'ema', strength: 0.5 });
      let cursor = null as ReturnType<HandCursorTracker['update']> | null;
      const tracked = track(frames, times);
      tracked.forEach((hands, index) => {
        cursor = tracker.update(hands, times[index]!, WIDTH, HEIGHT);
      });
      const last = [...cursor!.values()][0]!;
      // Distance behind, in image heights.
      return Math.hypot(
        (last.raw.x - last.filtered.x) * (WIDTH / HEIGHT),
        last.raw.y - last.filtered.y,
      );
    };
    expect(lagFor(0.01, 0)).toBeCloseTo(lagFor(0, 0.01), 12);
  });

  it('also filters the palm centre, the grip point for panning', () => {
    const tracker = new HandCursorTracker({ kind: 'off', strength: 0.5 });
    const [hands] = track([[syntheticHand()]], [0]);
    const cursor = tracker.update(hands!, 0, WIDTH, HEIGHT).get(hands![0]!.id)!;
    const landmarks = hands![0]!.observation.landmarks;
    const expected = [0, 5, 9, 13, 17].reduce(
      (sum, index) => ({
        x: sum.x + landmarks[index]!.x / 5,
        y: sum.y + landmarks[index]!.y / 5,
      }),
      { x: 0, y: 0 },
    );
    expect(cursor.palm.x).toBeCloseTo(expected.x, 12);
    expect(cursor.palm.y).toBeCloseTo(expected.y, 12);
  });

  it('keeps only the recent trail', () => {
    const tracker = new HandCursorTracker(undefined, { trailMs: 100 });
    const times = [0, 40, 80, 120, 160];
    const tracked = track(
      times.map(() => [syntheticHand()]),
      times,
    );
    let trail: readonly { t: number }[] = [];
    tracked.forEach((hands, index) => {
      trail = tracker.update(hands, times[index]!, WIDTH, HEIGHT).get(1)!.rawTrail;
    });
    expect(trail.map((point) => point.t)).toEqual([80, 120, 160]);
  });

  it('restarts a hand after a long gap or when time goes backwards', () => {
    const tracker = new HandCursorTracker({ kind: 'ema', strength: 1 });
    const hand = (dx: number) => translateHand(syntheticHand(), dx, 0);
    const identity = new HandIdentityTracker({ lostTimeoutMs: 10_000 });
    const step = (dx: number, t: number) =>
      tracker
        .update(
          identity.update({
            timestamp: t,
            imageWidth: WIDTH,
            imageHeight: HEIGHT,
            hands: [hand(dx)],
          }).hands,
          t,
          WIDTH,
          HEIGHT,
        )
        .get(1)!;
    step(0, 0);
    expect(step(0.05, 33).filtered.x).not.toBe(step(0.05, 33).raw.x);
    const afterGap = step(0.1, 500);
    expect(afterGap.filtered.x).toBe(afterGap.raw.x);
    expect(afterGap.rawTrail).toHaveLength(1);
    step(0.12, 533);
    const rewound = step(0.2, 100);
    expect(rewound.filtered.x).toBe(rewound.raw.x);
  });

  it('keeps separate filters per hand and restarts all of them when the settings change', () => {
    const tracker = new HandCursorTracker({ kind: 'ema', strength: 1 });
    const left = syntheticHand({ handedness: 'left', wrist: { x: 0.3, y: 0.8 } });
    const right = syntheticHand({ handedness: 'right', wrist: { x: 0.7, y: 0.8 } });
    const times = [0, 33];
    const tracked = track(
      [
        [left, right],
        [translateHand(left, 0.02, 0), right],
      ],
      times,
    );
    tracker.update(tracked[0]!, 0, WIDTH, HEIGHT);
    const second = tracker.update(tracked[1]!, 33, WIDTH, HEIGHT);
    const moved = [...second.values()].find((cursor) => cursor.raw.x !== cursor.filtered.x);
    const still = [...second.values()].find((cursor) => cursor.raw.x === cursor.filtered.x);
    expect(moved).toBeDefined();
    expect(still).toBeDefined();
    tracker.setSettings({ kind: 'ema', strength: 0.2 });
    const restarted = tracker.update(tracked[1]!, 66, WIDTH, HEIGHT);
    for (const cursor of restarted.values()) {
      expect(cursor.filtered.x).toBe(cursor.raw.x);
    }
  });
});
