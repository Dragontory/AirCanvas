/**
 * Upper bound on the backing-store area of a single canvas, in device pixels.
 *
 * Safari refuses canvases larger than 16,777,216 px (4096²) and silently renders nothing, and every
 * full-viewport buffer costs 4 bytes per pixel. On very large or very dense displays we therefore
 * trade a little sharpness for reliability by lowering the effective pixel ratio.
 */
export const MAX_BACKING_STORE_PIXELS = 16_777_216;

export interface BackingStoreSize {
  /** Backing-store width in device pixels (≥ 1). */
  readonly width: number;
  /** Backing-store height in device pixels (≥ 1). */
  readonly height: number;
  /** Effective device pixels per CSS pixel actually used. */
  readonly pixelRatio: number;
}

/** Computes the backing-store size for a canvas displayed at `cssWidth × cssHeight` CSS pixels. */
export function resolveBackingStore(
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio: number,
  maxPixels: number = MAX_BACKING_STORE_PIXELS,
): BackingStoreSize {
  const width = Math.max(0, cssWidth);
  const height = Math.max(0, cssHeight);
  const requestedRatio =
    Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const cssArea = width * height;

  if (cssArea > 0 && cssArea * requestedRatio ** 2 > maxPixels) {
    const pixelRatio = Math.sqrt(maxPixels / cssArea);
    return {
      width: Math.max(1, Math.floor(width * pixelRatio)),
      height: Math.max(1, Math.floor(height * pixelRatio)),
      pixelRatio,
    };
  }
  return {
    width: Math.max(1, Math.round(width * requestedRatio)),
    height: Math.max(1, Math.round(height * requestedRatio)),
    pixelRatio: requestedRatio,
  };
}
