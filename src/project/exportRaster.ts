import type { Bounds } from '../math/bounds';
import { highlighterBlendFor } from '../render/background';
import {
  clearSurface,
  compositeLayers,
  createSurface,
  strokesByLayer,
  type CanvasSurface,
} from '../render/layerCompositing';
import { exportBounds, visibleStrokes, type ExportScene } from './exportScene';

/** Browsers refuse or silently blank canvases beyond these sizes; stay well inside them. */
export const MAX_EXPORT_SIDE = 8192;
export const MAX_EXPORT_PIXELS = 40_000_000;

export const EXPORT_SCALES = [1, 2, 4] as const;
export type ExportScale = (typeof EXPORT_SCALES)[number];

export interface RasterSize {
  readonly width: number;
  readonly height: number;
  /** Device pixels per world unit actually used (may be below the requested scale). */
  readonly scale: number;
}

/**
 * Pixel size of a raster export of `bounds` at `scale` pixels per world unit, reducing the scale
 * if the image would exceed {@link MAX_EXPORT_SIDE} or {@link MAX_EXPORT_PIXELS}.
 */
export function rasterSize(bounds: Bounds, scale: number): RasterSize {
  const width = Math.max(bounds.maxX - bounds.minX, 1);
  const height = Math.max(bounds.maxY - bounds.minY, 1);
  const limit = Math.min(
    scale,
    MAX_EXPORT_SIDE / width,
    MAX_EXPORT_SIDE / height,
    Math.sqrt(MAX_EXPORT_PIXELS / (width * height)),
  );
  return {
    width: Math.max(1, Math.floor(width * limit)),
    height: Math.max(1, Math.floor(height * limit)),
    scale: limit,
  };
}

export interface RasterOptions {
  /** Pixels per world unit. */
  readonly scale: number;
  /** Leave the background out, keeping only the ink (alpha channel preserved). */
  readonly transparent: boolean;
  /** Area to render; defaults to the visible ink plus a margin. */
  readonly bounds?: Bounds;
}

/**
 * Renders the scene to a new canvas exactly as the editor composites it: each layer in isolation
 * (so erasers only cut their own layer), then drawn with its opacity, over the background.
 * The grid is a drawing aid and is never exported. Returns `null` if nothing is visible.
 */
export function renderRaster(scene: ExportScene, options: RasterOptions): HTMLCanvasElement | null {
  const bounds = options.bounds ?? exportBounds(scene);
  if (bounds === null) {
    return null;
  }
  const size = rasterSize(bounds, options.scale);
  const target = createSurface();
  target.canvas.width = size.width;
  target.canvas.height = size.height;
  const scratch: CanvasSurface = createSurface();
  scratch.canvas.width = size.width;
  scratch.canvas.height = size.height;

  clearSurface(target);
  if (!options.transparent && scene.background.color !== null) {
    target.context.fillStyle = scene.background.color;
    target.context.fillRect(0, 0, size.width, size.height);
  }
  const { scale } = size;
  compositeLayers(
    target,
    scratch,
    scene.layers,
    strokesByLayer(visibleStrokes(scene)),
    [scale, 0, 0, scale, -bounds.minX * scale, -bounds.minY * scale],
    { highlighterBlend: highlighterBlendFor(scene.background) },
  );
  // Free the scratch buffer now rather than when it is garbage-collected.
  scratch.canvas.width = 0;
  scratch.canvas.height = 0;
  return target.canvas;
}

export function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/png'): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) {
        reject(new Error('The browser could not encode the image.'));
      } else {
        resolve(blob);
      }
    }, type);
  });
}

/** Largest thumbnail side in pixels (stored with each saved project). */
export const THUMBNAIL_SIZE = 240;

/** A small preview image as a data URL, or `null` for an empty drawing or on failure. */
export function renderThumbnail(scene: ExportScene): string | null {
  const bounds = exportBounds(scene);
  if (bounds === null) {
    return null;
  }
  const longest = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
  try {
    const canvas = renderRaster(scene, {
      scale: Math.min(2, THUMBNAIL_SIZE / longest),
      transparent: false,
      bounds,
    });
    // WebP is a fraction of the size of PNG; browsers without a WebP encoder return PNG.
    const url = canvas?.toDataURL('image/webp', 0.8) ?? null;
    return typeof url === 'string' && url.startsWith('data:image/') ? url : null;
  } catch {
    return null;
  }
}
