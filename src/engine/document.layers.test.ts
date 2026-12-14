import { describe, expect, it, vi } from 'vitest';
import { makeStroke } from '../test/fixtures';
import { DrawingDocument, type DocumentChange } from './document';
import { createLayer, DEFAULT_LAYER, DEFAULT_LAYER_ID } from './types';

describe('DrawingDocument layers', () => {
  it('starts with the default layer', () => {
    expect(new DrawingDocument().layers).toEqual([DEFAULT_LAYER]);
  });

  it('inserts, moves and updates layers, reporting each change', () => {
    const document = new DrawingDocument();
    const changes: DocumentChange['kind'][] = [];
    document.subscribe((change) => changes.push(change.kind));
    document.insertLayer(createLayer('a', 'A'));
    document.insertLayer(createLayer('b', 'B'), 0);
    expect(document.layers.map((layer) => layer.id)).toEqual(['b', DEFAULT_LAYER_ID, 'a']);
    document.moveLayer('b', 2);
    expect(document.layers.map((layer) => layer.id)).toEqual([DEFAULT_LAYER_ID, 'a', 'b']);
    document.updateLayer({ ...createLayer('a', 'Renamed'), opacity: 0.3 });
    expect(document.getLayer('a')).toMatchObject({ name: 'Renamed', opacity: 0.3 });
    expect(changes).toEqual(['layers', 'layers', 'layers', 'layers']);
  });

  it('refuses strokes on missing layers', () => {
    const document = new DrawingDocument();
    expect(() => {
      document.insertStroke(makeStroke({ layerId: 'nowhere' }));
    }).toThrow(/missing layer/);
  });

  it('removes only empty layers and never the last one', () => {
    const document = new DrawingDocument();
    expect(() => document.removeLayer(DEFAULT_LAYER_ID)).toThrow(/last layer/);
    document.insertLayer(createLayer('a', 'A'));
    document.insertStroke(makeStroke({ layerId: 'a' }));
    expect(() => document.removeLayer('a')).toThrow(/still has strokes/);
    document.removeStrokes(document.strokesInLayer('a').map((stroke) => stroke.id));
    expect(document.removeLayer('a')).toEqual({ layer: createLayer('a', 'A'), index: 1 });
  });

  it('replaces layers and strokes together, validating references', () => {
    const document = new DrawingDocument();
    const listener = vi.fn();
    document.subscribe(listener);
    const layers = [createLayer('x', 'X')];
    const stroke = makeStroke({ layerId: 'x' });
    document.replaceContents({ layers, strokes: [stroke] });
    expect(document.layers).toEqual(layers);
    expect(document.strokes).toEqual([stroke]);
    expect(document.pointCount).toBe(stroke.points.length);
    expect(listener).toHaveBeenCalledTimes(1);

    expect(() => {
      document.replaceContents({ layers: [], strokes: [] });
    }).toThrow(/at least one layer/);
    expect(() => {
      document.replaceContents({ layers: [...layers, ...layers], strokes: [] });
    }).toThrow(/Duplicate layer/);
    expect(() => {
      document.replaceContents({ layers, strokes: [makeStroke({ layerId: 'gone' })] });
    }).toThrow(/missing layer/);
    expect(document.strokes).toEqual([stroke]); // failed replacements change nothing
  });
});
