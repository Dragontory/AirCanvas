import type { ShapeDescriptor, StrokePoint, StrokeStyle } from '../engine/types';
import { BRUSH_RENDER_STYLES } from './brushRenderStyles';
import { getPencilPattern } from './pencilTexture';
import { traceShape, traceSmoothPath } from './strokePath';

/** Anything drawable as a stroke: committed strokes and in-progress previews alike. */
export interface RenderableStroke extends StrokeStyle {
  readonly points: readonly StrokePoint[];
  readonly shape?: ShapeDescriptor | undefined;
}

export interface StrokeRenderOptions {
  /** Highlighter blend mode; depends on the background (see `highlighterBlendFor`). */
  readonly highlighterBlend: GlobalCompositeOperation;
}

export const DEFAULT_RENDER_OPTIONS: StrokeRenderOptions = { highlighterBlend: 'multiply' };

/** Rectangles and polygons are drawn with mitred joins, so their corners stay sharp. */
export function hasSharpCorners(stroke: { readonly shape?: ShapeDescriptor | undefined }): boolean {
  return stroke.shape?.kind === 'rectangle' || stroke.shape?.kind === 'polygon';
}

/** Traces the stroke's geometry into the current path without painting it. */
export function traceStroke(context: CanvasRenderingContext2D, stroke: RenderableStroke): void {
  if (stroke.shape !== undefined) {
    traceShape(context, stroke.shape);
  } else {
    traceSmoothPath(context, stroke.points);
  }
}

/**
 * Paints one stroke onto a context whose transform already maps world units to device pixels.
 *
 * The whole stroke is emitted as a single path and filled by one `stroke()` call. Canvas
 * rasterises a path's outline as a union, so a translucent stroke that crosses itself does not
 * darken at the overlap — matching how a single pass of a real marker looks.
 */
export function drawStroke(
  context: CanvasRenderingContext2D,
  stroke: RenderableStroke,
  options: StrokeRenderOptions = DEFAULT_RENDER_OPTIONS,
): void {
  const first = stroke.points[0];
  if (first === undefined && stroke.shape === undefined) {
    return;
  }
  const render = BRUSH_RENDER_STYLES[stroke.brush];
  const paint: string | CanvasPattern = render.erases
    ? '#000000'
    : render.textured
      ? (getPencilPattern(context, stroke.color) ?? stroke.color)
      : stroke.color;

  context.save();
  context.globalAlpha = stroke.opacity;
  context.globalCompositeOperation =
    stroke.brush === 'highlighter' ? options.highlighterBlend : render.compositeOperation;

  if (stroke.shape === undefined && stroke.points.length === 1 && first !== undefined) {
    // A tap. Zero-length paths render inconsistently across browsers (and not at all with butt
    // caps), so paint the cap shape explicitly.
    const radius = stroke.width / 2;
    context.fillStyle = paint;
    context.beginPath();
    if (render.lineCap === 'round') {
      context.arc(first.x, first.y, radius, 0, Math.PI * 2);
    } else {
      context.rect(first.x - radius, first.y - radius, stroke.width, stroke.width);
    }
    context.fill();
  } else {
    context.strokeStyle = paint;
    context.lineWidth = stroke.width;
    context.lineCap = render.lineCap;
    // Rectangles and polygons keep crisp mitred corners; everything else uses round joins.
    context.lineJoin = hasSharpCorners(stroke) ? 'miter' : render.lineJoin;
    context.beginPath();
    traceStroke(context, stroke);
    context.stroke();
  }

  context.restore();
}
