import { boxCorners } from '../engine/shapes';
import type { BoxShape, ShapeDescriptor } from '../engine/types';
import { distance, distanceToSegment, segmentsIntersect, type Vec2 } from '../math/vec2';
import { turningAngle } from '../signal/curves';
import {
  boundingDiagonal,
  dedupe,
  distanceToEllipse,
  ellipseFromMoments,
  fitCircle,
  fitLine,
  intersectLines,
  pathLength,
  polygonArea,
  projectOntoLine,
  resample,
  rms,
  signedTurn,
  simplifyClosed,
  smooth,
  totalTurning,
} from './fitting';

/**
 * Recognises whether a finished freehand stroke was meant as a line, circle, ellipse, rectangle,
 * triangle or simple polygon, and returns the fitted shape. See docs/shape-recognition.md.
 *
 * The recogniser is deliberately conservative: a stroke must fit a shape within a tolerance that
 * depends on the sensitivity, a closed shape must be traced once around (no spirals or figure
 * eights), and when two candidate shapes fit about equally well nothing is suggested. It never
 * changes a stroke itself: the result is offered to the user, who can accept or ignore it.
 */

export type ShapeSensitivity = 'low' | 'medium' | 'high';
export const SHAPE_SENSITIVITIES: readonly ShapeSensitivity[] = ['low', 'medium', 'high'];
export const SHAPE_SENSITIVITY_LABELS: Readonly<Record<ShapeSensitivity, string>> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

export type RecognizedKind = 'line' | 'circle' | 'ellipse' | 'rectangle' | 'triangle' | 'polygon';

export interface Recognition {
  readonly kind: RecognizedKind;
  /** e.g. "Circle", "Pentagon". */
  readonly label: string;
  readonly shape: ShapeDescriptor;
  /** Root-mean-square distance between the stroke and the shape, relative to the stroke's size. */
  readonly error: number;
  /** `error` divided by the sensitivity's tolerance: 0 is a perfect fit, 1 the limit. */
  readonly score: number;
}

export interface RecognitionOptions {
  readonly sensitivity: ShapeSensitivity;
  /** Strokes whose bounding-box diagonal is smaller than this (world units) are ignored. */
  readonly minSize: number;
  /** The view's rotation: shapes are snapped to the axes of the screen, not of the world. */
  readonly viewRotation?: number;
}

/** Tolerances for one sensitivity. Errors are RMS distances relative to the stroke's size. */
export interface RecognitionThresholds {
  /** Line: RMS distance from the fitted line / line length. */
  readonly line: number;
  /** Line: minimum ratio of the end-to-end distance to the stroke's extent along the line. */
  readonly straightness: number;
  /** Closed shapes: largest gap between the ends / path length. */
  readonly closure: number;
  /** Circle and ellipse: RMS distance / bounding-box diagonal. */
  readonly ellipse: number;
  /** Rectangle, triangle, polygon: RMS distance / bounding-box diagonal. */
  readonly polygon: number;
  /** Minor/major axis ratio from which an ellipse is taken to be a circle. */
  readonly circleRatio: number;
  /** Largest deviation of a quadrilateral's angles from 90° for it to be a rectangle (radians). */
  readonly rightAngle: number;
  /** Angles this close to the screen's axes are snapped onto them (radians). */
  readonly snap: number;
}

const DEG = Math.PI / 180;

export const RECOGNITION_THRESHOLDS: Readonly<Record<ShapeSensitivity, RecognitionThresholds>> = {
  low: {
    line: 0.012,
    straightness: 0.97,
    closure: 0.1,
    ellipse: 0.02,
    polygon: 0.018,
    circleRatio: 0.88,
    rightAngle: 10 * DEG,
    snap: 4 * DEG,
  },
  medium: {
    line: 0.022,
    straightness: 0.94,
    closure: 0.15,
    ellipse: 0.032,
    polygon: 0.028,
    circleRatio: 0.82,
    rightAngle: 14 * DEG,
    snap: 6 * DEG,
  },
  high: {
    line: 0.035,
    straightness: 0.9,
    closure: 0.22,
    ellipse: 0.048,
    polygon: 0.042,
    circleRatio: 0.75,
    rightAngle: 18 * DEG,
    snap: 8 * DEG,
  },
};

