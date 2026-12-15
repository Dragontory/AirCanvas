/**
 * 3D artwork: strokes in world space, drawn as tubes. World units are scene units (the ground
 * grid is 20 × 20 units); +Y is up.
 */
export interface SpatialPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Milliseconds since the stroke started (for replay). */
  readonly t: number;
}

export interface SpatialStyle {
  /** Lowercase `#rrggbb`. */
  readonly color: string;
  /** Tube diameter in world units. */
  readonly width: number;
  /** [0, 1]; below 1 the tube is rendered translucent. */
  readonly opacity: number;
}

export interface SpatialStroke extends SpatialStyle {
  readonly id: string;
  /** Wall-clock start time in Unix epoch milliseconds. */
  readonly startedAt: number;
  /** At least one sample; one sample is drawn as a ball. */
  readonly points: readonly SpatialPoint[];
}

/**
 * Brush sizes are shared with the 2D tools (in pixels); in 3D a size of 1 is this many world
 * units of tube diameter, so a stroke looks about as thick as in 2D at the default camera
 * distance.
 */
export const SPATIAL_UNITS_PER_SIZE = 0.01;
export const MIN_SPATIAL_WIDTH = 0.005;
export const MAX_SPATIAL_WIDTH = 2;

export const clampSpatialWidth = (width: number): number =>
  Math.min(MAX_SPATIAL_WIDTH, Math.max(MIN_SPATIAL_WIDTH, width));
