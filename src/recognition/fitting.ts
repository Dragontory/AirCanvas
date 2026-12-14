import { distance, type Vec2 } from '../math/vec2';
import { simplifyIndices } from '../signal/curves';

/**
 * Geometric fitting used by shape recognition. Pure functions on world-space points; see
 * docs/shape-recognition.md for the derivations.
 */

/** Length of the polyline (plus the closing edge when `closed`). */
export function pathLength(points: readonly Vec2[], closed = false): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    total += distance(points[index - 1]!, points[index]!);
  }
  if (closed && points.length > 2) {
    total += distance(points[points.length - 1]!, points[0]!);
  }
  return total;
}

/** Drops consecutive duplicate points. */
export function dedupe(points: readonly Vec2[]): Vec2[] {
  const result: Vec2[] = [];
  for (const point of points) {
    const last = result[result.length - 1];
    if (last === undefined || last.x !== point.x || last.y !== point.y) {
      result.push({ x: point.x, y: point.y });
    }
  }
  return result;
}

/**
 * `count` points spaced evenly along the polyline, first and last included. Resampling makes the
 * fits independent of drawing speed: a slow stretch with many samples would otherwise weigh more.
 */
export function resample(points: readonly Vec2[], count: number): Vec2[] {
  const first = points[0];
  if (first === undefined || count < 2) {
    return first === undefined ? [] : [first];
  }
  const total = pathLength(points);
  if (total === 0) {
    return Array.from({ length: count }, () => ({ x: first.x, y: first.y }));
  }
  const step = total / (count - 1);
  const result: Vec2[] = [{ x: first.x, y: first.y }];
  let segment = 1;
  let travelled = 0; // distance from the start to points[segment - 1]
  for (let index = 1; index < count - 1; index += 1) {
    const target = index * step;
    let a = points[segment - 1]!;
    let b = points[segment]!;
    let length = distance(a, b);
    while (travelled + length < target && segment < points.length - 1) {
      travelled += length;
      segment += 1;
      a = b;
      b = points[segment]!;
      length = distance(a, b);
    }
    const t = length > 0 ? Math.min(1, (target - travelled) / length) : 0;
    result.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  const last = points[points.length - 1]!;
  result.push({ x: last.x, y: last.y });
  return result;
}

/**
 * Light smoothing of an open polyline: `passes` applications of the [1, 2, 1] / 4 kernel, ends
 * fixed. Removes sample-to-sample jitter, which would otherwise inflate the path length and add
 * spurious turning, while barely moving shapes larger than a few samples.
 */
export function smooth(points: readonly Vec2[], passes: number): Vec2[] {
  let current = points.map((point) => ({ x: point.x, y: point.y }));
  for (let pass = 0; pass < passes; pass += 1) {
    current = current.map((point, index) => {
      const before = current[index - 1];
      const after = current[index + 1];
      if (before === undefined || after === undefined) {
        return point;
      }
      return {
        x: (before.x + 2 * point.x + after.x) / 4,
        y: (before.y + 2 * point.y + after.y) / 4,
      };
    });
  }
  return current;
}

export function centroid(points: readonly Vec2[]): Vec2 {
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point.x;
    y += point.y;
  }
  const count = Math.max(points.length, 1);
  return { x: x / count, y: y / count };
}

/** Diagonal of the axis-aligned bounding box: the size measure errors are divided by. */
export function boundingDiagonal(points: readonly Vec2[]): number {
  if (points.length === 0) {
    return 0;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return Math.hypot(maxX - minX, maxY - minY);
}

export function rms(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }
  let sum = 0;
  for (const value of values) {
    sum += value * value;
  }
  return Math.sqrt(sum / values.length);
}

export interface LineFit {
  /** A point on the line (the centroid of the points). */
  readonly center: Vec2;
  /** Unit direction. */
  readonly direction: Vec2;
  /** Root-mean-square perpendicular distance of the points from the line. */
  readonly rms: number;
}

/**
 * Total least-squares line fit (principal component analysis): the line through the centroid
 * along the principal eigenvector of the covariance matrix minimises the sum of squared
 * *perpendicular* distances, so it works for vertical lines too (unlike y = ax + b). The
 * principal angle is θ = ½·atan2(2·Sxy, Sxx − Syy).
 */
export function fitLine(points: readonly Vec2[]): LineFit {
  const center = centroid(points);
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const point of points) {
    const dx = point.x - center.x;
    const dy = point.y - center.y;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const direction = { x: Math.cos(angle), y: Math.sin(angle) };
  const distances = points.map(
    (point) => (point.x - center.x) * -direction.y + (point.y - center.y) * direction.x,
  );
  return { center, direction, rms: rms(distances) };
}

/** Projection of `point` onto the fitted line. */
export function projectOntoLine(point: Vec2, line: Pick<LineFit, 'center' | 'direction'>): Vec2 {
  const t =
    (point.x - line.center.x) * line.direction.x + (point.y - line.center.y) * line.direction.y;
  return { x: line.center.x + line.direction.x * t, y: line.center.y + line.direction.y * t };
}

