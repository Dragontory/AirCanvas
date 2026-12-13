import { describe, expect, it, vi } from 'vitest';
import type { HandFrame } from '../hands/landmarks';
import { LandmarkRecorder } from '../hands/recording';
import { syntheticHand } from '../test/syntheticHand';
import { RecordingPlayer, type FrameScheduler } from './recordingPlayer';
import { RateMeter, RollingStats } from './stats';

describe('RollingStats', () => {
  it('computes nearest-rank percentiles over the most recent samples', () => {
    const stats = new RollingStats(4);
    expect(stats.percentile(50)).toBeNull();
    [10, 20, 30, 40, 50].forEach((value) => stats.add(value)); // 10 falls out
    expect(stats.count).toBe(4);
    expect(stats.percentile(50)).toBe(30);
    expect(stats.percentile(95)).toBe(50);
    expect(stats.percentile(0)).toBe(20);
    expect(stats.mean).toBe(35);
  });

  it('ignores non-finite samples and resets', () => {
    const stats = new RollingStats();
    stats.add(Number.NaN);
    stats.add(Infinity);
    expect(stats.count).toBe(0);
    stats.add(1);
    stats.reset();
    expect(stats.mean).toBeNull();
  });
});

describe('RateMeter', () => {
  it('measures a steady 30 Hz stream as 30 events per second', () => {
    const meter = new RateMeter(1000);
    let now = 0;
    for (let index = 0; index < 90; index += 1) {
      now = index * (1000 / 30);
      meter.tick(now);
    }
    expect(meter.rate(now)).toBeCloseTo(30, 0);
  });

  it('decays to zero when events stop', () => {
    const meter = new RateMeter(1000);
    meter.tick(0);
    meter.tick(33);
    expect(meter.rate(2000)).toBe(0);
  });

  it('measures streams slower than one event per window from the latest two events', () => {
    const meter = new RateMeter(1000, 5000);
    for (const time of [0, 700, 1400, 2100]) {
      meter.tick(time);
    }
    // Only the last two events fall inside a 1 s window, 700 ms apart.
    expect(meter.rate(2200)).toBeCloseTo(1000 / 700, 6);
    expect(meter.rate(3600)).toBe(0);
  });

  it('is not biased by sampling between events', () => {
    const meter = new RateMeter(1000);
    for (let time = 0; time <= 900; time += 100) {
      meter.tick(time);
    }
    expect(meter.rate(950)).toBeCloseTo(10, 6);
  });

  it('forgets everything older than the maximum interval', () => {
    const meter = new RateMeter(1000, 5000);
    meter.tick(0);
    meter.tick(4000);
    expect(meter.rate(4100)).toBeCloseTo(0.25, 6);
    meter.tick(9500);
    expect(meter.rate(9500)).toBe(0);
  });
});

function makeRecording(frameTimes: number[]) {
  const recorder = new LandmarkRecorder();
  recorder.start({
    source: 'synthetic',
    tracker: { model: 'test', delegate: null, numHands: 1 },
  });
  for (const timestamp of frameTimes) {
    recorder.add({ timestamp, imageWidth: 640, imageHeight: 480, hands: [syntheticHand()] });
  }
  return recorder.stop()!;
}

function manualScheduler() {
  let now = 0;
  let pending: (() => void) | null = null;
  const scheduler: FrameScheduler = {
    now: () => now,
    request: (callback) => {
      pending = callback;
      return 1;
    },
    cancel: () => {
      pending = null;
    },
  };
  return {
    scheduler,
    /** Advances the clock and runs the pending frame callback. */
    step(ms: number) {
      now += ms;
      const callback = pending;
      pending = null;
      callback?.();
    },
    get pending() {
      return pending !== null;
    },
  };
}

describe('RecordingPlayer', () => {
  it('emits frames on the live clock, skipping ones between display frames', () => {
    const clock = manualScheduler();
    const frames: HandFrame[] = [];
    const player = new RecordingPlayer(makeRecording([0, 10, 20, 30, 40]), {
      onFrame: (frame) => frames.push(frame),
      scheduler: clock.scheduler,
      loop: false,
    });
    clock.step(100); // start at t=100
    player.play();
    clock.step(0); // elapsed 0 → frame 0
    clock.step(25); // elapsed 25 → frames 10 and 20 due, only 20 emitted
    expect(frames.map((frame) => frame.timestamp)).toEqual([100, 120]);
    expect(frames[1]!.hands).toHaveLength(1);
  });

  it('loops, notifying so per-hand state can be reset', () => {
    const clock = manualScheduler();
    const onLoop = vi.fn();
    const frames: HandFrame[] = [];
    const player = new RecordingPlayer(makeRecording([0, 30]), {
      onFrame: (frame) => frames.push(frame),
      onLoop,
      scheduler: clock.scheduler,
    });
    player.play();
    clock.step(0);
    clock.step(40);
    clock.step(10); // past the end → loop
    expect(onLoop).toHaveBeenCalledOnce();
    expect(frames).toHaveLength(3);
    expect(player.playing).toBe(true);
  });

  it('ends when not looping, and can be stopped', () => {
    const clock = manualScheduler();
    const onEnd = vi.fn();
    const player = new RecordingPlayer(makeRecording([0, 30]), {
      onFrame: () => {},
      onEnd,
      scheduler: clock.scheduler,
      loop: false,
    });
    player.play();
    clock.step(0);
    clock.step(40);
    clock.step(10);
    expect(onEnd).toHaveBeenCalledOnce();
    expect(player.playing).toBe(false);

    player.play();
    player.stop();
    expect(clock.pending).toBe(false);
    expect(player.frameCount).toBe(2);
    expect(player.durationMs).toBe(30);
  });
});
