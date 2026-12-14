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

/**
 * What one hand's held gesture does, as the per-hand state machine sees it. Which gesture maps to
 * which action depends on the hand's role and the current mode (see `coordinator.ts`).
 *
 * - `draw`, `erase`, `pan`: continuous canvas actions of the drawing hand.
 * - `menu`: an open palm held still opens the radial menu.
 * - `select`: a pinch while the menu is open chooses the targeted item.
 * - `confirm`, `cancel`: thumbs up and fist while a confirmation is shown.
 * - `grip`: a pinch by the second hand (two-hand transform, brush-size modifier).
 */
export type HandAction =
  'draw' | 'erase' | 'pan' | 'menu' | 'select' | 'confirm' | 'cancel' | 'grip';

/** Gesture → action bindings for one hand. */
export type GestureBindings = Readonly<Partial<Record<GestureKind, HandAction>>>;

/** Continuous actions on the canvas, after both hands are combined. */
export type CanvasAction = 'draw' | 'erase' | 'pan' | 'transform' | 'adjust';

/** Who decides what gestures mean: drawing, the radial menu, or a confirmation prompt. */
export type ControlMode = 'normal' | 'menu' | 'confirm';

export type InteractionState =
  | 'no-hand'
  | 'hovering'
  | 'drawing'
  | 'erasing'
  | 'panning'
  | 'transforming'
  | 'adjusting'
  | 'menu-open'
  | 'selecting'
  | 'confirming'
  | 'tracking-lost';

export const STATE_FOR_ACTION: Readonly<Record<CanvasAction, InteractionState>> = {
  draw: 'drawing',
  erase: 'erasing',
  pan: 'panning',
  transform: 'transforming',
  adjust: 'adjusting',
};

export const INTERACTION_STATE_LABELS: Readonly<Record<InteractionState, string>> = {
  'no-hand': 'No hand',
  hovering: 'Hovering',
  drawing: 'Drawing',
  erasing: 'Erasing',
  panning: 'Panning',
  transforming: 'Two-hand transform',
  adjusting: 'Brush size',
  'menu-open': 'Menu',
  selecting: 'Selecting',
  confirming: 'Confirm clear',
  'tracking-lost': 'Tracking lost',
};
