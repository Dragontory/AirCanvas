import { mulberry32 } from '../math/random';
import type { Vec2 } from '../math/vec2';
import { pathLength } from './fitting';
import type { RecognizedKind } from './shapeRecognition';

/**
 * Synthetic "hand-drawn" strokes for testing and benchmarking shape recognition: exact shapes
 * traced with the imperfections of a real hand (a slow wobble across the line, fine jitter,
 * rounded corners, ends that overshoot or fall short), and irregular strokes that must not be
 * recognised. Everything is seeded, so a test or benchmark run is reproducible.
 *
 * These model the *kinds* of error a hand makes; they are not recordings of real people, so
 * results on them do not measure recognition rates on real drawings.
 */

export interface HandNoise {
  /** Amplitude of the slow wobble across the stroke, as a fraction of the shape's size. */
  readonly wobble: number;
  /**
   * Standard deviation of per-sample jitter in world units. Jitter comes from the input device
   * and does not grow with the shape (unlike the wobble, which is the hand's).
   */
  readonly jitter?: number;
}

/** Spacing of generated samples in world units (similar to decimated mouse input). */
const SPACING = 2;

/** Standard normal sample (Box–Muller). */
function gaussian(random: () => number): number {
  const u = Math.max(random(), 1e-12);
  const v = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Splits a polyline into samples about `SPACING` apart. */
export function densify(points: readonly Vec2[], spacing = SPACING): Vec2[] {
  const result: Vec2[] = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index]!;
    const b = points[index + 1]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / spacing));
    for (let step = 0; step < steps; step += 1) {
      const t = step / steps;
      result.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  const last = points[points.length - 1];
  if (last !== undefined) {
    result.push(last);
  }
  return result;
}

/**
 * Displaces each sample along the stroke's normal by a smooth wobble (three random sinusoids of
 * the arc length, 1–4 cycles over the stroke) plus Gaussian jitter.
 */
export function handDrawn(
  points: readonly Vec2[],
  size: number,
  noise: HandNoise,
  seed: number,
): Vec2[] {
  const random = mulberry32(seed);
  const total = pathLength(points);
  const waves = Array.from({ length: 3 }, () => ({
    frequency: 1 + random() * 3,
    phase: random() * Math.PI * 2,
    amplitude: 0.5 + random() * 0.5,
  }));
  const norm = waves.reduce((sum, wave) => sum + wave.amplitude, 0);
  let travelled = 0;
  return points.map((point, index) => {
    if (index > 0) {
      travelled += Math.hypot(point.x - points[index - 1]!.x, point.y - points[index - 1]!.y);
    }
    const before = points[Math.max(0, index - 1)]!;
    const after = points[Math.min(points.length - 1, index + 1)]!;
    const tx = after.x - before.x;
    const ty = after.y - before.y;
    const length = Math.hypot(tx, ty) || 1;
    const s = total > 0 ? travelled / total : 0;
    const wobble = waves.reduce(
      (sum, wave) => sum + wave.amplitude * Math.sin(2 * Math.PI * wave.frequency * s + wave.phase),
      0,
    );
    const offset = size * noise.wobble * (wobble / norm) + (noise.jitter ?? 0) * gaussian(random);
    return { x: point.x - (ty / length) * offset, y: point.y + (tx / length) * offset };
  });
}

/** Moving average over `radius` samples on each side: rounds corners like a hand does. */
export function roundCorners(points: readonly Vec2[], radius: number): Vec2[] {
  if (radius <= 0) {
    return [...points];
  }
  return points.map((_, index) => {
    let x = 0;
    let y = 0;
    let count = 0;
    for (let offset = -radius; offset <= radius; offset += 1) {
      const point = points[index + offset];
      if (point !== undefined) {
        x += point.x;
        y += point.y;
        count += 1;
      }
    }
    return { x: x / count, y: y / count };
  });
}

export function linePoints(center: Vec2, length: number, angle: number): Vec2[] {
  const dx = (Math.cos(angle) * length) / 2;
  const dy = (Math.sin(angle) * length) / 2;
  return densify([
    { x: center.x - dx, y: center.y - dy },
    { x: center.x + dx, y: center.y + dy },
  ]);
}

