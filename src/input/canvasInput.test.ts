import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingEngine } from '../engine/drawingEngine';
import type { Stroke, StrokeStyle } from '../engine/types';
import { IDENTITY_SIMILARITY, type Similarity } from '../math/similarity';
import type { Vec2 } from '../math/vec2';
import type { ScreenRect } from '../render/canvasRenderer';
import type { EraserMode, ToolId } from '../state/tools';
import { PEN_STYLE, sequentialIds } from '../test/fixtures';
import { panView, rotateViewAt, zoomViewAt } from '../view/viewTransform';
import { InputLock } from './inputLock';
import {
  attachCanvasInput,
  interpretWheel,
  NEUTRAL_PRESSURE,
  normalizePressure,
  rectFromCorners,
  WHEEL_ROTATION_PER_PIXEL,
  type PointerHover,
  type ViewController,
} from './canvasInput';

/** The element sits at (100, 50) in the page, so client (100, 50) is local (0, 0). */
const ORIGIN = { x: 100, y: 50 };

function pointer(type: string, init: PointerEventInit = {}): PointerEvent {
  return new PointerEvent(type, {
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
    button: 0,
    bubbles: true,
    cancelable: true,
    ...init,
  });
}

function at(x: number, y: number, init: PointerEventInit = {}): PointerEventInit {
  return { clientX: ORIGIN.x + x, clientY: ORIGIN.y + y, ...init };
}

function createView(initial: Similarity = IDENTITY_SIMILARITY): ViewController & {
  current: Similarity;
} {
  const controller = {
    current: initial,
    getView: () => controller.current,
    panBy: (dx: number, dy: number) => {
      controller.current = panView(controller.current, dx, dy);
    },
    zoomBy: (factor: number, anchor: Vec2) => {
      controller.current = zoomViewAt(controller.current, anchor, factor);
    },
    rotateBy: (delta: number, anchor: Vec2) => {
      controller.current = rotateViewAt(controller.current, anchor, delta);
    },
  };
  return controller;
}

describe('normalizePressure', () => {
  it('uses measured pressure only for pens', () => {
    expect(normalizePressure('pen', 0.8)).toBeCloseTo(0.8);
    expect(normalizePressure('mouse', 1)).toBe(NEUTRAL_PRESSURE);
    expect(normalizePressure('touch', 0.3)).toBe(NEUTRAL_PRESSURE);
  });

  it('treats zero or invalid pen pressure as neutral', () => {
    expect(normalizePressure('pen', 0)).toBe(NEUTRAL_PRESSURE);
    expect(normalizePressure('pen', Number.NaN)).toBe(NEUTRAL_PRESSURE);
  });
});

describe('interpretWheel', () => {
  const base = {
    deltaX: 0,
    deltaY: 0,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
  };

  it('zooms with Ctrl or ⌘, multiplicatively and symmetrically', () => {
    const zoomIn = interpretWheel({ ...base, deltaY: -40, ctrlKey: true }, 600);
    const zoomOut = interpretWheel({ ...base, deltaY: 40, metaKey: true }, 600);
    expect(zoomIn.kind).toBe('zoom');
    expect(zoomOut.kind).toBe('zoom');
    if (zoomIn.kind === 'zoom' && zoomOut.kind === 'zoom') {
      expect(zoomIn.factor).toBeGreaterThan(1);
      expect(zoomIn.factor * zoomOut.factor).toBeCloseTo(1, 12);
    }
  });

  it('caps the zoom step of a single large wheel event', () => {
    const notch = interpretWheel({ ...base, deltaY: 100, ctrlKey: true }, 600);
    const huge = interpretWheel({ ...base, deltaY: 5000, ctrlKey: true }, 600);
    expect(notch).toEqual(huge);
  });

  it('rotates with Alt: one 100 px notch is 15°', () => {
    const action = interpretWheel({ ...base, deltaY: 100, altKey: true }, 600);
    expect(action).toEqual({ kind: 'rotate', delta: 100 * WHEEL_ROTATION_PER_PIXEL });
    if (action.kind === 'rotate') {
      expect((action.delta * 180) / Math.PI).toBeCloseTo(15);
    }
  });

  it('pans otherwise, horizontally with Shift', () => {
    expect(interpretWheel({ ...base, deltaX: 5, deltaY: 10 }, 600)).toEqual({
      kind: 'pan',
      dx: -5,
      dy: -10,
    });
    expect(interpretWheel({ ...base, deltaY: 30, shiftKey: true }, 600)).toEqual({
      kind: 'pan',
      dx: -30,
      dy: 0,
    });
  });

  it('normalises line and page delta modes to pixels', () => {
    expect(interpretWheel({ ...base, deltaY: 3, deltaMode: 1 }, 600)).toEqual({
      kind: 'pan',
      dx: 0,
      dy: -48,
    });
    expect(interpretWheel({ ...base, deltaY: 1, deltaMode: 2 }, 600)).toEqual({
      kind: 'pan',
      dx: 0,
      dy: -600,
    });
  });
});

