import type { Vec2 } from './vec2';

/**
 * 2D affine matrix in Canvas order `[a, b, c, d, e, f]`, i.e. the 3×3 homogeneous matrix
 *
 *     | a  c  e |
 *     | b  d  f |
 *     | 0  0  1 |
 *
 * mapping (x, y) ↦ (a·x + c·y + e, b·x + d·y + f). Matches `CanvasRenderingContext2D.setTransform`.
 */
export type Affine = readonly [number, number, number, number, number, number];

export const IDENTITY_AFFINE: Affine = [1, 0, 0, 1, 0, 0];

/** Composition m ∘ n: the result applies n first, then m. */
export function multiplyAffine(m: Affine, n: Affine): Affine {
  const [ma, mb, mc, md, me, mf] = m;
  const [na, nb, nc, nd, ne, nf] = n;
  return [
    ma * na + mc * nb,
    mb * na + md * nb,
    ma * nc + mc * nd,
    mb * nc + md * nd,
    ma * ne + mc * nf + me,
    mb * ne + md * nf + mf,
  ];
}

/** Exact inverse via the adjugate. Throws for singular (non-invertible) matrices. */
export function invertAffine(m: Affine): Affine {
  const [a, b, c, d, e, f] = m;
  const determinant = a * d - b * c;
  if (determinant === 0 || !Number.isFinite(determinant)) {
    throw new Error('Affine matrix is not invertible');
  }
  return [
    d / determinant,
    -b / determinant,
    -c / determinant,
    a / determinant,
    (c * f - d * e) / determinant,
    (b * e - a * f) / determinant,
  ];
}

export function applyAffine(m: Affine, p: Vec2): Vec2 {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

export function scaleAffine(sx: number, sy: number): Affine {
  return [sx, 0, 0, sy, 0, 0];
}

export function translateAffine(tx: number, ty: number): Affine {
  return [1, 0, 0, 1, tx, ty];
}

/** Element-wise comparison with an absolute tolerance. */
export function affineEquals(m: Affine, n: Affine, epsilon = 1e-9): boolean {
  return m.every((value, index) => Math.abs(value - (n[index] ?? Number.NaN)) <= epsilon);
}

export function setContextTransform(context: CanvasRenderingContext2D, m: Affine): void {
  context.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
}
