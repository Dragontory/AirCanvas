import type { Stroke, StrokePoint, StrokeStyle } from '../engine/types';

export const PEN_STYLE: StrokeStyle = { brush: 'pen', color: '#f4f4f5', width: 4, opacity: 1 };

export function point(x: number, y: number, t = 0, pressure = 0.5): StrokePoint {
  return { x, y, t, pressure };
}

/** Samples a horizontal line from (0, y) with `count` points `spacing` apart, 8 ms apart. */
export function linePoints(count: number, spacing = 5, y = 0): StrokePoint[] {
  return Array.from({ length: count }, (_, index) => point(index * spacing, y, index * 8));
}

let sequence = 0;

export function makeStroke(overrides: Partial<Stroke> = {}): Stroke {
  sequence += 1;
  return {
    id: `stroke-${sequence}`,
    layerId: 'layer-base',
    startedAt: 1_700_000_000_000 + sequence,
    ...PEN_STYLE,
    points: linePoints(4),
    ...overrides,
  };
}

/** Deterministic id generator for engine tests. */
export function sequentialIds(prefix = 'id'): () => string {
  let next = 0;
  return () => {
    next += 1;
    return `${prefix}-${next}`;
  };
}
