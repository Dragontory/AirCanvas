import { describe, expect, it, vi } from 'vitest';
import { vec3 } from '../math/vec3';
import { clampDepth, drawingPlane, intersectPlane, MAX_DEPTH, withDepth } from './drawingPlane';
import { DEFAULT_ORBIT_VIEW, depthOf, presetView, rayThrough, type OrbitView } from './orbitView';
import { SpatialEngine } from './spatialEngine';
import { rayHitsStroke, sceneBounds, strokesHitByRay } from './spatialGeometry';
import type { SpatialStroke, SpatialStyle } from './types';

const STYLE: SpatialStyle = { color: '#f26b5b', width: 0.1, opacity: 1 };
const VIEWPORT = { width: 1000, height: 800 };

function engineWithIds(): SpatialEngine {
  let next = 0;
  return new SpatialEngine({ createId: () => `s${(next += 1)}` });
}

function drawLine(engine: SpatialEngine, from: number, to: number, y = 0): SpatialStroke {
  engine.beginStroke(STYLE, { x: from, y, z: 0, t: 0 }, 1000);
  for (let step = 1; step <= 10; step += 1) {
    engine.addPoint({ x: from + ((to - from) * step) / 10, y, z: 0, t: step * 16 });
  }
  return engine.endStroke()!;
}

describe('drawingPlane', () => {
  it('stands upright and faces the camera while looking roughly horizontally', () => {
    const view: OrbitView = { ...DEFAULT_ORBIT_VIEW, azimuth: Math.PI / 2, elevation: 0.6 };
    const plane = drawingPlane(view, 0);
    expect(plane.orientation).toBe('vertical');
    expect(plane.normal.y).toBe(0);
    expect(plane.normal.x).toBeCloseTo(1);
    expect(plane.origin).toEqual(view.target);
  });

  it('lies flat when looking from steeply above or below', () => {
    const top = drawingPlane(presetView(DEFAULT_ORBIT_VIEW, 'top'), 0);
    expect(top.orientation).toBe('horizontal');
    expect(top.normal).toEqual(vec3(0, 1, 0));
    expect(drawingPlane(presetView(DEFAULT_ORBIT_VIEW, 'bottom'), 0).normal).toEqual(
      vec3(0, -1, 0),
    );
  });

  it('moves away from the camera for positive depth and towards it for negative', () => {
    const near = drawingPlane(DEFAULT_ORBIT_VIEW, -2);
    const far = drawingPlane(DEFAULT_ORBIT_VIEW, 3);
    const centre = { x: 500, y: 400 };
    const ray = rayThrough(DEFAULT_ORBIT_VIEW, centre, VIEWPORT);
    const nearPoint = intersectPlane(ray, near)!;
    const farPoint = intersectPlane(ray, far)!;
    expect(depthOf(DEFAULT_ORBIT_VIEW, farPoint)).toBeGreaterThan(
      depthOf(DEFAULT_ORBIT_VIEW, nearPoint),
    );
    // On the front view, the vertical plane at depth d is the plane z = −d.
    const front = presetView(DEFAULT_ORBIT_VIEW, 'front');
    const hit = intersectPlane(
      rayThrough(front, { x: 120, y: 650 }, VIEWPORT),
      drawingPlane(front, 3),
    );
    expect(hit!.z).toBeCloseTo(-3);
    expect(withDepth(drawingPlane(front, 0), front.target, 1.5).origin.z).toBeCloseTo(-1.5);
  });

  it('reports no hit for rays parallel to the plane or for a plane behind the camera', () => {
    const plane = drawingPlane(presetView(DEFAULT_ORBIT_VIEW, 'front'), 0);
    expect(intersectPlane({ origin: vec3(0, 0, 5), direction: vec3(1, 0, 0) }, plane)).toBeNull();
    expect(intersectPlane({ origin: vec3(0, 0, 5), direction: vec3(0, 0, 1) }, plane)).toBeNull();
  });

  it('clamps depth to its range', () => {
    expect(clampDepth(99)).toBe(MAX_DEPTH);
    expect(clampDepth(-99)).toBe(-MAX_DEPTH);
    expect(clampDepth(0.12345)).toBe(0.123);
  });
});

