import type { Affine } from './affine';
import type { Vec2 } from './vec2';

/**
 * A 2D similarity transform: uniform scale s > 0, rotation θ, translation t.
 *
 *     T(p) = s · R(θ) · p + t,      R(θ) = | cos θ  −sin θ |
 *                                          | sin θ   cos θ |
 *
 * The canvas view (world → screen) is a similarity. Storing the four parameters instead of a
 * general matrix guarantees the view never accumulates shear or non-uniform scale from repeated
 * floating-point products, and makes the inverse exact and cheap.
 */
export interface Similarity {
  readonly scale: number;
  readonly rotation: number;
  readonly tx: number;
  readonly ty: number;
}

export const IDENTITY_SIMILARITY: Similarity = { scale: 1, rotation: 0, tx: 0, ty: 0 };

export function applySimilarity(t: Similarity, p: Vec2): Vec2 {
  const cos = Math.cos(t.rotation);
  const sin = Math.sin(t.rotation);
  return {
    x: t.scale * (cos * p.x - sin * p.y) + t.tx,
    y: t.scale * (sin * p.x + cos * p.y) + t.ty,
  };
}

/** Applies only the linear part s·R(θ) (for direction vectors and offsets). */
export function applySimilarityToVector(t: Similarity, v: Vec2): Vec2 {
  const cos = Math.cos(t.rotation);
  const sin = Math.sin(t.rotation);
  return { x: t.scale * (cos * v.x - sin * v.y), y: t.scale * (sin * v.x + cos * v.y) };
}

/**
 * T⁻¹(q) = (1/s) · R(−θ) · (q − t), which is itself a similarity with scale 1/s, rotation −θ and
 * translation −(1/s)·R(−θ)·t.
 */
export function invertSimilarity(t: Similarity): Similarity {
  const scale = 1 / t.scale;
  const cos = Math.cos(-t.rotation);
  const sin = Math.sin(-t.rotation);
  return {
    scale,
    rotation: -t.rotation,
    tx: -scale * (cos * t.tx - sin * t.ty),
    ty: -scale * (sin * t.tx + cos * t.ty),
  };
}

/** Composition a ∘ b (apply b, then a). */
export function composeSimilarity(a: Similarity, b: Similarity): Similarity {
  const translated = applySimilarity(a, { x: b.tx, y: b.ty });
  return {
    scale: a.scale * b.scale,
    rotation: normalizeAngle(a.rotation + b.rotation),
    tx: translated.x,
    ty: translated.y,
  };
}

export function similarityToAffine(t: Similarity): Affine {
  const cos = Math.cos(t.rotation) * t.scale;
  const sin = Math.sin(t.rotation) * t.scale;
  return [cos, sin, -sin, cos, t.tx, t.ty];
}

/** Wraps an angle into (−π, π]. */
export function normalizeAngle(angle: number): number {
  const turn = Math.PI * 2;
  let wrapped = angle % turn;
  if (wrapped <= -Math.PI) {
    wrapped += turn;
  } else if (wrapped > Math.PI) {
    wrapped -= turn;
  }
  return wrapped;
}
