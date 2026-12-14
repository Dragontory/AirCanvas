import type { HandCanvasCursor } from '../input/handInput';
import { clamp } from '../math/scalar';

export interface HandCursorStyle {
  /** Layer size in CSS pixels. */
  readonly width: number;
  readonly height: number;
  readonly pixelRatio: number;
  /** On-screen diameter of the acting tool's brush (world size × zoom); 0 for tools without. */
  readonly diameter: number;
  /** Ink colour and opacity of the current tool, for the provisional stroke tail. */
  readonly color: string;
  readonly opacity: number;
}

const ACCENT = '#8a8ff7';
const EDGE_INSET = 12;
const MIN_RADIUS = 5;
const PAN_RADIUS = 14;
const POINTER_RADIUS = 6;
const SECONDARY_RADIUS = 9;

const HOLD_HINTS: Readonly<Record<string, string>> = {
  erase: 'Hold to erase',
  pan: 'Hold to pan',
  menu: 'Hold still for the menu',
  clear: 'Keep both palms open to clear',
  confirm: 'Hold to clear',
  cancel: 'Hold to cancel',
};

/** Short hint under the cursor, or null. */
export function cursorHint(cursor: HandCanvasCursor): string | null {
  if (cursor.busy) {
    return 'Mouse in use';
  }
  if (cursor.state === 'tracking-lost') {
    return 'Tracking lost';
  }
  if (cursor.state === 'adjusting' && cursor.size !== null) {
    return `Brush size ${cursor.size} px`;
  }
  if (cursor.hold !== null) {
    return HOLD_HINTS[cursor.hold.kind] ?? null;
  }
  if (cursor.blocked === 'rearm') {
    return cursor.mode === 'menu'
      ? 'Open the pinch, then pinch to choose'
      : 'Open the pinch, then pinch to draw';
  }
  return null;
}

/** The cursor is a small pointer (not the brush) while a menu or prompt is open. */
function isPointer(cursor: HandCanvasCursor): boolean {
  return cursor.mode !== 'normal' || cursor.state === 'transforming';
}

function ring(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  dashed: boolean,
): void {
  context.setLineDash(dashed ? [4, 4] : []);
  // A dark halo under a light ring keeps the cursor visible on any background.
  for (const [color, width] of [
    ['rgba(0, 0, 0, 0.55)', 3.5],
    ['#ffffff', 1.5],
  ] as const) {
    context.strokeStyle = color;
    context.lineWidth = width;
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.stroke();
  }
  context.setLineDash([]);
}

function dot(context: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  context.fillStyle = color;
  context.beginPath();
  context.arc(x, y, 2.5, 0, Math.PI * 2);
  context.fill();
}

function progressArc(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  progress: number,
): void {
  context.strokeStyle = ACCENT;
  context.lineWidth = 3;
  context.lineCap = 'round';
  context.beginPath();
  context.arc(x, y, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
  context.stroke();
}

/**
 * Draws the hand cursor on its own transparent layer above the drawing, so cursor updates at
 * tracking rate never redraw the drawing itself:
 *
 * - the provisional end of the stroke (not yet committed), in the ink colour and width;
 * - a ring the size of the brush (a fixed ring while panning, a small pointer while a menu or
 *   prompt is open), filled at the centre while drawing;
 * - the second hand as a small ring, joined to the first by a line during a two-hand transform;
 * - a progress arc while a hold gesture (erase, pan, menu, clear, confirm) is building up;
 * - a dashed ring, pinned to the edge, when the hand is outside the interaction region;
 * - a short hint for blocked or lost states.
 */
export function drawHandCursor(
  context: CanvasRenderingContext2D,
  cursor: HandCanvasCursor | null,
  style: HandCursorStyle,
): void {
  context.setTransform(style.pixelRatio, 0, 0, style.pixelRatio, 0, 0);
  context.clearRect(0, 0, style.width, style.height);
  if (cursor === null) {
    return;
  }
  const eraser = cursor.tool === 'eraser';

  if (cursor.tail.length > 1) {
    context.save();
    context.globalAlpha = eraser ? 0.35 : style.opacity;
    context.strokeStyle = eraser ? '#ffffff' : style.color;
    context.lineWidth = Math.max(style.diameter, 1);
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.beginPath();
    context.moveTo(cursor.tail[0]!.x, cursor.tail[0]!.y);
    for (const point of cursor.tail.slice(1)) {
      context.lineTo(point.x, point.y);
    }
    context.stroke();
    context.restore();
  }

  const pin = (point: { x: number; y: number }) => ({
    inside: point.x >= 0 && point.x <= style.width && point.y >= 0 && point.y <= style.height,
    x: clamp(point.x, EDGE_INSET, Math.max(EDGE_INSET, style.width - EDGE_INSET)),
    y: clamp(point.y, EDGE_INSET, Math.max(EDGE_INSET, style.height - EDGE_INSET)),
  });
  const { inside, x, y } = pin(cursor.local);
  const pointer = isPointer(cursor);
  const radius =
    cursor.state === 'panning'
      ? PAN_RADIUS
      : pointer
        ? POINTER_RADIUS
        : Math.max(style.diameter / 2, MIN_RADIUS);
  const faint = !inside || cursor.busy || cursor.state === 'tracking-lost';

  context.save();
  const second = cursor.secondary === null ? null : pin(cursor.secondary.local);
  if (second !== null) {
    if (cursor.state === 'transforming') {
      context.strokeStyle = ACCENT;
      context.globalAlpha = 0.8;
      context.lineWidth = 1.5;
      context.setLineDash([6, 5]);
      context.beginPath();
      context.moveTo(x, y);
      context.lineTo(second.x, second.y);
      context.stroke();
      context.setLineDash([]);
      dot(context, (x + second.x) / 2, (y + second.y) / 2, ACCENT);
    }
    context.globalAlpha = second.inside ? 0.9 : 0.5;
    ring(context, second.x, second.y, SECONDARY_RADIUS, !second.inside);
    if (cursor.secondary?.gripping === true) {
      dot(context, second.x, second.y, ACCENT);
    }
    if (cursor.hold?.kind === 'clear') {
      progressArc(context, second.x, second.y, SECONDARY_RADIUS + 6, cursor.hold.progress);
    }
  }

  context.globalAlpha = faint ? 0.55 : 1;
  ring(context, x, y, radius, faint);

  if (cursor.state === 'drawing') {
    dot(context, x, y, eraser ? '#ffffff' : style.color);
  } else if (pointer) {
    dot(context, x, y, cursor.state === 'selecting' ? ACCENT : '#ffffff');
  }
  if (cursor.state === 'panning') {
    context.strokeStyle = '#ffffff';
    context.lineWidth = 1.5;
    context.beginPath();
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      context.moveTo(x + dx * (radius + 3), y + dy * (radius + 3));
      context.lineTo(x + dx * (radius + 8), y + dy * (radius + 8));
    }
    context.stroke();
  }
  if (cursor.hold !== null) {
    progressArc(context, x, y, radius + 6, cursor.hold.progress);
  }

  const hint = cursorHint(cursor);
  if (hint !== null) {
    context.font = '500 11px Inter, system-ui, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    const textWidth = context.measureText(hint).width;
    const labelY = Math.min(y + radius + 18, style.height - 10);
    context.fillStyle = 'rgba(18, 18, 24, 0.85)';
    context.beginPath();
    context.roundRect(x - textWidth / 2 - 7, labelY - 9, textWidth + 14, 18, 9);
    context.fill();
    context.fillStyle = '#ffffff';
    context.fillText(hint, x, labelY);
  }
  context.restore();
}
