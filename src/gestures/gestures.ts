/**
 * The gesture vocabulary and the interaction states it drives. Pure data, no logic.
 * See docs/gesture-recognition.md for how each gesture is recognised.
 */

/** What one hand is doing in one frame. `none` covers every pose that matches no gesture. */
export type GestureKind =
  'none' | 'point' | 'pinch' | 'two-finger' | 'fist' | 'open-palm' | 'thumbs-up';

export const GESTURE_KINDS: readonly GestureKind[] = [
  'point',
  'pinch',
  'two-finger',
  'fist',
  'open-palm',
  'thumbs-up',
  'none',
];

export const GESTURE_LABELS: Readonly<Record<GestureKind, string>> = {
  none: 'No gesture',
  point: 'Point',
  pinch: 'Pinch',
  'two-finger': 'Two fingers',
  fist: 'Fist',
  'open-palm': 'Open palm',
  'thumbs-up': 'Thumbs up',
};

/** Continuous actions a held gesture performs on the canvas. */
export type GestureAction = 'draw' | 'erase' | 'pan';

/**
 * Gestures that perform an action while held. Pinch acts as a press with the current tool (so
 * it draws with brushes, drags shapes, selects with the select tool). Open palm and thumbs up are
 * recognised but have no action yet (the radial menu and confirmations arrive in iteration 6).
 */
export const ACTION_FOR_GESTURE: Readonly<Partial<Record<GestureKind, GestureAction>>> = {
  pinch: 'draw',
  'two-finger': 'erase',
  fist: 'pan',
};

export const GESTURE_FOR_ACTION: Readonly<Record<GestureAction, GestureKind>> = {
  draw: 'pinch',
  erase: 'two-finger',
  pan: 'fist',
};

export type InteractionState =
  'no-hand' | 'hovering' | 'drawing' | 'erasing' | 'panning' | 'tracking-lost';

export const STATE_FOR_ACTION: Readonly<Record<GestureAction, InteractionState>> = {
  draw: 'drawing',
  erase: 'erasing',
  pan: 'panning',
};

export const INTERACTION_STATE_LABELS: Readonly<Record<InteractionState, string>> = {
  'no-hand': 'No hand',
  hovering: 'Hovering',
  drawing: 'Drawing',
  erasing: 'Erasing',
  panning: 'Panning',
  'tracking-lost': 'Tracking lost',
};
