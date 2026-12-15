import { describe, expect, it } from 'vitest';
import { mulberry32 } from './random';
import { addScaled3, distance3, normalize3, raySegmentDistance, vec3, type Ray3 } from './vec3';

/** Brute force over a fine grid of ray and segment parameters (reference for the closed form). */
function bruteForce(ray: Ray3, a: ReturnType<typeof vec3>, b: ReturnType<typeof vec3>): number {
  let best = Infinity;
  const tMax = 40;
  for (let i = 0; i <= 400; i += 1) {
    const onRay = addScaled3(ray.origin, ray.direction, (i / 400) * tMax);
    for (let j = 0; j <= 100; j += 1) {
      const s = j / 100;
      const onSegment = vec3(a.x + (b.x - a.x) * s, a.y + (b.y - a.y) * s, a.z + (b.z - a.z) * s);
      best = Math.min(best, distance3(onRay, onSegment));
    }
  }
  return best;
}

describe('raySegmentDistance', () => {
  it('matches a brute-force search on random rays and segments', () => {
    const random = mulberry32(7);
    const r = (): number => random() * 10 - 5;
    for (let index = 0; index < 60; index += 1) {
      const ray: Ray3 = { origin: vec3(r(), r(), r()), direction: normalize3(vec3(r(), r(), r())) };
      const a = vec3(r(), r(), r());
      const b = vec3(r(), r(), r());
      const { distance } = raySegmentDistance(ray, a, b);
      // The grid is coarse: the closed form must never be worse, and close to the grid's best.
      const reference = bruteForce(ray, a, b);
      expect(distance).toBeLessThanOrEqual(reference + 1e-9);
      expect(reference - distance).toBeLessThan(0.08);
    }
  });

  it('handles a ray crossing a segment, a point segment and a segment behind the origin', () => {
    const ray: Ray3 = { origin: vec3(0, 0, 10), direction: vec3(0, 0, -1) };
    const crossing = raySegmentDistance(ray, vec3(-1, 0.5, 0), vec3(1, 0.5, 0));
    expect(crossing.distance).toBeCloseTo(0.5);
    expect(crossing.t).toBeCloseTo(10);
    expect(raySegmentDistance(ray, vec3(0, 2, 3), vec3(0, 2, 3)).distance).toBeCloseTo(2);
    // Behind the camera: the nearest point of the ray is its origin.
    const behind = raySegmentDistance(ray, vec3(0, 0, 12), vec3(0, 0, 15));
    expect(behind.distance).toBeCloseTo(2);
    expect(behind.t).toBe(0);
  });

  it('handles parallel rays and segments', () => {
    const ray: Ray3 = { origin: vec3(0, 0, 0), direction: vec3(1, 0, 0) };
    expect(raySegmentDistance(ray, vec3(2, 1, 0), vec3(5, 1, 0)).distance).toBeCloseTo(1);
  });
});
