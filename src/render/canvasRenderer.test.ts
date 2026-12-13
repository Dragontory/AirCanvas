import { afterEach, describe, expect, it, vi } from 'vitest';
import { DrawingEngine } from '../engine/drawingEngine';
import { IDENTITY_SIMILARITY, type Similarity } from '../math/similarity';
import { recordedCalls } from '../test/canvasStub';
import { PEN_STYLE, point, sequentialIds } from '../test/fixtures';
import { CanvasRenderer, type CanvasRendererOptions, type ViewSource } from './canvasRenderer';

function createViewSource(initial: Similarity = IDENTITY_SIMILARITY) {
  let current = initial;
  const listeners = new Set<() => void>();
  const source: ViewSource & { set(view: Similarity): void; listenerCount(): number } = {
    getView: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set: (view) => {
      current = view;
      for (const listener of listeners) {
        listener();
      }
    },
    listenerCount: () => listeners.size,
  };
  return source;
}

function setup(options: CanvasRendererOptions = {}) {
  const engine = new DrawingEngine({ createId: sequentialIds() });
  const canvas = document.createElement('canvas');
  const view = createViewSource();
  const renderer = new CanvasRenderer(canvas, engine, view, options);
  renderer.resize({ cssWidth: 400, cssHeight: 300, devicePixelRatio: 2 });
  return { engine, canvas, view, renderer };
}

function draw(engine: DrawingEngine, style = PEN_STYLE, offset = 0): void {
  engine.beginStroke(style, point(offset, offset), 0);
  engine.addPoint(point(offset + 20, offset + 20));
  engine.endStroke();
}

/** Methods called on the visible canvas during one synchronous frame. */
function frameCalls(canvas: HTMLCanvasElement, renderer: CanvasRenderer) {
  const before = recordedCalls(canvas).length;
  renderer.renderNow();
  return recordedCalls(canvas).slice(before);
}

