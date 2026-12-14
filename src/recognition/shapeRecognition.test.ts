import { describe, expect, it } from 'vitest';
import type { BoxShape, LineShape, PolygonShape, ShapeDescriptor } from '../engine/types';
import type { Vec2 } from '../math/vec2';
import {
  analyzeStroke,
  polygonLabel,
  recognizeShape,
  SHAPE_SENSITIVITIES,
  type RecognitionOptions,
  type RecognizedKind,
} from './shapeRecognition';
import {
  ellipsePoints,
  handDrawn,
  irregularStrokes,
  linePoints,
  polygonPoints,
  rectangleVertices,
  regularPolygon,
  syntheticShape,
  SYNTHETIC_JITTER,
  SYNTHETIC_NOISE,
  SYNTHETIC_ROTATIONS,
  SYNTHETIC_SIZES,
} from './syntheticStrokes';

const KINDS: readonly RecognizedKind[] = [
  'line',
  'circle',
  'ellipse',
  'rectangle',
  'triangle',
  'polygon',
];
const MEDIUM: RecognitionOptions = { sensitivity: 'medium', minSize: 10 };
const DEG = Math.PI / 180;

/** Angle difference modulo `period`, in [0, period/2]. */
function angleGap(a: number, b: number, period: number): number {
  const gap = (((a - b) % period) + period) % period;
  return Math.min(gap, period - gap);
}

type ShapeFor<K extends ShapeDescriptor['kind']> = K extends 'line'
  ? LineShape
  : K extends 'polygon'
    ? PolygonShape
    : BoxShape;

function shapeOf<K extends ShapeDescriptor['kind']>(
  shape: ShapeDescriptor | undefined,
  kind: K,
): ShapeFor<K> {
  expect(shape?.kind).toBe(kind);
  return shape as ShapeFor<K>;
}

describe('recognizeShape on the synthetic corpus', () => {
  it('recognises every kind at every size, rotation and noise level up to 2%, never as the wrong kind', () => {
    let total = 0;
    let correct = 0;
    const wrong: string[] = [];
    for (const kind of KINDS) {
      let seed = 1;
      for (const noise of SYNTHETIC_NOISE) {
        for (const size of SYNTHETIC_SIZES) {
          for (const rotation of SYNTHETIC_ROTATIONS) {
            for (let repeat = 0; repeat < 3; repeat += 1) {
              const result = recognizeShape(
                syntheticShape(kind, size, rotation, noise, (seed += 1)),
                MEDIUM,
              );
              total += 1;
              if (result?.kind === kind) {
                correct += 1;
              } else if (result !== null) {
                wrong.push(`${kind} ${size} ${rotation} ${noise} → ${result.kind}`);
              }
            }
          }
        }
      }
    }
    expect(wrong).toEqual([]);
    // A very small fraction may be left unrecognised (ambiguous), which is the safe outcome.
    expect(correct / total).toBeGreaterThanOrEqual(0.98);
  });

  it('recognises nothing in irregular strokes, at any sensitivity', () => {
    for (const seed of [7, 11, 23]) {
      for (const stroke of irregularStrokes(seed)) {
        for (const sensitivity of SHAPE_SENSITIVITIES) {
          const result = recognizeShape(stroke.points, { sensitivity, minSize: 10 });
          expect(result, `${stroke.name} (${sensitivity}, seed ${seed})`).toBeNull();
        }
      }
    }
  });

  it('is monotonic in sensitivity: what Low accepts, Medium accepts, and High too', () => {
    for (const kind of KINDS) {
      for (const noise of [0.02, 0.035, 0.05]) {
        for (let seed = 1; seed <= 12; seed += 1) {
          const points = syntheticShape(kind, 200, 0.3, noise, seed);
          const [low, medium, high] = SHAPE_SENSITIVITIES.map(
            (sensitivity) => recognizeShape(points, { sensitivity, minSize: 10 }) !== null,
          );
          if (low === true) {
            expect(medium, `${kind} ${noise} ${seed}`).toBe(true);
          }
          if (medium === true) {
            expect(high, `${kind} ${noise} ${seed}`).toBe(true);
          }
        }
      }
    }
  });

  it('rejects sloppier strokes at Low sensitivity than at High', () => {
    const counts = SHAPE_SENSITIVITIES.map((sensitivity) => {
      let recognised = 0;
      for (let seed = 1; seed <= 24; seed += 1) {
        if (
          recognizeShape(syntheticShape('line', 60, 0.3, 0.035, seed), { sensitivity, minSize: 10 })
        ) {
          recognised += 1;
        }
      }
      return recognised;
    });
    expect(counts[0]).toBeLessThan(counts[2]!);
  });
});