export interface CircleFit {
  readonly center: Vec2;
  readonly radius: number;
}

/**
 * Algebraic least-squares circle fit (Kåsa): minimises Σ(x² + y² + Dx + Ey + F)², which is linear
 * in D, E and F. Solved in coordinates centred on the centroid for numerical stability. The
 * centre is (−D/2, −E/2) and the radius √(D²/4 + E²/4 − F). Reliable for points spread around a
 * whole circle (the only case it is used for); biased towards small radii on short arcs.
 */
export function fitCircle(points: readonly Vec2[]): CircleFit | null {
  if (points.length < 3) {
    return null;
  }
  const mean = centroid(points);
  // Normal equations of [x y 1]·[D E F]ᵀ = −(x² + y²).
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  let sx = 0;
  let sy = 0;
  let sxz = 0;
  let syz = 0;
  let sz = 0;
  for (const point of points) {
    const x = point.x - mean.x;
    const y = point.y - mean.y;
    const z = x * x + y * y;
    sxx += x * x;
    sxy += x * y;
    syy += y * y;
    sx += x;
    sy += y;
    sxz += x * z;
    syz += y * z;
    sz += z;
  }
  const n = points.length;
  const solution = solve3(
    [
      [sxx, sxy, sx],
      [sxy, syy, sy],
      [sx, sy, n],
    ],
    [-sxz, -syz, -sz],
  );
  if (solution === null) {
    return null;
  }
  const [d, e, f] = solution;
  const r2 = (d * d + e * e) / 4 - f;
  if (!(r2 > 0)) {
    return null;
  }
  return { center: { x: mean.x - d / 2, y: mean.y - e / 2 }, radius: Math.sqrt(r2) };
}

/** Solves a 3×3 linear system by Cramer's rule, or returns null when it is singular. */
function solve3(
  m: readonly [readonly number[], readonly number[], readonly number[]],
  b: readonly [number, number, number],
): [number, number, number] | null {
  const det = (a: readonly (readonly number[])[]): number =>
    a[0]![0]! * (a[1]![1]! * a[2]![2]! - a[1]![2]! * a[2]![1]!) -
    a[0]![1]! * (a[1]![0]! * a[2]![2]! - a[1]![2]! * a[2]![0]!) +
    a[0]![2]! * (a[1]![0]! * a[2]![1]! - a[1]![1]! * a[2]![0]!);
  const base = det(m);
  const scale = Math.max(...m.flat().map(Math.abs), 1e-300);
  if (Math.abs(base) <= 1e-12 * scale ** 3) {
    return null;
  }
  const column = (index: number) =>
    m.map((row, r) => row.map((value, c) => (c === index ? b[r]! : value)));
  return [det(column(0)) / base, det(column(1)) / base, det(column(2)) / base];
}

/** Signed area of a closed polygon (shoelace formula): positive when counter-clockwise in y-up. */
export function polygonArea(points: readonly Vec2[]): number {
  let twice = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    twice += a.x * b.y - b.x * a.y;
  }
  return twice / 2;
}

export interface EllipseFit {
  readonly center: Vec2;
  /** Semi-major axis. */
  readonly a: number;
  /** Semi-minor axis. */
  readonly b: number;
  /** Direction of the major axis (radians). */
  readonly rotation: number;
}

/**
 * The ellipse with the same area, centroid and second moments as the region enclosed by the
 * closed contour (method of moments).
 *
 * The region's moments come from Green's theorem over the polygon edges (cᵢ = xᵢyᵢ₊₁ − xᵢ₊₁yᵢ):
 *
 *     A = ½ Σ cᵢ,   ∫x² dA = 1/12 Σ cᵢ (xᵢ² + xᵢxᵢ₊₁ + xᵢ₊₁²),   (y alike)
 *     ∫xy dA = 1/24 Σ cᵢ (xᵢyᵢ₊₁ + 2xᵢyᵢ + 2xᵢ₊₁yᵢ₊₁ + xᵢ₊₁yᵢ)
 *
 * For a filled ellipse with semi-axes a ≥ b the covariance (moments / A, about the centroid) has
 * eigenvalues a²/4 and b²/4, so a = 2√λ₁ and b = 2√λ₂, along the eigenvectors. Unlike an
 * algebraic conic fit this cannot produce a hyperbola, and it needs no iteration.
 */