/** Fewer distinct input points than this is not enough to tell shapes apart. */
export const MIN_INPUT_POINTS = 5;
/** Points the stroke is resampled to, evenly spaced along its length. */
export const RESAMPLE_COUNT = 96;
/** Passes of [1, 2, 1] smoothing applied to the resampled stroke (removes jitter). */
const SMOOTHING_PASSES = 2;
/** The closing point is searched among this fraction of samples at each end (overshoot). */
const CLOSURE_SEARCH = 0.25;
/** A loop must keep at least this fraction of the stroke after trimming the overlap. */
const MIN_LOOP_FRACTION = 0.6;
/** A closed shape must turn 2π ± this much (rejects spirals and figure eights). */
const TURNING_TOLERANCE = Math.PI / 2;
/** Polygon vertices: RDP tolerance relative to the size, and the limits on their number. */
const VERTEX_TOLERANCE = 0.04;
const MAX_POLYGON_VERTICES = 8;
/** Vertices where the outline turns less than this are not corners. */
const MIN_CORNER_TURN = 25 * DEG;
/** A side shorter than this fraction of the longest side merges its two corners. */
const MIN_SIDE_FRACTION = 0.12;
/** Samples this close to a corner (fraction of the side) are left out of the side's line fit. */
const CORNER_TRIM = 0.15;
/** Shapes thinner than this (area / diagonal², or ellipse axis ratio) are rejected. */
const MIN_THICKNESS = 0.03;
const MIN_AXIS_RATIO = 0.1;
/** Of two candidates that both fit, the best must score below this fraction of the other. */
const AMBIGUITY_RATIO = 0.7;
/**
 * Corners must be real: on average at least `MIN_CORNERNESS`, and at every vertex at least
 * `MIN_VERTEX_CORNERNESS`, of the corner's angle must be turned near the corner (within a fifth of
 * the adjacent sides). A circle traced by an octagon turns evenly everywhere (about 0.4); a drawn
 * corner turns where it is (about 0.9). The minimum rejects ellipses, whose pointed ends alone
 * look like corners.
 */
const MIN_CORNERNESS = 0.6;
const MIN_VERTEX_CORNERNESS = 0.45;
const CORNER_WINDOW = 0.2;

const POLYGON_NAMES: Readonly<Record<number, string>> = {
  3: 'Triangle',
  4: 'Quadrilateral',
  5: 'Pentagon',
  6: 'Hexagon',
  7: 'Heptagon',
  8: 'Octagon',
};

export function polygonLabel(vertices: number): string {
  return POLYGON_NAMES[vertices] ?? `${vertices}-sided polygon`;
}

/** Rotates `angle` onto the nearest screen axis if it is within `tolerance` of it. */
function snapAngle(angle: number, viewRotation: number, tolerance: number): number {
  const quarter = Math.PI / 2;
  const screen = angle + viewRotation;
  const nearest = Math.round(screen / quarter) * quarter;
  return Math.abs(screen - nearest) <= tolerance ? nearest - viewRotation : angle;
}

/** Why a stroke was or was not recognised (for tests, debugging and the benchmark report). */
export type RejectReason =
  'too-few-points' | 'too-small' | 'open' | 'not-a-single-loop' | 'poor-fit' | 'ambiguous';

export interface StrokeAnalysis {
  readonly result: Recognition | null;
  readonly reason: RejectReason | null;
  /** Every candidate that was fitted, best first (closed strokes). */
  readonly candidates: readonly Recognition[];
  /** Signed total turning of the closed loop (radians), when the stroke closes. */
  readonly turning: number | null;
}

/** Recognises the stroke through `points` (world units), or returns null. */
export function recognizeShape(
  points: readonly Vec2[],
  options: RecognitionOptions,
): Recognition | null {
  return analyzeStroke(points, options).result;
}

