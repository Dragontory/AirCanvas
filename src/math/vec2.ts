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

export function subtract(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

/** Linear interpolation a + t·(b − a). */
export function lerp(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** z-component of the 3D cross product (a × b); its sign gives the turn direction. */
export function cross(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x;
}

/**
 * Shortest distance from p to the closed segment ab.
 *
 * Projects p onto the infinite line through a and b, t = ((p − a)·(b − a)) / ‖b − a‖², then
 * clamps t to [0, 1] so the closest point stays on the segment.
 */
export function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) {
    return distance(p, a);
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * Whether closed segments ab and cd share at least one point.
 *
 * Uses orientation tests: the segments properly cross when c and d lie on opposite sides of ab
 * and a and b lie on opposite sides of cd. Collinear touching cases are resolved with a bounding
 * box check.
 */
export function segmentsIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const ab = subtract(b, a);
  const cd = subtract(d, c);
  const d1 = cross(ab, subtract(c, a));
  const d2 = cross(ab, subtract(d, a));
  const d3 = cross(cd, subtract(a, c));
  const d4 = cross(cd, subtract(b, c));
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  const onSegment = (p: Vec2, q: Vec2, r: Vec2): boolean =>
    Math.min(p.x, q.x) <= r.x &&
    r.x <= Math.max(p.x, q.x) &&
    Math.min(p.y, q.y) <= r.y &&
    r.y <= Math.max(p.y, q.y);
  return (
    (d1 === 0 && onSegment(a, b, c)) ||
    (d2 === 0 && onSegment(a, b, d)) ||
    (d3 === 0 && onSegment(c, d, a)) ||
    (d4 === 0 && onSegment(c, d, b))
  );
}