export function ellipseFromMoments(contour: readonly Vec2[]): EllipseFit | null {
  if (contour.length < 3) {
    return null;
  }
  const area = polygonArea(contour);
  if (Math.abs(area) < 1e-9) {
    return null;
  }
  let cx = 0;
  let cy = 0;
  for (let index = 0; index < contour.length; index += 1) {
    const p = contour[index]!;
    const q = contour[(index + 1) % contour.length]!;
    const c = p.x * q.y - q.x * p.y;
    cx += (p.x + q.x) * c;
    cy += (p.y + q.y) * c;
  }
  const center = { x: cx / (6 * area), y: cy / (6 * area) };
  let ixx = 0;
  let iyy = 0;
  let ixy = 0;
  for (let index = 0; index < contour.length; index += 1) {
    const p = { x: contour[index]!.x - center.x, y: contour[index]!.y - center.y };
    const next = contour[(index + 1) % contour.length]!;
    const q = { x: next.x - center.x, y: next.y - center.y };
    const c = p.x * q.y - q.x * p.y;
    ixx += c * (p.x * p.x + p.x * q.x + q.x * q.x);
    iyy += c * (p.y * p.y + p.y * q.y + q.y * q.y);
    ixy += c * (p.x * q.y + 2 * p.x * p.y + 2 * q.x * q.y + q.x * p.y);
  }
  // Dividing by the signed area makes the result independent of the contour's direction.
  const sxx = ixx / 12 / area;
  const syy = iyy / 12 / area;
  const sxy = ixy / 24 / area;
  const mean = (sxx + syy) / 2;
  const spread = Math.hypot((sxx - syy) / 2, sxy);
  const major = mean + spread;
  const minor = mean - spread;
  if (!(major > 0) || !(minor > 0)) {
    return null;
  }
  return {
    center,
    a: 2 * Math.sqrt(major),
    b: 2 * Math.sqrt(minor),
    rotation: 0.5 * Math.atan2(2 * sxy, sxx - syy),
  };
}

/**
 * Approximate distance from `point` to the ellipse: the radial gap |p| · |1 − 1/ρ| where
 * ρ = √((u/a)² + (v/b)²) in the ellipse's frame. Exact on circles; slightly overestimates near
 * the ends of very elongated ellipses, which only makes recognition stricter.
 */
export function distanceToEllipse(point: Vec2, ellipse: EllipseFit): number {
  const dx = point.x - ellipse.center.x;
  const dy = point.y - ellipse.center.y;
  const cos = Math.cos(ellipse.rotation);
  const sin = Math.sin(ellipse.rotation);
  const u = dx * cos + dy * sin;
  const v = -dx * sin + dy * cos;
  const rho = Math.hypot(u / ellipse.a, v / ellipse.b);
  const radius = Math.hypot(u, v);
  return rho === 0 ? Math.min(ellipse.a, ellipse.b) : radius * Math.abs(1 - 1 / rho);
}

/**
 * Ramer–Douglas–Peucker on a closed contour. The contour is cut at the point farthest from the
 * centroid and at the point farthest from that one (two points certain to be vertices of any
 * simplification), and each half is simplified. Returns indices into `contour` in contour
 * order, starting at the first cut.
 */
export function simplifyClosed(contour: readonly Vec2[], tolerance: number): number[] {
  const count = contour.length;
  if (count <= 3) {
    return contour.map((_, index) => index);
  }
  const middle = centroid(contour);
  let first = 0;
  contour.forEach((point, index) => {
    if (distance(point, middle) > distance(contour[first]!, middle)) {
      first = index;
    }
  });
  let second = first;
  contour.forEach((point, index) => {
    if (distance(point, contour[first]!) > distance(contour[second]!, contour[first]!)) {
      second = index;
    }
  });
  // Rotate so the contour starts at `first`, and close it by repeating that point at the end.
  const rotated = [...contour.slice(first), ...contour.slice(0, first), contour[first]!];
  const split = (second - first + count) % count;
  const kept = simplifyIndices(rotated, tolerance, [split]);
  return kept.filter((index) => index < count).map((index) => (index + first) % count);
}

/** Intersection of two lines given by a point and a direction, or null when nearly parallel. */
export function intersectLines(p: Vec2, u: Vec2, q: Vec2, v: Vec2): Vec2 | null {
  const denominator = u.x * v.y - u.y * v.x;
  if (Math.abs(denominator) < 1e-6 * Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y)) {
    return null;
  }
  const t = ((q.x - p.x) * v.y - (q.y - p.y) * v.x) / denominator;
  return { x: p.x + u.x * t, y: p.y + u.y * t };
}

/**
 * Signed total turning of a closed contour (radians): ±2π for a simple loop traced once, 0 for a
 * figure eight, ±4π for a double loop. Back-and-forth jitter cancels in the signed sum.
 */
export function totalTurning(contour: readonly Vec2[]): number {
  // Edges far shorter than the average have no meaningful direction (e.g. a closing edge between
  // two nearly coincident points); they are skipped rather than allowed to add ±π.
  const minimum = (pathLength(contour, true) / Math.max(contour.length, 1)) * 1e-3;
  const points = contour.filter(
    (point, index) => distance(point, contour[(index + 1) % contour.length]!) > minimum,
  );
  let total = 0;
  const count = points.length;
  for (let index = 0; index < count; index += 1) {
    const a = points[(index - 1 + count) % count]!;
    const b = points[index]!;
    const c = points[(index + 1) % count]!;
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const vx = c.x - b.x;
    const vy = c.y - b.y;
    total += Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  }
  return total;
}

/** Signed turning angle at `b` (radians, (−π, π]) going a → b → c. */
export function signedTurn(a: Vec2, b: Vec2, c: Vec2): number {
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const vx = c.x - b.x;
  const vy = c.y - b.y;
  return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
}
