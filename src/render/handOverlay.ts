import { FINGERTIPS, HAND_CONNECTIONS, LANDMARK } from '../hands/landmarks';
import type { Vec3 } from '../math/vec3';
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
  readonly showLandmarkIds: boolean;
}

/** Pinch ratios below this draw the thumb–index link; it fades in as the fingers close. */
const PINCH_HINT_RATIO = 0.45;

const TIPS = new Set(FINGERTIPS);

function toScreen(point: Vec3, options: HandOverlayOptions): { x: number; y: number } {
  return {
    x: (options.mirror ? 1 - point.x : point.x) * options.width,
    y: point.y * options.height,
  };
}

function drawHand(
  context: CanvasRenderingContext2D,
  hand: AnalyzedHand,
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

  // Label below the wrist: id and smoothed handedness.
  const wrist = points[LANDMARK.wrist];
  if (wrist !== undefined) {
    const label = `#${hand.tracked.id} ${hand.tracked.handedness === 'left' ? 'L' : 'R'}`;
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
  for (const hand of frame.hands) {
    drawHand(context, hand, options);
  }
  context.globalAlpha = 1;
}
