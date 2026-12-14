import { describe, expect, it } from 'vitest';
import { DrawingEngine } from '../engine/drawingEngine';
import type { StrokeStyle } from '../engine/types';
import { DEFAULT_REGION } from '../gestures/interactionRegion';
import { IDENTITY_SIMILARITY, type Similarity } from '../math/similarity';
import type { Vec2 } from '../math/vec2';
import type { EraserMode, ToolId } from '../state/tools';
import type { SequenceStep } from '../test/gestureFixtures';
import { PEN_STYLE, sequentialIds } from '../test/fixtures';
import { gesturePlayback } from '../test/gesturePlayback';
import { panView } from '../view/viewTransform';
import { HandInputController, type HandCanvasCursor } from './handInput';
import { InputLock } from './inputLock';

const ERASER_STYLE: StrokeStyle = { brush: 'eraser', color: '#000000', width: 20, opacity: 1 };

interface SetupOptions {
  readonly tool?: ToolId;
  readonly eraserMode?: EraserMode;
  readonly lock?: InputLock;
}

/** A real engine and session; the view is identity, so world coordinates equal viewport px. */
function setup(options: SetupOptions = {}) {
  const engine = new DrawingEngine({ createId: sequentialIds() });
  let view: Similarity = IDENTITY_SIMILARITY;
  const playback = gesturePlayback();
  const controller = new HandInputController({
    context: {
      engine,
      view: {
        getView: () => view,
        panBy: (dx, dy) => {
          view = panView(view, dx, dy);
        },
        zoomBy: () => undefined,
        rotateBy: () => undefined,
      },
    },
    getTool: () => options.tool ?? 'pen',
    getStyle: () => PEN_STYLE,
    getEraserStyle: () => ERASER_STYLE,
    getEraserMode: () => options.eraserMode ?? 'pixel',
    getViewport: () => ({ width: 1280, height: 720 }),
    ...(options.lock === undefined ? {} : { lock: options.lock }),
  });
  const log: { time: number; cursor: HandCanvasCursor | null }[] = [];
  playback.session.frame.subscribe((frame) => {
    controller.update(frame, { mirror: true, region: DEFAULT_REGION });
    if (frame !== null) {
      log.push({ time: frame.timestamp, cursor: controller.cursor.get() });
    }
  });
  const cursorAt = (time: number): Vec2 =>
    log.find((entry) => Math.abs(entry.time - time) < 1)!.cursor!.local;
  return { engine, controller, playback, log, cursorAt, view: () => view };
}

const A = { x: 0.56, y: 0.8 };
const B = { x: 0.44, y: 0.8 };

