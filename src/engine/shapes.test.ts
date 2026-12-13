import { describe, expect, it } from 'vitest';
import { applySimilarity, invertSimilarity } from '../math/similarity';
import { PEN_STYLE } from '../test/fixtures';
import {
  ELLIPSE_SAMPLES,
  isDegenerateShape,
  ShapeBuilder,
  shapeFromDrag,
  shapeOutline,
  transformShape,
  translateShape,
} from './shapes';

const FREE = { constrain: false, fromCenter: false };

describe('shapeFromDrag', () => {
  it('spans a rectangle between the drag corners, in any direction', () => {
    expect(shapeFromDrag('rectangle', { x: 50, y: 40 }, { x: 10, y: 20 }, FREE)).toEqual({
      kind: 'rectangle',
      center: { x: 30, y: 30 },
      halfWidth: 20,
      halfHeight: 10,
      rotation: 0,
    });
  });

  it('constrains to a square or circle toward the drag direction', () => {
    const shape = shapeFromDrag(
      'ellipse',
      { x: 0, y: 0 },
      { x: -30, y: 10 },
      {
        constrain: true,
        fromCenter: false,
      },
    );
    expect(shape).toMatchObject({ center: { x: -15, y: 15 }, halfWidth: 15, halfHeight: 15 });
  });

  it('draws from the centre with Alt', () => {
    const shape = shapeFromDrag(
      'rectangle',
      { x: 100, y: 100 },
      { x: 130, y: 90 },
      {
        constrain: false,
        fromCenter: true,
      },
    );
    expect(shape).toMatchObject({ center: { x: 100, y: 100 }, halfWidth: 30, halfHeight: 10 });
  });

  it('snaps lines to 15° increments, preserving length', () => {
    const shape = shapeFromDrag(
      'line',
      { x: 0, y: 0 },
      { x: 100, y: 30 },
      {
        constrain: true,
        fromCenter: false,
      },
    );
    expect(shape.kind).toBe('line');
    if (shape.kind === 'line') {
      const angle = (Math.atan2(shape.end.y, shape.end.x) * 180) / Math.PI;
      expect(angle).toBeCloseTo(15);
      expect(Math.hypot(shape.end.x, shape.end.y)).toBeCloseTo(Math.hypot(100, 30));
    }
  });

  it('mirrors a line around the start point when drawn from the centre', () => {
    expect(
      shapeFromDrag(
        'line',
        { x: 10, y: 10 },
        { x: 20, y: 15 },
        {
          constrain: false,
          fromCenter: true,
        },
      ),
    ).toEqual({ kind: 'line', start: { x: 0, y: 5 }, end: { x: 20, y: 15 } });
  });
});

describe('shape geometry', () => {
  it('samples rectangle corners and ellipse outlines', () => {
    const rectangle = shapeOutline({
      kind: 'rectangle',
      center: { x: 0, y: 0 },
      halfWidth: 2,
      halfHeight: 1,
      rotation: 0,
    });
    expect(rectangle).toEqual([
      { x: -2, y: -1 },
      { x: 2, y: -1 },
      { x: 2, y: 1 },
      { x: -2, y: 1 },
    ]);
    const ellipse = shapeOutline({
      kind: 'ellipse',
      center: { x: 5, y: 5 },
      halfWidth: 4,
      halfHeight: 2,
      rotation: Math.PI / 6,
    });
    expect(ellipse).toHaveLength(ELLIPSE_SAMPLES);
    // Every sample satisfies the ellipse equation in the shape's own frame.
    const toLocal = invertSimilarity({ scale: 1, rotation: Math.PI / 6, tx: 5, ty: 5 });
    for (const sample of ellipse) {
      const local = applySimilarity(toLocal, sample);
      expect((local.x / 4) ** 2 + (local.y / 2) ** 2).toBeCloseTo(1, 9);
    }
  });

  it('maps shapes through a similarity (screen → world)', () => {
    const view = { scale: 2, rotation: Math.PI / 2, tx: 100, ty: 50 };
    const world = transformShape(
      { kind: 'rectangle', center: { x: 100, y: 70 }, halfWidth: 20, halfHeight: 10, rotation: 0 },
      invertSimilarity(view),
    );
    expect(world.kind).toBe('rectangle');
    if (world.kind === 'rectangle') {
      expect(world.center.x).toBeCloseTo(10);
      expect(world.center.y).toBeCloseTo(0);
      expect(world.halfWidth).toBeCloseTo(10);
      expect(world.halfHeight).toBeCloseTo(5);
      expect(world.rotation).toBeCloseTo(-Math.PI / 2);
    }
  });

  it('translates shapes', () => {
    expect(
      translateShape({ kind: 'line', start: { x: 0, y: 0 }, end: { x: 1, y: 1 } }, 5, -5),
    ).toEqual({ kind: 'line', start: { x: 5, y: -5 }, end: { x: 6, y: -4 } });
  });

  it('flags shapes without extent as degenerate', () => {
    expect(isDegenerateShape({ kind: 'line', start: { x: 1, y: 1 }, end: { x: 1, y: 1 } })).toBe(
      true,
    );
    expect(
      isDegenerateShape({
        kind: 'ellipse',
        center: { x: 0, y: 0 },
        halfWidth: 0,
        halfHeight: 3,
        rotation: 0,
      }),
    ).toBe(false);
  });
});

describe('ShapeBuilder', () => {
  it('builds a stroke carrying both the exact shape and its sampled outline', () => {
    const builder = new ShapeBuilder(
      PEN_STYLE,
      { kind: 'line', start: { x: 0, y: 0 }, end: { x: 1, y: 0 } },
      1000,
    );
    builder.update({ kind: 'line', start: { x: 0, y: 0 }, end: { x: 30, y: 40 } }, 250);
    const stroke = builder.build('shape-1', 'layer-base');
    expect(stroke).toMatchObject({ id: 'shape-1', startedAt: 1000, brush: 'pen' });
    expect(stroke.shape).toEqual({ kind: 'line', start: { x: 0, y: 0 }, end: { x: 30, y: 40 } });
    expect(stroke.points).toEqual([
      { x: 0, y: 0, t: 250, pressure: 0.5 },
      { x: 30, y: 40, t: 250, pressure: 0.5 },
    ]);
  });
});