/** `recognizeShape`, with the reasons and the candidates considered. */
export function analyzeStroke(
  points: readonly Vec2[],
  options: RecognitionOptions,
): StrokeAnalysis {
  const reject = (
    reason: RejectReason,
    candidates: readonly Recognition[] = [],
    turning: number | null = null,
  ): StrokeAnalysis => ({ result: null, reason, candidates, turning });
  const input = dedupe(points);
  if (input.length < MIN_INPUT_POINTS) {
    return reject('too-few-points');
  }
  const size = boundingDiagonal(input);
  if (!(size >= options.minSize) || size === 0) {
    return reject('too-small');
  }
  const thresholds = RECOGNITION_THRESHOLDS[options.sensitivity];
  const viewRotation = options.viewRotation ?? 0;
  const samples = smooth(resample(input, RESAMPLE_COUNT), SMOOTHING_PASSES);
  const length = pathLength(samples);

  const line = recognizeLine(samples, thresholds, viewRotation);
  if (line !== null) {
    return { result: line, reason: null, candidates: [line], turning: null };
  }
  const loop = closeLoop(samples, length, thresholds);
  if (loop === null) {
    return reject('open');
  }
  const turning = totalTurning(loop);
  if (Math.abs(Math.abs(turning) - 2 * Math.PI) > TURNING_TOLERANCE) {
    return reject('not-a-single-loop', [], turning);
  }
  const candidates = [
    recognizeEllipse(loop, thresholds, viewRotation),
    recognizePolygon(loop, thresholds, viewRotation),
  ]
    .filter((candidate): candidate is Recognition => candidate !== null)
    .sort((a, b) => a.score - b.score);
  const [best, second] = candidates;
  if (best === undefined || best.score >= 1) {
    return reject('poor-fit', candidates, turning);
  }
  if (second !== undefined && second.score < 1 && best.score > AMBIGUITY_RATIO * second.score) {
    // Two shapes fit about equally well: the stroke is not clearly either.
    return reject('ambiguous', candidates, turning);
  }
  return { result: best, reason: null, candidates, turning };
}

function recognizeLine(
  samples: readonly Vec2[],
  thresholds: RecognitionThresholds,
  viewRotation: number,
): Recognition | null {
  const first = samples[0]!;
  const last = samples[samples.length - 1]!;
  const chord = distance(first, last);
  const fit = fitLine(samples);
  // Extent along the line: a stroke that doubles back (or closes) spans more than its chord.
  const along = samples.map(
    (point) =>
      (point.x - fit.center.x) * fit.direction.x + (point.y - fit.center.y) * fit.direction.y,
  );
  const extent = Math.max(...along) - Math.min(...along);
  if (extent === 0 || chord / extent < thresholds.straightness) {
    return null;
  }
  const error = fit.rms / chord;
  if (error >= thresholds.line) {
    return null;
  }
  let start = projectOntoLine(first, fit);
  let end = projectOntoLine(last, fit);
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  const snapped = snapAngle(angle, viewRotation, thresholds.snap);
  if (snapped !== angle) {
    const middle = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    const half = distance(start, end) / 2;
    const dx = Math.cos(snapped) * half;
    const dy = Math.sin(snapped) * half;
    start = { x: middle.x - dx, y: middle.y - dy };
    end = { x: middle.x + dx, y: middle.y + dy };
  }
  return {
    kind: 'line',
    label: 'Line',
    shape: { kind: 'line', start, end },
    error,
    score: error / thresholds.line,
  };
}

/**
 * The stroke as a closed loop: cut where the two ends come closest (which trims an overshoot
 * past the starting point, or a lead-in), or null if the ends never come close enough.
 */
