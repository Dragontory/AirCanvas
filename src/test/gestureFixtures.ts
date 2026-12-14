import { gestureFeatures, type GestureFeatures } from '../gestures/features';
import { analyzeHand } from '../hands/handModel';
import type { Handedness, HandFrame, HandObservation } from '../hands/landmarks';
import type { Vec2 } from '../math/vec2';
import { syntheticHand, type SyntheticHandOptions } from './syntheticHand';

/**
 * Named synthetic hand poses and scripted gesture sequences, for gesture tests that cannot use
 * a camera. Every pose is checked against the classifier in `gestures/classifier.test.ts`.
 */
export type Pose =
  'point' | 'pinch' | 'loose-pinch' | 'two-finger' | 'fist' | 'open-palm' | 'thumbs-up' | 'three';

export const POSES: Readonly<Record<Pose, SyntheticHandOptions>> = {
  point: { curls: { thumb: 1, middle: 1, ring: 1, pinky: 1 } },
  // Thumb tip 1 cm from the index tip: about 0.11 palm sizes.
  pinch: { curls: { middle: 1, ring: 1, pinky: 1 }, pinchGap: 0.01 },
  // 4 cm: about 0.44 palm sizes, between the default engage (0.35) and release (0.49) thresholds.
  'loose-pinch': { curls: { middle: 1, ring: 1, pinky: 1 }, pinchGap: 0.04 },
  'two-finger': { curls: { thumb: 1, ring: 1, pinky: 1 } },
  fist: { curls: { thumb: 1, index: 1, middle: 1, ring: 1, pinky: 1 } },
  'open-palm': {},
  'thumbs-up': { curls: { index: 1, middle: 1, ring: 1, pinky: 1 } },
  // Index, middle and ring extended: matches no gesture.
  three: { curls: { thumb: 1, pinky: 1 } },
};

export const FIXTURE_WIDTH = 1280;
export const FIXTURE_HEIGHT = 720;
/**
 * Normalised image widths per metre. With this scale the hand spans about 45% of the image
 * height, as at arm's length from a webcam, so the fingertip stays inside the image.
 */
export const FIXTURE_SCALE = 1.5;

export interface PoseOptions {
  /** Normalised image position of the wrist. */
  readonly wrist?: Vec2;
  readonly handedness?: Handedness;
  readonly score?: number;
}

export function poseHand(pose: Pose, options: PoseOptions = {}): HandObservation {
  return syntheticHand({
    ...POSES[pose],
    ...(options.wrist === undefined ? {} : { wrist: options.wrist }),
    ...(options.handedness === undefined ? {} : { handedness: options.handedness }),
    ...(options.score === undefined ? {} : { score: options.score }),
    scale: FIXTURE_SCALE,
    aspect: FIXTURE_WIDTH / FIXTURE_HEIGHT,
  });
}

/** The gesture features of a pose, as the session computes them. */
export function poseFeatures(pose: Pose, options: PoseOptions = {}): GestureFeatures {
  const hand = poseHand(pose, options);
  return gestureFeatures(
    hand,
    analyzeHand(hand, FIXTURE_WIDTH, FIXTURE_HEIGHT),
    FIXTURE_WIDTH,
    FIXTURE_HEIGHT,
  );
}

/** One step of a scripted sequence. */
export interface SequenceStep {
  /** The pose held during this step, or null for "hand not visible". */
  readonly pose: Pose | null;
  readonly durationMs: number;
  /** Wrist position at the start of the step (default: where the previous step ended). */
  readonly from?: Vec2;
  /** Wrist position at the end of the step (default: `from`): the hand moves linearly. */
  readonly to?: Vec2;
  readonly score?: number;
  /** A second (left) hand in view during this step, listed first in the tracker's result. */
  readonly second?: { readonly pose: Pose; readonly from: Vec2; readonly to?: Vec2 };
}

export interface SequenceOptions {
  readonly fps?: number;
  readonly startTime?: number;
}

/**
 * Builds tracker frames for a scripted gesture sequence at a fixed frame rate. Frames during a
 * `pose: null` step contain no hands, as when the tracker loses the hand.
 */
export function gestureSequence(
  steps: readonly SequenceStep[],
  options: SequenceOptions = {},
): HandFrame[] {
  const interval = 1000 / (options.fps ?? 30);
  const frames: HandFrame[] = [];
  let stepStart = options.startTime ?? 0;
  let position: Vec2 = { x: 0.5, y: 0.8 };
  let time = stepStart;
  for (const step of steps) {
    const from = step.from ?? position;
    const to = step.to ?? from;
    const stepEnd = stepStart + step.durationMs;
    while (time < stepEnd - 1e-9) {
      const u = step.durationMs > 0 ? (time - stepStart) / step.durationMs : 0;
      const wrist = { x: from.x + (to.x - from.x) * u, y: from.y + (to.y - from.y) * u };
      const hands =
        step.pose === null
          ? []
          : [
              poseHand(step.pose, {
                wrist,
                ...(step.score === undefined ? {} : { score: step.score }),
              }),
            ];
      if (step.second !== undefined) {
        const { pose, from: start, to: end = start } = step.second;
        hands.unshift(
          poseHand(pose, {
            wrist: { x: start.x + (end.x - start.x) * u, y: start.y + (end.y - start.y) * u },
            handedness: 'left',
          }),
        );
      }
      frames.push({
        timestamp: time,
        imageWidth: FIXTURE_WIDTH,
        imageHeight: FIXTURE_HEIGHT,
        hands,
      });
      time += interval;
    }
    position = to;
    stepStart = stepEnd;
  }
  return frames;
}
