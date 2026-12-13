import { describe, expect, it } from 'vitest';
import { IDENTITY_SIMILARITY } from '../math/similarity';
import { recordedCalls } from '../test/canvasStub';
import { drawBackground, gridColorFor, highlighterBlendFor } from './background';

function context() {
  const canvas = document.createElement('canvas');
  return { canvas, context: canvas.getContext('2d')! };
}

const VIEWPORT = { width: 800, height: 600 };

describe('background', () => {
  it('chooses the highlighter blend from background luminance', () => {
    expect(highlighterBlendFor({ color: '#16171b', grid: 'dots' })).toBe('screen');
    expect(highlighterBlendFor({ color: '#f7f7f4', grid: 'dots' })).toBe('multiply');
    expect(highlighterBlendFor({ color: null, grid: 'dots' })).toBe('multiply');
  });

  it('uses a light grid on dark backgrounds and a dark grid on light ones', () => {
    expect(gridColorFor({ color: '#000000', grid: 'dots' })).toContain('255 255 255');
    expect(gridColorFor({ color: '#ffffff', grid: 'dots' })).toContain('0 0 0');
  });

  it('draws one dot per visible grid point in a single fill', () => {
    const { canvas, context: ctx } = context();
    const count = drawBackground(
      ctx,
      { color: '#16171b', grid: 'dots' },
      IDENTITY_SIMILARITY,
      VIEWPORT,
      2,
      2,
    );
    // Spacing 24 at 100 %: x = 0…792 (34 columns), y = 0…600 (26 rows).
    expect(count).toBe(34 * 26);
    const methods = recordedCalls(canvas).map((call) => call.method);
    expect(methods.filter((method) => method === 'fill')).toHaveLength(1);
    expect(methods[0]).toBe('setTransform');
    expect(recordedCalls(canvas)[0]?.args).toEqual([2, 0, 0, 2, 0, 0]);
  });

  it('draws grid lines, or nothing for "none"', () => {
    const { context: ctx } = context();
    expect(
      drawBackground(ctx, { color: null, grid: 'lines' }, IDENTITY_SIMILARITY, VIEWPORT, 1, 1),
    ).toBe(35 + 26);
    expect(
      drawBackground(ctx, { color: null, grid: 'none' }, IDENTITY_SIMILARITY, VIEWPORT, 1, 1),
    ).toBe(0);
  });

  it('keeps the dot count bounded at every zoom and rotation', () => {
    const { context: ctx } = context();
    for (const scale of [0.1, 0.37, 1, 4.2, 20]) {
      for (const rotation of [0, 0.4, Math.PI / 4]) {
        const count = drawBackground(
          ctx,
          { color: null, grid: 'dots' },
          { scale, rotation, tx: 123, ty: -45 },
          VIEWPORT,
          1,
          1,
        );
        // Screen spacing ≥ 16 px bounds the dots to roughly (800/16 + 1) × (600/16 + 1).
        expect(count).toBeGreaterThan(0);
        expect(count).toBeLessThanOrEqual(51 * 39 * 2);
      }
    }
  });
});
