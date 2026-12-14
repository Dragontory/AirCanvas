import { boundsCenter, boundsCorners, boundsOfPoints, type Bounds } from '../math/bounds';
import { clamp } from '../math/scalar';
import {
  applySimilarity,
  invertSimilarity,
  normalizeAngle,
  type Similarity,
} from '../math/similarity';
import type { Vec2 } from '../math/vec2';

/**
 * The view is the similarity transform V mapping world coordinates to screen coordinates (CSS
 * pixels relative to the canvas element's top-left corner):
 *
 *     screen = V(world) = s · R(θ) · world + t
 *
 * All functions here are pure: they take a view and return a new one.
 */

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 20;
export const ROTATION_STEP = Math.PI / 12; // 15°

export interface ViewportSize {
  readonly width: number;
  readonly height: number;
}

export function clampZoom(scale: number): number {
  return clamp(scale, MIN_ZOOM, MAX_ZOOM);
}

export function screenToWorld(view: Similarity, screen: Vec2): Vec2 {
  return applySimilarity(invertSimilarity(view), screen);
}

export function worldToScreen(view: Similarity, world: Vec2): Vec2 {
  return applySimilarity(view, world);
}

/**
 * Chooses the translation so that `world` lands on `screen` for the given scale and rotation:
 * from screen = s·R(θ)·world + t it follows that t = screen − s·R(θ)·world.
 */
function anchorView(scale: number, rotation: number, world: Vec2, screen: Vec2): Similarity {
  const mapped = applySimilarity({ scale, rotation, tx: 0, ty: 0 }, world);
  return { scale, rotation, tx: screen.x - mapped.x, ty: screen.y - mapped.y };
}

export function panView(view: Similarity, dx: number, dy: number): Similarity {
  return { ...view, tx: view.tx + dx, ty: view.ty + dy };
}

/**
 * Multiplies the zoom by `factor` while keeping the world point under `anchor` (a screen point)
 * fixed, so content zooms toward the cursor rather than toward the origin.
 */
export function zoomViewAt(view: Similarity, anchor: Vec2, factor: number): Similarity {
  return zoomViewTo(view, anchor, view.scale * factor);
}

export function zoomViewTo(view: Similarity, anchor: Vec2, scale: number): Similarity {
  const world = screenToWorld(view, anchor);
  return anchorView(clampZoom(scale), view.rotation, world, anchor);
}

/** Rotates the view by `delta` radians around a fixed screen point. */
export function rotateViewAt(view: Similarity, anchor: Vec2, delta: number): Similarity {
  return rotateViewTo(view, anchor, view.rotation + delta);
}

export function rotateViewTo(view: Similarity, anchor: Vec2, rotation: number): Similarity {
  const world = screenToWorld(view, anchor);
  return anchorView(view.scale, normalizeAngle(rotation), world, anchor);
}

/**
 * Rotates by one step and snaps to the nearest multiple of the step, so repeated key presses
 * land exactly on 15°, 30°, … instead of accumulating floating-point error.
 */
export function stepViewRotation(view: Similarity, anchor: Vec2, direction: 1 | -1): Similarity {
  const steps = Math.round(view.rotation / ROTATION_STEP) + direction;
  return rotateViewTo(view, anchor, steps * ROTATION_STEP);
}

export function viewportCenter(viewport: ViewportSize): Vec2 {
  return { x: viewport.width / 2, y: viewport.height / 2 };
}

/**
 * Fits `bounds` (world) into the viewport with `padding` CSS pixels on each side, keeping the
 * current rotation. The content's extent is measured in the rotated frame, so a rotated view
 * still fits snugly.
 */
export function fitViewToBounds(
  view: Similarity,
  bounds: Bounds,
  viewport: ViewportSize,
  padding = 48,
): Similarity {
  const rotated = boundsOfPoints(
    boundsCorners(bounds).map((corner) =>
      applySimilarity({ scale: 1, rotation: view.rotation, tx: 0, ty: 0 }, corner),
    ),
  )!;
  const contentWidth = Math.max(rotated.maxX - rotated.minX, 1e-6);
  const contentHeight = Math.max(rotated.maxY - rotated.minY, 1e-6);
  const availableWidth = Math.max(viewport.width - padding * 2, 1);
  const availableHeight = Math.max(viewport.height - padding * 2, 1);
  const scale = clampZoom(Math.min(availableWidth / contentWidth, availableHeight / contentHeight));
  return anchorView(scale, view.rotation, boundsCenter(bounds), viewportCenter(viewport));
}

