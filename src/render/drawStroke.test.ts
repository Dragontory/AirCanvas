import { describe, expect, it } from 'vitest';
import type { StrokePoint, StrokeStyle } from '../engine/types';
import { recordedCalls } from '../test/canvasStub';
import { PEN_STYLE, linePoints, point } from '../test/fixtures';
import { drawStroke, type RenderableStroke } from './drawStroke';

function contextFor() {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d')!;
  return { canvas, context };
}

function stroke(style: StrokeStyle, points: readonly StrokePoint[]): RenderableStroke {
  return { ...style, points };
}

/** Wraps a context to capture its state at the moment `stroke()` is called. */
function captureAtStroke(context: CanvasRenderingContext2D) {
  const captured: { composite?: unknown; lineJoin?: unknown; strokeStyle?: unknown } = {};
  const proxy = new Proxy(context, {
    get(target, property) {
      if (property === 'stroke') {
        return () => {
          captured.composite = target.globalCompositeOperation;
          captured.lineJoin = target.lineJoin;
          captured.strokeStyle = target.strokeStyle;
        };
      }
      return Reflect.get(target, property) as unknown;
    },
  });
  return { proxy, captured };
}

describe('drawStroke', () => {
  it('strokes a multi-point path with the brush style', () => {
    const { canvas, context } = contextFor();
    drawStroke(context, stroke({ ...PEN_STYLE, width: 6, opacity: 0.5 }, linePoints(5)));
    const methods = recordedCalls(canvas).map((call) => call.method);
    expect(methods).toEqual([
      'save',
      'beginPath',
      'moveTo',
      'quadraticCurveTo',
      'quadraticCurveTo',
      'quadraticCurveTo',
      'lineTo',
      'stroke',
      'restore',
    ]);
  });

  it('paints a round dot for a single-sample pen stroke', () => {
    const { canvas, context } = contextFor();
    drawStroke(context, stroke(PEN_STYLE, [point(5, 5)]));
    const methods = recordedCalls(canvas).map((call) => call.method);
    expect(methods).toContain('arc');
    expect(methods).toContain('fill');
  });

  it('paints a square dot for flat-capped brushes', () => {
    const { canvas, context } = contextFor();
    drawStroke(context, stroke({ ...PEN_STYLE, brush: 'highlighter', width: 10 }, [point(5, 5)]));
    expect(recordedCalls(canvas).find((call) => call.method === 'rect')?.args).toEqual([
      0, 0, 10, 10,
    ]);
  });

  it('uses destination-out compositing for the eraser', () => {
    const { context } = contextFor();
    const { proxy, captured } = captureAtStroke(context);
    drawStroke(proxy, stroke({ ...PEN_STYLE, brush: 'eraser' }, linePoints(3)));
    expect(captured.composite).toBe('destination-out');
  });

  it('blends the highlighter with the mode chosen for the background', () => {
    const { context } = contextFor();
    const { proxy, captured } = captureAtStroke(context);
    const highlighter = stroke({ ...PEN_STYLE, brush: 'highlighter' }, linePoints(3));
    drawStroke(proxy, highlighter, { highlighterBlend: 'screen' });
    expect(captured.composite).toBe('screen');
    drawStroke(proxy, highlighter, { highlighterBlend: 'multiply' });
    expect(captured.composite).toBe('multiply');
  });

  it('falls back to a flat colour for the pencil when patterns are unavailable', () => {
    // The jsdom canvas stub cannot create patterns, which exercises the fallback path.
    const { context } = contextFor();
    const { proxy, captured } = captureAtStroke(context);
    drawStroke(proxy, stroke({ ...PEN_STYLE, brush: 'pencil', color: '#336699' }, linePoints(3)));
    expect(captured.strokeStyle).toBe('#336699');
  });

  it('renders ellipses as true arcs, not through the sampled outline', () => {
    const { canvas, context } = contextFor();
    drawStroke(context, {
      ...PEN_STYLE,
      points: linePoints(64),
      shape: {
        kind: 'ellipse',
        center: { x: 0, y: 0 },
        halfWidth: 20,
        halfHeight: 10,
        rotation: 0,
      },
    });
    const methods = recordedCalls(canvas).map((call) => call.method);
    expect(methods).toContain('ellipse');
    expect(methods).not.toContain('quadraticCurveTo');
  });

  it('closes rectangles with mitred corners', () => {
    const { canvas, context } = contextFor();
    const { proxy, captured } = captureAtStroke(context);
    drawStroke(proxy, {
      ...PEN_STYLE,
      points: [],
      shape: {
        kind: 'rectangle',
        center: { x: 0, y: 0 },
        halfWidth: 20,
        halfHeight: 10,
        rotation: 0,
      },
    });
    expect(captured.lineJoin).toBe('miter');
    const methods = recordedCalls(canvas).map((call) => call.method);
    expect(methods.filter((method) => method === 'lineTo')).toHaveLength(3);
    expect(methods).toContain('closePath');
  });

  it('does nothing for an empty stroke', () => {
    const { canvas, context } = contextFor();
    drawStroke(context, stroke(PEN_STYLE, []));
    expect(recordedCalls(canvas)).toEqual([]);
  });
});
