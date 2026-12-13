import { describe, expect, it } from 'vitest';
import { PEN_STYLE, point, sequentialIds } from '../test/fixtures';
import { DrawingEngine } from './drawingEngine';
import type { Stroke } from './types';

function createEngine() {
  return new DrawingEngine({ createId: sequentialIds('stroke'), minPointDistance: 1 });
}

function drawLine(engine: DrawingEngine, y: number, brush: Stroke['brush'] = 'pen'): Stroke {
  engine.beginStroke({ ...PEN_STYLE, brush }, point(0, y), 1000);
  engine.addPoint(point(50, y, 16));
  return engine.endStroke()!;
}

describe('DrawingEngine selection', () => {
  it('selects only existing, selectable strokes and reports the count', () => {
    const engine = createEngine();
    const pen = drawLine(engine, 0);
    const eraser = drawLine(engine, 10, 'eraser');
    engine.setSelection([pen.id, eraser.id, 'missing']);
    expect([...engine.selection]).toEqual([pen.id]);
    expect(engine.getSnapshot().selectionCount).toBe(1);
    engine.selectAll();
    expect([...engine.selection]).toEqual([pen.id]);
  });

  it('drops strokes from the selection when undo removes them', () => {
    const engine = createEngine();
    const first = drawLine(engine, 0);
    const second = drawLine(engine, 10);
    engine.setSelection([first.id, second.id]);
    engine.undo();
    expect([...engine.selection]).toEqual([first.id]);
    expect(engine.getSnapshot().selectionCount).toBe(1);
  });

  it('deletes the selection as one undoable edit', () => {
    const engine = createEngine();
    const strokes = [drawLine(engine, 0), drawLine(engine, 10), drawLine(engine, 20)];
    engine.setSelection([strokes[0]!.id, strokes[2]!.id]);
    expect(engine.deleteSelection()).toBe(true);
    expect(engine.document.strokes).toEqual([strokes[1]]);
    expect(engine.selection.size).toBe(0);
    expect(engine.getSnapshot().undoLabel).toBe('Delete');
    engine.undo();
    expect(engine.document.strokes).toEqual(strokes);
    expect(engine.deleteSelection()).toBe(false);
  });

  it('nudges the selection by a fixed offset', () => {
    const engine = createEngine();
    const stroke = drawLine(engine, 0);
    engine.setSelection([stroke.id]);
    engine.nudgeSelection(10, -5);
    expect(engine.document.getStroke(stroke.id)?.points[0]).toMatchObject({ x: 10, y: -5 });
    expect(engine.getSnapshot().undoLabel).toBe('Move');
  });
});

describe('DrawingEngine transient edits', () => {
  it('previews a move without touching the document until it is committed', () => {
    const engine = createEngine();
    const stroke = drawLine(engine, 0);
    engine.setSelection([stroke.id]);
    const version = engine.suppressionVersion;
    expect(engine.beginMove()).toBe(true);
    expect(engine.suppressionVersion).toBe(version + 1);
    expect(engine.isSuppressed(stroke.id)).toBe(true);

    engine.updateMove(3, 4);
    expect(engine.suppressionVersion).toBe(version + 1); // offset changes need no rebake
    expect(engine.transient).toMatchObject({ kind: 'move', dx: 3, dy: 4 });
    expect(engine.document.getStroke(stroke.id)).toBe(stroke);

    expect(engine.endMove()).toBe(true);
    expect(engine.transient).toBeNull();
    expect(engine.isSuppressed(stroke.id)).toBe(false);
    expect(engine.document.getStroke(stroke.id)?.points[1]).toMatchObject({ x: 53, y: 4 });
  });

  it('records nothing for a zero-length move or a cancelled move', () => {
    const engine = createEngine();
    const stroke = drawLine(engine, 0);
    engine.setSelection([stroke.id]);
    engine.beginMove();
    expect(engine.endMove()).toBe(false);
    engine.beginMove();
    engine.updateMove(9, 9);
    engine.cancelTransient();
    expect(engine.document.getStroke(stroke.id)).toBe(stroke);
    expect(engine.getSnapshot().undoLabel).toBe('Draw stroke');
    expect(engine.beginMove()).toBe(true);
    engine.clearSelection();
    engine.cancelTransient();
    expect(engine.beginMove()).toBe(false);
  });

  it('abandons a move preview when undo is requested mid-drag', () => {
    const engine = createEngine();
    drawLine(engine, 0);
    const second = drawLine(engine, 10);
    engine.setSelection([second.id]);
    engine.beginMove();
    engine.updateMove(5, 5);
    engine.undo();
    expect(engine.transient).toBeNull();
    expect(engine.document.strokeCount).toBe(1);
  });

  it('marks strokes touched by the stroke eraser and deletes them on commit', () => {
    const engine = createEngine();
    const top = drawLine(engine, 0);
    const bottom = drawLine(engine, 100);
    engine.beginStrokeErase();
    expect(engine.eraseStrokesNear([{ x: 25, y: 3 }], 2)).toBe(1);
    expect(engine.eraseStrokesNear([{ x: 25, y: 3 }], 2)).toBe(0); // already marked
    expect(engine.isSuppressed(top.id)).toBe(true);
    expect(engine.isSuppressed(bottom.id)).toBe(false);
    expect(engine.endStrokeErase()).toBe(true);
    expect(engine.document.strokes).toEqual([bottom]);
    expect(engine.getSnapshot().undoLabel).toBe('Erase strokes');
  });

  it('ignores eraser strokes when erasing whole strokes', () => {
    const engine = createEngine();
    drawLine(engine, 0, 'eraser');
    engine.beginStrokeErase();
    expect(engine.eraseStrokesNear([{ x: 25, y: 0 }], 5)).toBe(0);
    expect(engine.endStrokeErase()).toBe(false);
    expect(engine.document.strokeCount).toBe(1);
  });
});

describe('DrawingEngine shapes', () => {
  it('updates the shape while dragging and commits it with its outline', () => {
    const engine = createEngine();
    engine.beginShape(PEN_STYLE, { kind: 'line', start: { x: 0, y: 0 }, end: { x: 0, y: 0 } }, 500);
    engine.updateShape({ kind: 'line', start: { x: 0, y: 0 }, end: { x: 30, y: 0 } }, 120);
    expect(engine.activeStroke?.shape).toMatchObject({ end: { x: 30, y: 0 } });
    expect(engine.addPoint(point(5, 5))).toBe(false); // samples do not apply to shapes
    const stroke = engine.endStroke();
    expect(stroke?.shape).toEqual({ kind: 'line', start: { x: 0, y: 0 }, end: { x: 30, y: 0 } });
    expect(stroke?.points).toHaveLength(2);
    expect(engine.getSnapshot().undoLabel).toBe('Draw shape');
  });

  it('discards a shape without extent', () => {
    const engine = createEngine();
    const empty = {
      kind: 'rectangle' as const,
      center: { x: 5, y: 5 },
      halfWidth: 0,
      halfHeight: 0,
      rotation: 0,
    };
    engine.beginShape(PEN_STYLE, empty, 0);
    expect(engine.endStroke()).toBeNull();
    expect(engine.isDrawing).toBe(false);
    expect(engine.document.strokeCount).toBe(0);
    expect(engine.getSnapshot().canUndo).toBe(false);
  });
});
