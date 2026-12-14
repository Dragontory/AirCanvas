import type { Bounds } from '../math/bounds';
import type { Similarity } from '../math/similarity';

/**
 * AR mode geometry.
 *
 * The camera image is shown whole ("contain") and centred in the viewport. The drawing is held
 * in a fixed frame of world units laid over that image: {@link AR_FRAME_WIDTH} wide, as tall as
 * the camera's aspect ratio makes it, centred on the world origin. The view is locked so the
 * frame always covers exactly the image on screen. Ink is therefore anchored to the *screen*
 * (the image rectangle), not to anything in the scene: if the camera or the scene moves, the
 * ink stays where it was drawn on the screen.
 */

/** Width of the AR frame in world units. */
export const AR_FRAME_WIDTH = 1280;
/** Used until the camera reports its size. */
export const DEFAULT_AR_ASPECT = 16 / 9;

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** A rectangle in screen (CSS pixel) coordinates. */
export interface ScreenRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function validAspect(aspect: number): number {
  return Number.isFinite(aspect) && aspect > 0 ? aspect : DEFAULT_AR_ASPECT;
}

/** The frame's size in world units for a camera image of `aspect` (width / height). */
export function arFrameSize(aspect: number): Size {
  return { width: AR_FRAME_WIDTH, height: AR_FRAME_WIDTH / validAspect(aspect) };
}

/** The frame in world coordinates. */
export function arFrameBounds(aspect: number): Bounds {
  const { width, height } = arFrameSize(aspect);
  return { minX: -width / 2, minY: -height / 2, maxX: width / 2, maxY: height / 2 };
}

/** Where the whole camera image appears in the viewport: as large as fits, centred. */
export function arScreenRect(viewport: Size, aspect: number): ScreenRect {
  const a = validAspect(aspect);
  const viewportWidth = Math.max(viewport.width, 0);
  const viewportHeight = Math.max(viewport.height, 0);
  const width = Math.min(viewportWidth, viewportHeight * a);
  const height = width / a;
  return {
    x: (viewportWidth - width) / 2,
    y: (viewportHeight - height) / 2,
    width,
    height,
  };
}

/** The locked view: maps the frame onto {@link arScreenRect}. */
export function arView(viewport: Size, aspect: number): Similarity {
  const rect = arScreenRect(viewport, aspect);
  const scale = rect.width > 0 ? rect.width / AR_FRAME_WIDTH : 1;
  return {
    scale,
    rotation: 0,
    tx: rect.x + rect.width / 2,
    ty: rect.y + rect.height / 2,
  };
}
