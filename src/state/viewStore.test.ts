import { beforeEach, describe, expect, it } from 'vitest';
import { screenToWorld } from '../view/viewTransform';
import { resetViewStore, viewStore, ZOOM_STEP } from './viewStore';

const store = () => viewStore.getState();

describe('view store', () => {
  beforeEach(() => {
    resetViewStore();
    store().setViewport({ width: 800, height: 600 });
  });

  it('zooms around the viewport centre by default', () => {
    const centreWorld = screenToWorld(store().transform, { x: 400, y: 300 });
    store().zoomBy(ZOOM_STEP);
    store().zoomBy(ZOOM_STEP);
    expect(store().transform.scale).toBeCloseTo(2);
    const after = screenToWorld(store().transform, { x: 400, y: 300 });
    expect(after.x).toBeCloseTo(centreWorld.x);
    expect(after.y).toBeCloseTo(centreWorld.y);
  });

  it('resets rotation without changing zoom', () => {
    store().zoomTo(3);
    store().stepRotation(1);
    store().resetRotation();
    expect(store().transform.rotation).toBe(0);
    expect(store().transform.scale).toBeCloseTo(3);
  });

  it('fits content, or resets the view when there is nothing to fit', () => {
    store().fitTo({ minX: 0, minY: 0, maxX: 10, maxY: 10 });
    expect(store().transform.scale).toBeGreaterThan(10);
    store().fitTo(null);
    expect(store().transform).toEqual({ scale: 1, rotation: 0, tx: 0, ty: 0 });
  });

  it('ignores fit requests before the viewport is measured', () => {
    resetViewStore();
    store().fitTo({ minX: 0, minY: 0, maxX: 10, maxY: 10 });
    expect(store().transform.scale).toBe(1);
  });
});
