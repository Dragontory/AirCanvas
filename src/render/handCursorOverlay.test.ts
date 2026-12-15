import { describe, expect, it } from 'vitest';
import type { HandCanvasCursor } from '../input/handInput';
import { recordedCalls, type RecordedCall } from '../test/canvasStub';
import { cursorHint, drawHandCursor, type HandCursorStyle } from './handCursorOverlay';

const STYLE: HandCursorStyle = {
  width: 800,
  height: 600,
  pixelRatio: 2,
  diameter: 24,
  color: '#ff0000',
  opacity: 0.8,
};

const HOVER: HandCanvasCursor = {
  local: { x: 400, y: 300 },
  state: 'hovering',
  gesture: 'point',
  action: null,
  hold: null,
  blocked: null,
  tool: 'pen',
  tail: [],
  busy: false,
  mode: 'normal',
  secondary: null,
  size: null,
  adjustHint: null,
};

function draw(cursor: HandCanvasCursor | null, style: Partial<HandCursorStyle> = {}) {
  const canvas = document.createElement('canvas');
  drawHandCursor(canvas.getContext('2d')!, cursor, { ...STYLE, ...style });
  return recordedCalls(canvas);
}

const arcs = (calls: readonly RecordedCall[]) =>
  calls.filter((call) => call.method === 'arc').map((call) => call.args.map(Number));

describe('drawHandCursor', () => {
  it('clears and draws nothing without a cursor', () => {
    expect(draw(null).map((call) => call.method)).toEqual(['setTransform', 'clearRect']);
  });

  it('draws a ring the size of the brush on screen', () => {
    const rings = arcs(draw(HOVER));
    expect(rings).toHaveLength(2); // halo and ring
    expect(rings[0]!.slice(0, 3)).toEqual([400, 300, 12]);
    // Tiny brushes still get a visible ring.
    expect(arcs(draw(HOVER, { diameter: 2 }))[0]![2]).toBe(5);
  });

  it('shows hold progress as an arc around the ring', () => {
    const calls = draw({ ...HOVER, hold: { kind: 'erase', progress: 0.25 } });
    const arc = arcs(calls).at(-1)!;
    expect(arc[2]).toBe(18);
    expect(arc[4]! - arc[3]!).toBeCloseTo(Math.PI / 2, 9);
    expect(
      calls.some((call) => call.method === 'fillText' && call.args[0] === 'Hold to erase'),
    ).toBe(true);
  });

  it('draws the provisional tail in the ink colour and brush width', () => {
    const calls = draw({
      ...HOVER,
      state: 'drawing',
      tail: [
        { x: 380, y: 300 },
        { x: 390, y: 300 },
        { x: 400, y: 300 },
      ],
    });
    expect(calls.filter((call) => call.method === 'lineTo')).toHaveLength(2);
    expect(calls.find((call) => call.method === 'moveTo')!.args).toEqual([380, 300]);
  });

  it('pins an out-of-region cursor to the edge, dashed', () => {
    const calls = draw({ ...HOVER, local: { x: -50, y: 900 } });
    expect(arcs(calls)[0]!.slice(0, 2)).toEqual([12, 588]);
    expect(calls.find((call) => call.method === 'setLineDash')!.args[0]).toEqual([4, 4]);
  });
});

describe('cursorHint', () => {
  it('explains blocked and lost states', () => {
    expect(cursorHint(HOVER)).toBeNull();
    expect(cursorHint({ ...HOVER, blocked: 'rearm' })).toMatch(/Open the pinch/);
    expect(cursorHint({ ...HOVER, state: 'tracking-lost' })).toBe('Tracking lost');
    expect(cursorHint({ ...HOVER, busy: true })).toBe('Mouse in use');
    expect(cursorHint({ ...HOVER, hold: { kind: 'pan', progress: 0.5 } })).toBe('Hold to pan');
  });
});