/**
 * An ellipse traced from `start` (radians) through `turns` full turns: above 1 the end
 * overshoots the start, below 1 it falls short.
 */
export function ellipsePoints(
  center: Vec2,
  a: number,
  b: number,
  rotation: number,
  turns = 1,
  start = 0,
): Vec2[] {
  const circumference = Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
  const count = Math.max(24, Math.ceil((circumference * turns) / SPACING));
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return Array.from({ length: count + 1 }, (_, index) => {
    const phi = start + (index / count) * turns * Math.PI * 2;
    const u = Math.cos(phi) * a;
    const v = Math.sin(phi) * b;
    return { x: center.x + u * cos - v * sin, y: center.y + u * sin + v * cos };
  });
}

/** A closed polygon traced from its first vertex, overshooting by `overshoot` of the first side. */
export function polygonPoints(vertices: readonly Vec2[], overshoot = 0.05, rounding = 3): Vec2[] {
  const first = vertices[0]!;
  const second = vertices[1]!;
  const extra = {
    x: first.x + (second.x - first.x) * overshoot,
    y: first.y + (second.y - first.y) * overshoot,
  };
  return roundCorners(densify([...vertices, first, extra]), rounding);
}

export function regularPolygon(
  center: Vec2,
  radius: number,
  sides: number,
  rotation: number,
): Vec2[] {
  return Array.from({ length: sides }, (_, index) => {
    const angle = rotation + (index / sides) * Math.PI * 2 - Math.PI / 2;
    return { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius };
  });
}

export function rectangleVertices(
  center: Vec2,
  width: number,
  height: number,
  rotation: number,
): Vec2[] {
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return [
    { x: -width / 2, y: -height / 2 },
    { x: width / 2, y: -height / 2 },
    { x: width / 2, y: height / 2 },
    { x: -width / 2, y: height / 2 },
  ].map((corner) => ({
    x: center.x + corner.x * cos - corner.y * sin,
    y: center.y + corner.x * sin + corner.y * cos,
  }));
}

/** One stroke of the synthetic corpus, with the kind it should be recognised as. */
export interface SyntheticStroke {
  readonly name: string;
  readonly points: readonly Vec2[];
  /** null for irregular strokes that must not be recognised. */
  readonly expected: RecognizedKind | null;
  /** The shape's size (for scale-relative checks). */
  readonly size: number;
}

export const SYNTHETIC_SIZES = [60, 200, 800] as const;
export const SYNTHETIC_ROTATIONS = [0, 0.3, 0.79, 1.2] as const;
export const SYNTHETIC_NOISE = [0, 0.01, 0.02] as const;
/** Per-sample jitter (world units) added to every noisy synthetic stroke. */
export const SYNTHETIC_JITTER = 0.6;

/** A shape of `kind`, of size `size`, rotated by `rotation`, drawn with `noise` (wobble). */
export function syntheticShape(
  kind: RecognizedKind,
  size: number,
  rotation: number,
  noise: number,
  seed: number,
): Vec2[] {
  const center = { x: 100, y: -50 };
  const hand: HandNoise = { wobble: noise, jitter: noise > 0 ? SYNTHETIC_JITTER : 0 };
  const rounding = Math.max(1, Math.round(size / 60));
  let path: Vec2[];
  switch (kind) {
    case 'line':
      path = linePoints(center, size, rotation);
      break;
    case 'circle':
      path = ellipsePoints(center, size / 2, size / 2, 0, 1.04, rotation);
      break;
    case 'ellipse':
      path = ellipsePoints(center, size / 2, size * 0.28, rotation, 1.03);
      break;
    case 'rectangle':
      path = polygonPoints(rectangleVertices(center, size, size * 0.62, rotation), 0.06, rounding);
      break;
    case 'triangle':
      path = polygonPoints(regularPolygon(center, size / 2, 3, rotation), 0.05, rounding);
      break;
    case 'polygon':
      path = polygonPoints(regularPolygon(center, size / 2, 5, rotation), 0.05, rounding);
      break;
  }
  return handDrawn(path, size, hand, seed);
}

