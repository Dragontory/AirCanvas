import type { FingerName } from '../hands/landmarks';
import type { GestureFeatures } from './features';
import type { GestureKind } from './gestures';

export interface GestureThresholds {
  /** Pinch when the thumb–index distance is below this many palm sizes… */
  readonly pinchRatio: number;
  /** …and the index tip is at least this many palm sizes from the palm centre (not a fist). */
  readonly pinchMinReach: number;
  /** A finger counts as extended at or above this extension… */
  readonly extended: number;
  /** …and as folded at or below this one. In between it is neither, and blocks a match. */
  readonly folded: number;
  /** Thumbs up when the thumb points within this angle (radians) of image up. */
  readonly thumbUpMaxAngle: number;
}

/**
 * Initial thresholds. Extension and reach values were checked against the real MediaPipe
 * fixtures (extended fingers measured ≥ 0.60, folded ≤ 0.18; a fist's index reach 0.39). The
 * pinch ratio is a starting point that has not been measured on real pinches yet; it can be
 * adjusted in the Gestures panel, which shows the live value.
 */
export const DEFAULT_THRESHOLDS: GestureThresholds = {
  pinchRatio: 0.35,
  pinchMinReach: 0.6,
  extended: 0.55,
  folded: 0.45,
  thumbUpMaxAngle: (50 * Math.PI) / 180,
};

const LONG_FINGERS: readonly FingerName[] = ['index', 'middle', 'ring', 'pinky'];

/**
 * Classifies one frame. Rules are checked in priority order, so overlapping poses resolve
 * predictably:
 *
 * 1. **Pinch:** thumb and index tips close, index not tucked in (an "OK" sign is a pinch too).
 * 2. **Fist family:** all four long fingers folded: thumbs up if the thumb is extended and points
 *    up, otherwise fist.
 * 3. **Open palm:** all four long fingers extended (the thumb may do anything).
 * 4. **Two fingers:** index and middle extended, ring and pinky folded.
 * 5. **Point:** only the index extended.
 *
 * Anything else is `none`. Hysteresis and timing are the state machine's job: it calls this
 * with looser thresholds while a pinch is held.
 */
export function classifyGesture(
  features: GestureFeatures,
  thresholds: GestureThresholds = DEFAULT_THRESHOLDS,
): GestureKind {
  const extended = (finger: FingerName): boolean =>
    features.extension[finger] >= thresholds.extended;
  const folded = (finger: FingerName): boolean => features.extension[finger] <= thresholds.folded;

  if (
    features.pinchRatio < thresholds.pinchRatio &&
    features.indexReach >= thresholds.pinchMinReach
  ) {
    return 'pinch';
  }
  if (LONG_FINGERS.every(folded)) {
    return extended('thumb') && features.thumbUpAngle <= thresholds.thumbUpMaxAngle
      ? 'thumbs-up'
      : 'fist';
  }
  if (LONG_FINGERS.every(extended)) {
    return 'open-palm';
  }
  if (extended('index') && extended('middle') && folded('ring') && folded('pinky')) {
    return 'two-finger';
  }
  if (extended('index') && folded('middle') && folded('ring') && folded('pinky')) {
    return 'point';
  }
  return 'none';
}
