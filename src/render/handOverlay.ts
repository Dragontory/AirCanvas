import { GESTURE_LABELS, type GestureKind } from '../gestures/gestures';
import type { NormalizedRect } from '../gestures/interactionRegion';
import type { CursorPoint, HandCursor } from '../hands/handCursor';
import { FINGERTIPS, HAND_CONNECTIONS, LANDMARK } from '../hands/landmarks';
import { conditionStroke } from '../signal/strokeConditioner';
import type { AnalyzedFrame, AnalyzedHand } from '../tracking/handTrackingSession';

/** One colour per hand id, cycling. The first is the app accent. */
export const HAND_COLORS = ['#8a8ff7', '#4fd1a5', '#f2a65a', '#f06c9b'] as const;

export function handColor(id: number): string {
  return HAND_COLORS[(id - 1) % HAND_COLORS.length] ?? HAND_COLORS[0];
}

export interface HandOverlayOptions {
  /** CSS size of the overlay, which matches the displayed video. */
  readonly width: number;
  readonly height: number;
  readonly pixelRatio: number;
  /** Mirror horizontally, to line up with a mirrored preview. */
  readonly mirror: boolean;
  /** Draw the hand skeletons (landmarks and bones). Default true. */
  readonly showLandmarks?: boolean;
  readonly showLandmarkIds: boolean;
  /** Draw each hand's raw and filtered cursor path (developer overlay). */
  readonly showCursorTrails: boolean;
  /**
   * The interaction region (the part of the image mapped onto the canvas), in displayed
   * normalised coordinates, or null when hand control is off.
   */
  readonly region?: NormalizedRect | null;
}

/** The gesture to name next to each hand: the coordinator's debounced one, else the raw one. */
function gestureFor(hand: AnalyzedHand, frame: AnalyzedFrame): GestureKind | null {
  const control = frame.control;
  if (control?.handId === hand.tracked.id) {
    return control.gesture;
  }
  if (control?.secondary?.handId === hand.tracked.id) {
    return control.secondary.gesture;
  }
  return hand.gesture;
}

/** The region box: dashed, with a caption, so users can see where to keep their hand. */
function drawRegion(
  context: CanvasRenderingContext2D,
  region: NormalizedRect,
  options: HandOverlayOptions,
): void {
  context.globalAlpha = 0.7;
  context.strokeStyle = '#ffffff';
  context.lineWidth = 1;
  context.setLineDash([4, 3]);
  context.strokeRect(
    region.x * options.width + 0.5,
    region.y * options.height + 0.5,
    region.width * options.width - 1,
    region.height * options.height - 1,
  );
  context.setLineDash([]);
  context.globalAlpha = 1;
}

/** Pinch ratios below this draw the thumb–index link; it fades in as the fingers close. */
const PINCH_HINT_RATIO = 0.45;

const TIPS = new Set(FINGERTIPS);

function toScreen(
  point: { readonly x: number; readonly y: number },
  options: HandOverlayOptions,
): { x: number; y: number } {
  return {
    x: (options.mirror ? 1 - point.x : point.x) * options.width,
    y: point.y * options.height,
  };
}

function drawHand(
  context: CanvasRenderingContext2D,
  hand: AnalyzedHand,
  gesture: GestureKind | null,
  options: HandOverlayOptions,
): void {
  const color = handColor(hand.tracked.id);
  const points = hand.tracked.observation.landmarks.map((point) => toScreen(point, options));

  // Bones
  context.globalAlpha = 0.9;
  context.strokeStyle = color;
  context.lineWidth = 2;
  context.lineCap = 'round';
  context.beginPath();
  for (const [from, to] of HAND_CONNECTIONS) {
    const a = points[from];
    const b = points[to];
    if (a !== undefined && b !== undefined) {
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
    }
  }
  context.stroke();

  // Pinch link: shows how close thumb and index are, relative to hand size.
  const { pinchRatio } = hand.analysis;
  const thumb = points[LANDMARK.thumbTip];
  const index = points[LANDMARK.indexTip];
  if (pinchRatio < PINCH_HINT_RATIO && thumb !== undefined && index !== undefined) {
    context.globalAlpha = Math.min(1, (PINCH_HINT_RATIO - pinchRatio) / PINCH_HINT_RATIO + 0.25);
    context.strokeStyle = '#ffffff';
    context.lineWidth = 1.5;
    context.setLineDash([3, 3]);
    context.beginPath();
    context.moveTo(thumb.x, thumb.y);
    context.lineTo(index.x, index.y);
    context.stroke();
    context.setLineDash([]);
  }

  // Joints
  context.globalAlpha = 1;
  points.forEach((point, landmark) => {
    context.beginPath();
    context.arc(point.x, point.y, TIPS.has(landmark) ? 3.5 : 2.5, 0, Math.PI * 2);
    context.fillStyle = TIPS.has(landmark) ? color : '#ffffff';
    context.fill();
  });

  if (options.showLandmarkIds) {
    context.font = '600 9px "Inter Variable", system-ui, sans-serif';
    context.fillStyle = '#ffffff';
    context.textBaseline = 'middle';
    points.forEach((point, landmark) => {
      context.fillText(String(landmark), point.x + 5, point.y - 5);
    });
  }

  // Label below the wrist: id, smoothed handedness and the recognised gesture.
  const wrist = points[LANDMARK.wrist];
  if (wrist !== undefined) {
    const named = gesture === null || gesture === 'none' ? '' : ` · ${GESTURE_LABELS[gesture]}`;
    const label = `#${hand.tracked.id} ${hand.tracked.handedness === 'left' ? 'L' : 'R'}${named}`;
    context.font = '600 11px "Inter Variable", system-ui, sans-serif';
    const textWidth = context.measureText(label).width;
    const x = Math.min(Math.max(wrist.x - textWidth / 2 - 5, 2), options.width - textWidth - 12);
    const y = Math.min(wrist.y + 8, options.height - 20);
    context.globalAlpha = 0.85;
    context.fillStyle = color;
    context.beginPath();
    context.roundRect(x, y, textWidth + 10, 17, 4);
    context.fill();
    context.globalAlpha = 1;
    context.fillStyle = '#0c0d10';
    context.textBaseline = 'middle';
    context.fillText(label, x + 5, y + 9);
  }
}

