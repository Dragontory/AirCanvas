import { describe, expect, it } from 'vitest';
import { PEN_STYLE, point, sequentialIds } from '../test/fixtures';
import { LAYER_EDIT_MERGE_MS } from './commands';
import { DrawingDocument } from './document';
import { DrawingEngine } from './drawingEngine';
import { CommandHistory } from './history';
import { EditLayerCommand } from './commands';
import { DEFAULT_LAYER, DEFAULT_LAYER_ID, MAX_LAYERS, createLayer } from './types';

function createEngine() {
  return new DrawingEngine({ createId: sequentialIds('s'), minPointDistance: 1 });
}

function drawAt(engine: DrawingEngine, x: number, y = 0, brush = PEN_STYLE.brush) {
  const started = engine.beginStroke({ ...PEN_STYLE, brush }, point(x, y), 1000);
  engine.addPoint(point(x + 10, y, 16));
  return started ? engine.endStroke() : null;
}

const layerNames = (engine: DrawingEngine) => engine.layers.map((layer) => layer.name);

describe('DrawingEngine layers', () => {
  it('starts with one layer and stamps new strokes with the active layer', () => {
    const engine = createEngine();
    expect(engine.layers).toEqual([DEFAULT_LAYER]);
    const first = drawAt(engine, 0);
    const layer = engine.addLayer()!;
    const second = drawAt(engine, 0, 20);
    expect(first?.layerId).toBe(DEFAULT_LAYER_ID);
    expect(second?.layerId).toBe(layer.id);
    expect(engine.getSnapshot().activeLayerId).toBe(layer.id);
  });

  it('adds layers above the active one with unused default names', () => {
    const engine = createEngine();
    engine.addLayer();
    engine.setActiveLayer(DEFAULT_LAYER_ID);
    engine.addLayer('  Ink   lines ');
    expect(layerNames(engine)).toEqual(['Layer 1', 'Ink lines', 'Layer 2']);
    engine.renameLayer(engine.layers[2]!.id, 'Layer 7');
    expect(engine.nextLayerName()).toBe('Layer 8');
  });

  it('refuses to exceed the layer limit', () => {
    const engine = createEngine();
    for (let index = 1; index < MAX_LAYERS; index += 1) {
      expect(engine.addLayer()).not.toBeNull();
    }
    expect(engine.addLayer()).toBeNull();
    expect(engine.layers).toHaveLength(MAX_LAYERS);
  });

  it('undoes and redoes adding a layer, keeping a valid active layer', () => {
    const engine = createEngine();
    const layer = engine.addLayer()!;
    engine.undo();
    expect(engine.layers).toHaveLength(1);
    expect(engine.activeLayerId).toBe(DEFAULT_LAYER_ID);
    engine.redo();
    expect(engine.layers.map((entry) => entry.id)).toEqual([DEFAULT_LAYER_ID, layer.id]);
  });

  it('deletes a layer with its strokes and restores both exactly on undo', () => {
    const engine = createEngine();
    drawAt(engine, 0);
    const top = engine.addLayer()!;
    drawAt(engine, 0, 20);
    engine.setActiveLayer(DEFAULT_LAYER_ID);
    drawAt(engine, 0, 40);
    const before = engine.document.strokes;

    expect(engine.deleteLayer(top.id)).toBe(true);
    expect(engine.document.strokes.map((stroke) => stroke.layerId)).toEqual([
      DEFAULT_LAYER_ID,
      DEFAULT_LAYER_ID,
    ]);
    expect(engine.getSnapshot().undoLabel).toBe('Delete layer');

    engine.undo();
    expect(engine.document.strokes).toEqual(before);
    expect(engine.layers.map((layer) => layer.id)).toEqual([DEFAULT_LAYER_ID, top.id]);
  });

  it('activates the layer below when the active layer is deleted', () => {
    const engine = createEngine();
    const second = engine.addLayer()!;
    engine.addLayer();
    engine.setActiveLayer(second.id);
    engine.deleteLayer();
    expect(engine.activeLayerId).toBe(DEFAULT_LAYER_ID);
  });

  it('never deletes the last layer or a locked layer', () => {
    const engine = createEngine();
    expect(engine.deleteLayer()).toBe(false);
    const layer = engine.addLayer()!;
    engine.setLayerLocked(layer.id, true);
    expect(engine.deleteLayer(layer.id)).toBe(false);
    expect(engine.layers).toHaveLength(2);
  });

  it('reorders layers undoably', () => {
    const engine = createEngine();
    const a = engine.addLayer('A')!;
    const b = engine.addLayer('B')!;
    expect(engine.moveLayer(b.id, 0)).toBe(true);
    expect(layerNames(engine)).toEqual(['B', 'Layer 1', 'A']);
    expect(engine.moveLayer(a.id, 5)).toBe(false);
    engine.undo();
    expect(layerNames(engine)).toEqual(['Layer 1', 'A', 'B']);
  });

  it('renames undoably and rejects empty names', () => {
    const engine = createEngine();
    expect(engine.renameLayer(DEFAULT_LAYER_ID, '   ')).toBe(false);
    expect(engine.renameLayer(DEFAULT_LAYER_ID, 'Sketch')).toBe(true);
    expect(engine.getSnapshot().undoLabel).toBe('Rename layer');
    engine.undo();
    expect(engine.activeLayer.name).toBe('Layer 1');
  });

  it('merges a burst of opacity changes into one undo step', () => {
    const document = new DrawingDocument();
    const history = new CommandHistory(document);
    for (const [index, opacity] of [0.9, 0.7, 0.5].entries()) {
      history.execute(new EditLayerCommand(DEFAULT_LAYER_ID, { opacity }, index * 100));
    }
    history.execute(
      new EditLayerCommand(DEFAULT_LAYER_ID, { opacity: 0.2 }, 200 + LAYER_EDIT_MERGE_MS + 1),
    );
    expect(history.undoDepth).toBe(2);
    history.undo();
    expect(document.layers[0]!.opacity).toBe(0.5);
    history.undo();
    expect(document.layers[0]!.opacity).toBe(1);
    history.redo();
    expect(document.layers[0]!.opacity).toBe(0.5);
  });

  it('clamps opacity', () => {
    const engine = createEngine();
    engine.setLayerOpacity(DEFAULT_LAYER_ID, 3);
    expect(engine.activeLayer.opacity).toBe(1);
    engine.setLayerOpacity(DEFAULT_LAYER_ID, -1);
    expect(engine.activeLayer.opacity).toBe(0);
    expect(engine.setLayerOpacity(DEFAULT_LAYER_ID, Number.NaN)).toBe(false);
  });

  describe('locked and hidden layers', () => {
    it('blocks drawing on a locked or hidden active layer', () => {
      const engine = createEngine();
      engine.setLayerLocked(DEFAULT_LAYER_ID, true);
      expect(engine.drawBlock).toBe('locked');
      expect(drawAt(engine, 0)).toBeNull();
      expect(engine.isDrawing).toBe(false);

      engine.setLayerLocked(DEFAULT_LAYER_ID, false);
      engine.setLayerVisible(DEFAULT_LAYER_ID, false);
      expect(engine.drawBlock).toBe('hidden');
      expect(
        engine.beginShape(PEN_STYLE, { kind: 'line', start: point(0, 0), end: point(5, 5) }, 1000),
      ).toBe(false);
      expect(engine.document.strokeCount).toBe(0);
    });

    it('does not record visibility or locking in the undo history', () => {
      const engine = createEngine();
      engine.setLayerVisible(DEFAULT_LAYER_ID, false);
      engine.setLayerLocked(DEFAULT_LAYER_ID, true);
      expect(engine.getSnapshot().canUndo).toBe(false);
    });

    it('excludes strokes on hidden or locked layers from selection and erasing', () => {
      const engine = createEngine();
      const bottom = drawAt(engine, 0)!;
      const layer = engine.addLayer()!;
      const top = drawAt(engine, 0, 30)!;

      engine.selectAll();
      expect(engine.getSnapshot().selectionCount).toBe(2);

      engine.setLayerLocked(DEFAULT_LAYER_ID, true);
      expect([...engine.selection]).toEqual([top.id]);
      engine.setSelection([bottom.id, top.id]);
      expect([...engine.selection]).toEqual([top.id]);
      expect(engine.strokeAt(point(5, 0), 2)).toBeNull();

      engine.setLayerVisible(layer.id, false);
      expect(engine.selection.size).toBe(0);
      engine.beginStrokeErase();
      expect(engine.eraseStrokesNear([point(5, 0), point(5, 30)], 4)).toBe(0);
      engine.endStrokeErase();
      expect(engine.document.strokeCount).toBe(2);
    });

    it('clears only unlocked layers, and redo clears the same strokes', () => {
      const engine = createEngine();
      const kept = drawAt(engine, 0)!;
      engine.addLayer();
      drawAt(engine, 0, 30);
      engine.setLayerLocked(DEFAULT_LAYER_ID, true);

      expect(engine.clear()).toBe(true);
      expect(engine.document.strokes).toEqual([kept]);
      expect(engine.canClear()).toBe(false);
      expect(engine.clear()).toBe(false);

      engine.undo();
      engine.setLayerLocked(DEFAULT_LAYER_ID, false);
      engine.redo();
      expect(engine.document.strokes).toEqual([kept]);
    });

    it('commits the open stroke before its layer is locked', () => {
      const engine = createEngine();
      engine.beginStroke(PEN_STYLE, point(0, 0), 1000);
      engine.addPoint(point(10, 0, 16));
      engine.setLayerLocked(DEFAULT_LAYER_ID, true);
      expect(engine.isDrawing).toBe(false);
      expect(engine.document.strokeCount).toBe(1);
    });
  });

  describe('loading', () => {
    it('replaces the document, forgets history and activates the given layer', () => {
      const engine = createEngine();
      drawAt(engine, 0);
      const layers = [createLayer('a', 'A'), createLayer('b', 'B')];
      const stroke = { ...drawAt(createEngine(), 0)!, id: 'x', layerId: 'a' };
      engine.loadContents({ layers, strokes: [stroke] }, 'a');
      expect(engine.layers).toEqual(layers);
      expect(engine.document.strokes).toEqual([stroke]);
      expect(engine.activeLayerId).toBe('a');
      expect(engine.getSnapshot().canUndo).toBe(false);
    });

    it('falls back to the top layer for an unknown active layer', () => {
      const engine = createEngine();
      engine.loadContents({ layers: [createLayer('a', 'A'), createLayer('b', 'B')], strokes: [] });
      expect(engine.activeLayerId).toBe('b');
    });

    it('rejects strokes that refer to missing layers', () => {
      const engine = createEngine();
      const stroke = { ...drawAt(createEngine(), 0)!, layerId: 'nowhere' };
      expect(() => {
        engine.loadContents({ layers: [DEFAULT_LAYER], strokes: [stroke] });
      }).toThrow(/missing layer/);
    });

    it('resets to an empty single-layer document', () => {
      const engine = createEngine();
      engine.addLayer();
      drawAt(engine, 0);
      engine.resetDocument();
      expect(engine.layers).toEqual([DEFAULT_LAYER]);
      expect(engine.document.strokeCount).toBe(0);
      expect(engine.getSnapshot().canUndo).toBe(false);
    });
  });
});
