import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dot3, subtract3, vec3 } from '../math/vec3';
import { InputLock } from '../input/inputLock';
import { drawingPlane, DEPTH_STEP } from './drawingPlane';
import { DEFAULT_ORBIT_VIEW, presetView } from './orbitView';
import { SpatialEngine } from './spatialEngine';
import { attachSpatialInput, interpretSpatialWheel } from './spatialInput';
import {
  spatialActionFor,
  spatialToolFor,
  startSpatialSession,
  toSpatialStyle,
  type SpatialAction,
  type SpatialViewController,
} from './spatialSessions';
import { createSpatialStore } from './spatialStore';
import type { SpatialStyle } from './types';

const STYLE: SpatialStyle = { color: '#5aa9f5', width: 0.04, opacity: 1 };

function setup(action: SpatialAction = 'draw') {
  const engine = new SpatialEngine();
  const store = createSpatialStore();
  store.getState().setViewport({ width: 1000, height: 800 });
  store.getState().setView(presetView({ ...DEFAULT_ORBIT_VIEW, target: vec3(0, 0, 0) }, 'front'));
  const view: SpatialViewController = {
    getView: () => store.getState().view,
    getViewport: () => store.getState().viewport,
    getDepth: () => store.getState().depth,
    orbitByDrag: (dx, dy) => {
      store.getState().orbitByDrag(dx, dy);
    },
    panBy: (dx, dy) => {
      store.getState().panBy(dx, dy);
    },
  };
  const element = document.createElement('div');
  element.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 800);
  element.setPointerCapture = vi.fn();
  element.releasePointerCapture = vi.fn();
  document.body.append(element);
  const committed = vi.fn();
  const hover = vi.fn();
  const lock = new InputLock();
  let currentAction = action;
  const detach = attachSpatialInput(element, {
    context: { engine, view, onStrokeCommitted: committed },
    getAction: () => currentAction,
    getStyle: () => STYLE,
    onHover: hover,
    onDepthChange: (delta) => {
      store.getState().setDepth(store.getState().depth + delta);
    },
    onZoom: (factor) => {
      store.getState().dollyBy(factor);
    },
    onOrbit: (delta) => {
      store.getState().orbitBy(delta, 0);
    },
    subscribeDepth: (listener) =>
      store.subscribe((state, previous) => {
        if (state.depth !== previous.depth) {
          listener();
        }
      }),
    lock,
  });
  const pointer = (type: string, x: number, y: number, init: PointerEventInit = {}): void => {
    element.dispatchEvent(
      new PointerEvent(type, {
        clientX: x,
        clientY: y,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
        bubbles: true,
        cancelable: true,
        button: 0,
        ...init,
      }),
    );
  };
  return {
    engine,
    store,
    view,
    element,
    committed,
    hover,
    lock,
    detach,
    pointer,
    setAction: (next: SpatialAction) => {
      currentAction = next;
    },
  };
}

describe('3D tools', () => {
  it('maps 2D tools onto the 3D tools and brush sizes onto tube diameters', () => {
    expect(spatialToolFor('marker')).toBe('marker');
    expect(spatialToolFor('rectangle')).toBe('pen');
    expect(spatialActionFor('eraser')).toBe('erase');
    expect(spatialActionFor('hand')).toBe('orbit');
    expect(spatialActionFor('pencil')).toBe('draw');
    expect(toSpatialStyle({ brush: 'pen', color: '#ffffff', width: 4, opacity: 0.5 })).toEqual({
      color: '#ffffff',
      width: 0.04,
      opacity: 0.5,
    });
  });
});