function closeLoop(
  samples: readonly Vec2[],
  length: number,
  thresholds: RecognitionThresholds,
): Vec2[] | null {
  const count = samples.length;
  const window = Math.max(1, Math.floor(count * CLOSURE_SEARCH));
  let bestStart = 0;
  let bestEnd = count - 1;
  let bestGap = distance(samples[0]!, samples[count - 1]!);
  for (let start = 0; start <= window; start += 1) {
    for (let end = count - 1 - window; end < count; end += 1) {
      const gap = distance(samples[start]!, samples[end]!);
      if (gap < bestGap) {
        bestGap = gap;
        bestStart = start;
        bestEnd = end;
      }
    }
  }
  if (bestGap > thresholds.closure * length) {
    return null;
  }
  const loop = samples.slice(bestStart, bestEnd + 1);
  // An end that returns onto the start would leave a closing edge with no direction.
  const spacing = length / Math.max(samples.length - 1, 1);
  while (loop.length > 3 && distance(loop[loop.length - 1]!, loop[0]!) < spacing / 2) {
    loop.pop();
  }
  if (loop.length < 8 || pathLength(loop) < MIN_LOOP_FRACTION * length) {
    return null;
  }
  return loop;
}

function recognizeEllipse(
  loop: readonly Vec2[],
  thresholds: RecognitionThresholds,
  viewRotation: number,
): Recognition | null {
  const fit = ellipseFromMoments(loop);
  if (fit === null || fit.b / fit.a < MIN_AXIS_RATIO) {
    return null;
  }
  const size = boundingDiagonal(loop);
  if (fit.b / fit.a >= thresholds.circleRatio) {
    const circle = fitCircle(loop) ?? { center: fit.center, radius: (fit.a + fit.b) / 2 };
    const error = rms(loop.map((point) => distance(point, circle.center) - circle.radius)) / size;
    return {
      kind: 'circle',
      label: 'Circle',
      shape: {
        kind: 'ellipse',
        center: circle.center,
        halfWidth: circle.radius,
        halfHeight: circle.radius,
        rotation: 0,
      },
      error,
      score: error / thresholds.ellipse,
    };
  }
  const error = rms(loop.map((point) => distanceToEllipse(point, fit))) / size;
  return {
    kind: 'ellipse',
    label: 'Ellipse',
    shape: {
      kind: 'ellipse',
      center: fit.center,
      halfWidth: fit.a,
      halfHeight: fit.b,
      rotation: snapAngle(fit.rotation, viewRotation, thresholds.snap),
    },
    error,
    score: error / thresholds.ellipse,
  };
}

/** Indices of the loop (in order) that are corners: RDP vertices that turn sharply enough. */
function findVertices(loop: readonly Vec2[], size: number): number[] {
  let vertices = simplifyClosed(loop, VERTEX_TOLERANCE * size);
  let changed = true;
  while (changed && vertices.length > 3) {
    changed = false;
    const count = vertices.length;
    const at = (index: number) => loop[vertices[(index + count) % count]!]!;
    // Nearly straight vertices are not corners.
    let weakest = -1;
    let weakestTurn = MIN_CORNER_TURN;
    for (let index = 0; index < count; index += 1) {
      const turn = turningAngle(at(index - 1), at(index), at(index + 1));
      if (turn < weakestTurn) {
        weakest = index;
        weakestTurn = turn;
      }
    }
    if (weakest === -1) {
      // A very short side is a rounded corner seen as two: keep only its sharper end.
      const sides = vertices.map((_, index) => distance(at(index), at(index + 1)));
      const longest = Math.max(...sides);
      const shortest = sides.indexOf(Math.min(...sides));
      if (sides[shortest]! < MIN_SIDE_FRACTION * longest) {
        const turnA = turningAngle(at(shortest - 1), at(shortest), at(shortest + 1));
        const turnB = turningAngle(at(shortest), at(shortest + 1), at(shortest + 2));
        weakest = turnA < turnB ? shortest : (shortest + 1) % count;
      }
    }
    if (weakest !== -1) {
      vertices = vertices.filter((_, index) => index !== weakest);
      changed = true;
    }
  }
  return vertices;
}

/**
 * Refines corners as intersections of least-squares lines through each side's samples (leaving
 * out the samples near the corners, which a hand rounds off).
 */