describe('fitted geometry', () => {
  it('fits a circle: centre and radius within 2% of the size', () => {
    for (let seed = 1; seed <= 6; seed += 1) {
      const points = handDrawn(
        ellipsePoints({ x: 40, y: 70 }, 120, 120, 0, 1.05, seed),
        240,
        { wobble: 0.01, jitter: SYNTHETIC_JITTER },
        seed,
      );
      const circle = shapeOf(recognizeShape(points, MEDIUM)?.shape, 'ellipse');
      expect(Math.hypot(circle.center.x - 40, circle.center.y - 70)).toBeLessThan(0.02 * 240);
      expect(circle.halfWidth).toBe(circle.halfHeight);
      expect(Math.abs(circle.halfWidth - 120)).toBeLessThan(0.02 * 240);
    }
  });

  it('fits an ellipse: axes within 4%, orientation within 3°', () => {
    const points = handDrawn(
      ellipsePoints({ x: 0, y: 0 }, 150, 70, 0.5, 1.03),
      300,
      { wobble: 0.01, jitter: SYNTHETIC_JITTER },
      3,
    );
    const result = recognizeShape(points, MEDIUM);
    expect(result?.kind).toBe('ellipse');
    const ellipse = shapeOf(result?.shape, 'ellipse');
    expect(Math.abs(ellipse.halfWidth - 150)).toBeLessThan(0.04 * 300);
    expect(Math.abs(ellipse.halfHeight - 70)).toBeLessThan(0.04 * 300);
    expect(angleGap(ellipse.rotation, 0.5, Math.PI)).toBeLessThan(3 * DEG);
  });

  it('fits a rotated rectangle: size within 4%, orientation within 2°', () => {
    const vertices = rectangleVertices({ x: 10, y: 20 }, 300, 180, 0.4);
    const points = handDrawn(
      polygonPoints(vertices, 0.06, 4),
      300,
      { wobble: 0.01, jitter: SYNTHETIC_JITTER },
      5,
    );
    const rectangle = shapeOf(recognizeShape(points, MEDIUM)?.shape, 'rectangle');
    const [long, short] = [rectangle.halfWidth, rectangle.halfHeight].sort((a, b) => b - a);
    expect(Math.abs(long! * 2 - 300)).toBeLessThan(0.04 * 300);
    expect(Math.abs(short! * 2 - 180)).toBeLessThan(0.04 * 300);
    expect(angleGap(rectangle.rotation, 0.4, Math.PI / 2)).toBeLessThan(2 * DEG);
    expect(Math.hypot(rectangle.center.x - 10, rectangle.center.y - 20)).toBeLessThan(0.02 * 300);
  });

  it('fits a triangle: each corner within 3% of the size of a true corner', () => {
    const truth = regularPolygon({ x: 0, y: 0 }, 150, 3, 0.2);
    const points = handDrawn(
      polygonPoints(truth, 0.05, 4),
      300,
      { wobble: 0.01, jitter: SYNTHETIC_JITTER },
      9,
    );
    const result = recognizeShape(points, MEDIUM);
    expect(result?.kind).toBe('triangle');
    expect(result?.label).toBe('Triangle');
    const triangle = shapeOf(result?.shape, 'polygon');
    expect(triangle.points).toHaveLength(3);
    for (const corner of truth) {
      const nearest = Math.min(
        ...triangle.points.map((point) => Math.hypot(point.x - corner.x, point.y - corner.y)),
      );
      expect(nearest).toBeLessThan(0.03 * 300);
    }
  });

  it('names polygons by their number of sides', () => {
    const points = handDrawn(
      polygonPoints(regularPolygon({ x: 0, y: 0 }, 150, 6, 0.1), 0.05, 3),
      300,
      { wobble: 0.008, jitter: SYNTHETIC_JITTER },
      4,
    );
    const result = recognizeShape(points, MEDIUM);
    expect(result?.kind).toBe('polygon');
    expect(result?.label).toBe('Hexagon');
    expect(polygonLabel(5)).toBe('Pentagon');
    expect(polygonLabel(12)).toBe('12-sided polygon');
  });

  it('fits a line between the projected ends of the stroke', () => {
    const points = handDrawn(
      linePoints({ x: 0, y: 0 }, 400, 0.6),
      400,
      { wobble: 0.01, jitter: SYNTHETIC_JITTER },
      2,
    );
    const line = shapeOf(recognizeShape(points, MEDIUM)?.shape, 'line');
    const expectedStart = { x: -200 * Math.cos(0.6), y: -200 * Math.sin(0.6) };
    expect(Math.hypot(line.start.x - expectedStart.x, line.start.y - expectedStart.y)).toBeLessThan(
      0.02 * 400,
    );
    expect(Math.hypot(line.end.x + expectedStart.x, line.end.y + expectedStart.y)).toBeLessThan(
      0.02 * 400,
    );
  });
});

