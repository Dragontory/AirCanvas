import { describe, expect, it } from 'vitest';
import { applySimilarity } from '../math/similarity';
import {
  AR_FRAME_WIDTH,
  arFrameBounds,
  arFrameSize,
  arScreenRect,
  arView,
  DEFAULT_AR_ASPECT,
} from './arFrame';

describe('AR frame geometry', () => {
  it('sizes the frame by the camera aspect ratio', () => {
    expect(arFrameSize(4 / 3)).toEqual({ width: AR_FRAME_WIDTH, height: 960 });
    expect(arFrameBounds(16 / 9)).toEqual({ minX: -640, minY: -360, maxX: 640, maxY: 360 });
    expect(arFrameSize(Number.NaN)).toEqual(arFrameSize(DEFAULT_AR_ASPECT));
    expect(arFrameSize(0)).toEqual(arFrameSize(DEFAULT_AR_ASPECT));
  });

  it('letterboxes a wide image in a tall viewport and pillarboxes it in a wide one', () => {
    expect(arScreenRect({ width: 800, height: 900 }, 16 / 9)).toEqual({
      x: 0,
      y: 225,
      width: 800,
      height: 450,
    });
    expect(arScreenRect({ width: 1600, height: 600 }, 4 / 3)).toEqual({
      x: 400,
      y: 0,
      width: 800,
      height: 600,
    });
    expect(arScreenRect({ width: 0, height: 0 }, 16 / 9)).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
  });

  it('locks the view so the frame covers exactly the image on screen', () => {
    const viewport = { width: 1000, height: 700 };
    for (const aspect of [16 / 9, 4 / 3, 1]) {
      const view = arView(viewport, aspect);
      const rect = arScreenRect(viewport, aspect);
      const bounds = arFrameBounds(aspect);
      const topLeft = applySimilarity(view, { x: bounds.minX, y: bounds.minY });
      const bottomRight = applySimilarity(view, { x: bounds.maxX, y: bounds.maxY });
      expect(view.rotation).toBe(0);
      expect(topLeft.x).toBeCloseTo(rect.x, 9);
      expect(topLeft.y).toBeCloseTo(rect.y, 9);
      expect(bottomRight.x).toBeCloseTo(rect.x + rect.width, 9);
      expect(bottomRight.y).toBeCloseTo(rect.y + rect.height, 9);
    }
  });

  it('keeps a safe scale for an empty viewport', () => {
    expect(arView({ width: 0, height: 0 }, 16 / 9).scale).toBe(1);
  });
});