function refineCorners(loop: readonly Vec2[], vertices: readonly number[]): Vec2[] {
  const count = vertices.length;
  const sides = vertices.map((from, index) => {
    const to = vertices[(index + 1) % count]!;
    const span = (to - from + loop.length) % loop.length;
    const trim = Math.floor(span * CORNER_TRIM);
    const points: Vec2[] = [];
    for (let step = trim; step <= span - trim; step += 1) {
      points.push(loop[(from + step) % loop.length]!);
    }
    return points.length >= 2 ? fitLine(points) : fitLine([loop[from]!, loop[to]!]);
  });
  return vertices.map((vertex, index) => {
    const before = sides[(index - 1 + count) % count]!;
    const after = sides[index]!;
    const corner = intersectLines(before.center, before.direction, after.center, after.direction);
    const rough = loop[vertex]!;
    // Nearly parallel neighbours intersect far away: keep the rough corner instead.
    return corner !== null && distance(corner, rough) < 0.25 * boundingDiagonal(loop)
      ? corner
      : rough;
  });
}

function isSimplePolygon(polygon: readonly Vec2[]): boolean {
  const count = polygon.length;
  for (let i = 0; i < count; i += 1) {
    for (let j = i + 2; j < count; j += 1) {
      if (i === 0 && j === count - 1) {
        continue; // adjacent through the closing edge
      }
      if (
        segmentsIntersect(
          polygon[i]!,
          polygon[(i + 1) % count]!,
          polygon[j]!,
          polygon[(j + 1) % count]!,
        )
      ) {
        return false;
      }
    }
  }
  return true;
}

function polygonError(loop: readonly Vec2[], polygon: readonly Vec2[], size: number): number {
  const distances = loop.map((point) => {
    let nearest = Infinity;
    for (let index = 0; index < polygon.length; index += 1) {
      nearest = Math.min(
        nearest,
        distanceToSegment(point, polygon[index]!, polygon[(index + 1) % polygon.length]!),
      );
    }
    return nearest;
  });
  return rms(distances) / size;
}

/**
 * How concentrated the turning is at each corner: the outline's turning within a window around
 * the vertex divided by the polygon's exterior angle there (1 = all of it).
 */
function cornerness(
  loop: readonly Vec2[],
  vertices: readonly number[],
  corners: readonly Vec2[],
): number[] {
  const count = vertices.length;
  const total = loop.length;
  const at = (index: number) => loop[((index % total) + total) % total]!;
  return vertices.map((vertex, index) => {
    const previous = vertices[(index - 1 + count) % count]!;
    const next = vertices[(index + 1) % count]!;
    const span = Math.min((vertex - previous + total) % total, (next - vertex + total) % total);
    const window = Math.max(2, Math.round(span * CORNER_WINDOW));
    let local = 0;
    for (let offset = -window; offset <= window; offset += 1) {
      local += signedTurn(at(vertex + offset - 1), at(vertex + offset), at(vertex + offset + 1));
    }
    const exterior = turningAngle(
      corners[(index - 1 + count) % count]!,
      corners[index]!,
      corners[(index + 1) % count]!,
    );
    return exterior > 0 ? Math.min(1, Math.abs(local) / exterior) : 0;
  });
}

/** Interior angles of a polygon (radians), assuming it is simple. */
function interiorAngles(polygon: readonly Vec2[]): number[] {
  const count = polygon.length;
  return polygon.map(
    (point, index) =>
      Math.PI -
      turningAngle(polygon[(index - 1 + count) % count]!, point, polygon[(index + 1) % count]!),
  );
}