describe('SpatialEngine', () => {
  it('commits a stroke as one undo step and redoes the same object', () => {
    const engine = engineWithIds();
    const stroke = drawLine(engine, 0, 2);
    expect(stroke).toMatchObject({ id: 's1', color: '#f26b5b', width: 0.1, startedAt: 1000 });
    expect(stroke.points).toHaveLength(11);
    expect(engine.getSnapshot()).toMatchObject({
      strokeCount: 1,
      pointCount: 11,
      canUndo: true,
      undoLabel: 'Draw 3D stroke',
    });
    engine.undo();
    expect(engine.strokes).toHaveLength(0);
    engine.redo();
    expect(engine.strokes[0]).toBe(stroke);
  });

  it('skips samples closer than the minimum spacing and keeps time monotonic', () => {
    const engine = engineWithIds();
    engine.beginStroke(STYLE, { x: 0, y: 0, z: 0, t: 0 }, 0);
    engine.addPoint({ x: 0.0005, y: 0, z: 0, t: 5 });
    engine.addPoint({ x: 0.1, y: 0, z: 0, t: 3 });
    const stroke = engine.endStroke()!;
    expect(stroke.points).toHaveLength(2);
    expect(stroke.points[1]!.t).toBe(3);
  });

  it('keeps the snapshot reference-stable between discrete changes', () => {
    const engine = engineWithIds();
    const listener = vi.fn();
    engine.subscribe(listener);
    const before = engine.getSnapshot();
    expect(engine.getSnapshot()).toBe(before);
    engine.beginStroke(STYLE, { x: 0, y: 0, z: 0, t: 0 }, 0);
    expect(listener).toHaveBeenCalledTimes(1);
    engine.addPoint({ x: 1, y: 0, z: 0, t: 10 });
    expect(listener).toHaveBeenCalledTimes(1); // samples go to the live channel only
    engine.endStroke();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('erases the marked strokes in one undo step, and nothing when cancelled', () => {
    const engine = engineWithIds();
    const a = drawLine(engine, 0, 1);
    const b = drawLine(engine, 0, 1, 1);
    drawLine(engine, 0, 1, 2);
    engine.beginErase();
    engine.markErase([a.id]);
    engine.markErase([a.id, b.id]);
    expect([...engine.erasing!]).toEqual([a.id, b.id]);
    expect(engine.endErase()).toBe(2);
    expect(engine.strokes).toHaveLength(1);
    expect(engine.getSnapshot().undoLabel).toBe('Erase 3D strokes');
    engine.undo();
    expect(engine.strokes.map((stroke) => stroke.id)).toEqual(['s1', 's2', 's3']);
    engine.beginErase();
    engine.markErase([a.id]);
    engine.endErase(false);
    expect(engine.strokes).toHaveLength(3);
  });

  it('clears as one undo step, and loading replaces the scene and the history', () => {
    const engine = engineWithIds();
    drawLine(engine, 0, 1);
    drawLine(engine, 1, 2);
    engine.clear();
    expect(engine.canClear()).toBe(false);
    engine.undo();
    expect(engine.strokes).toHaveLength(2);
    const changes: string[] = [];
    engine.document.subscribe((change) => changes.push(change.type));
    engine.load([engine.strokes[0]!]);
    expect(changes).toEqual(['replace-all']);
    expect(engine.getSnapshot()).toMatchObject({ strokeCount: 1, canUndo: false, canRedo: false });
  });

  it('refuses undo while drawing, and a new stroke commits an unfinished one', () => {
    const engine = engineWithIds();
    drawLine(engine, 0, 1);
    engine.beginStroke(STYLE, { x: 0, y: 0, z: 0, t: 0 }, 0);
    engine.undo();
    expect(engine.strokes).toHaveLength(1);
    engine.beginStroke(STYLE, { x: 1, y: 0, z: 0, t: 0 }, 0);
    expect(engine.strokes).toHaveLength(2);
    engine.cancelStroke();
    expect(engine.isDrawing).toBe(false);
  });
});

describe('3D hit testing', () => {
  const view = presetView({ ...DEFAULT_ORBIT_VIEW, target: vec3(0, 0, 0) }, 'front');
  const stroke: SpatialStroke = {
    id: 'a',
    ...STYLE,
    startedAt: 0,
    points: [
      { x: -2, y: 0, z: 0, t: 0 },
      { x: 2, y: 0, z: 0, t: 10 },
    ],
  };

  it('hits a tube under the cursor and misses one beyond the tolerance', () => {
    const atLine = rayThrough(view, { x: 500, y: 400 }, VIEWPORT);
    expect(rayHitsStroke(atLine, stroke, VIEWPORT)).toBe(true);
    // 11 units away, 1 px is about 0.01 units: 30 px above the line is well outside.
    const above = rayThrough(view, { x: 500, y: 370 }, VIEWPORT);
    expect(rayHitsStroke(above, stroke, VIEWPORT)).toBe(false);
    const justAbove = rayThrough(view, { x: 500, y: 393 }, VIEWPORT);
    expect(rayHitsStroke(justAbove, stroke, VIEWPORT)).toBe(true);
  });

  it('hits single-sample strokes and lists hits in document order', () => {
    const dot: SpatialStroke = { ...stroke, id: 'dot', points: [{ x: 0, y: 0, z: 1, t: 0 }] };
    const ray = rayThrough(view, { x: 500, y: 400 }, VIEWPORT);
    expect(strokesHitByRay([dot, stroke], ray, VIEWPORT)).toEqual(['dot', 'a']);
  });

  it('bounds the scene including tube radii', () => {
    expect(sceneBounds([])).toBeNull();
    const bounds = sceneBounds([stroke])!;
    expect(bounds.min).toEqual(vec3(-2.05, -0.05, -0.05));
    expect(bounds.max).toEqual(vec3(2.05, 0.05, 0.05));
  });
});
