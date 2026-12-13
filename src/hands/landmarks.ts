import type { Vec3 } from '../math/vec3';

/**
 * MediaPipe's 21-point hand topology. Index 0 is the wrist; each finger has four points from its
 * base joint to its tip.
 */
export const LANDMARK_COUNT = 21;

export const LANDMARK_NAMES = [
  'Wrist',
  'Thumb CMC',
  'Thumb MCP',
  'Thumb IP',
  'Thumb tip',
  'Index MCP',
  'Index PIP',
  'Index DIP',
  'Index tip',
  'Middle MCP',
  'Middle PIP',
  'Middle DIP',
  'Middle tip',
  'Ring MCP',
  'Ring PIP',
  'Ring DIP',
  'Ring tip',
  'Pinky MCP',
  'Pinky PIP',
  'Pinky DIP',
  'Pinky tip',
] as const;

export const LANDMARK = {
  wrist: 0,
  thumbCmc: 1,
  thumbMcp: 2,
  thumbIp: 3,
  thumbTip: 4,
  indexMcp: 5,
  indexPip: 6,
  indexDip: 7,
  indexTip: 8,
  middleMcp: 9,
  middlePip: 10,
  middleDip: 11,
  middleTip: 12,
  ringMcp: 13,
  ringPip: 14,
  ringDip: 15,
  ringTip: 16,
  pinkyMcp: 17,
  pinkyPip: 18,
  pinkyDip: 19,
  pinkyTip: 20,
} as const;

export type FingerName = 'thumb' | 'index' | 'middle' | 'ring' | 'pinky';

export const FINGER_NAMES: readonly FingerName[] = ['thumb', 'index', 'middle', 'ring', 'pinky'];

/** The four landmark indices of each finger, base to tip. */
export const FINGER_LANDMARKS: Readonly<
  Record<FingerName, readonly [number, number, number, number]>
> = {
  thumb: [1, 2, 3, 4],
  index: [5, 6, 7, 8],
  middle: [9, 10, 11, 12],
  ring: [13, 14, 15, 16],
  pinky: [17, 18, 19, 20],
};

export const FINGERTIPS: readonly number[] = [4, 8, 12, 16, 20];

/** Wrist plus the four finger base joints: a stable, nearly rigid estimate of the palm. */
export const PALM_LANDMARKS: readonly number[] = [0, 5, 9, 13, 17];

/** Bones drawn by the skeleton overlay (same pairs as MediaPipe's `HAND_CONNECTIONS`). */
export const HAND_CONNECTIONS: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [13, 17],
  [0, 17],
  [17, 18],
  [18, 19],
  [19, 20],
];

export type Handedness = 'left' | 'right';

/**
 * One hand as reported by the tracker for one camera frame.
 *
 * Coordinates are in the **unmirrored camera image**. Mirroring is a display concern and is applied
 * only when drawing the preview.
 */
export interface HandObservation {
  /**
   * The subject's hand (their own left or right), as estimated by the model for an unmirrored
   * image. This may flicker between frames; `HandIdentityTracker` smooths it.
   */
  readonly handedness: Handedness;
  /** Model confidence for `handedness`, in [0, 1]. */
  readonly handednessScore: number;
  /**
   * 21 points with x and y normalised to [0, 1] across the image width and height (they can
   * fall slightly outside when the hand is cut off). z is depth relative to the wrist, on roughly
   * the same scale as x; smaller means closer to the camera.
   */
  readonly landmarks: readonly Vec3[];
  /** 21 points in metres, origin at the hand's approximate geometric centre, camera-aligned axes. */
  readonly worldLandmarks: readonly Vec3[];
}

/** Everything the tracker reported for one processed camera frame. */
export interface HandFrame {
  /** `performance.now()` time at which the camera frame was received on the main thread. */
  readonly timestamp: number;
  readonly imageWidth: number;
  readonly imageHeight: number;
  readonly hands: readonly HandObservation[];
}

/** Whether `points` has exactly 21 finite landmarks. */
export function isCompleteHand(points: readonly Vec3[]): boolean {
  return (
    points.length === LANDMARK_COUNT &&
    points.every(
      (point) => Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z),
    )
  );
}