function recognizePolygon(
  loop: readonly Vec2[],
  thresholds: RecognitionThresholds,
  viewRotation: number,
): Recognition | null {
  const size = boundingDiagonal(loop);
  let vertices = findVertices(loop, size);
  if (vertices.length < 3 || vertices.length > MAX_POLYGON_VERTICES) {
    return null;
  }
  let corners = refineCorners(loop, vertices);
  // Refinement can straighten a corner, or pull the two halves of a rounded corner together:
  // drop such vertices and refine again.
  while (corners.length > 3) {
    const count = corners.length;
    const turns = corners.map((corner, index) =>
      turningAngle(corners[(index - 1 + count) % count]!, corner, corners[(index + 1) % count]!),
    );
    const sides = corners.map((corner, index) => distance(corner, corners[(index + 1) % count]!));
    let drop = -1;
    const weakest = turns.indexOf(Math.min(...turns));
    if (turns[weakest]! < MIN_CORNER_TURN) {
      drop = weakest;
    } else {
      const shortest = sides.indexOf(Math.min(...sides));
      if (sides[shortest]! < MIN_SIDE_FRACTION * Math.max(...sides)) {
        const next = (shortest + 1) % count;
        drop = turns[shortest]! < turns[next]! ? shortest : next;
      }
    }
    if (drop === -1) {
      break;
    }
    vertices = vertices.filter((_, index) => index !== drop);
    corners = refineCorners(loop, vertices);
  }
  const sharpness = cornerness(loop, vertices, corners);
  if (
    sharpness.reduce((sum, value) => sum + value, 0) / sharpness.length < MIN_CORNERNESS ||
    Math.min(...sharpness) < MIN_VERTEX_CORNERNESS
  ) {
    return null; // the outline turns gradually: a curve, not a polygon
  }
  if (
    !isSimplePolygon(corners) ||
    Math.abs(polygonArea(corners)) < MIN_THICKNESS * size * size ||
    interiorAngles(corners).some((angle) => angle < 12 * DEG)
  ) {
    return null;
  }

  if (corners.length === 4) {
    const rectangle = fitRectangle(corners, thresholds, viewRotation);
    if (rectangle !== null) {
      const error = polygonError(loop, boxCorners(rectangle), size);
      return {
        kind: 'rectangle',
        label: 'Rectangle',
        shape: rectangle,
        error,
        score: error / thresholds.polygon,
      };
    }
  }
  const error = polygonError(loop, corners, size);
  return {
    kind: corners.length === 3 ? 'triangle' : 'polygon',
    label: polygonLabel(corners.length),
    shape: { kind: 'polygon', points: corners },
    error,
    score: error / thresholds.polygon,
  };
}

/**
 * The rectangle best matching a quadrilateral whose angles are all within the tolerance of 90°:
 * its orientation is the circular mean of the four side directions (taken modulo 90°, by
 * averaging 4θ), and its extent comes from the corners projected onto those axes.
 */
function fitRectangle(
  corners: readonly Vec2[],
  thresholds: RecognitionThresholds,
  viewRotation: number,
): BoxShape | null {
  if (
    interiorAngles(corners).some((angle) => Math.abs(angle - Math.PI / 2) > thresholds.rightAngle)
  ) {
    return null;
  }
  let sumX = 0;
  let sumY = 0;
  corners.forEach((corner, index) => {
    const next = corners[(index + 1) % corners.length]!;
    const angle = Math.atan2(next.y - corner.y, next.x - corner.x);
    const weight = distance(corner, next);
    sumX += Math.cos(4 * angle) * weight;
    sumY += Math.sin(4 * angle) * weight;
  });
  const rotation = snapAngle(Math.atan2(sumY, sumX) / 4, viewRotation, thresholds.snap);
  const u = { x: Math.cos(rotation), y: Math.sin(rotation) };
  const v = { x: -u.y, y: u.x };
  const along = corners.map((corner) => corner.x * u.x + corner.y * u.y);
  const across = corners.map((corner) => corner.x * v.x + corner.y * v.y);
  // Opposite sides are averaged: sort the four projections and pair the outer two of each side.
  const sortedU = [...along].sort((a, b) => a - b);
  const sortedV = [...across].sort((a, b) => a - b);
  const minU = (sortedU[0]! + sortedU[1]!) / 2;
  const maxU = (sortedU[2]! + sortedU[3]!) / 2;
  const minV = (sortedV[0]! + sortedV[1]!) / 2;
  const maxV = (sortedV[2]! + sortedV[3]!) / 2;
  const cu = (minU + maxU) / 2;
  const cv = (minV + maxV) / 2;
  return {
    kind: 'rectangle',
    center: { x: u.x * cu + v.x * cv, y: u.y * cu + v.y * cv },
    halfWidth: (maxU - minU) / 2,
    halfHeight: (maxV - minV) / 2,
    rotation,
  };
}
