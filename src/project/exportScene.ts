import { contentBounds } from '../engine/geometry';
import type { Layer, Stroke } from '../engine/types';
import { expandBounds, type Bounds } from '../math/bounds';
import type { CanvasBackground } from '../render/background';

/** What an image export draws: the document plus the canvas background. */
export interface ExportScene {
  readonly name: string;
  readonly layers: readonly Layer[];
  readonly strokes: readonly Stroke[];
  readonly background: CanvasBackground;
}

/** Empty space around the artwork in exported images, in world units. */
export const EXPORT_MARGIN = 24;

/** Strokes of layers that are visible and not fully transparent, in paint order. */
export function visibleStrokes(scene: Pick<ExportScene, 'layers' | 'strokes'>): Stroke[] {
  const shown = new Set(
    scene.layers.filter((layer) => layer.visible && layer.opacity > 0).map((layer) => layer.id),
  );
  return scene.strokes.filter((stroke) => shown.has(stroke.layerId));
}

/**
 * The world-space area an export covers: the visible ink plus a margin, or `null` when nothing
 * is visible. Eraser strokes do not extend it (they only remove ink).
 */
export function exportBounds(
  scene: Pick<ExportScene, 'layers' | 'strokes'>,
  margin: number = EXPORT_MARGIN,
): Bounds | null {
  const bounds = contentBounds(visibleStrokes(scene));
  return bounds === null ? null : expandBounds(bounds, margin);
}
