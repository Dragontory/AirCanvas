import { LandmarkRecorder, type LandmarkRecording } from '../hands/recording';
import { HandTrackingSession } from '../tracking/handTrackingSession';
import type { FrameScheduler } from '../tracking/recordingPlayer';
import { fakeTrackingEnvironment } from './fakeTracking';
import { gestureSequence, type SequenceOptions, type SequenceStep } from './gestureFixtures';

/** A scripted gesture sequence as a landmark recording (the format the app saves and loads). */
export function gestureRecording(
  steps: readonly SequenceStep[],
  options: SequenceOptions = {},
): LandmarkRecording {
  const recorder = new LandmarkRecorder();
  recorder.start({
    source: 'synthetic',
    tracker: { model: 'synthetic gesture sequence', delegate: null, numHands: 1 },
  });
  for (const frame of gestureSequence(steps, options)) {
    recorder.add(frame);
  }
  return recorder.stop()!;
}

/**
 * Plays scripted gesture sequences through a real `HandTrackingSession` (identity, filtering,
 * gesture machine) with a manually stepped clock, so tests see exactly what the app would.
 */
export function gesturePlayback() {
  const environment = fakeTrackingEnvironment();
  let clock = 0;
  let pending: (() => void) | null = null;
  const scheduler: FrameScheduler = {
    now: () => clock,
    request: (callback) => {
      pending = callback;
      return 1;
    },
    cancel: () => {
      pending = null;
    },
  };
  const session = new HandTrackingSession({ ...environment.deps, playbackScheduler: scheduler });

  return {
    session,
    /** Plays every frame of the sequence once (no looping), then stops at the last frame. */
    play(steps: readonly SequenceStep[], options: SequenceOptions = {}): void {
      const recording = gestureRecording(steps, options);
      session.playRecording(recording, 'gestures.json');
      const start = clock;
      for (const frame of recording.frames) {
        clock = start + frame.t + 0.5;
        const run = pending;
        pending = null;
        run?.();
      }
    },
  };
}
