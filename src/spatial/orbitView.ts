import type { Vec2 } from '../math/vec2';
import {
  add3,
  addScaled3,
  cross3,
  dot3,
  length3,
  normalize3,
  scale3,
  subtract3,
  vec3,
  type Ray3,
  type Vec3,
} from '../math/vec3';

/**
 * The 3D camera, as an orbit around a target point:
 *
 *   position = target + distance · (cos e · sin a, sin e, cos e · cos a)
 *
 * with azimuth `a` around +Y (0: the camera is on +Z, looking towards −Z, the "front" view) and
 * elevation `e` above the ground plane. Stored as parameters rather than a matrix, so it is
 * exact, cannot drift, and serialises as four numbers.
 */
export interface OrbitView {
  readonly target: Vec3;
  readonly distance: number;
  /** Radians, in (−π, π]. */
  readonly azimuth: number;
  /** Radians, within ±MAX_ELEVATION. */
  readonly elevation: number;
}

/** Vertical field of view of the perspective camera. */
export const FOV_DEGREES = 40;
const TAN_HALF_FOV = Math.tan(((FOV_DEGREES / 2) * Math.PI) / 180);

/** Elevation stops short of straight up or down, where "up" on screen would be undefined. */
export const MAX_ELEVATION = (89 * Math.PI) / 180;
export const MIN_DISTANCE = 1;
export const MAX_DISTANCE = 80;

/** Half the side of the ground grid (world units); the scene is sized around it. */
export const GROUND_HALF_SIZE = 10;

export const DEFAULT_ORBIT_VIEW: OrbitView = {
  target: vec3(0, 2, 0),
  distance: 11,
  azimuth: 0,
  elevation: (12 * Math.PI) / 180,
};

/** Orbiting by dragging: a drag across the whole viewport width turns the view half a turn. */
export const ORBIT_RADIANS_PER_VIEWPORT = Math.PI;

export interface ViewportSize {
  readonly width: number;
  readonly height: number;
}

