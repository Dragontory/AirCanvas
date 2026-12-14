/**
 * How the drawing is presented and controlled.
 *
 * - `canvas`: the infinite digital canvas (background colour, grid, pan, zoom, rotate).
 * - `ar`: the live camera image is the background, and the view is fixed so ink stays over the
 *   same part of the camera image. Ink is **screen-anchored**: it does not follow objects when
 *   the camera or the scene moves (there is no scene tracking).
 */
export type DrawingMode = 'canvas' | 'ar';

export const DRAWING_MODES: readonly DrawingMode[] = ['canvas', 'ar'];

export const DRAWING_MODE_LABELS: Readonly<Record<DrawingMode, string>> = {
  canvas: 'Canvas',
  ar: 'AR',
};