describe('rectFromCorners', () => {
  it('normalises corners in any order', () => {
    expect(rectFromCorners({ x: 30, y: 5 }, { x: 10, y: 25 })).toEqual({
      x: 10,
      y: 5,
      width: 20,
      height: 20,
    });
  });
});

describe('attachCanvasInput', () => {
  let element: HTMLDivElement;
  let engine: DrawingEngine;
  let view: ReturnType<typeof createView>;
  let tool: ToolId;
  let style: StrokeStyle;
  let eraserMode: EraserMode;
  let committed: Stroke[];
  let hovers: (PointerHover | null)[];
  let marquees: (ScreenRect | null)[];
  let hoverStrokes: (string | null)[];
  let detach: () => void;

  const press = (x: number, y: number, init: PointerEventInit = {}) =>
    element.dispatchEvent(pointer('pointerdown', at(x, y, init)));
  const move = (x: number, y: number, init: PointerEventInit = {}) =>
    element.dispatchEvent(pointer('pointermove', at(x, y, init)));
  const release = (x: number, y: number, init: PointerEventInit = {}) =>
    element.dispatchEvent(pointer('pointerup', at(x, y, init)));
  const drag = (from: Vec2, to: Vec2, init: PointerEventInit = {}) => {
    press(from.x, from.y, init);
    move((from.x + to.x) / 2, (from.y + to.y) / 2, init);
    move(to.x, to.y, init);
    release(to.x, to.y, init);
  };
  const drawLine = (from: Vec2, to: Vec2): Stroke => {
    const previous = tool;
    tool = 'pen';
    drag(from, to);
    tool = previous;
    return engine.document.strokes.at(-1)!;
  };

  beforeEach(() => {
    element = document.createElement('div');
    document.body.append(element);
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(ORIGIN.x, ORIGIN.y, 400, 300),
    );
    engine = new DrawingEngine({ createId: sequentialIds(), minPointDistance: 0.5 });
    view = createView();
    tool = 'pen';
    style = PEN_STYLE;
    eraserMode = 'pixel';
    committed = [];
    hovers = [];
    marquees = [];
    hoverStrokes = [];
    detach = attachCanvasInput(element, {
      engine,
      view,
      getTool: () => tool,
      getStyle: () => style,
      getEraserMode: () => eraserMode,
      onStrokeCommitted: (stroke) => committed.push(stroke),
      onHover: (hover) => hovers.push(hover),
      onMarqueeChange: (rect) => marquees.push(rect),
      onHoverStrokeChange: (id) => hoverStrokes.push(id),
    });
  });

  afterEach(() => {
    detach();
    element.remove();
  });

  describe('freehand drawing', () => {
    it('converts client coordinates to element-local world coordinates', () => {
      press(10, 10);
      move(50, 40);
      release(50, 40);
      expect(committed).toHaveLength(1);
      expect(committed[0]?.points.map(({ x, y }) => [x, y])).toEqual([
        [10, 10],
        [50, 40],
      ]);
    });

    it('maps samples through the inverse view transform', () => {
      view.current = { scale: 2, rotation: 0, tx: 20, ty: 10 };
      press(20, 10);
      move(60, 50);
      release(60, 50);
      expect(committed[0]?.points.map(({ x, y }) => [x, y])).toEqual([
        [0, 0],
        [20, 20],
      ]);
    });

    it('records relative timestamps and neutral mouse pressure', () => {
      press(0, 0);
      move(20, 0);
      release(20, 0);
      const points = committed[0]?.points ?? [];
      expect(points[0]?.t).toBe(0);
      expect(points[1]?.t).toBeGreaterThanOrEqual(0);
      expect(points.every((sample) => sample.pressure === NEUTRAL_PRESSURE)).toBe(true);
    });

    it('ignores the secondary (right) mouse button', () => {
      press(0, 0, { button: 2 });
      expect(engine.isDrawing).toBe(false);
    });

    it('ignores additional pointers while one is drawing', () => {
      press(0, 0);
      press(5, 5, { pointerId: 2, pointerType: 'touch', isPrimary: false });
      move(200, 200, { pointerId: 2, pointerType: 'touch' });
      release(200, 200, { pointerId: 2, pointerType: 'touch' });
      expect(engine.isDrawing).toBe(true);
      release(0, 0);
      expect(committed).toHaveLength(1);
      expect(committed[0]?.points).toHaveLength(1);
    });

    it('uses every coalesced sample of a pointermove', () => {
      press(0, 0);
      const event = pointer('pointermove', at(30, 0));
      const coalesced = [10, 20, 30].map((dx) => pointer('pointermove', at(dx, 0)));
      Object.defineProperty(event, 'getCoalescedEvents', { value: () => coalesced });
      element.dispatchEvent(event);
      release(30, 0);
      expect(committed[0]?.points.map((sample) => sample.x)).toEqual([0, 10, 20, 30]);
    });

    it('commits the stroke when the pointer is cancelled', () => {
      press(0, 0);
      element.dispatchEvent(pointer('pointercancel'));
      expect(committed).toHaveLength(1);
      expect(engine.isDrawing).toBe(false);
    });

    it('cancels the stroke on Escape', () => {
      press(0, 0);
      move(30, 30);
      const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
      window.dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(true);
      expect(engine.isDrawing).toBe(false);
      release(30, 30);
      expect(engine.document.strokeCount).toBe(0);
    });

    it('commits any open stroke when detached', () => {
      press(0, 0);
      detach();
      expect(engine.document.strokeCount).toBe(1);
      detach = () => undefined;
    });
  });

  it('reports hover positions in local and world space, and clears them on leave', () => {
    view.current = { scale: 2, rotation: 0, tx: 0, ty: 0 };
    move(200, 150);
    element.dispatchEvent(pointer('pointerleave'));
    expect(hovers).toEqual([
      { local: { x: 200, y: 150 }, world: { x: 100, y: 75 }, pointerType: 'mouse' },
      null,
    ]);
  });

  describe('navigation', () => {
    it('pans with the hand tool', () => {
      tool = 'hand';
      drag({ x: 10, y: 10 }, { x: 40, y: 30 });
      expect(view.current).toMatchObject({ tx: 30, ty: 20 });
      expect(engine.document.strokeCount).toBe(0);
    });

    it('pans with the middle mouse button whatever the tool', () => {
      press(10, 10, { button: 1 });
      move(25, 10, { button: 1 });
      release(25, 10, { button: 1 });
      expect(view.current.tx).toBe(15);
      expect(engine.document.strokeCount).toBe(0);
    });

    it('exposes the current interaction for cursor styling', () => {
      tool = 'hand';
      press(0, 0);
      expect(element.dataset.interaction).toBe('pan');
      release(0, 0);
      expect(element.dataset.interaction).toBeUndefined();
    });

    it('zooms around the cursor with Ctrl + wheel and blocks browser zoom', () => {
      const wheel = new WheelEvent('wheel', {
        ...at(200, 100),
        deltaY: -50,
        ctrlKey: true,
        cancelable: true,
      });
      element.dispatchEvent(wheel);
      expect(wheel.defaultPrevented).toBe(true);
      expect(view.current.scale).toBeGreaterThan(1);
      // The world point under the cursor stays under the cursor.
      const { scale, tx, ty } = view.current;
      expect(200 * scale + tx).toBeCloseTo(200);
      expect(100 * scale + ty).toBeCloseTo(100);
    });

    it('rotates with Alt + wheel and pans with a plain wheel', () => {
      element.dispatchEvent(new WheelEvent('wheel', { ...at(0, 0), deltaY: 100, altKey: true }));
      expect((view.current.rotation * 180) / Math.PI).toBeCloseTo(15);
      view.current = IDENTITY_SIMILARITY;
      element.dispatchEvent(new WheelEvent('wheel', { ...at(0, 0), deltaY: 40 }));
      expect(view.current).toMatchObject({ tx: 0, ty: -40 });
    });
  });

  describe('shapes', () => {
    beforeEach(() => {
      tool = 'rectangle';
    });

    it('draws a rectangle from corner to corner', () => {
      drag({ x: 10, y: 20 }, { x: 70, y: 60 });
      expect(committed).toHaveLength(1);
      expect(committed[0]?.shape).toEqual({
        kind: 'rectangle',
        center: { x: 40, y: 40 },
        halfWidth: 30,
        halfHeight: 20,
        rotation: 0,
      });
      expect(committed[0]?.brush).toBe('pen');
    });

    it('constrains to a square with Shift and draws from the centre with Alt', () => {
      drag({ x: 100, y: 100 }, { x: 130, y: 110 }, { shiftKey: true, altKey: true });
      expect(committed[0]?.shape).toMatchObject({
        center: { x: 100, y: 100 },
        halfWidth: 30,
        halfHeight: 30,
      });
    });

    it('updates the constraint when Shift is pressed without moving', () => {
      press(0, 0);
      move(40, 10);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', shiftKey: true }));
      expect(engine.activeStroke?.shape).toMatchObject({ halfWidth: 20, halfHeight: 20 });
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', shiftKey: false }));
      expect(engine.activeStroke?.shape).toMatchObject({ halfWidth: 20, halfHeight: 5 });
      release(40, 10);
    });

    it('discards a click without a drag', () => {
      press(10, 10);
      release(11, 10);
      expect(engine.document.strokeCount).toBe(0);
      expect(engine.isDrawing).toBe(false);
    });

    it('keeps rectangles aligned with the screen when the view is rotated', () => {
      view.current = { scale: 1, rotation: Math.PI / 2, tx: 0, ty: 0 };
      drag({ x: 0, y: 0 }, { x: 40, y: 20 });
      const shape = committed[0]?.shape;
      expect(shape?.kind).toBe('rectangle');
      if (shape?.kind === 'rectangle') {
        expect(shape.rotation).toBeCloseTo(-Math.PI / 2);
        expect(shape.halfWidth).toBeCloseTo(20);
        expect(shape.halfHeight).toBeCloseTo(10);
      }
    });

    it('snaps lines to 15° with Shift', () => {
      tool = 'line';
      drag({ x: 0, y: 0 }, { x: 100, y: 8 }, { shiftKey: true });
      const shape = committed[0]?.shape;
      expect(shape).toMatchObject({ kind: 'line', start: { x: 0, y: 0 } });
      if (shape?.kind === 'line') {
        expect(shape.end.y).toBeCloseTo(0);
        expect(shape.end.x).toBeCloseTo(Math.hypot(100, 8));
      }
    });
  });

  describe('selection', () => {
    let first: Stroke;
    let second: Stroke;

    beforeEach(() => {
      first = drawLine({ x: 20, y: 20 }, { x: 120, y: 20 });
      second = drawLine({ x: 20, y: 120 }, { x: 120, y: 120 });
      tool = 'select';
    });

    it('selects the stroke under the pointer, within a screen-space tolerance', () => {
      press(70, 26);
      release(70, 26);
      expect([...engine.selection]).toEqual([first.id]);
    });

    it('toggles strokes with Shift-click and clears on an empty click', () => {
      press(70, 20);
      release(70, 20);
      press(70, 120, { shiftKey: true });
      release(70, 120, { shiftKey: true });
      expect(new Set(engine.selection)).toEqual(new Set([first.id, second.id]));
      press(70, 20, { shiftKey: true });
      release(70, 20, { shiftKey: true });
      expect([...engine.selection]).toEqual([second.id]);
      press(300, 250);
      release(300, 250);
      expect(engine.selection.size).toBe(0);
    });

    it('selects strokes touched by a marquee and reports the rectangle', () => {
      drag({ x: 0, y: 0 }, { x: 60, y: 60 });
      expect([...engine.selection]).toEqual([first.id]);
      expect(marquees.at(-2)).toEqual({ x: 0, y: 0, width: 60, height: 60 });
      expect(marquees.at(-1)).toBeNull();
    });

    it('drags the selection as one undoable move', () => {
      drag({ x: 70, y: 20 }, { x: 80, y: 50 });
      expect(engine.document.getStroke(first.id)?.points[0]).toMatchObject({ x: 30, y: 50 });
      expect(engine.getSnapshot().undoLabel).toBe('Move');
      engine.undo();
      expect(engine.document.getStroke(first.id)?.points[0]).toMatchObject({ x: 20, y: 20 });
    });

    it('moves in world units when zoomed', () => {
      view.current = { scale: 2, rotation: 0, tx: 0, ty: 0 };
      drag({ x: 140, y: 40 }, { x: 160, y: 40 });
      expect(engine.document.getStroke(first.id)?.points[0]).toMatchObject({ x: 30, y: 20 });
    });

    it('cancels a move on Escape', () => {
      press(70, 20);
      move(90, 60);
      move(100, 80);
      expect(engine.transient?.kind).toBe('move');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
      expect(engine.transient).toBeNull();
      release(100, 80);
      expect(engine.document.getStroke(first.id)).toBe(first);
    });

    it('reports the stroke under an idle pointer for hover highlighting', () => {
      move(70, 120);
      move(300, 250);
      expect(hoverStrokes).toEqual([second.id, null]);
      expect(element.dataset.hoverStroke).toBe('false');
    });
  });

  describe('stroke eraser', () => {
    it('deletes whole strokes touched along the eraser path', () => {
      const first = drawLine({ x: 20, y: 20 }, { x: 120, y: 20 });
      drawLine({ x: 20, y: 200 }, { x: 120, y: 200 });
      tool = 'eraser';
      eraserMode = 'stroke';
      style = { brush: 'eraser', color: '#000000', width: 10, opacity: 1 };
      press(70, 100);
      // A single fast move: the path between samples must still be tested.
      move(70, 0);
      expect(engine.isSuppressed(first.id)).toBe(true);
      release(70, 0);
      expect(engine.document.strokeCount).toBe(1);
      expect(engine.document.getStroke(first.id)).toBeUndefined();
      expect(engine.getSnapshot().undoLabel).toBe('Erase strokes');
    });
  });

  describe('input lock', () => {
    it('holds the shared lock while pressed and ignores presses while hands draw', () => {
      detach();
      const lock = new InputLock();
      detach = attachCanvasInput(element, {
        engine,
        view,
        getTool: () => tool,
        getStyle: () => style,
        getEraserMode: () => eraserMode,
        lock,
      });
      press(10, 10);
      expect(lock.owner).toBe('pointer');
      move(40, 10);
      release(40, 10);
      expect(lock.owner).toBeNull();
      expect(engine.document.strokeCount).toBe(1);

      expect(lock.acquire('hand')).toBe(true);
      drag({ x: 10, y: 50 }, { x: 60, y: 50 });
      expect(engine.document.strokeCount).toBe(1);
      expect(lock.owner).toBe('hand');
      lock.release('hand');

      // Cancelling (Escape) releases the lock too.
      press(10, 10);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(lock.owner).toBeNull();
    });
  });
});
