import type { StrokePoint, StrokeStyle } from '../engine/types';
import { BRUSH_RENDER_STYLES } from './brushRenderStyles';
import { traceSmoothPath } from './strokePath';

/**
 * Paints one stroke onto a context whose transform already maps world units to device pixels.
 *
 * The whole stroke is emitted as a single path and filled by one `stroke()` call. Canvas
 * rasterises a path's outline as a union, so a translucent stroke that crosses itself does not
 * darken at the overlap — matching how a single pass of a real marker looks.
 */
export function drawStroke(
  context: CanvasRenderingContext2D,
  style: StrokeStyle,
  points: readonly StrokePoint[],
): void {
  const first = points[0];
  if (first === undefined) {
    return;
  }
  const render = BRUSH_RENDER_STYLES[style.brush];
  const paint = render.erases ? '#000000' : style.color;

  context.save();
  context.globalAlpha = style.opacity;
  context.globalCompositeOperation = render.compositeOperation;

  if (points.length === 1) {
    // A tap. Zero-length paths render inconsistently across browsers (and not at all with butt
    // caps), so paint the cap shape explicitly.
    const radius = style.width / 2;
    context.fillStyle = paint;
    context.beginPath();
    if (render.lineCap === 'round') {
      context.arc(first.x, first.y, radius, 0, Math.PI * 2);
    } else {
      context.rect(first.x - radius, first.y - radius, style.width, style.width);
    }
    context.fill();
  } else {
    context.strokeStyle = paint;
    context.lineWidth = style.width;
    context.lineCap = render.lineCap;
    context.lineJoin = render.lineJoin;
    context.beginPath();
    traceSmoothPath(context, points);
    context.stroke();
  }

  context.restore();
}
