import { describe, expect, it } from 'vitest';
import { DrawingEngine } from '../engine/drawingEngine';
import { DEFAULT_LAYER_ID, createLayer } from '../engine/types';
import { IDENTITY_SIMILARITY } from '../math/similarity';
import { recordedCalls } from '../test/canvasStub';
import { makeStroke, PEN_STYLE, point, sequentialIds } from '../test/fixtures';
import { CanvasRenderer, type ViewSource } from './canvasRenderer';
import { compositeLayers, createSurface, strokesByLayer } from './layerCompositing';

const staticView: ViewSource = { getView: () => IDENTITY_SIMILARITY, subscribe: () => () => {} };

function setup() {
  const engine = new DrawingEngine({ createId: sequentialIds() });
  const canvas = document.createElement('canvas');
  const renderer = new CanvasRenderer(canvas, engine, staticView);
  renderer.resize({ cssWidth: 400, cssHeight: 300, devicePixelRatio: 1 });
  return { engine, canvas, renderer };
}

function draw(engine: DrawingEngine, brush = PEN_STYLE.brush, offset = 0): void {
  engine.beginStroke({ ...PEN_STYLE, brush }, point(offset, offset), 0);
  engine.addPoint(point(offset + 20, offset + 20));
  engine.endStroke();
}

function frame(canvas: HTMLCanvasElement, renderer: CanvasRenderer) {
  const before = recordedCalls(canvas).length;
  renderer.renderNow();
  return recordedCalls(canvas).slice(before);
}

const images = (calls: ReturnType<typeof frame>) =>
  calls.filter((call) => call.method === 'drawImage');

describe('CanvasRenderer layers', () => {
  it('keeps drawing incremental on the active layer above other layers', () => {
    const { engine, renderer } = setup();
    draw(engine);
    engine.addLayer();
    renderer.renderNow();
    const { fullRebakes } = renderer.renderStats;
    for (let index = 0; index < 5; index += 1) {
      draw(engine, 'pen', index * 10);
    }
    renderer.renderNow();
    expect(renderer.renderStats.fullRebakes).toBe(fullRebakes);
    expect(renderer.renderStats.incrementalBakes).toBe(6);
  });

  it('composites below, active and above caches in stacking order', () => {
    const { engine, canvas, renderer } = setup();
    draw(engine);
    const middle = engine.addLayer()!;
    draw(engine);
    engine.addLayer();
    draw(engine);
    engine.setActiveLayer(middle.id);
    engine.setLayerOpacity(middle.id, 0.4);
    expect(images(frame(canvas, renderer)).map((call) => call.alpha)).toEqual([1, 0.4, 1]);
  });

  it('applies the active layer opacity without rebuilding any cache', () => {
    const { engine, renderer } = setup();
    draw(engine);
    renderer.renderNow();
    const { groupRebakes } = renderer.renderStats;
    engine.setLayerOpacity(DEFAULT_LAYER_ID, 0.5);
    renderer.renderNow();
    expect(renderer.renderStats.groupRebakes).toBe(groupRebakes);
  });

  it('rebuilds only the cache that holds a changed layer', () => {
    const { engine, renderer } = setup();
    draw(engine);
    engine.addLayer();
    draw(engine);
    renderer.renderNow();
    const { groupRebakes } = renderer.renderStats;
    engine.setLayerOpacity(DEFAULT_LAYER_ID, 0.5); // the layer below the active one
    renderer.renderNow();
    expect(renderer.renderStats.groupRebakes).toBe(groupRebakes + 1);

    engine.undo(); // the opacity change
    engine.undo(); // the stroke on the active layer
    renderer.renderNow();
    expect(renderer.renderStats.groupRebakes).toBe(groupRebakes + 3);
  });

  it('does not draw hidden layers', () => {
    const { engine, canvas, renderer } = setup();
    draw(engine);
    const top = engine.addLayer()!;
    draw(engine);
    expect(images(frame(canvas, renderer))).toHaveLength(2);
    engine.setLayerVisible(top.id, false);
    expect(images(frame(canvas, renderer))).toHaveLength(1);
  });

  it('previews a stroke on a translucent layer through a scratch copy of the layer', () => {
    const { engine, canvas, renderer } = setup();
    engine.setLayerOpacity(DEFAULT_LAYER_ID, 0.5);
    engine.beginStroke(PEN_STYLE, point(0, 0), 0);
    engine.addPoint(point(10, 10));
    const calls = frame(canvas, renderer);
    expect(calls.map((call) => call.method)).not.toContain('stroke');
    expect(images(calls).map((call) => call.alpha)).toEqual([0.5]);
  });

  it('resizes every allocated layer cache with the canvas', () => {
    const { engine, renderer } = setup();
    draw(engine);
    engine.addLayer();
    renderer.renderNow();
    renderer.resize({ cssWidth: 200, cssHeight: 100, devicePixelRatio: 2 });
    const before = renderer.renderStats.fullRebakes;
    renderer.renderNow();
    // The resize already rebuilt every cache for the new backing-store size.
    expect(renderer.renderStats.fullRebakes).toBe(before);
  });
});

describe('compositeLayers', () => {
  it('renders each visible layer in isolation and draws it with its opacity', () => {
    const target = createSurface();
    const scratch = createSurface();
    const layers = [
      { ...createLayer('a', 'A'), opacity: 0.25 },
      { ...createLayer('b', 'B'), visible: false },
      createLayer('c', 'C'),
      createLayer('empty', 'Empty'),
    ];
    const strokes = strokesByLayer([
      makeStroke({ layerId: 'a' }),
      makeStroke({ layerId: 'b' }),
      makeStroke({ layerId: 'c', brush: 'eraser' }),
    ]);
    const painted = compositeLayers(target, scratch, layers, strokes, [1, 0, 0, 1, 0, 0], {
      highlighterBlend: 'multiply',
    });
    expect(painted).toBe(2);
    const scratchCalls = recordedCalls(scratch.canvas).map((call) => call.method);
    // The scratch is cleared before each layer, so an eraser never reaches another layer's ink.
    expect(scratchCalls.filter((method) => method === 'clearRect')).toHaveLength(2);
    expect(
      recordedCalls(target.canvas)
        .filter((call) => call.method === 'drawImage')
        .map((call) => call.alpha),
    ).toEqual([0.25, 1]);
  });
});
