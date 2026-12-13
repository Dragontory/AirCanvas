/** An immutable 3D vector. */
export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export const ZERO3: Vec3 = { x: 0, y: 0, z: 0 };

export function vec3(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

export function add3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function subtract3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scale3(a: Vec3, factor: number): Vec3 {
  return { x: a.x * factor, y: a.y * factor, z: a.z * factor };
}

export function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function length3(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

export function distance3(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** Unit vector in the direction of `a`, or the zero vector when `a` has no length. */
export function normalize3(a: Vec3): Vec3 {
  const length = length3(a);
  return length > 0 ? scale3(a, 1 / length) : ZERO3;
}

/** Mean of a non-empty list of points. */
export function centroid3(points: readonly Vec3[]): Vec3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const point of points) {
    x += point.x;
    y += point.y;
    z += point.z;
  }
  const n = Math.max(points.length, 1);
  return { x: x / n, y: y / n, z: z / n };
}

/**
 * Angle between two vectors in radians, in [0, π]. Uses atan2(|a×b|, a·b), which stays accurate
 * for nearly parallel vectors where acos(a·b) loses precision. Zero-length input gives 0.
 */
export function angleBetween3(a: Vec3, b: Vec3): number {
  return Math.atan2(length3(cross3(a, b)), dot3(a, b));
}

/** Rotates `v` about the unit axis `axis` by `angle` radians (Rodrigues' formula). */
export function rotateAboutAxis3(v: Vec3, axis: Vec3, angle: number): Vec3 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const term1 = scale3(v, cos);
  const term2 = scale3(cross3(axis, v), sin);
  const term3 = scale3(axis, dot3(axis, v) * (1 - cos));
  return add3(add3(term1, term2), term3);
}