/** World-space axis-aligned bounds of everything visible in the viewport. */
export function visibleWorldBounds(view: Similarity, viewport: ViewportSize): Bounds {
  const inverse = invertSimilarity(view);
  const corners = boundsCorners({ minX: 0, minY: 0, maxX: viewport.width, maxY: viewport.height });
  return boundsOfPoints(corners.map((corner) => applySimilarity(inverse, corner)))!;
}

/**
 * Grid spacing in world units that keeps on-screen spacing within [minScreen, 2·minScreen).
 *
 * Spacing is base·2ᵏ with k = ⌈log₂(minScreen / (base·s))⌉. Because levels differ by powers of
 * two, every coarser grid is a subset of the finer one, so dots never jump as you zoom.
 */
export function adaptiveGridSpacing(scale: number, base = 24, minScreen = 16): number {
  const k = Math.ceil(Math.log2(minScreen / (base * scale)));
  return base * 2 ** k;
}

export function rotationInDegrees(view: Similarity): number {
  const degrees = (view.rotation * 180) / Math.PI;
  const rounded = Math.round(degrees);
  return Object.is(rounded, -0) ? 0 : rounded;
}

export interface TwoPointOptions {
  /** Follow the rotation of the line between the points (otherwise only pan and zoom). */
  readonly rotate: boolean;
  /**
   * Rotation smaller than this is ignored and larger rotation is reduced by it (radians), so
   * zooming with slightly tilting hands does not also turn the canvas. The mapping stays
   * continuous: there is no jump when the dead zone is exceeded.
   */
  readonly rotationDeadZone: number;
  /** Below this distance between the points (screen px) zoom and rotation are not applied. */
  readonly minSpan: number;
}

export const DEFAULT_TWO_POINT_OPTIONS: TwoPointOptions = {
  rotate: true,
  rotationDeadZone: (4 * Math.PI) / 180,
  minSpan: 40,
};

/**
 * The view after a two-point gesture (two pinching hands) moved from `start` to `now`, given the
 * view `initial` when it started.
 *
 * The canvas behaves as if pinned to both hands: the midpoint between the hands carries the
 * canvas point under it, the change in their distance zooms, and the change in the angle of the
 * line between them rotates. With midpoints m₀, m, spans d₀, d and initial view V₀:
 *
 *     V(w) = s · R(θ) · (V₀(w) − m₀) + m,   s = |d| / |d₀|,   θ = ∠d − ∠d₀
 *
 * The result depends only on `initial`, `start` and `now`, never on the frames in between, so
 * repeated updates cannot accumulate drift: returning the hands to `start` restores `initial`.
 * Zoom is clamped to the view limits around the midpoint.
 */
export function twoPointView(
  initial: Similarity,
  start: readonly [Vec2, Vec2],
  now: readonly [Vec2, Vec2],
  options: TwoPointOptions = DEFAULT_TWO_POINT_OPTIONS,
): Similarity {
  const [a0, b0] = start;
  const [a, b] = now;
  const m0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
  const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const d0 = { x: b0.x - a0.x, y: b0.y - a0.y };
  const d = { x: b.x - a.x, y: b.y - a.y };
  const span0 = Math.hypot(d0.x, d0.y);
  const span = Math.hypot(d.x, d.y);

  let factor = 1;
  let delta = 0;
  if (span0 >= options.minSpan && span >= options.minSpan) {
    factor = span / span0;
    if (options.rotate) {
      const raw = normalizeAngle(Math.atan2(d.y, d.x) - Math.atan2(d0.y, d0.x));
      delta = Math.sign(raw) * Math.max(0, Math.abs(raw) - options.rotationDeadZone);
    }
  }
  const scale = clampZoom(initial.scale * factor);
  const s = scale / initial.scale;
  const cos = Math.cos(delta);
  const sin = Math.sin(delta);
  // t = s·R(θ)·(t₀ − m₀) + m
  const ox = initial.tx - m0.x;
  const oy = initial.ty - m0.y;
  return {
    scale,
    rotation: normalizeAngle(initial.rotation + delta),
    tx: s * (cos * ox - sin * oy) + m.x,
    ty: s * (sin * ox + cos * oy) + m.y,
  };
}
