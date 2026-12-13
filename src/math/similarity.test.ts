import { describe, expect, it } from 'vitest';
import { applyAffine } from './affine';
import { mulberry32 } from './random';
import {
  applySimilarity,
  composeSimilarity,
  invertSimilarity,
  normalizeAngle,
  similarityToAffine,
  type Similarity,
} from './similarity';

function randomSimilarity(random: () => number): Similarity {
  return {
    scale: 0.1 + random() * 10,
    rotation: (random() - 0.5) * 4 * Math.PI,
    tx: (random() - 0.5) * 2000,
    ty: (random() - 0.5) * 2000,
  };
}

describe('similarity transforms', () => {
  it('scale, then rotate, then translate', () => {
    const t = { scale: 2, rotation: Math.PI / 2, tx: 10, ty: 0 };
    const p = applySimilarity(t, { x: 1, y: 0 });
    expect(p.x).toBeCloseTo(10);
    expect(p.y).toBeCloseTo(2);
  });

  it('round-trip points exactly through the inverse', () => {
    const random = mulberry32(3);
    for (let trial = 0; trial < 200; trial += 1) {
      const t = randomSimilarity(random);
      const p = { x: (random() - 0.5) * 5000, y: (random() - 0.5) * 5000 };
      const back = applySimilarity(invertSimilarity(t), applySimilarity(t, p));
      expect(back.x).toBeCloseTo(p.x, 6);
      expect(back.y).toBeCloseTo(p.y, 6);
    }
  });

  it('agree with their affine matrix form', () => {
    const random = mulberry32(4);
    for (let trial = 0; trial < 50; trial += 1) {
      const t = randomSimilarity(random);
      const p = { x: random() * 100, y: random() * 100 };
      const viaMatrix = applyAffine(similarityToAffine(t), p);
      const direct = applySimilarity(t, p);
      expect(viaMatrix.x).toBeCloseTo(direct.x, 9);
      expect(viaMatrix.y).toBeCloseTo(direct.y, 9);
    }
  });

  it('compose like function application', () => {
    const random = mulberry32(5);
    for (let trial = 0; trial < 50; trial += 1) {
      const a = randomSimilarity(random);
      const b = randomSimilarity(random);
      const p = { x: random() * 100, y: random() * 100 };
      const composed = applySimilarity(composeSimilarity(a, b), p);
      const sequential = applySimilarity(a, applySimilarity(b, p));
      expect(composed.x).toBeCloseTo(sequential.x, 6);
      expect(composed.y).toBeCloseTo(sequential.y, 6);
    }
  });
});

describe('normalizeAngle', () => {
  it('wraps into (−π, π]', () => {
    expect(normalizeAngle(3 * Math.PI)).toBeCloseTo(Math.PI);
    expect(normalizeAngle(-Math.PI)).toBeCloseTo(Math.PI);
    expect(normalizeAngle(Math.PI / 2 + 4 * Math.PI)).toBeCloseTo(Math.PI / 2);
    expect(normalizeAngle(-Math.PI / 2)).toBeCloseTo(-Math.PI / 2);
  });
});