describe('snapping to the screen axes', () => {
  it('straightens a nearly horizontal line and a slightly tilted rectangle', () => {
    const line = shapeOf(
      recognizeShape(linePoints({ x: 0, y: 0 }, 300, 3 * DEG), MEDIUM)?.shape,
      'line',
    );
    expect(line.start.y).toBeCloseTo(line.end.y, 9);
    const rectangle = shapeOf(
      recognizeShape(
        polygonPoints(rectangleVertices({ x: 0, y: 0 }, 200, 120, 4 * DEG), 0.05, 2),
        MEDIUM,
      )?.shape,
      'rectangle',
    );
    expect(angleGap(rectangle.rotation, 0, Math.PI / 2)).toBeLessThan(1e-9);
  });

  it('snaps to the axes of a rotated view, not of the world', () => {
    const view = 30 * DEG;
    const rectangle = shapeOf(
      recognizeShape(
        polygonPoints(rectangleVertices({ x: 0, y: 0 }, 200, 120, -view + 3 * DEG), 0.05, 2),
        { ...MEDIUM, viewRotation: view },
      )?.shape,
      'rectangle',
    );
    expect(angleGap(rectangle.rotation, -view, Math.PI / 2)).toBeLessThan(1e-9);
  });

  it('leaves clearly rotated shapes alone', () => {
    const line = shapeOf(
      recognizeShape(linePoints({ x: 0, y: 0 }, 300, 20 * DEG), MEDIUM)?.shape,
      'line',
    );
    expect(Math.atan2(line.end.y - line.start.y, line.end.x - line.start.x)).toBeCloseTo(
      20 * DEG,
      2,
    );
  });
});

describe('closing and drawing direction', () => {
  it('accepts ends that overshoot or fall a little short, and trims the overlap', () => {
    for (const turns of [0.9, 1, 1.12, 1.2]) {
      const result = recognizeShape(ellipsePoints({ x: 0, y: 0 }, 100, 100, 0, turns), MEDIUM);
      expect(result?.kind, `${turns} turns`).toBe('circle');
    }
  });

  it('leaves a wide gap open at Medium, but closes it at High', () => {
    const points = ellipsePoints({ x: 0, y: 0 }, 100, 100, 0, 0.82);
    expect(analyzeStroke(points, MEDIUM).reason).toBe('open');
    expect(recognizeShape(points, { ...MEDIUM, sensitivity: 'high' })?.kind).toBe('circle');
  });

  it('gives the same answer for a stroke drawn in the opposite direction', () => {
    for (const kind of KINDS) {
      const points = syntheticShape(kind, 200, 0.3, 0.01, 4);
      const forward = recognizeShape(points, MEDIUM);
      const backward = recognizeShape([...points].reverse(), MEDIUM);
      expect(backward?.kind, kind).toBe(forward?.kind);
    }
  });

  it('does not depend on drawing speed (sample density)', () => {
    const even = ellipsePoints({ x: 0, y: 0 }, 100, 100, 0, 1.03);
    // Slow first half: every sample doubled with a midpoint; fast second half: every other sample.
    const half = Math.floor(even.length / 2);
    const uneven: Vec2[] = [];
    for (let index = 0; index < half; index += 1) {
      const a = even[index]!;
      const b = even[index + 1]!;
      uneven.push(a, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    }
    for (let index = half; index < even.length; index += 2) {
      uneven.push(even[index]!);
    }
    const a = shapeOf(recognizeShape(even, MEDIUM)?.shape, 'ellipse');
    const b = shapeOf(recognizeShape(uneven, MEDIUM)?.shape, 'ellipse');
    expect(Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y)).toBeLessThan(2);
    expect(Math.abs(a.halfWidth - b.halfWidth)).toBeLessThan(2);
  });
});

describe('rejections', () => {
  it('ignores strokes that are too small or have too few points', () => {
    expect(analyzeStroke(ellipsePoints({ x: 0, y: 0 }, 3, 3, 0, 1), MEDIUM).reason).toBe(
      'too-small',
    );
    expect(
      analyzeStroke(
        [
          { x: 0, y: 0 },
          { x: 50, y: 0 },
          { x: 100, y: 0 },
          { x: 150, y: 0 },
        ],
        MEDIUM,
      ).reason,
    ).toBe('too-few-points');
  });

  it('explains why loops that are not simple are rejected', () => {
    const strokes = Object.fromEntries(
      irregularStrokes(7).map((stroke) => [stroke.name, stroke.points]),
    );
    expect(analyzeStroke(strokes['figure eight']!, MEDIUM).reason).toBe('not-a-single-loop');
    expect(analyzeStroke(strokes['double loop']!, MEDIUM).reason).toBe('not-a-single-loop');
    expect(analyzeStroke(strokes['S curve']!, MEDIUM).reason).toBe('open');
  });

  it('lists the candidates it considered, best first', () => {
    const analysis = analyzeStroke(syntheticShape('rectangle', 200, 0.3, 0.01, 1), MEDIUM);
    expect(analysis.result?.kind).toBe('rectangle');
    expect(analysis.candidates[0]).toBe(analysis.result);
    expect(analysis.turning).not.toBeNull();
    expect(Math.abs(Math.abs(analysis.turning!) - 2 * Math.PI)).toBeLessThan(0.01);
  });
});
