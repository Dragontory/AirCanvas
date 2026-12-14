import type { Layer, Stroke } from '../engine/types';
import { setContextTransform, type Affine } from '../math/affine';
import { drawStroke, type StrokeRenderOptions } from './drawStroke';

/** A canvas with its 2D context. */
export interface CanvasSurface {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
}

export function createSurface(
  canvas: HTMLCanvasElement = document.createElement('canvas'),
): CanvasSurface {
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('The Canvas 2D API is unavailable in this browser.');
  }
  return { canvas, context };
}

/** Clears a surface completely, whatever its current transform. */
export function clearSurface(surface: CanvasSurface): void {
  surface.context.setTransform(1, 0, 0, 1, 0, 0);
  surface.context.clearRect(0, 0, surface.canvas.width, surface.canvas.height);
}

/** Groups strokes by layer id, keeping paint order within each layer. */
export function strokesByLayer(
  strokes: readonly Stroke[],
  skip?: (stroke: Stroke) => boolean,
): Map<string, Stroke[]> {
  const buckets = new Map<string, Stroke[]>();
  for (const stroke of strokes) {
    if (skip?.(stroke) === true) {
      continue;
    }
    const bucket = buckets.get(stroke.layerId);
    if (bucket === undefined) {
      buckets.set(stroke.layerId, [stroke]);
    } else {
      bucket.push(stroke);
    }
  }
  return buckets;
}

/** Paints strokes in order through `matrix` (world units → the surface's pixels). */
export function paintStrokes(
  context: CanvasRenderingContext2D,
  strokes: readonly Stroke[],
  matrix: Affine,
  options: StrokeRenderOptions,
): void {
  setContextTransform(context, matrix);
  for (const stroke of strokes) {
    drawStroke(context, stroke, options);
  }
}

/**
 * Paints layers (bottom first) onto `target`. Each layer is rendered on its own on `scratch` and
 * then drawn onto the target with the layer's opacity, which gives layers their two defining
 * properties:
 *
 * - an eraser (`destination-out`) removes ink only from its own layer, never from layers below;
 * - a layer's opacity applies to the layer as a whole, so its overlapping strokes do not show
 *   through each other.
 *
 * Hidden layers and layers without strokes are skipped. Both surfaces must be the same size.
 * Returns the number of layers painted.
 */
export function compositeLayers(
  target: CanvasSurface,
  scratch: CanvasSurface,
  layers: readonly Layer[],
  strokes: ReadonlyMap<string, readonly Stroke[]>,
  matrix: Affine,
  options: StrokeRenderOptions,
): number {
  let painted = 0;
  for (const layer of layers) {
    const layerStrokes = strokes.get(layer.id);
    if (!layer.visible || layer.opacity <= 0 || layerStrokes === undefined) {
      continue;
    }
    clearSurface(scratch);
    paintStrokes(scratch.context, layerStrokes, matrix, options);
    const { context } = target;
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = layer.opacity;
    context.drawImage(scratch.canvas, 0, 0);
    context.restore();
    painted += 1;
  }
  return painted;
}
