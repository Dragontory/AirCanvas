import { describe, expect, it } from 'vitest';
import type { StrokeStyle } from '../engine/types';
import { DEFAULT_REGION } from '../gestures/interactionRegion';
import { HandInputController, type HandCanvasCursor } from '../input/handInput';
import { InputLock } from '../input/inputLock';
import type { ToolId } from '../state/tools';
import { PEN_STYLE, sequentialIds } from '../test/fixtures';
import { gesturePlayback } from '../test/gesturePlayback';
import { depthOf } from './orbitView';
import { SpatialEngine } from './spatialEngine';
import { spatialHandOptions, spatialViewController } from './spatialHands';
import { createSpatialStore } from './spatialStore';

const ERASER_STYLE: StrokeStyle = { brush: 'eraser', color: '#000000', width: 20, opacity: 1 };
const A = { x: 0.56, y: 0.8 };
const B = { x: 0.44, y: 0.8 };
const R0 = { x: 0.42, y: 0.8 };
const L0 = { x: 0.6, y: 0.8 };

/** The 3D wiring of the viewport, with a real engine and store, driven by synthetic hands. */
function setup(tool: ToolId = 'pen') {
  const engine = new SpatialEngine({ createId: sequentialIds('tube') });
  const store = createSpatialStore();
  store.getState().setViewport({ width: 1280, height: 720 });
  const lock = new InputLock();
  const playback = gesturePlayback();
  const controller = new HandInputController({
    ...spatialHandOptions({ engine, view: spatialViewController(store) }, store),
    getTool: () => tool,
    getStyle: () => PEN_STYLE,
    getEraserStyle: () => ERASER_STYLE,
    getEraserMode: () => 'stroke',
    getViewport: () => store.getState().viewport,
    getBrushSize: () => 8,
    setBrushSize: () => undefined,
    menu: { root: () => [], activate: () => undefined },
    canClear: () => engine.canClear(),
    clear: () => {
      engine.clear();
    },
    setMode: (mode) => {
      playback.session.setControlMode(mode);
    },
    lock,
  });
  const log: (HandCanvasCursor | null)[] = [];
  playback.session.frame.subscribe((frame) => {
    controller.update(frame, { mirror: true, region: DEFAULT_REGION, twoHandRotation: true });
    if (frame !== null) {
      log.push(controller.cursor.get());
    }
  });
  return { engine, store, playback, lock, log };
}

describe('hand gestures in 3D', () => {
  it('draws a tube on the drawing plane with a pinch', () => {
    const { engine, store, playback, lock } = setup();
    playback.play([
      { pose: 'point', durationMs: 300, from: A },
      { pose: 'pinch', durationMs: 600, to: B },
      { pose: 'point', durationMs: 300 },
    ]);
    expect(engine.strokes).toHaveLength(1);
    const stroke = engine.strokes[0]!;
    expect(stroke.points.length).toBeGreaterThan(30);
    // Depth 0, default camera: every sample lies on the plane through the target (z = 0).
    for (const point of stroke.points) {
      expect(point.z).toBeCloseTo(0, 6);
    }
    // Mirrored like the 2D canvas: moving towards camera-left draws to the right (+x).
    expect(stroke.points.at(-1)!.x).toBeGreaterThan(stroke.points[0]!.x);
    expect(stroke.width).toBeCloseTo(PEN_STYLE.width / 100, 9);
    expect(lock.owner).toBeNull();
    expect(store.getState().depth).toBe(0);
  });

  it('draws farther away after the depth is moved, at the same screen position', () => {
    const near = setup();
    const far = setup();
    far.store.getState().setDepth(4);
    for (const { playback } of [near, far]) {
      playback.play([
        { pose: 'point', durationMs: 300, from: A },
        { pose: 'pinch', durationMs: 400, to: B },
        { pose: 'point', durationMs: 300 },
      ]);
    }
    const view = near.store.getState().view;
    const nearDepth = depthOf(view, near.engine.strokes[0]!.points[0]!);
    const farDepth = depthOf(view, far.engine.strokes[0]!.points[0]!);
    expect(farDepth - nearDepth).toBeCloseTo(4, 1);
  });

  it('sets the drawing depth with the other hand pinching and moving up', () => {
    const { engine, store, playback, log } = setup();
    playback.play([
      { pose: 'point', durationMs: 300, from: R0, second: { pose: 'point', from: L0 } },
      { pose: 'point', durationMs: 400, second: { pose: 'pinch', from: L0 } },
      {
        pose: 'point',
        durationMs: 600,
        second: { pose: 'pinch', from: L0, to: { x: 0.6, y: 0.65 } },
      },
      { pose: 'point', durationMs: 300, second: { pose: 'point', from: { x: 0.6, y: 0.65 } } },
    ]);
    expect(engine.strokes).toHaveLength(0);
    // Up moves the plane away: over a quarter of the view height, about DEPTH_PER_RISE.
    expect(store.getState().depth).toBeGreaterThan(0.5);
    expect(
      log.some(
        (cursor) => cursor?.state === 'adjusting' && cursor.adjustHint?.startsWith('Depth +'),
      ),
    ).toBe(true);
  });

  it('orbits with a fist and with both hands pinching, drawing nothing', () => {
    const fist = setup();
    const azimuth = fist.store.getState().view.azimuth;
    fist.playback.play([
      { pose: 'open-palm', durationMs: 200, from: A },
      { pose: 'fist', durationMs: 600, to: B },
      { pose: 'open-palm', durationMs: 300 },
    ]);
    expect(fist.store.getState().view.azimuth).not.toBeCloseTo(azimuth, 2);
    expect(fist.engine.strokes).toHaveLength(0);

    const both = setup();
    const distance = both.store.getState().view.distance;
    both.playback.play([
      { pose: 'point', durationMs: 300, from: R0, second: { pose: 'point', from: L0 } },
      { pose: 'pinch', durationMs: 200, from: R0, second: { pose: 'pinch', from: L0 } },
      {
        pose: 'pinch',
        durationMs: 600,
        from: R0,
        to: { x: 0.36, y: 0.8 },
        second: { pose: 'pinch', from: L0, to: { x: 0.66, y: 0.8 } },
      },
      {
        pose: 'point',
        durationMs: 300,
        from: { x: 0.36, y: 0.8 },
        second: { pose: 'point', from: { x: 0.66, y: 0.8 } },
      },
    ]);
    // Spreading the hands zooms in: the camera comes closer.
    expect(both.store.getState().view.distance).toBeLessThan(distance * 0.9);
    expect(both.engine.strokes).toHaveLength(0);
    expect(both.engine.getSnapshot().canUndo).toBe(false);
  });

  it('erases whole strokes with two fingers', () => {
    const { engine, playback } = setup();
    playback.play([
      { pose: 'point', durationMs: 300, from: A },
      { pose: 'pinch', durationMs: 500, to: B },
      { pose: 'point', durationMs: 300, to: A },
      { pose: 'two-finger', durationMs: 900, to: B },
      { pose: 'point', durationMs: 300 },
    ]);
    expect(engine.strokes).toHaveLength(0);
    expect(engine.getSnapshot().undoLabel).toBe('Erase 3D stroke');
  });

  it('stops the turntable when drawing starts', () => {
    const { store, playback } = setup();
    store.getState().setTurntable(true);
    playback.play([
      { pose: 'point', durationMs: 300, from: A },
      { pose: 'pinch', durationMs: 300, to: B },
      { pose: 'point', durationMs: 200 },
    ]);
    expect(store.getState().turntable).toBe(false);
  });
});