/** Strokes that are not shapes: none of them should be recognised at any sensitivity. */
export function irregularStrokes(seed: number): SyntheticStroke[] {
  const random = mulberry32(seed);
  const center = { x: 0, y: 0 };
  const curve = (count: number, at: (t: number) => Vec2): Vec2[] =>
    Array.from({ length: count + 1 }, (_, index) => at(index / count));
  const strokes: SyntheticStroke[] = [
    {
      name: 'spiral',
      points: curve(400, (t) => {
        const angle = t * 4 * Math.PI;
        const radius = 20 + 70 * t;
        return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
      }),
      expected: null,
      size: 180,
    },
    {
      name: 'figure eight',
      points: curve(400, (t) => {
        const angle = t * 2 * Math.PI;
        return { x: 120 * Math.sin(angle), y: 60 * Math.sin(2 * angle) };
      }),
      expected: null,
      size: 240,
    },
    {
      name: 'S curve',
      points: curve(300, (t) => ({ x: 240 * t, y: 60 * Math.sin(t * 2 * Math.PI) })),
      expected: null,
      size: 240,
    },
    {
      name: 'wave',
      points: curve(400, (t) => ({ x: 400 * t, y: 30 * Math.sin(t * 6 * Math.PI) })),
      expected: null,
      size: 400,
    },
    {
      name: 'zigzag',
      points: densify([
        { x: 0, y: 0 },
        { x: 40, y: 60 },
        { x: 80, y: 0 },
        { x: 120, y: 60 },
        { x: 160, y: 0 },
      ]),
      expected: null,
      size: 160,
    },
    {
      name: 'open arc (three quarters)',
      points: ellipsePoints(center, 100, 100, 0, 0.75),
      expected: null,
      size: 200,
    },
    {
      name: 'semicircle',
      points: ellipsePoints(center, 100, 100, 0, 0.5),
      expected: null,
      size: 200,
    },
    {
      name: 'corner (L)',
      points: densify([
        { x: 0, y: 0 },
        { x: 0, y: 150 },
        { x: 120, y: 150 },
      ]),
      expected: null,
      size: 190,
    },
    {
      name: 'lumpy blob',
      points: curve(400, (t) => {
        const angle = t * 2 * Math.PI * 1.02;
        const radius = 100 * (1 + 0.28 * Math.sin(3 * angle + 0.4) + 0.18 * Math.sin(5 * angle));
        return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
      }),
      expected: null,
      size: 260,
    },
    {
      name: 'five-pointed star',
      points: polygonPoints(
        Array.from({ length: 10 }, (_, index) => {
          const angle = (index / 10) * Math.PI * 2 - Math.PI / 2;
          const radius = index % 2 === 0 ? 120 : 48;
          return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
        }),
        0.05,
        1,
      ),
      expected: null,
      size: 230,
    },
    {
      name: 'double loop',
      points: ellipsePoints(center, 100, 100, 0, 2),
      expected: null,
      size: 200,
    },
    {
      name: 'back and forth',
      points: densify([
        { x: 0, y: 0 },
        { x: 200, y: 10 },
        { x: 5, y: 4 },
      ]),
      expected: null,
      size: 200,
    },
  ];
  // A random scribble: a smoothed random walk.
  const walk: Vec2[] = [{ x: 0, y: 0 }];
  let heading = random() * Math.PI * 2;
  for (let index = 0; index < 300; index += 1) {
    heading += (random() - 0.5) * 0.9;
    const last = walk[walk.length - 1]!;
    walk.push({ x: last.x + Math.cos(heading) * 3, y: last.y + Math.sin(heading) * 3 });
  }
  strokes.push({ name: 'scribble', points: roundCorners(walk, 3), expected: null, size: 200 });
  return strokes.map((stroke, index) => ({
    ...stroke,
    points: handDrawn(
      stroke.points,
      stroke.size,
      { wobble: 0.005, jitter: SYNTHETIC_JITTER },
      seed + index,
    ),
  }));
}
