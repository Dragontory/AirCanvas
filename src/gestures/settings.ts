import type { Handedness } from '../hands/landmarks';
import { clamp } from '../math/scalar';
import { DEFAULT_THRESHOLDS, type GestureThresholds } from './classifier';
import { DEFAULT_REGION, type RegionSettings } from './interactionRegion';

/** User-adjustable gesture settings (the Gestures section of the Hand tracking panel). */
export interface GestureSettings {
  /** Whether hand gestures control the canvas. Recognition and the preview work either way. */
  readonly enabled: boolean;
  /** Pinch engages below this thumb–index distance, in palm sizes. */
  readonly pinchThreshold: number;
  /** How long two fingers must be held before erasing starts (ms). */
  readonly eraseHoldMs: number;
  /** How long an open palm must be held still before the radial menu opens (ms). */
  readonly menuHoldMs: number;
  /** The hand that draws when both are visible; the other one modifies (the user's own hand). */
  readonly dominantHand: Handedness;
  /** Whether a two-hand pinch also rotates the canvas (it always pans and zooms). */
  readonly twoHandRotation: boolean;
  readonly region: RegionSettings;
}

export const DEFAULT_GESTURE_SETTINGS: GestureSettings = {
  enabled: true,
  pinchThreshold: DEFAULT_THRESHOLDS.pinchRatio,
  eraseHoldMs: 200,
  menuHoldMs: 700,
  dominantHand: 'right',
  twoHandRotation: true,
  region: DEFAULT_REGION,
};

export const PINCH_THRESHOLD_RANGE = [0.15, 0.5] as const;
export const ERASE_HOLD_RANGE = [0, 600] as const;
export const MENU_HOLD_RANGE = [400, 1500] as const;

/**
 * Hysteresis: a pinch engages below the threshold but only releases above
 * `threshold × PINCH_RELEASE_FACTOR`, and the index may curl further before the pinch is
 * treated as a fist. Noise around one value cannot toggle the pinch on and off.
 */
export const PINCH_RELEASE_FACTOR = 1.4;
export const PINCH_RELEASE_REACH = 0.5;

export function engageThresholds(settings: GestureSettings): GestureThresholds {
  return {
    ...DEFAULT_THRESHOLDS,
    pinchRatio: clamp(settings.pinchThreshold, PINCH_THRESHOLD_RANGE[0], PINCH_THRESHOLD_RANGE[1]),
  };
}

export function releaseThresholds(settings: GestureSettings): GestureThresholds {
  const engage = engageThresholds(settings);
  return {
    ...engage,
    pinchRatio: engage.pinchRatio * PINCH_RELEASE_FACTOR,
    pinchMinReach: PINCH_RELEASE_REACH,
  };
}