describe('CanvasRenderer', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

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
    const methods = frameCalls(canvas, renderer).map((call) => call.method);
    expect(methods).toContain('drawImage');
    expect(methods).toContain('stroke');
  });

  it('previews a live eraser on a scratch copy, not on top of the visible canvas', () => {
    const { engine, canvas, renderer } = setup();
    draw(engine);
    engine.beginStroke({ ...PEN_STYLE, brush: 'eraser' }, point(0, 0), 0);
    engine.addPoint(point(10, 10));
    const methods = frameCalls(canvas, renderer).map((call) => call.method);
    expect(methods.filter((method) => method === 'drawImage')).toHaveLength(1);
    expect(methods).not.toContain('stroke');
  });

  describe('view changes', () => {
    it('re-rasterises immediately when rebuilding the cache is cheap', () => {
      const { engine, view, renderer } = setup({ rebakeBudgetMs: Infinity });
      draw(engine);
      renderer.renderNow();
      const before = renderer.renderStats;
      view.set({ scale: 2, rotation: 0.3, tx: 10, ty: 5 });
      renderer.renderNow();
      expect(renderer.renderStats.fullRebakes).toBe(before.fullRebakes + 1);
      expect(renderer.renderStats.transformedFrames).toBe(before.transformedFrames);
    });

    it('reuses the transformed cache while the view moves, then re-rasterises on settle', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { engine, canvas, view, renderer } = setup({ rebakeBudgetMs: -1, settleDelayMs: 100 });
      draw(engine);
      renderer.renderNow();
      const rebakes = renderer.renderStats.fullRebakes;

      view.set({ scale: 1, rotation: 0, tx: 10, ty: 0 });
      const calls = frameCalls(canvas, renderer);
      // Bake → display transform is D·V_now·(D·V_bake)⁻¹: a 10 CSS px pan at DPR 2 is 20 px.
      const imageIndex = calls.findIndex((call) => call.method === 'drawImage');
      const transform = calls
        .slice(0, imageIndex)
        .findLast((call) => call.method === 'setTransform');
      expect(transform?.args).toEqual([1, 0, 0, 1, 20, 0]);
      expect(renderer.renderStats.fullRebakes).toBe(rebakes);
      expect(renderer.renderStats.transformedFrames).toBe(1);

      view.set({ scale: 1, rotation: 0, tx: 20, ty: 0 });
      renderer.renderNow();
      vi.advanceTimersByTime(99);
      expect(renderer.renderStats.fullRebakes).toBe(rebakes);
      vi.advanceTimersByTime(1);
      expect(renderer.renderStats.fullRebakes).toBe(rebakes + 1);

      const transformed = renderer.renderStats.transformedFrames;
      renderer.renderNow();
      expect(renderer.renderStats.transformedFrames).toBe(transformed);
    });
  });

  describe('transient edits', () => {
    it('excludes moving strokes from the cache and redraws only them while dragging', () => {
      const { engine, canvas, renderer } = setup();
      draw(engine);
      draw(engine, PEN_STYLE, 50);
      const [first] = engine.document.strokes;
      engine.setSelection([first!.id]);
      engine.beginMove();
      renderer.renderNow();
      const rebakes = renderer.renderStats.fullRebakes;

      engine.updateMove(5, 5);
      const calls = frameCalls(canvas, renderer);
      expect(renderer.renderStats.fullRebakes).toBe(rebakes);
      // At DPR 2, world offset (5, 5) becomes a 10 px device translation for the moved stroke.
      expect(calls).toContainEqual({ method: 'setTransform', args: [2, 0, 0, 2, 10, 10] });

      engine.endMove();
      renderer.renderNow();
      expect(renderer.renderStats.fullRebakes).toBe(rebakes + 1);
    });
  });

  describe('background', () => {
    it('rebuilds the cache only when the highlighter blend mode changes', () => {
      const { engine, renderer } = setup();
      draw(engine);
      renderer.setBackground({ color: '#16171b', grid: 'dots' });
      renderer.renderNow();
      const rebakes = renderer.renderStats.fullRebakes;

      renderer.setBackground({ color: '#101010', grid: 'lines' }); // still dark: screen
      renderer.renderNow();
      expect(renderer.renderStats.fullRebakes).toBe(rebakes);

      renderer.setBackground({ color: '#ffffff', grid: 'lines' }); // light: multiply
      renderer.renderNow();
      expect(renderer.renderStats.fullRebakes).toBe(rebakes + 1);
    });

    it('paints the background colour beneath the strokes', () => {
      const { canvas, renderer } = setup();
      renderer.setBackground({ color: '#ffffff', grid: 'none' });
      const methods = frameCalls(canvas, renderer).map((call) => call.method);
      expect(methods.indexOf('fillRect')).toBeGreaterThan(-1);
      expect(methods.indexOf('fillRect')).toBeLessThan(methods.indexOf('drawImage'));
    });
  });

  describe('overlays', () => {
    it('outlines the selection with a dashed bounding box', () => {
      const { engine, canvas, renderer } = setup();
      draw(engine);
      engine.selectAll();
      const methods = frameCalls(canvas, renderer).map((call) => call.method);
      expect(methods).toContain('setLineDash');
    });

    it('draws the marquee rectangle in screen space', () => {
      const { canvas, renderer } = setup();
      renderer.setMarquee({ x: 10, y: 20, width: 30, height: 40 });
      const calls = frameCalls(canvas, renderer);
      expect(calls).toContainEqual({ method: 'strokeRect', args: [10, 20, 30, 40] });
    });
  });

  it('stops listening to the engine and the view after dispose', () => {
    const { engine, view, renderer } = setup();
    renderer.dispose();
    const frames = renderer.renderStats.framesRendered;
    draw(engine);
    renderer.renderNow();
    expect(renderer.renderStats.framesRendered).toBe(frames);
    expect(renderer.renderStats.incrementalBakes).toBe(0);
    expect(view.listenerCount()).toBe(0);
  });
});
