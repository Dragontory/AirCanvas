/** An immutable point or vector in a 2D Cartesian coordinate system. */
export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

/** Euclidean distance ‖b − a‖. */
export function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Midpoint of the segment ab. */
export function midpoint(a: Vec2, b: Vec2): Vec2 {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
