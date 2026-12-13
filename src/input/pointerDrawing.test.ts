import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingEngine } from '../engine/drawingEngine';
import type { Stroke } from '../engine/types';
import { PEN_STYLE, sequentialIds } from '../test/fixtures';
import {
  attachPointerDrawing,
  NEUTRAL_PRESSURE,
  normalizePressure,
  type PointerHover,
} from './pointerDrawing';

function pointer(type: string, init: PointerEventInit & { timeStamp?: number } = {}): PointerEvent {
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

describe('attachPointerDrawing', () => {
  let element: HTMLDivElement;
  let engine: DrawingEngine;
  let committed: Stroke[];
  let hovers: (PointerHover | null)[];
  let detach: () => void;

  beforeEach(() => {
    element = document.createElement('div');
    document.body.append(element);
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 400, 300));
    engine = new DrawingEngine({ createId: sequentialIds(), minPointDistance: 0.5 });
    committed = [];
    hovers = [];
    detach = attachPointerDrawing(element, {
      engine,
      getStyle: () => PEN_STYLE,
      onStrokeCommitted: (stroke) => committed.push(stroke),
      onHover: (hover) => hovers.push(hover),
    });
  });

  afterEach(() => {
    detach();
    element.remove();
  });

  it('converts client coordinates to element-local world coordinates', () => {
    element.dispatchEvent(pointer('pointerdown', { clientX: 110, clientY: 60 }));
    element.dispatchEvent(pointer('pointermove', { clientX: 150, clientY: 90 }));
    element.dispatchEvent(pointer('pointerup', { clientX: 150, clientY: 90 }));
    expect(committed).toHaveLength(1);
    expect(committed[0]?.points.map(({ x, y }) => [x, y])).toEqual([
      [10, 10],
      [50, 40],
    ]);
  });

  it('records relative timestamps and neutral mouse pressure', () => {
    element.dispatchEvent(pointer('pointerdown', { clientX: 100, clientY: 50 }));
    element.dispatchEvent(pointer('pointermove', { clientX: 120, clientY: 50 }));
    element.dispatchEvent(pointer('pointerup'));
    const points = committed[0]?.points ?? [];
    expect(points[0]?.t).toBe(0);
    expect(points[1]?.t).toBeGreaterThanOrEqual(0);
    expect(points.every((sample) => sample.pressure === NEUTRAL_PRESSURE)).toBe(true);
  });

  it('ignores secondary mouse buttons', () => {
    element.dispatchEvent(pointer('pointerdown', { button: 2 }));
    expect(engine.isDrawing).toBe(false);
  });

  it('ignores additional pointers while one is drawing', () => {
    element.dispatchEvent(pointer('pointerdown', { clientX: 100, clientY: 50 }));
    element.dispatchEvent(
      pointer('pointerdown', { pointerId: 2, pointerType: 'touch', isPrimary: false }),
    );
    element.dispatchEvent(
      pointer('pointermove', { pointerId: 2, pointerType: 'touch', clientX: 300, clientY: 300 }),
    );
    element.dispatchEvent(pointer('pointerup', { pointerId: 2, pointerType: 'touch' }));
    expect(engine.isDrawing).toBe(true);
    element.dispatchEvent(pointer('pointerup'));
    expect(committed).toHaveLength(1);
    expect(committed[0]?.points).toHaveLength(1);
  });

  it('uses every coalesced sample of a pointermove', () => {
    element.dispatchEvent(pointer('pointerdown', { clientX: 100, clientY: 50 }));
    const move = pointer('pointermove', { clientX: 130, clientY: 50 });
    const coalesced = [10, 20, 30].map((dx) =>
      pointer('pointermove', { clientX: 100 + dx, clientY: 50 }),
    );
    Object.defineProperty(move, 'getCoalescedEvents', { value: () => coalesced });
    element.dispatchEvent(move);
    element.dispatchEvent(pointer('pointerup'));
    expect(committed[0]?.points.map((sample) => sample.x)).toEqual([0, 10, 20, 30]);
  });

  it('commits the stroke when the pointer is cancelled', () => {
    element.dispatchEvent(pointer('pointerdown', { clientX: 100, clientY: 50 }));
    element.dispatchEvent(pointer('pointercancel'));
    expect(committed).toHaveLength(1);
    expect(engine.isDrawing).toBe(false);
  });

  it('reports hover positions and clears them when the pointer leaves', () => {
    element.dispatchEvent(pointer('pointermove', { clientX: 300, clientY: 200 }));
    element.dispatchEvent(pointer('pointerleave'));
    expect(hovers).toEqual([
      { local: { x: 200, y: 150 }, world: { x: 200, y: 150 }, pointerType: 'mouse' },
      null,
    ]);
  });

  it('commits any open stroke when detached', () => {
    element.dispatchEvent(pointer('pointerdown', { clientX: 100, clientY: 50 }));
    detach();
    expect(engine.document.strokeCount).toBe(1);
    detach = () => undefined;
  });
});