/** The camera's position and orthonormal axes (right, up, forward) in world space. */
export interface CameraBasis {
  readonly position: Vec3;
  readonly forward: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** Wraps an angle into (−π, π]. */
export function wrapAngle(angle: number): number {
  const turn = Math.PI * 2;
  let wrapped = ((angle % turn) + turn) % turn;
  if (wrapped > Math.PI) {
    wrapped -= turn;
  }
  return wrapped;
}

/** Clamps every parameter into its valid range. */
export function normalizeOrbitView(view: OrbitView): OrbitView {
  return {
    target: view.target,
    distance: clamp(view.distance, MIN_DISTANCE, MAX_DISTANCE),
    azimuth: wrapAngle(view.azimuth),
    elevation: clamp(view.elevation, -MAX_ELEVATION, MAX_ELEVATION),
  };
}

/** Unit vector from the target towards the camera. */
function towardsCamera(view: OrbitView): Vec3 {
  const cosE = Math.cos(view.elevation);
  return vec3(
    cosE * Math.sin(view.azimuth),
    Math.sin(view.elevation),
    cosE * Math.cos(view.azimuth),
  );
}

/**
 * Position and axes, matching Three.js's `camera.lookAt(target)` with up = +Y: `right` is
 * horizontal, `up` = right × forward.
 */
export function cameraBasis(view: OrbitView): CameraBasis {
  const back = towardsCamera(view);
  const position = addScaled3(view.target, back, view.distance);
  const forward = scale3(back, -1);
  const right = vec3(Math.cos(view.azimuth), 0, -Math.sin(view.azimuth));
  const up = cross3(right, forward);
  return { position, forward, right, up };
}

/** World units per CSS pixel at `depth` units in front of the camera. */
export function worldPerPixel(depth: number, viewport: ViewportSize): number {
  return viewport.height > 0 ? (2 * depth * TAN_HALF_FOV) / viewport.height : 0;
}

/** The ray from the camera through a viewport point (CSS pixels, origin top left). */
export function rayThrough(view: OrbitView, point: Vec2, viewport: ViewportSize): Ray3 {
  const basis = cameraBasis(view);
  const aspect = viewport.height > 0 ? viewport.width / viewport.height : 1;
  const ndcX = viewport.width > 0 ? (2 * point.x) / viewport.width - 1 : 0;
  const ndcY = viewport.height > 0 ? 1 - (2 * point.y) / viewport.height : 0;
  const direction = normalize3(
    add3(
      basis.forward,
      add3(
        scale3(basis.right, ndcX * TAN_HALF_FOV * aspect),
        scale3(basis.up, ndcY * TAN_HALF_FOV),
      ),
    ),
  );
  return { origin: basis.position, direction };
}

/**
 * Projects a world point to viewport coordinates, with its depth in front of the camera
 * (negative: behind the camera, where the screen position is meaningless).
 */
export function projectPoint(
  view: OrbitView,
  point: Vec3,
  viewport: ViewportSize,
): { readonly x: number; readonly y: number; readonly depth: number } {
  const basis = cameraBasis(view);
  const relative = subtract3(point, basis.position);
  const depth = dot3(relative, basis.forward);
  const aspect = viewport.height > 0 ? viewport.width / viewport.height : 1;
  const safeDepth = Math.abs(depth) < 1e-9 ? 1e-9 : depth;
  const ndcX = dot3(relative, basis.right) / (safeDepth * TAN_HALF_FOV * aspect);
  const ndcY = dot3(relative, basis.up) / (safeDepth * TAN_HALF_FOV);
  return {
    x: ((ndcX + 1) / 2) * viewport.width,
    y: ((1 - ndcY) / 2) * viewport.height,
    depth,
  };
}

/** Turns the camera around the target (dragging right turns the scene to the right). */
export function orbitBy(view: OrbitView, deltaAzimuth: number, deltaElevation: number): OrbitView {
  return normalizeOrbitView({
    ...view,
    azimuth: view.azimuth + deltaAzimuth,
    elevation: view.elevation + deltaElevation,
  });
}

/** Orbit for a drag of (dx, dy) CSS pixels: the scene follows the pointer. */
export function orbitByDrag(
  view: OrbitView,
  dx: number,
  dy: number,
  viewport: ViewportSize,
): OrbitView {
  if (viewport.width <= 0) {
    return view;
  }
  const radiansPerPixel = ORBIT_RADIANS_PER_VIEWPORT / viewport.width;
  return orbitBy(view, -dx * radiansPerPixel, dy * radiansPerPixel);
}

/** Moves the camera towards (factor > 1) or away from the target. */
export function dollyBy(view: OrbitView, factor: number): OrbitView {
  if (!(factor > 0)) {
    return view;
  }
  return normalizeOrbitView({ ...view, distance: view.distance / factor });
}

/**
 * Moves the target so that content at the target's depth follows a drag of (dx, dy) CSS pixels.
 */
export function panByPixels(
  view: OrbitView,
  dx: number,
  dy: number,
  viewport: ViewportSize,
): OrbitView {
  const { right, up } = cameraBasis(view);
  const perPixel = worldPerPixel(view.distance, viewport);
  const target = addScaled3(addScaled3(view.target, right, -dx * perPixel), up, dy * perPixel);
  return { ...view, target };
}

export type ViewPreset = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'perspective';

export const VIEW_PRESET_LABELS: Readonly<Record<ViewPreset, string>> = {
  front: 'Front',
  back: 'Back',
  left: 'Left',
  right: 'Right',
  top: 'Top',
  bottom: 'Bottom',
  perspective: 'Three-quarter',
};

/** Direction angles of each preset: the camera looks at the target from that side. */
const PRESET_ANGLES: Readonly<Record<ViewPreset, readonly [number, number]>> = {
  front: [0, 0],
  back: [Math.PI, 0],
  right: [Math.PI / 2, 0],
  left: [-Math.PI / 2, 0],
  top: [0, MAX_ELEVATION],
  bottom: [0, -MAX_ELEVATION],
  perspective: [Math.PI / 4, (30 * Math.PI) / 180],
};

/** Looks at the current target from a fixed direction, keeping the distance. */
export function presetView(view: OrbitView, preset: ViewPreset): OrbitView {
  const [azimuth, elevation] = PRESET_ANGLES[preset];
  return normalizeOrbitView({ ...view, azimuth, elevation });
}

/** The preset a view matches (within half a degree), if any. */
export function matchingPreset(view: OrbitView): ViewPreset | null {
  const tolerance = (0.5 * Math.PI) / 180;
  for (const [preset, [azimuth, elevation]] of Object.entries(PRESET_ANGLES) as [
    ViewPreset,
    readonly [number, number],
  ][]) {
    const vertical = Math.abs(elevation) === MAX_ELEVATION;
    if (
      Math.abs(view.elevation - elevation) <= tolerance &&
      (vertical || Math.abs(wrapAngle(view.azimuth - azimuth)) <= tolerance)
    ) {
      return preset;
    }
  }
  return null;
}

/** An axis-aligned box in world space. */
export interface Bounds3 {
  readonly min: Vec3;
  readonly max: Vec3;
}

/**
 * Keeps the direction and frames `bounds`: the target moves to the box's centre and the
 * distance makes its bounding sphere fill about 80% of the smaller viewport side.
 */
export function fitView(
  view: OrbitView,
  bounds: Bounds3 | null,
  viewport: ViewportSize,
): OrbitView {
  if (bounds === null) {
    return view;
  }
  const center = scale3(add3(bounds.min, bounds.max), 0.5);
  const radius = Math.max(0.25, length3(subtract3(bounds.max, center)));
  const aspect = viewport.height > 0 ? viewport.width / viewport.height : 1;
  const halfAngle = Math.atan(TAN_HALF_FOV * Math.min(1, aspect));
  const distance = radius / Math.sin(halfAngle) / 0.8;
  return normalizeOrbitView({ ...view, target: center, distance });
}

/** Whether two views are the same (used to skip redundant renders and saves). */
export function sameOrbitView(a: OrbitView, b: OrbitView): boolean {
  return (
    a.distance === b.distance &&
    a.azimuth === b.azimuth &&
    a.elevation === b.elevation &&
    a.target.x === b.target.x &&
    a.target.y === b.target.y &&
    a.target.z === b.target.z
  );
}

/** For tests and readouts: the camera's distance from a world point along the view axis. */
export function depthOf(view: OrbitView, point: Vec3): number {
  const basis = cameraBasis(view);
  return dot3(subtract3(point, basis.position), basis.forward);
}

/** Below this starting span (px) the hands are too close for a stable zoom ratio. */
export const MIN_TWO_HAND_SPAN = 40;

/**
 * The view for two pinching hands, computed from the gesture's start (so nothing accumulates):
 * moving the midpoint pans, spreading the hands zooms in by the ratio of the spans (as touch
 * pinch-zoom), and twisting them like a steering wheel turns the scene about the vertical axis
 * (clockwise on screen turns it like a drag to the right).
 */
export function twoHandOrbit(
  start: OrbitView,
  from: readonly [Vec2, Vec2],
  to: readonly [Vec2, Vec2],
  viewport: ViewportSize,
  rotate: boolean,
): OrbitView {
  const midpoint = ([a, b]: readonly [Vec2, Vec2]): Vec2 => ({
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  });
  const span = ([a, b]: readonly [Vec2, Vec2]): number => Math.hypot(b.x - a.x, b.y - a.y);
  const angle = ([a, b]: readonly [Vec2, Vec2]): number => Math.atan2(b.y - a.y, b.x - a.x);
  const m0 = midpoint(from);
  const m1 = midpoint(to);
  let view = panByPixels(start, m1.x - m0.x, m1.y - m0.y, viewport);
  const startSpan = span(from);
  if (startSpan >= MIN_TWO_HAND_SPAN) {
    view = dollyBy(view, span(to) / startSpan);
  }
  if (rotate) {
    view = orbitBy(view, -wrapAngle(angle(to) - angle(from)), 0);
  }
  return view;
}

/** The name of a view for the status bar: a preset, the default view, or "Custom view". */
export function viewLabel(view: OrbitView): string {
  const preset = matchingPreset(view);
  if (preset !== null) {
    return VIEW_PRESET_LABELS[preset];
  }
  const tolerance = (0.5 * Math.PI) / 180;
  const isDefault =
    Math.abs(wrapAngle(view.azimuth - DEFAULT_ORBIT_VIEW.azimuth)) < tolerance &&
    Math.abs(view.elevation - DEFAULT_ORBIT_VIEW.elevation) < tolerance;
  return isDefault ? 'Default view' : 'Custom view';
}