describe('HandInputController', () => {
  it('draws one smooth stroke while pinching, starting where the pinch started', () => {
    const lock = new InputLock();
    const { engine, playback, cursorAt, log } = setup({ lock });
    playback.play([
      { pose: 'point', durationMs: 300, from: A },
      { pose: 'pinch', durationMs: 600, to: B },
      { pose: 'point', durationMs: 300 },
    ]);
    const strokes = engine.document.strokes;
    expect(strokes).toHaveLength(1);
    const stroke = strokes[0]!;
    expect(stroke.brush).toBe('pen');
    // Back-dated: the stroke starts at the cursor of the first pinch frame, not 40 ms later.
    expect(stroke.points[0]!.x).toBeCloseTo(cursorAt(300).x, 6);
    expect(stroke.points[0]!.y).toBeCloseTo(cursorAt(300).y, 6);
    // Densified through the conditioner: far more points than the ~18 pinch frames.
    expect(stroke.points.length).toBeGreaterThan(60);
    // Mirror: moving the hand towards camera-left (the subject's right) draws to the right.
    expect(stroke.points.at(-1)!.x).toBeGreaterThan(stroke.points[0]!.x);
    expect(lock.owner).toBeNull();
    expect(log.some((entry) => entry.cursor?.state === 'drawing')).toBe(true);
    expect(log.some((entry) => (entry.cursor?.tail.length ?? 0) > 0)).toBe(true);
  });

  it('drops the hook drawn while the pinch opens', () => {
    const { engine, playback, cursorAt } = setup();
    playback.play([
      { pose: 'point', durationMs: 300, from: A },
      { pose: 'pinch', durationMs: 400, to: B },
      // The fingers open while the hand keeps moving: still drawing, but tentative.
      { pose: 'loose-pinch', durationMs: 100, to: { x: 0.4, y: 0.75 } },
      { pose: 'point', durationMs: 300 },
    ]);
    const stroke = engine.document.strokes[0]!;
    const lastFirm = cursorAt(666.7);
    expect(stroke.points.at(-1)!.x).toBeCloseTo(lastFirm.x, 6);
    expect(stroke.points.at(-1)!.y).toBeCloseTo(lastFirm.y, 6);
  });

  it('erases with two fingers, with the eraser settings, after the hold', () => {
    const { engine, playback, cursorAt, log } = setup();
    playback.play([
      { pose: 'point', durationMs: 200, from: A },
      { pose: 'two-finger', durationMs: 600, to: B },
      { pose: 'point', durationMs: 300 },
    ]);
    const [stroke] = engine.document.strokes;
    expect(stroke).toMatchObject({ brush: 'eraser', width: 20 });
    const progress = log.map((entry) => entry.cursor?.hold?.progress).filter((value) => value);
    expect(progress.length).toBeGreaterThan(2);
    // Not back-dated: erasing starts where the hold completed.
    const begin = log.find((entry) => entry.cursor?.state === 'erasing')!;
    expect(stroke!.points[0]!.x).toBeCloseTo(cursorAt(begin.time).x, 6);
    expect(begin.cursor!.tool).toBe('eraser');
  });

  it('removes whole strokes in stroke-eraser mode', () => {
    const { engine, playback } = setup({ eraserMode: 'stroke' });
    const path: SequenceStep[] = [
      { pose: 'point', durationMs: 300, from: A },
      { pose: 'pinch', durationMs: 500, to: B },
      { pose: 'point', durationMs: 300, to: A },
      { pose: 'two-finger', durationMs: 900, to: B },
      { pose: 'point', durationMs: 300 },
    ];
    playback.play(path);
    expect(engine.document.strokes).toHaveLength(0);
    expect(engine.history.canUndo).toBe(true);
  });

  it('pans with a fist, following the palm like grabbing the canvas', () => {
    const { playback, view } = setup();
    playback.play([
      { pose: 'open-palm', durationMs: 200, from: A },
      { pose: 'fist', durationMs: 600, to: B },
      { pose: 'open-palm', durationMs: 300 },
    ]);
    // The hand moved 0.12 image widths to camera-left: the subject's right, so the canvas moves
    // right. The full move maps to 0.12 / 0.7 × 1280 ≈ 219 px; the hold and filter take some.
    expect(view().tx).toBeGreaterThan(120);
    expect(view().tx).toBeLessThan(220);
    expect(Math.abs(view().ty)).toBeLessThan(2);
  });

  describe('tracking loss', () => {
    const withGap = (gapMs: number): SequenceStep[] => [
      { pose: 'point', durationMs: 300, from: A },
      { pose: 'pinch', durationMs: 300, to: { x: 0.5, y: 0.8 } },
      { pose: null, durationMs: gapMs },
      { pose: 'pinch', durationMs: 300, to: B },
      { pose: 'point', durationMs: 300 },
    ];

    it('continues the stroke across a gap of a frame or two', () => {
      const { engine, playback } = setup();
      playback.play(withGap(66.7));
      expect(engine.document.strokes).toHaveLength(1);
    });

    it('splits the stroke at a longer gap: no line is drawn across it', () => {
      const { engine, playback } = setup();
      playback.play(withGap(300));
      expect(engine.document.strokes).toHaveLength(2);
    });

    it('needs a fresh pinch after an extended loss', () => {
      const { engine, playback, log } = setup();
      playback.play(withGap(700));
      expect(engine.document.strokes).toHaveLength(1);
      expect(log.some((entry) => entry.cursor?.blocked === 'rearm')).toBe(true);
    });

    it('commits the stroke when tracking stops mid-stroke', () => {
      const { engine, playback, controller } = setup();
      playback.play([
        { pose: 'point', durationMs: 300, from: A },
        { pose: 'pinch', durationMs: 400, to: B },
      ]);
      expect(engine.isDrawing).toBe(true);
      playback.session.stopPlayback();
      expect(engine.isDrawing).toBe(false);
      expect(engine.document.strokes).toHaveLength(1);
      expect(controller.cursor.get()).toBeNull();
    });
  });

  it('acts as the current tool: a pinch drags out a rectangle', () => {
    const { engine, playback } = setup({ tool: 'rectangle' });
    playback.play([
      { pose: 'point', durationMs: 300, from: A },
      { pose: 'pinch', durationMs: 500, to: { x: 0.46, y: 0.7 } },
      { pose: 'point', durationMs: 300 },
    ]);
    expect(engine.document.strokes).toHaveLength(1);
    expect(engine.document.strokes[0]!.shape?.kind).toBe('rectangle');
  });

  it('leaves the canvas to the mouse while the mouse holds it', () => {
    const lock = new InputLock();
    lock.acquire('pointer');
    const { engine, playback, log } = setup({ lock });
    playback.play([
      { pose: 'point', durationMs: 300, from: A },
      { pose: 'pinch', durationMs: 400, to: B },
      { pose: 'point', durationMs: 300 },
    ]);
    expect(engine.document.strokes).toHaveLength(0);
    expect(log.some((entry) => entry.cursor?.busy === true)).toBe(true);
    expect(lock.owner).toBe('pointer');
  });

  it('does nothing while hand control is switched off', () => {
    const { engine, playback, log } = setup();
    playback.session.setGestureSettings({ enabled: false });
    playback.play([
      { pose: 'point', durationMs: 300, from: A },
      { pose: 'pinch', durationMs: 400, to: B },
      { pose: 'point', durationMs: 300 },
    ]);
    expect(engine.document.strokes).toHaveLength(0);
    expect(log.every((entry) => entry.cursor === null)).toBe(true);
  });
});
