import type { Bounds } from '../math/bounds';
import { rasterSize, renderRaster } from '../project/exportRaster';
import type { ExportScene } from '../project/exportScene';
import type { ArBackdropImage } from './arStore';

export interface ArCompositeOptions {
  /** The AR frame (what the camera image covers), in world units. */
  readonly frame: Bounds;
  /** Pixels per world unit. */
  readonly scale: number;
  /** The camera image (live frame or frozen still), or null for a black backdrop. */
  readonly backdrop: ArBackdropImage | null;
  /** Mirror the camera image, as the screen shows it. */
  readonly mirror: boolean;
  /** The camera image's opacity over black, as on screen. */
  readonly opacity: number;
}

/**
 * "Camera and drawing": what AR mode shows, as one image the size of the AR frame. Black, then
 * the camera image at its on-screen opacity (mirrored as displayed, fitted whole), then the ink.
 * Ink outside the frame (drawn over the letterbox bars) is cropped, as it is not over the image.
 */
export function renderArComposite(
  scene: ExportScene,
  options: ArCompositeOptions,
): HTMLCanvasElement | null {
  const ink = renderRaster(scene, {
    scale: options.scale,
    transparent: true,
    bounds: options.frame,
  });
  if (ink === null) {
    return null;
  }
  const size = rasterSize(options.frame, options.scale);
  const target = document.createElement('canvas');
  target.width = size.width;
  target.height = size.height;
  const context = target.getContext('2d');
  if (context === null) {
    return null;
  }
  context.fillStyle = '#000000';
  context.fillRect(0, 0, size.width, size.height);
  const { backdrop } = options;
  if (backdrop !== null && backdrop.width > 0 && backdrop.height > 0) {
    // Fit the whole image (contain), as the screen does, in case its aspect differs slightly.
    const fit = Math.min(size.width / backdrop.width, size.height / backdrop.height);
    const width = backdrop.width * fit;
    const height = backdrop.height * fit;
    context.save();
    context.globalAlpha = Math.min(Math.max(options.opacity, 0), 1);
    if (options.mirror) {
      context.translate(size.width, 0);
      context.scale(-1, 1);
    }
    context.drawImage(
      backdrop.source,
      (size.width - width) / 2,
      (size.height - height) / 2,
      width,
      height,
    );
    context.restore();
  }
  context.globalAlpha = 1; // the ink is never faded with the camera image
  context.drawImage(ink, 0, 0);
  ink.width = 0;
  ink.height = 0;
  return target;
}
