import { depthOf, projectPoint, worldPerPixel, type OrbitView } from './orbitView';
import type { SpatialStroke } from './types';

/** Thumbnail side in pixels (the same as 2D thumbnails). */
export const SPATIAL_THUMBNAIL_SIZE = 240;
const BACKGROUND = '#16171b';
const MARGIN = 0.1;
/** A nominal square viewport for projecting before fitting into the thumbnail. */
const NOMINAL = { width: 1000, height: 1000 };

interface Projected {
  readonly stroke: SpatialStroke;
  readonly points: readonly { x: number; y: number }[];
  /** Pixels per world unit at the stroke's mean depth (nominal viewport). */
  readonly pixelsPerUnit: number;
  readonly depth: number;
}

/**
 * A preview of the 3D scene from the saved camera, drawn with Canvas 2D (no WebGL, so drawings
 * can be listed and saved without the 3D viewport): each stroke is projected and drawn as a
 * line as wide as its tube at its mean depth, farthest first. No shading; it is a thumbnail.
 */
export function renderSpatialThumbnail(
  strokes: readonly SpatialStroke[],
  view: OrbitView,
): string | null {
  const projected: Projected[] = [];
  for (const stroke of strokes) {
    const points = stroke.points
      .map((point) => projectPoint(view, point, NOMINAL))
      .filter((point) => point.depth > 0.05);
    if (points.length === 0) {
      continue;
    }
    const depth =
      stroke.points.reduce((sum, point) => sum + depthOf(view, point), 0) / stroke.points.length;
    projected.push({
      stroke,
      points,
      depth,
      pixelsPerUnit: depth > 0 ? 1 / worldPerPixel(depth, NOMINAL) : 0,
    });
  }
  if (projected.length === 0) {
    return null;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { points } of projected) {
    for (const point of points) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
  }
  const size = SPATIAL_THUMBNAIL_SIZE;
  const extent = Math.max(maxX - minX, maxY - minY, 1);
  const scale = Math.min(4, (size * (1 - 2 * MARGIN)) / extent);
  const offsetX = size / 2 - ((minX + maxX) / 2) * scale;
  const offsetY = size / 2 - ((minY + maxY) / 2) * scale;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (context === null) {
      return null;
    }
    context.fillStyle = BACKGROUND;
    context.fillRect(0, 0, size, size);
    context.lineCap = 'round';
    context.lineJoin = 'round';
    for (const { stroke, points, pixelsPerUnit } of [...projected].sort(
      (a, b) => b.depth - a.depth,
    )) {
      context.globalAlpha = stroke.opacity;
      context.strokeStyle = stroke.color;
      context.fillStyle = stroke.color;
      const width = Math.max(1, stroke.width * pixelsPerUnit * scale);
      context.lineWidth = width;
      const [first, ...rest] = points;
      context.beginPath();
      context.moveTo(first!.x * scale + offsetX, first!.y * scale + offsetY);
      if (rest.length === 0) {
        context.arc(
          first!.x * scale + offsetX,
          first!.y * scale + offsetY,
          width / 2,
          0,
          Math.PI * 2,
        );
        context.fill();
        continue;
      }
      for (const point of rest) {
        context.lineTo(point.x * scale + offsetX, point.y * scale + offsetY);
      }
      context.stroke();
    }
    const url = canvas.toDataURL('image/webp', 0.8);
    return typeof url === 'string' && url.startsWith('data:image/') ? url : null;
  } catch {
    return null;
  }
}
