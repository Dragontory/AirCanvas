import { describe, expect, it } from 'vitest';
import {
  centeredOn,
  DEFAULT_REGION,
  mapToViewport,
  regionRect,
  toDisplayed,
} from './interactionRegion';

const WIDE = 16 / 9;

describe('interaction region', () => {
  it('is a centred, viewport-shaped part of the image', () => {
    const rect = regionRect(DEFAULT_REGION, WIDE, WIDE);
    expect(rect.width).toBeCloseTo(0.7, 12);
    expect(rect.height).toBeCloseTo(0.7, 12);
    expect(rect.x).toBeCloseTo(0.15, 12);
    expect(rect.y).toBeCloseTo(0.15, 12);
  });

  it('maps its corners onto the viewport corners', () => {
    const viewport = { width: 1200, height: 800 };
    const rect = regionRect(DEFAULT_REGION, WIDE, 1.5);
    const topLeft = mapToViewport({ x: rect.x, y: rect.y }, rect, viewport);
    const bottomRight = mapToViewport(
      { x: rect.x + rect.width, y: rect.y + rect.height },
      rect,
      viewport,
    );
    expect(topLeft.x).toBeCloseTo(0, 9);
    expect(topLeft.y).toBeCloseTo(0, 9);
    expect(bottomRight.x).toBeCloseTo(1200, 9);
    expect(bottomRight.y).toBeCloseTo(800, 9);
  });

  it('scales uniformly, so a circle drawn in the air stays a circle', () => {
    for (const viewportAspect of [0.6, 1, 1.5, 2.4]) {
      const viewport = { width: 1000 * viewportAspect, height: 1000 };
      const rect = regionRect({ ...DEFAULT_REGION, reach: 0.5 }, WIDE, viewportAspect);
      // A circle of radius 0.1 image heights, in normalised coordinates: x radius 0.1 / aspect.
      const radii = Array.from({ length: 12 }, (_, index) => {
        const angle = (index / 12) * Math.PI * 2;
        const point = mapToViewport(
          { x: 0.5 + (0.1 / WIDE) * Math.cos(angle), y: 0.5 + 0.1 * Math.sin(angle) },
          rect,
          viewport,
        );
        const center = mapToViewport({ x: 0.5, y: 0.5 }, rect, viewport);
        return Math.hypot(point.x - center.x, point.y - center.y);
      });
      for (const radius of radii) {
        expect(radius).toBeCloseTo(radii[0]!, 9);
      }
    }
  });

  it('fits inside the image whatever the viewport shape', () => {
    for (const viewportAspect of [0.3, 1, WIDE, 4]) {
      const rect = regionRect({ ...DEFAULT_REGION, reach: 1 }, WIDE, viewportAspect);
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width).toBeLessThanOrEqual(1 + 1e-12);
      expect(rect.y + rect.height).toBeLessThanOrEqual(1 + 1e-12);
      expect(Math.max(rect.width, rect.height)).toBeCloseTo(1, 12);
    }
  });

  it('keeps an off-centre region inside the image', () => {
    const rect = regionRect(centeredOn(DEFAULT_REGION, { x: 0.98, y: 0.02 }), WIDE, WIDE);
    expect(rect.x + rect.width).toBeCloseTo(1, 12);
    expect(rect.y).toBe(0);
  });

  it('mirrors x for display, so moving your hand right moves the cursor right', () => {
    // The subject's right is the camera image's left (small x).
    const towardsSubjectRight = toDisplayed({ x: 0.2, y: 0.5 }, true);
    const viewport = { width: 1000, height: 1000 / WIDE };
    const rect = regionRect(DEFAULT_REGION, WIDE, WIDE);
    expect(mapToViewport(towardsSubjectRight, rect, viewport).x).toBeGreaterThan(500);
    expect(toDisplayed({ x: 0.2, y: 0.5 }, false)).toEqual({ x: 0.2, y: 0.5 });
  });
});
