import type { StoreApi } from 'zustand/vanilla';
import { createLiveValue } from '../state/liveValue';
import type { Vec3 } from '../math/vec3';
import type { ElementSize } from '../render/observeCanvasSize';
import { drawingPlane, type DrawingPlane } from './drawingPlane';
import { depthOf, worldPerPixel, type OrbitView, type ViewportSize } from './orbitView';
import { planePoint, type SpatialAction } from './spatialSessions';
import type { SpatialStyle } from './types';
import type { Vec2 } from '../math/vec2';
import type { SpatialEngine } from './spatialEngine';
import type { SpatialViewStore } from './spatialStore';

/** The 3D brush cursor: where the next stroke would start, on the drawing plane. */
export interface SpatialCursor {
  readonly point: Vec3;
  readonly plane: DrawingPlane;
  /** Tube diameter in world units (drawing); ignored for the eraser. */
  readonly diameter: number;
  readonly color: string;
  readonly mode: 'draw' | 'erase';
}

export interface SpatialSnapshotOptions {
  /** Multiple of the viewport's CSS size. */
  readonly scale: number;
  /** No background, grid or axes: only the strokes, on transparency. */
  readonly transparent: boolean;
}

/** What the 3D viewport needs from a renderer (implemented with Three.js, faked in tests). */
export interface SpatialRenderer {
  resize(size: ElementSize): void;
  setCursor(cursor: SpatialCursor | null): void;
  /** A PNG of the current view, without the cursor and drawing plane. */
  snapshot(options: SpatialSnapshotOptions): Promise<Blob | null>;
  dispose(): void;
}

export interface SpatialRendererDeps {
  readonly canvas: HTMLCanvasElement;
  readonly engine: SpatialEngine;
  readonly store: StoreApi<SpatialViewStore>;
  /** Told how long each frame took to draw (for the performance panel). */
  readonly onFrame?: (durationMs: number, at: number) => void;
}

export type SpatialRendererFactory = (deps: SpatialRendererDeps) => Promise<SpatialRenderer>;

/**
 * The Three.js renderer, loaded on first use so Three.js (the largest dependency) is only
 * downloaded when 3D mode is opened. Rejects when WebGL is unavailable.
 */
export const loadThreeRenderer: SpatialRendererFactory = async (deps) => {
  const module = await import('./three/threeRenderer');
  return module.createThreeRenderer(deps);
};

/**
 * The renderer of the 3D viewport while it is shown, so the export dialog can take a picture
 * of the current view. Null while the viewport is closed, loading or without WebGL.
 */
export const activeSpatialRenderer = createLiveValue<SpatialRenderer | null>(null);

/**
 * The 3D cursor for a pointer or hand at `local`: where a stroke would start on the drawing
 * plane. Null for orbiting and panning, and where the plane is not under the pointer.
 */
export function spatialCursorAt(
  view: OrbitView,
  viewport: ViewportSize,
  depth: number,
  local: Vec2,
  action: SpatialAction,
  style: SpatialStyle | null,
): SpatialCursor | null {
  if (action === 'orbit' || action === 'pan') {
    return null;
  }
  const plane = drawingPlane(view, depth);
  const point = planePoint(view, viewport, plane, local);
  if (point === null) {
    return null;
  }
  return {
    point,
    plane,
    diameter: style?.width ?? 0,
    color: style?.color ?? '#ffffff',
    mode: action === 'erase' ? 'erase' : 'draw',
  };
}

/** The on-screen diameter (CSS px) of a tube of `width` world units at `point`. */
export function screenDiameter(
  view: OrbitView,
  viewport: ViewportSize,
  point: Vec3,
  width: number,
): number {
  const perPixel = worldPerPixel(depthOf(view, point), viewport);
  return perPixel > 0 ? width / perPixel : 0;
}
