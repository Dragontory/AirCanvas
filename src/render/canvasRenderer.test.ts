import { describe, expect, it } from 'vitest';
import { DrawingEngine } from '../engine/drawingEngine';
import { recordedCalls } from '../test/canvasStub';
import { PEN_STYLE, point, sequentialIds } from '../test/fixtures';
import { CanvasRenderer } from './canvasRenderer';

function setup() {
  const engine = new DrawingEngine({ createId: sequentialIds() });
  const canvas = document.createElement('canvas');
  const renderer = new CanvasRenderer(canvas, engine);
  renderer.resize({ cssWidth: 400, cssHeight: 300, devicePixelRatio: 2 });
  return { engine, canvas, renderer };
}

function draw(engine: DrawingEngine, style = PEN_STYLE): void {
  engine.beginStroke(style, point(0, 0), 0);
  engine.addPoint(point(20, 20));
  engine.endStroke();
}

describe('CanvasRenderer', () => {
  it('sizes the backing store for the device pixel ratio', () => {
    const { canvas } = setup();
    expect([canvas.width, canvas.height]).toEqual([800, 600]);
  });

  it('bakes committed strokes incrementally instead of re-rendering the document', () => {
    const { engine, renderer } = setup();
    const rebakesAfterResize = renderer.renderStats.fullRebakes;
    for (let index = 0; index < 25; index += 1) {
      draw(engine);
    }
    renderer.renderNow();
    expect(renderer.renderStats.incrementalBakes).toBe(25);
    expect(renderer.renderStats.fullRebakes).toBe(rebakesAfterResize);
  });

  it('rebuilds the cache once after structural edits such as undo', () => {
    const { engine, renderer } = setup();
    draw(engine);
    draw(engine);
    const before = renderer.renderStats.fullRebakes;
    engine.undo();
    engine.undo();
    renderer.renderNow();
    expect(renderer.renderStats.fullRebakes).toBe(before + 1);
  });

  it('previews the live stroke on the visible canvas', () => {
    const { engine, canvas, renderer } = setup();
    engine.beginStroke(PEN_STYLE, point(0, 0), 0);
    engine.addPoint(point(10, 10));
    const callsBefore = recordedCalls(canvas).length;
    renderer.renderNow();
    const frameCalls = recordedCalls(canvas)
      .slice(callsBefore)
      .map((call) => call.method);
    expect(frameCalls).toContain('drawImage');
    expect(frameCalls).toContain('stroke');
  });

  it('previews a live eraser on a scratch copy, not on top of the visible canvas', () => {
    const { engine, canvas, renderer } = setup();
    draw(engine);
    engine.beginStroke({ ...PEN_STYLE, brush: 'eraser' }, point(0, 0), 0);
    engine.addPoint(point(10, 10));
    const callsBefore = recordedCalls(canvas).length;
    renderer.renderNow();
    const frameCalls = recordedCalls(canvas)
      .slice(callsBefore)
      .map((call) => call.method);
    expect(frameCalls).toEqual(['setTransform', 'clearRect', 'drawImage']);
  });

  it('stops listening to the engine after dispose', () => {
    const { engine, renderer } = setup();
    renderer.dispose();
    const frames = renderer.renderStats.framesRendered;
    draw(engine);
    renderer.renderNow();
    expect(renderer.renderStats.framesRendered).toBe(frames);
    expect(renderer.renderStats.incrementalBakes).toBe(0);
  });
});
