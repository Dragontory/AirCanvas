import { describe, expect, it } from 'vitest';
import { IDENTITY_SIMILARITY, type Similarity } from '../math/similarity';
import { mulberry32 } from '../math/random';
import {
  adaptiveGridSpacing,
  fitViewToBounds,
  MAX_ZOOM,
  MIN_ZOOM,
  panView,
  rotateViewAt,
  rotationInDegrees,
  screenToWorld,
  stepViewRotation,
  visibleWorldBounds,
  worldToScreen,
  zoomViewAt,
} from './viewTransform';

const VIEWPORT = { width: 800, height: 600 };

function expectPointClose(actual: { x: number; y: number }, expected: { x: number; y: number }) {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
}

describe('view transform', () => {
  it('maps screen ↔ world exactly', () => {
    const view: Similarity = { scale: 2.5, rotation: 0.7, tx: 120, ty: -40 };
    const world = { x: 33, y: -12 };
    expectPointClose(screenToWorld(view, worldToScreen(view, world)), world);
  });

  it('zooms around an anchor that stays fixed on screen', () => {
    const anchor = { x: 300, y: 200 };
    const view: Similarity = { scale: 1.3, rotation: 0.4, tx: 15, ty: 25 };
    const before = screenToWorld(view, anchor);
    const zoomed = zoomViewAt(view, anchor, 2);
    expect(zoomed.scale).toBeCloseTo(2.6);
    expectPointClose(worldToScreen(zoomed, before), anchor);
  });

  it('clamps zoom to the supported range', () => {
    expect(zoomViewAt(IDENTITY_SIMILARITY, { x: 0, y: 0 }, 1000).scale).toBe(MAX_ZOOM);
    expect(zoomViewAt(IDENTITY_SIMILARITY, { x: 0, y: 0 }, 0.0001).scale).toBe(MIN_ZOOM);
  });

  it('rotates around an anchor that stays fixed on screen', () => {
    const anchor = { x: 400, y: 300 };
    const before = screenToWorld(IDENTITY_SIMILARITY, anchor);
    const rotated = rotateViewAt(IDENTITY_SIMILARITY, anchor, Math.PI / 3);
    expectPointClose(worldToScreen(rotated, before), anchor);
  });

  it('keeps an anchored point fixed through 10,000 zoom and rotate steps (no drift)', () => {
    const random = mulberry32(7);
    const anchor = { x: 412, y: 287 };
    let view: Similarity = IDENTITY_SIMILARITY;
    const pinned = screenToWorld(view, anchor);
    for (let step = 0; step < 10_000; step += 1) {
      view =
        random() < 0.5
          ? zoomViewAt(view, anchor, 0.8 + random() * 0.4)
          : rotateViewAt(view, anchor, (random() - 0.5) * 0.5);
    }
    expectPointClose(worldToScreen(view, pinned), anchor);
  });

  it('returns to the identity when a random sequence of operations is reversed', () => {
    const random = mulberry32(8);
    type Operation = {
      kind: 'zoom' | 'rotate' | 'pan';
      anchor: { x: number; y: number };
      a: number;
      b: number;
    };
    const operations: Operation[] = Array.from({ length: 1000 }, () => ({
      kind: (['zoom', 'rotate', 'pan'] as const)[Math.floor(random() * 3)]!,
      anchor: { x: random() * 800, y: random() * 600 },
      a: random(),
      b: random(),
    }));
    let view: Similarity = IDENTITY_SIMILARITY;
    for (const op of operations) {
      if (op.kind === 'zoom') view = zoomViewAt(view, op.anchor, 0.98 + op.a * 0.04);
      else if (op.kind === 'rotate') view = rotateViewAt(view, op.anchor, op.a - 0.5);
      else view = panView(view, (op.a - 0.5) * 100, (op.b - 0.5) * 100);
    }
    for (const op of operations.toReversed()) {
      if (op.kind === 'zoom') view = zoomViewAt(view, op.anchor, 1 / (0.98 + op.a * 0.04));
      else if (op.kind === 'rotate') view = rotateViewAt(view, op.anchor, -(op.a - 0.5));
      else view = panView(view, -(op.a - 0.5) * 100, -(op.b - 0.5) * 100);
    }
    expect(view.scale).toBeCloseTo(1, 9);
    expect(view.rotation).toBeCloseTo(0, 9);
    expect(view.tx).toBeCloseTo(0, 6);
    expect(view.ty).toBeCloseTo(0, 6);
  });

  it('steps rotation onto exact multiples of 15°', () => {
    let view: Similarity = rotateViewAt(IDENTITY_SIMILARITY, { x: 0, y: 0 }, 0.1);
    view = stepViewRotation(view, { x: 400, y: 300 }, 1);
    expect(rotationInDegrees(view)).toBe(15);
    for (let step = 0; step < 24; step += 1) {
      view = stepViewRotation(view, { x: 400, y: 300 }, 1);
    }
    expect(rotationInDegrees(view)).toBe(15); // full turn, wrapped
    expect(rotationInDegrees(stepViewRotation(view, { x: 0, y: 0 }, -1))).toBe(0);
  });

  it('fits bounds into the viewport with padding, keeping rotation', () => {
    const bounds = { minX: 100, minY: 100, maxX: 300, maxY: 200 };
    const fitted = fitViewToBounds(IDENTITY_SIMILARITY, bounds, VIEWPORT, 50);
    // Limiting axis: width 200 into 700 → 3.5, height 100 into 500 → 5.
    expect(fitted.scale).toBeCloseTo(3.5);
    expectPointClose(worldToScreen(fitted, { x: 200, y: 150 }), { x: 400, y: 300 });

    const rotated = fitViewToBounds(
      { ...IDENTITY_SIMILARITY, rotation: Math.PI / 2 },
      bounds,
      VIEWPORT,
      50,
    );
    expect(rotated.rotation).toBeCloseTo(Math.PI / 2);
    // Rotated 90°, the 200-wide content is now 200 tall: 500 / 200 = 2.5.
    expect(rotated.scale).toBeCloseTo(2.5);
  });

  it('reports the visible world region', () => {
    const view: Similarity = { scale: 2, rotation: 0, tx: -100, ty: 0 };
    expect(visibleWorldBounds(view, VIEWPORT)).toEqual({ minX: 50, minY: 0, maxX: 450, maxY: 300 });
  });
});

describe('adaptiveGridSpacing', () => {
  it('keeps the on-screen spacing within [16, 32) at any zoom', () => {
    for (let scale = MIN_ZOOM; scale <= MAX_ZOOM; scale *= 1.07) {
      const screenSpacing = adaptiveGridSpacing(scale) * scale;
      expect(screenSpacing).toBeGreaterThanOrEqual(16 - 1e-9);
      expect(screenSpacing).toBeLessThan(32);
    }
  });

  it('uses power-of-two multiples of the base so coarser grids nest in finer ones', () => {
    for (const scale of [0.1, 0.33, 1, 2.7, 13]) {
      const ratio = adaptiveGridSpacing(scale) / 24;
      expect(Math.log2(ratio)).toBe(Math.round(Math.log2(ratio)));
    }
  });
});
