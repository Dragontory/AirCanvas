import { describe, expect, it } from 'vitest';
import { recordedCalls } from '../test/canvasStub';
import { PEN_STYLE, linePoints, point } from '../test/fixtures';
import { drawStroke } from './drawStroke';

function contextFor() {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d')!;
  return { canvas, context };
}

describe('drawStroke', () => {
  it('strokes a multi-point path with the brush style', () => {
    const { canvas, context } = contextFor();
    drawStroke(context, { ...PEN_STYLE, width: 6, opacity: 0.5 }, linePoints(5));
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
    drawStroke(context, PEN_STYLE, [point(5, 5)]);
    const methods = recordedCalls(canvas).map((call) => call.method);
    expect(methods).toContain('arc');
    expect(methods).toContain('fill');
  });

  it('paints a square dot for flat-capped brushes', () => {
    const { canvas, context } = contextFor();
    drawStroke(context, { ...PEN_STYLE, brush: 'highlighter', width: 10 }, [point(5, 5)]);
    expect(recordedCalls(canvas).find((call) => call.method === 'rect')?.args).toEqual([
      0, 0, 10, 10,
    ]);
  });

  it('uses destination-out compositing for the eraser', () => {
    const { context } = contextFor();
    let compositeDuringStroke: unknown;
    const recordingContext = new Proxy(context, {
      get(target, property) {
        if (property === 'stroke') {
          return () => {
            compositeDuringStroke = target.globalCompositeOperation;
          };
        }
        return Reflect.get(target, property) as unknown;
      },
    });
    drawStroke(recordingContext, { ...PEN_STYLE, brush: 'eraser' }, linePoints(3));
    expect(compositeDuringStroke).toBe('destination-out');
  });

  it('does nothing for an empty stroke', () => {
    const { canvas, context } = contextFor();
    drawStroke(context, PEN_STYLE, []);
    expect(recordedCalls(canvas)).toEqual([]);
  });
});
