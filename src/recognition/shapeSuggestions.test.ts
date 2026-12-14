import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingEngine } from '../engine/drawingEngine';
import { DEFAULT_LAYER_ID, type Stroke } from '../engine/types';
import type { Similarity } from '../math/similarity';
import type { Vec2 } from '../math/vec2';
import { PEN_STYLE, sequentialIds } from '../test/fixtures';
import {
  ShapeSuggestions,
  SUGGESTION_TIMEOUT_MS,
  type ShapeSuggestionSettings,
} from './shapeSuggestions';
import { ellipsePoints, linePoints } from './syntheticStrokes';

function setup(settings: ShapeSuggestionSettings = { enabled: true, sensitivity: 'medium' }) {
  const engine = new DrawingEngine({ createId: sequentialIds('s'), minPointDistance: 1 });
  let view: Similarity = { scale: 1, rotation: 0, tx: 0, ty: 0 };
  const current = { ...settings };
  const suggestions = new ShapeSuggestions({
    engine,
    getSettings: () => current,
    getView: () => view,
  });
  const detach = suggestions.attach();
  const draw = (points: readonly Vec2[], brush: Stroke['brush'] = 'pen'): Stroke => {
    engine.beginStroke({ ...PEN_STYLE, brush }, { ...points[0]!, t: 0, pressure: 0.5 }, 1000);
    points.slice(1).forEach((point, index) => {
      engine.addPoint({ ...point, t: (index + 1) * 8, pressure: 0.5 });
    });
    return engine.endStroke()!;
  };
  return {
    engine,
    suggestions,
    detach,
    draw,
    settings: current,
    setView: (next: Similarity) => {
      view = next;
    },
  };
}

const circle = () => ellipsePoints({ x: 100, y: 100 }, 80, 80, 0, 1.05);