describe('attachSpatialInput', () => {
  let current: ReturnType<typeof setup> | null = null;
  beforeEach(() => {
    current = null;
  });
  afterEach(() => {
    current?.detach();
    current?.element.remove();
  });

  it('draws on the drawing plane and commits on release', () => {
    current = setup();
    const { pointer, engine, committed } = current;
    pointer('pointerdown', 300, 300);
    pointer('pointermove', 400, 350);
    pointer('pointermove', 500, 400);
    pointer('pointerup', 500, 400);
    expect(committed).toHaveBeenCalledTimes(1);
    const stroke = engine.strokes[0]!;
    expect(stroke.points).toHaveLength(3);
    // Front view, depth 0: the plane through the target facing the camera is z = 0.
    for (const point of stroke.points) {
      expect(point.z).toBeCloseTo(0, 9);
    }
    // The centre of the viewport is the target.
    expect(stroke.points[2]!.x).toBeCloseTo(0, 9);
    expect(stroke.points[2]!.y).toBeCloseTo(0, 9);
    expect(stroke.points[0]!.x).toBeLessThan(0);
    expect(stroke.points[0]!.y).toBeGreaterThan(0);
  });

  it('draws into the depth when the plane moves during a stroke (Shift + wheel)', () => {
    current = setup();
    const { pointer, element, engine, store } = current;
    pointer('pointerdown', 500, 400);
    element.dispatchEvent(
      new WheelEvent('wheel', { deltaY: -100, shiftKey: true, bubbles: true, cancelable: true }),
    );
    expect(store.getState().depth).toBe(DEPTH_STEP);
    pointer('pointermove', 520, 400);
    pointer('pointerup', 520, 400);
    const [first, second] = engine.strokes[0]!.points;
    expect(first!.z).toBeCloseTo(0);
    expect(second!.z).toBeCloseTo(-DEPTH_STEP); // farther from the camera on +Z
    // Every point lies on the plane at the depth it was drawn with.
    const plane = drawingPlane(store.getState().view, DEPTH_STEP);
    expect(
      dot3(subtract3(vec3(second!.x, second!.y, second!.z), plane.origin), plane.normal),
    ).toBeCloseTo(0);
  });

  it('draws straight along the line of sight while the pointer holds still and the depth changes', () => {
    current = setup();
    const { pointer, engine, store } = current;
    pointer('pointerdown', 700, 300);
    // Keys or the slider (not only the wheel) move the plane: the stroke follows at once.
    store.getState().stepDepth(1);
    store.getState().stepDepth(1);
    store.getState().setDepth(2);
    pointer('pointerup', 700, 300);
    const points = engine.strokes[0]!.points;
    expect(points).toHaveLength(4);
    for (const [index, z] of [0, -0.25, -0.5, -2].entries()) {
      expect(points[index]!.z).toBeCloseTo(z, 9);
    }
    // All on the camera ray through the pointer: x/(distance + depth) and y likewise stay equal.
    const camera = store.getState().view.distance;
    const ratios = points.map((point) => point.x / (camera - point.z));
    for (const ratio of ratios) {
      expect(ratio).toBeCloseTo(ratios[0]!, 9);
    }
    expect(Math.abs(points[0]!.x)).toBeGreaterThan(0.5);
  });

  it('orbits with the right button and pans with the middle button, with any tool', () => {
    current = setup();
    const { pointer, store, engine } = current;
    const start = store.getState().view;
    pointer('pointerdown', 500, 400, { button: 2 });
    pointer('pointermove', 600, 400, { button: 2 });
    pointer('pointerup', 600, 400, { button: 2 });
    expect(store.getState().view.azimuth).toBeLessThan(start.azimuth);
    pointer('pointerdown', 500, 400, { button: 1 });
    pointer('pointermove', 500, 300, { button: 1 });
    pointer('pointerup', 500, 300, { button: 1 });
    expect(store.getState().view.target.y).toBeLessThan(start.target.y);
    expect(engine.strokes).toHaveLength(0);
  });

  it('erases strokes the pointer passes over, in one undo step', () => {
    current = setup();
    const { pointer, engine, setAction } = current;
    pointer('pointerdown', 300, 300);
    pointer('pointermove', 700, 300);
    pointer('pointerup', 700, 300);
    pointer('pointerdown', 300, 500);
    pointer('pointermove', 700, 500);
    pointer('pointerup', 700, 500);
    setAction('erase');
    pointer('pointerdown', 450, 250);
    pointer('pointermove', 450, 550); // crosses both strokes between two samples
    pointer('pointerup', 450, 550);
    expect(engine.strokes).toHaveLength(0);
    engine.undo();
    expect(engine.strokes).toHaveLength(2);
  });

  it('zooms, moves the plane and orbits with the wheel', () => {
    current = setup();
    const { element, store } = current;
    const distance = store.getState().view.distance;
    element.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, cancelable: true }));
    expect(store.getState().view.distance).toBeLessThan(distance);
    element.dispatchEvent(
      new WheelEvent('wheel', { deltaY: 100, shiftKey: true, cancelable: true }),
    );
    expect(store.getState().depth).toBe(-DEPTH_STEP);
    element.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, altKey: true, cancelable: true }));
    expect(store.getState().view.azimuth).toBeCloseTo(-Math.PI / 12);
  });

  it('cancels a stroke with Escape and leaves the lock free', () => {
    current = setup();
    const { pointer, engine, lock } = current;
    pointer('pointerdown', 300, 300);
    pointer('pointermove', 400, 300);
    expect(lock.owner).toBe('pointer');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    expect(engine.isDrawing).toBe(false);
    expect(engine.strokes).toHaveLength(0);
    expect(lock.owner).toBeNull();
  });

  it('does not start while a hand holds the input lock, and reports hover', () => {
    current = setup();
    const { pointer, engine, lock, hover } = current;
    lock.acquire('hand');
    pointer('pointerdown', 300, 300);
    pointer('pointermove', 400, 300);
    expect(engine.isDrawing).toBe(false);
    expect(hover).toHaveBeenLastCalledWith({ x: 400, y: 300 });
  });

  it('starts no stroke where the cursor ray misses the drawing plane', () => {
    current = setup();
    const { store, engine, view } = current;
    // Looking down from 4.3 units above the target at a ground-parallel plane pulled 10 units
    // towards the camera: the plane is above the camera, so no downward ray can reach it.
    store
      .getState()
      .setView({ ...DEFAULT_ORBIT_VIEW, target: vec3(0, 0, 0), distance: 5, elevation: 1.05 });
    store.getState().setDepth(-10);
    const sample = { local: { x: 500, y: 400 }, time: 0, pressure: 0.5 };
    expect(
      startSpatialSession({ engine, view }, { action: 'draw', style: STYLE, sample }),
    ).toBeNull();
    expect(engine.isDrawing).toBe(false);
    store.getState().setDepth(0);
    const session = startSpatialSession({ engine, view }, { action: 'draw', style: STYLE, sample });
    expect(session).not.toBeNull();
    session!.end();
    expect(engine.strokes[0]!.points[0]!.y).toBeCloseTo(0);
  });
});

