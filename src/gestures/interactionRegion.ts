import { clamp } from '../math/scalar';
import type { Vec2 } from '../math/vec2';

/**
 * The interaction region: the part of the camera image that maps onto the canvas viewport, so
 * the whole canvas is reachable without stretching to the edges of the camera's view.
 *
 * Coordinates are **displayed** image coordinates: normalised to [0, 1] across the width and
 * height of the image as the preview shows it (flipped horizontally when the preview mirrors).
 * Mapping through the displayed image is what makes the cursor follow the hand as in a mirror.
 */
export interface RegionSettings {
  /** Region size as a fraction of the largest viewport-shaped rectangle that fits the image. */
  readonly reach: number;
  /** Region centre, displayed image coordinates. */
  readonly centerX: number;
  readonly centerY: number;
}

export const DEFAULT_REGION: RegionSettings = { reach: 0.7, centerX: 0.5, centerY: 0.5 };
export const REACH_RANGE = [0.3, 1] as const;

/** A rectangle in displayed, normalised image coordinates. */
export interface NormalizedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Converts a point from unmirrored camera coordinates to displayed coordinates. */
export function toDisplayed(point: Vec2, mirror: boolean): Vec2 {
  return { x: mirror ? 1 - point.x : point.x, y: point.y };
}

/**
 * The region rectangle for a camera image of aspect `imageAspect` (width / height) and a viewport
 * of aspect `viewportAspect`.
 *
 * In image-height units the camera image is A × 1. The region has the viewport's aspect ratio, so
 * the mapping onto the viewport is a uniform scale: circles drawn in the air stay circles. Its
 * size is `reach` times the largest such rectangle that fits in the image, and it is moved inside
 * the image if its centre is too close to an edge.
 */
export function regionRect(
  settings: RegionSettings,
  imageAspect: number,
  viewportAspect: number,
): NormalizedRect {
  const a = imageAspect > 0 && Number.isFinite(imageAspect) ? imageAspect : 1;
  const v = viewportAspect > 0 && Number.isFinite(viewportAspect) ? viewportAspect : a;
  const reach = clamp(settings.reach, REACH_RANGE[0], REACH_RANGE[1]);
  // Largest v-shaped rectangle inside the a × 1 image, in image-height units.
  const fitWidth = v >= a ? a : v;
  const fitHeight = v >= a ? a / v : 1;
  const width = (fitWidth * reach) / a; // back to normalised width
  const height = fitHeight * reach;
  return {
    x: clamp(settings.centerX - width / 2, 0, 1 - width),
    y: clamp(settings.centerY - height / 2, 0, 1 - height),
    width,
    height,
  };
}

/** Maps a displayed image point to viewport pixels. Points outside the region map outside. */
export function mapToViewport(point: Vec2, rect: NormalizedRect, viewport: Size): Vec2 {
  return {
    x: ((point.x - rect.x) / rect.width) * viewport.width,
    y: ((point.y - rect.y) / rect.height) * viewport.height,
  };
}

/** Region settings centred on a displayed image point (for "centre on my hand"). */
export function centeredOn(settings: RegionSettings, point: Vec2): RegionSettings {
  return { ...settings, centerX: clamp(point.x, 0, 1), centerY: clamp(point.y, 0, 1) };
}