describe('ShapeSuggestions', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('offers the recognised shape and converts the stroke as one undoable step', () => {
    const { engine, suggestions, draw } = setup();
    const stroke = draw(circle());
    expect(suggestions.offer(stroke)?.kind).toBe('circle');
    expect(suggestions.current.get()?.stroke).toBe(stroke);

    expect(suggestions.accept()).toBe(true);
    expect(suggestions.current.get()).toBeNull();
    const converted = engine.document.getStroke(stroke.id)!;
    expect(converted.shape?.kind).toBe('ellipse');
    expect(converted).toMatchObject({
      id: stroke.id,
      layerId: DEFAULT_LAYER_ID,
      brush: stroke.brush,
      color: stroke.color,
      width: stroke.width,
      startedAt: stroke.startedAt,
    });
    // The outline is stamped with the stroke's duration, as a dragged shape would be.
    expect(converted.points.every((point) => point.t === stroke.points.at(-1)!.t)).toBe(true);
    expect(engine.getSnapshot().undoLabel).toBe('Convert to circle');

    engine.undo();
    expect(engine.document.getStroke(stroke.id)).toBe(stroke);
    engine.redo();
    expect(engine.document.getStroke(stroke.id)?.shape?.kind).toBe('ellipse');
    expect(engine.document.strokeCount).toBe(1);
  });

  it('offers nothing when switched off, for erasers, and for ordinary strokes', () => {
    const off = setup({ enabled: false, sensitivity: 'high' });
    expect(off.suggestions.offer(off.draw(circle()))).toBeNull();

    const { suggestions, draw } = setup();
    expect(suggestions.offer(draw(circle(), 'eraser'))).toBeNull();
    const wavy = Array.from({ length: 120 }, (_, index) => ({
      x: index * 3,
      y: 40 * Math.sin(index / 10),
    }));
    expect(suggestions.offer(draw(wavy))).toBeNull();
    expect(suggestions.current.get()).toBeNull();
  });

  it('ignores strokes that are tiny on screen, whatever their size in the drawing', () => {
    const { suggestions, draw, setView } = setup();
    setView({ scale: 0.1, rotation: 0, tx: 0, ty: 0 }); // the 160-unit circle is 16 px across
    expect(suggestions.offer(draw(circle()))).toBeNull();
    setView({ scale: 1, rotation: 0, tx: 0, ty: 0 });
    expect(suggestions.offer(draw(circle()))).not.toBeNull();
  });

  it('snaps to the screen axes of a rotated view', () => {
    const { suggestions, draw, setView } = setup();
    const rotation = Math.PI / 6;
    setView({ scale: 1, rotation, tx: 0, ty: 0 });
    const shape = suggestions.offer(draw(linePoints({ x: 0, y: 0 }, 300, -rotation + 0.03)))?.shape;
    expect(shape?.kind).toBe('line');
    if (shape?.kind === 'line') {
      const angle = Math.atan2(shape.end.y - shape.start.y, shape.end.x - shape.start.x);
      expect(angle).toBeCloseTo(-rotation, 9);
    }
  });

  it('withdraws the suggestion when the next stroke begins', () => {
    const { engine, suggestions, draw } = setup();
    suggestions.offer(draw(circle()));
    engine.beginStroke(PEN_STYLE, { x: 0, y: 0, t: 0, pressure: 0.5 }, 2000);
    expect(suggestions.current.get()).toBeNull();
  });

  it('withdraws the suggestion when its stroke is undone or changed', () => {
    const { engine, suggestions, draw } = setup();
    suggestions.offer(draw(circle()));
    engine.undo();
    expect(suggestions.current.get()).toBeNull();

    const stroke = draw(circle());
    suggestions.offer(stroke);
    engine.setSelection([stroke.id]);
    engine.nudgeSelection(5, 0);
    expect(suggestions.current.get()).toBeNull();
  });

  it('keeps the suggestion when an unrelated stroke changes', () => {
    const { engine, suggestions, draw } = setup();
    const other = draw(linePoints({ x: 0, y: 400 }, 30, 0.2).slice(0, 3));
    suggestions.offer(draw(circle()));
    engine.setSelection([other.id]);
    engine.deleteSelection();
    expect(suggestions.current.get()).not.toBeNull();
  });

  it('withdraws an unanswered suggestion after the timeout', () => {
    const { suggestions, draw } = setup();
    suggestions.offer(draw(circle()));
    vi.advanceTimersByTime(SUGGESTION_TIMEOUT_MS - 1);
    expect(suggestions.current.get()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(suggestions.current.get()).toBeNull();
  });

  it('does not convert strokes on a locked layer, and keeps nothing on offer after dismissal', () => {
    const { engine, suggestions, draw } = setup();
    const stroke = draw(circle());
    suggestions.offer(stroke);
    engine.setLayerLocked(DEFAULT_LAYER_ID, true);
    expect(suggestions.accept()).toBe(false);
    expect(engine.document.getStroke(stroke.id)).toBe(stroke);

    engine.setLayerLocked(DEFAULT_LAYER_ID, false);
    suggestions.offer(stroke);
    suggestions.dismiss();
    expect(suggestions.accept()).toBe(false);
    expect(engine.document.getStroke(stroke.id)).toBe(stroke);
  });

  it('stops watching the engine when detached', () => {
    const { suggestions, draw, detach } = setup();
    suggestions.offer(draw(circle()));
    detach();
    expect(suggestions.current.get()).toBeNull();
  });
});

describe('DrawingEngine.convertToShape', () => {
  it('refuses unknown strokes, shapes, erasers and degenerate shapes', () => {
    const { engine, draw } = setup();
    const shape = {
      kind: 'ellipse',
      center: { x: 0, y: 0 },
      halfWidth: 5,
      halfHeight: 5,
      rotation: 0,
    } as const;
    expect(engine.convertToShape('missing', shape, 'Circle')).toBe(false);
    const eraser = draw(circle(), 'eraser');
    expect(engine.convertToShape(eraser.id, shape, 'Circle')).toBe(false);
    const pen = draw(circle());
    expect(engine.convertToShape(pen.id, { ...shape, halfWidth: 0, halfHeight: 0 }, 'Circle')).toBe(
      false,
    );
    expect(engine.convertToShape(pen.id, shape, 'Circle')).toBe(true);
    expect(engine.convertToShape(pen.id, shape, 'Circle')).toBe(false); // already a shape
  });
});
