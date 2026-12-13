import { describe, expect, it } from 'vitest';
import {
  affineEquals,
  applyAffine,
  IDENTITY_AFFINE,
  invertAffine,
  multiplyAffine,
  scaleAffine,
  translateAffine,
  type Affine,
} from './affine';
import { mulberry32 } from './random';

function randomAffine(random: () => number): Affine {
  // Well-conditioned: diagonal-dominant linear part.
  return [
    1 + random() * 3,
    random() - 0.5,
    random() - 0.5,
    1 + random() * 3,
    (random() - 0.5) * 1000,
    (random() - 0.5) * 1000,
  ];
}

describe('affine matrices', () => {
  it('apply translation and scale in Canvas order', () => {
    expect(applyAffine(translateAffine(5, -3), { x: 1, y: 1 })).toEqual({ x: 6, y: -2 });
    expect(applyAffine(scaleAffine(2, 3), { x: 1, y: 1 })).toEqual({ x: 2, y: 3 });
  });

  it('compose right-to-left: (m·n)(p) = m(n(p))', () => {
    const random = mulberry32(1);
    for (let trial = 0; trial < 50; trial += 1) {
      const m = randomAffine(random);
      const n = randomAffine(random);
      const p = { x: random() * 100, y: random() * 100 };
      const composed = applyAffine(multiplyAffine(m, n), p);
      const sequential = applyAffine(m, applyAffine(n, p));
      expect(composed.x).toBeCloseTo(sequential.x, 9);
      expect(composed.y).toBeCloseTo(sequential.y, 9);
    }
  });

  it('round-trip through the inverse: M·M⁻¹ = I', () => {
    const random = mulberry32(2);
    for (let trial = 0; trial < 50; trial += 1) {
      const m = randomAffine(random);
      expect(affineEquals(multiplyAffine(m, invertAffine(m)), IDENTITY_AFFINE, 1e-9)).toBe(true);
      expect(affineEquals(multiplyAffine(invertAffine(m), m), IDENTITY_AFFINE, 1e-9)).toBe(true);
    }
  });

  it('refuses to invert a singular matrix', () => {
    expect(() => invertAffine([1, 2, 2, 4, 0, 0])).toThrow(/not invertible/);
  });
});
