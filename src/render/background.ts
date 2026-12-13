import { applySimilarity, applySimilarityToVector, type Similarity } from '../math/similarity';
import { relativeLuminance } from '../utils/color';
import { adaptiveGridSpacing, visibleWorldBounds, type ViewportSize } from '../view/viewTransform';

export type GridStyle = 'dots' | 'lines' | 'none';

/** What the renderer paints beneath the strokes. `color: null` means transparent. */
export interface CanvasBackground {
  readonly color: string | null;
  readonly grid: GridStyle;
}

/** Safety cap so a degenerate view can never make grid drawing unbounded. */
export const MAX_GRID_POINTS = 20_000;
const DOT_SIZE = 1.5;

function isDarkBackground(background: CanvasBackground): boolean {
  return background.color !== null && relativeLuminance(background.color) < 0.18;
}

export function gridColorFor(background: CanvasBackground): string {
  if (background.color === null) {
    return 'rgb(128 128 128 / 0.35)';
  }
  return isDarkBackground(background) ? 'rgb(255 255 255 / 0.085)' : 'rgb(0 0 0 / 0.12)';
}

/**
 * Highlighter blend mode for a background.
 *
 * On light paper a highlighter darkens what it covers: `multiply` (C = Cb·Cs) keeps ink beneath
 * it dark and makes overlapping passes deepen naturally. On a dark background `multiply` would
 * blacken any light ink it crosses, so `screen` (C = Cb + Cs − Cb·Cs, the photographic inverse)
 * is used instead, which brightens what lies beneath. Over empty (transparent) areas of the
 * stroke layer both reduce to ordinary alpha blending, so the result is the same either way.
 */
export function highlighterBlendFor(background: CanvasBackground): GlobalCompositeOperation {
  return isDarkBackground(background) ? 'screen' : 'multiply';
}

/**
 * Paints the background colour and a world-anchored grid in CSS-pixel space (the caller passes
 * the device scale). Grid points are generated incrementally — p(i, j) = o + i·u + j·v with
 * u, v the screen-space images of one grid step — so no trigonometry runs per point.
 * Returns the number of grid primitives drawn.
 */
export function drawBackground(
  context: CanvasRenderingContext2D,
  background: CanvasBackground,
  view: Similarity,
  viewport: ViewportSize,
  deviceScaleX: number,
  deviceScaleY: number,
): number {
  context.setTransform(deviceScaleX, 0, 0, deviceScaleY, 0, 0);
  if (background.color !== null) {
    context.fillStyle = background.color;
    context.fillRect(0, 0, viewport.width, viewport.height);
  }
  if (background.grid === 'none' || viewport.width <= 0 || viewport.height <= 0) {
    return 0;
  }

  const spacing = adaptiveGridSpacing(view.scale);
  const bounds = visibleWorldBounds(view, viewport);
  const firstColumn = Math.floor(bounds.minX / spacing);
  const lastColumn = Math.ceil(bounds.maxX / spacing);
  const firstRow = Math.floor(bounds.minY / spacing);
  const lastRow = Math.ceil(bounds.maxY / spacing);
  const origin = applySimilarity(view, { x: 0, y: 0 });
  const stepX = applySimilarityToVector(view, { x: spacing, y: 0 });
  const stepY = applySimilarityToVector(view, { x: 0, y: spacing });
  const color = gridColorFor(background);

  if (background.grid === 'lines') {
    context.beginPath();
    let count = 0;
    for (let column = firstColumn; column <= lastColumn; column += 1) {
      const a = applySimilarity(view, { x: column * spacing, y: bounds.minY });
      const b = applySimilarity(view, { x: column * spacing, y: bounds.maxY });
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
      count += 1;
    }
    for (let row = firstRow; row <= lastRow; row += 1) {
      const a = applySimilarity(view, { x: bounds.minX, y: row * spacing });
      const b = applySimilarity(view, { x: bounds.maxX, y: row * spacing });
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
      count += 1;
    }
    context.strokeStyle = color;
    context.lineWidth = 1;
    context.stroke();
    return count;
  }

  if ((lastColumn - firstColumn + 1) * (lastRow - firstRow + 1) > MAX_GRID_POINTS) {
    return 0;
  }
  const half = DOT_SIZE / 2;
  let count = 0;
  context.beginPath();
  for (let column = firstColumn; column <= lastColumn; column += 1) {
    for (let row = firstRow; row <= lastRow; row += 1) {
      const x = origin.x + column * stepX.x + row * stepY.x;
      const y = origin.y + column * stepX.y + row * stepY.y;
      // With a rotated view the world-space bounds overshoot the screen; skip off-screen dots.
      if (x >= -half && y >= -half && x <= viewport.width + half && y <= viewport.height + half) {
        context.rect(x - half, y - half, DOT_SIZE, DOT_SIZE);
        count += 1;
      }
    }
  }
  context.fillStyle = color;
  context.fill();
  return count;
}