/** Raw path: thin and translucent, with a dot per sample, so jitter and frame spacing show. */
function drawRawTrail(
  context: CanvasRenderingContext2D,
  trail: readonly CursorPoint[],
  options: HandOverlayOptions,
): void {
  const points = trail.map((point) => toScreen(point, options));
  context.globalAlpha = 0.55;
  context.strokeStyle = '#ffffff';
  context.fillStyle = '#ffffff';
  context.lineWidth = 1;
  context.beginPath();
  points.forEach((point, index) => {
    if (index === 0) {
      context.moveTo(point.x, point.y);
    } else {
      context.lineTo(point.x, point.y);
    }
  });
  context.stroke();
  for (const point of points) {
    context.beginPath();
    context.arc(point.x, point.y, 1.25, 0, Math.PI * 2);
    context.fill();
  }
}

/**
 * Filtered path, drawn through the stroke conditioner exactly as a hand-drawn stroke will be,
 * fading towards its oldest end.
 */
function drawFilteredTrail(
  context: CanvasRenderingContext2D,
  cursor: HandCursor,
  color: string,
  options: HandOverlayOptions,
): void {
  const trail = cursor.filteredTrail;
  if (trail.length >= 2) {
    const samples = trail.map((point) => ({
      ...toScreen(point, options),
      t: point.t,
      pressure: 0.5,
    }));
    const curve = conditionStroke(samples, { maxSpacing: 2, minCornerSegment: 3 });
    const newest = trail.at(-1)!.t;
    const span = Math.max(newest - trail[0]!.t, 1);
    context.strokeStyle = color;
    context.lineWidth = 2.5;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    for (let index = 1; index < curve.length; index += 1) {
      const from = curve[index - 1]!;
      const to = curve[index]!;
      context.globalAlpha = 0.25 + 0.75 * (1 - (newest - to.t) / span);
      context.beginPath();
      context.moveTo(from.x, from.y);
      context.lineTo(to.x, to.y);
      context.stroke();
    }
  }
  const tip = toScreen(cursor.filtered, options);
  context.globalAlpha = 1;
  context.lineWidth = 2;
  context.strokeStyle = color;
  context.beginPath();
  context.arc(tip.x, tip.y, 7, 0, Math.PI * 2);
  context.stroke();
}

/** Draws the skeleton of every tracked hand in `frame` (or clears when there is none). */
export function drawHandOverlay(
  context: CanvasRenderingContext2D,
  frame: AnalyzedFrame | null,
  options: HandOverlayOptions,
): void {
  context.setTransform(options.pixelRatio, 0, 0, options.pixelRatio, 0, 0);
  context.clearRect(0, 0, options.width, options.height);
  if (frame === null) {
    return;
  }
  if (options.region !== undefined && options.region !== null) {
    drawRegion(context, options.region, options);
  }
  if (options.showLandmarks !== false) {
    for (const hand of frame.hands) {
      drawHand(context, hand, gestureFor(hand, frame), options);
    }
  }
  if (options.showCursorTrails) {
    for (const hand of frame.hands) {
      drawRawTrail(context, hand.cursor.rawTrail, options);
      drawFilteredTrail(context, hand.cursor, handColor(hand.tracked.id), options);
    }
  }
  context.globalAlpha = 1;
}
