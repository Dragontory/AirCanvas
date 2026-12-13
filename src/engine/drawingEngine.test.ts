import { describe, expect, it, vi } from 'vitest';
import { PEN_STYLE, point, sequentialIds } from '../test/fixtures';
import { DrawingEngine } from './drawingEngine';

function createEngine() {
  return new DrawingEngine({ createId: sequentialIds('stroke'), minPointDistance: 1 });
}

function drawLine(engine: DrawingEngine, from = 0, to = 20): void {
  engine.beginStroke(PEN_STYLE, point(from, 0), 1000);
  for (let x = from + 2; x <= to; x += 2) {
    engine.addPoint(point(x, 0, x));
  }
  engine.endStroke();
}

describe('DrawingEngine', () => {
  it('commits a stroke built from samples', () => {
    const engine = createEngine();
    engine.beginStroke(PEN_STYLE, point(0, 0), 1000);
    expect(engine.isDrawing).toBe(true);
    expect(engine.activeStroke?.points).toHaveLength(1);
    engine.addPoint(point(5, 0, 8));
    const stroke = engine.endStroke();

    expect(stroke).toMatchObject({ id: 'stroke-1', startedAt: 1000, brush: 'pen' });
    expect(engine.isDrawing).toBe(false);
    expect(engine.document.strokes).toEqual([stroke]);
    expect(engine.getSnapshot()).toMatchObject({ strokeCount: 1, pointCount: 2, canUndo: true });
  });

  it('cancels a stroke without recording history', () => {
    const engine = createEngine();
    engine.beginStroke(PEN_STYLE, point(0, 0), 1000);
    engine.addPoint(point(10, 0));
    engine.cancelStroke();
    expect(engine.document.strokeCount).toBe(0);
    expect(engine.history.canUndo).toBe(false);
    expect(engine.endStroke()).toBeNull();
  });

  it('ignores samples when no stroke is active', () => {
    const engine = createEngine();
    expect(engine.addPoint(point(1, 1))).toBe(false);
  });

  it('commits an open stroke before starting another', () => {
    const engine = createEngine();
    engine.beginStroke(PEN_STYLE, point(0, 0), 1000);
    engine.beginStroke(PEN_STYLE, point(50, 50), 2000);
    expect(engine.document.strokeCount).toBe(1);
    engine.endStroke();
    expect(engine.document.strokeCount).toBe(2);
  });

  it('commits an in-progress stroke before undoing, so it can be redone', () => {
    const engine = createEngine();
    drawLine(engine);
    engine.beginStroke(PEN_STYLE, point(0, 10), 2000);
    engine.addPoint(point(10, 10));
    expect(engine.undo()).toBe(true);
    expect(engine.document.strokeCount).toBe(1);
    expect(engine.redo()).toBe(true);
    expect(engine.document.strokeCount).toBe(2);
  });

  it('clears as a single undoable edit and refuses to clear an empty canvas', () => {
    const engine = createEngine();
    expect(engine.clear()).toBe(false);
    drawLine(engine);
    drawLine(engine, 0, 40);
    expect(engine.clear()).toBe(true);
    expect(engine.document.strokeCount).toBe(0);
    engine.undo();
    expect(engine.document.strokeCount).toBe(2);
  });

  it('keeps the snapshot reference stable until something visible changes', () => {
    const engine = createEngine();
    const listener = vi.fn();
    engine.subscribe(listener);
    const initial = engine.getSnapshot();

    engine.beginStroke(PEN_STYLE, point(0, 0), 1000);
    const drawing = engine.getSnapshot();
    expect(drawing).not.toBe(initial);
    expect(drawing.isDrawing).toBe(true);
    const callsAfterBegin = listener.mock.calls.length;

    // High-frequency samples must not notify snapshot subscribers (i.e. React).
    for (let x = 1; x < 100; x += 1) {
      engine.addPoint(point(x, 0));
    }
    expect(listener.mock.calls.length).toBe(callsAfterBegin);
    expect(engine.getSnapshot()).toBe(drawing);

    engine.endStroke();
    expect(engine.getSnapshot()).toMatchObject({ isDrawing: false, strokeCount: 1 });
  });

  it('publishes exactly one consistent snapshot per operation', () => {
    const engine = createEngine();
    const seen: ReturnType<typeof engine.getSnapshot>[] = [];
    engine.subscribe(() => seen.push(engine.getSnapshot()));

    engine.beginStroke(PEN_STYLE, point(0, 0), 1000);
    engine.addPoint(point(5, 0));
    engine.endStroke();
    engine.undo();
    engine.redo();
    engine.clear();

    // begin, end, undo, redo, clear: five operations, five notifications.
    expect(seen).toHaveLength(5);
    for (const snapshot of seen) {
      // A committed stroke is always undoable; an empty canvas with history means clear/undo ran.
      expect(snapshot.strokeCount > 0 && !snapshot.isDrawing ? snapshot.canUndo : true).toBe(true);
    }
    expect(seen.map((snapshot) => snapshot.strokeCount)).toEqual([0, 1, 0, 1, 0]);
    expect(seen.at(-1)).toMatchObject({ canUndo: true, undoLabel: 'Clear canvas' });
  });

  it('notifies live listeners for every accepted sample only', () => {
    const engine = createEngine();
    const live = vi.fn();
    engine.onLiveStrokeChange(live);
    engine.beginStroke(PEN_STYLE, point(0, 0), 1000); // 1
    engine.addPoint(point(0.2, 0)); // decimated: no notification
    engine.addPoint(point(3, 0)); // 2
    engine.endStroke(); // 3
    expect(live).toHaveBeenCalledTimes(3);
  });

  it('handles a large history of strokes', () => {
    const engine = createEngine();
    for (let index = 0; index < 1000; index += 1) {
      engine.beginStroke(PEN_STYLE, point(0, index), index);
      engine.addPoint(point(10, index));
      engine.endStroke();
    }
    expect(engine.getSnapshot()).toMatchObject({ strokeCount: 1000, pointCount: 2000 });
    engine.clear();
    engine.undo();
    expect(engine.document.strokeCount).toBe(1000);
  });
});
