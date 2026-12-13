import { describe, expect, it } from 'vitest';
import type { Vec2 } from '../math/vec2';
import { traceSmoothPath, type PathSink } from './strokePath';

type Segment =
  | { type: 'M' | 'L'; x: number; y: number }
  | { type: 'Q'; cx: number; cy: number; x: number; y: number };

function trace(points: Vec2[]): Segment[] {
  const segments: Segment[] = [];
  const sink: PathSink = {
    moveTo: (x, y) => segments.push({ type: 'M', x, y }),
    lineTo: (x, y) => segments.push({ type: 'L', x, y }),
    quadraticCurveTo: (cx, cy, x, y) => segments.push({ type: 'Q', cx, cy, x, y }),
  };
  traceSmoothPath(sink, points);
  return segments;
}

describe('traceSmoothPath', () => {
  it('emits nothing for an empty stroke', () => {
    expect(trace([])).toEqual([]);
  });

  it('emits a zero-length segment for a single sample', () => {
    expect(trace([{ x: 3, y: 4 }])).toEqual([
      { type: 'M', x: 3, y: 4 },
      { type: 'L', x: 3, y: 4 },
    ]);
  });

  it('draws a straight segment between two samples', () => {
    expect(
      trace([
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ]),
    ).toEqual([
      { type: 'M', x: 0, y: 0 },
      { type: 'L', x: 10, y: 0 },
    ]);
  });

  it('uses interior samples as control points and midpoints as joins', () => {
    const segments = trace([
      { x: 0, y: 0 },
      { x: 10, y: 10 },
      { x: 20, y: 0 },
      { x: 30, y: 10 },
    ]);
    expect(segments).toEqual([
      { type: 'M', x: 0, y: 0 },
      { type: 'Q', cx: 10, cy: 10, x: 15, y: 5 },
      { type: 'Q', cx: 20, cy: 0, x: 25, y: 5 },
      { type: 'L', x: 30, y: 10 },
    ]);
  });

  it('starts at the first sample and ends at the last', () => {
    const points = Array.from({ length: 12 }, (_, index) => ({
      x: index * 7,
      y: Math.sin(index) * 20,
    }));
    const segments = trace(points);
    expect(segments[0]).toEqual({ type: 'M', ...points[0] });
    expect(segments.at(-1)).toEqual({ type: 'L', ...points.at(-1) });
  });

  it('is tangent-continuous (C¹) at every join', () => {
    // At each join J between consecutive quadratics, the incoming control point C₁, J and the
    // outgoing control point C₂ must be collinear with J exactly halfway: J = (C₁ + C₂) / 2.
    const points = Array.from({ length: 20 }, (_, index) => ({
      x: index * 5 + Math.cos(index * 1.3) * 4,
      y: Math.sin(index * 0.9) * 30,
    }));
    const quads = trace(points).filter(
      (segment): segment is Extract<Segment, { type: 'Q' }> => segment.type === 'Q',
    );
    for (let index = 0; index < quads.length - 1; index += 1) {
      const incoming = quads[index]!;
      const outgoing = quads[index + 1]!;
      expect(incoming.x).toBeCloseTo((incoming.cx + outgoing.cx) / 2, 10);
      expect(incoming.y).toBeCloseTo((incoming.cy + outgoing.cy) / 2, 10);
    }
  });
});
