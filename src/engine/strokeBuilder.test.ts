import { describe, expect, it } from 'vitest';
import { PEN_STYLE, point } from '../test/fixtures';
import { StrokeBuilder } from './strokeBuilder';

describe('StrokeBuilder', () => {
  it('stores the first sample unconditionally', () => {
    const builder = new StrokeBuilder(PEN_STYLE, 1000, 2);
    expect(builder.add(point(10, 10))).toBe(true);
    expect(builder.points).toHaveLength(1);
  });

  it('decimates samples closer than the minimum distance', () => {
    const builder = new StrokeBuilder(PEN_STYLE, 1000, 2);
    builder.add(point(0, 0));
    expect(builder.add(point(1, 0))).toBe(false);
    expect(builder.add(point(1.5, 1))).toBe(false);
    expect(builder.add(point(2, 0))).toBe(true);
    expect(builder.points.map((sample) => sample.x)).toEqual([0, 2]);
  });

  it('measures spacing from the last stored sample, not the last input', () => {
    // Many tiny steps must still produce samples once they add up to the minimum distance.
    const builder = new StrokeBuilder(PEN_STYLE, 1000, 2);
    for (let x = 0; x <= 10; x += 0.5) {
      builder.add(point(x, 0));
    }
    expect(builder.points.map((sample) => sample.x)).toEqual([0, 2, 4, 6, 8, 10]);
  });

  it('keeps the final input sample so the stroke ends where the pointer lifted', () => {
    const builder = new StrokeBuilder(PEN_STYLE, 1000, 2);
    builder.add(point(0, 0));
    builder.add(point(5, 0));
    builder.add(point(5.5, 0));
    const stroke = builder.build('s1', 'layer');
    expect(stroke.points.at(-1)).toEqual(point(5.5, 0));
    expect(stroke.points).toHaveLength(3);
  });

  it('builds an immutable snapshot with style, identity and timing', () => {
    const builder = new StrokeBuilder(PEN_STYLE, 1234, 1);
    builder.add(point(0, 0, 0));
    builder.add(point(3, 4, 16));
    const stroke = builder.build('stroke-a', 'layer-x');
    expect(stroke).toMatchObject({
      id: 'stroke-a',
      layerId: 'layer-x',
      startedAt: 1234,
      brush: 'pen',
      color: '#f4f4f5',
      width: 4,
      opacity: 1,
    });
    builder.add(point(10, 10, 32));
    expect(stroke.points).toHaveLength(2);
  });
});