describe('interpretSpatialWheel', () => {
  it('reads lines and pages, and Shift + wheel turned horizontal by the browser', () => {
    const base = { deltaX: 0, deltaY: 0, deltaMode: 0, shiftKey: false, altKey: false };
    expect(interpretSpatialWheel({ ...base, deltaY: 3, deltaMode: 1 }, 800)).toEqual({
      kind: 'zoom',
      factor: Math.exp(-48 * 0.0025),
    });
    expect(interpretSpatialWheel({ ...base, deltaX: -300, shiftKey: true }, 800)).toEqual({
      kind: 'depth',
      delta: DEPTH_STEP,
    });
  });
});

describe('spatial store', () => {
  it('runs the turntable until the view is moved by hand', () => {
    const store = createSpatialStore();
    store.getState().setTurntable(true);
    store.getState().advanceTurntable(1000);
    expect(store.getState().view.azimuth).toBeGreaterThan(0);
    store.getState().advanceTurntable(60_000); // a long pause advances one bounded step
    expect(store.getState().view.azimuth).toBeLessThan(1);
    store.getState().orbitByDrag(0, 0);
    expect(store.getState().turntable).toBe(false);
  });

  it('steps, clamps and resets the depth', () => {
    const store = createSpatialStore();
    store.getState().stepDepth(1);
    store.getState().stepDepth(1);
    expect(store.getState().depth).toBe(2 * DEPTH_STEP);
    store.getState().setDepth(100);
    expect(store.getState().depth).toBe(10);
    store.getState().resetView();
    expect(store.getState().depth).toBe(0);
    expect(store.getState().view).toBe(DEFAULT_ORBIT_VIEW);
  });
});
