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
import { panView, screenToWorld, worldToScreen } from '../view/viewTransform';
import type { ControlMode } from '../gestures/gestures';
import { HandInputController, type HandCanvasCursor } from './handInput';
import { InputLock } from './inputLock';
import type { MenuSource, MenuState } from './radialMenu';

const ERASER_STYLE: StrokeStyle = { brush: 'eraser', color: '#000000', width: 20, opacity: 1 };

interface SetupOptions {
  readonly tool?: ToolId;
  readonly eraserMode?: EraserMode;
  readonly lock?: InputLock;
  /** AR mode: map the whole camera image onto this screen rectangle. */
  readonly imageRect?: { x: number; y: number; width: number; height: number };
}

/** Four directions: up, right (stays open), down (nested level), left. */
function stubMenu(activated: string[]): MenuSource {
  return {
    root: () => [
      { id: 'up', label: 'Up' },
      { id: 'right', label: 'Right', keepOpen: true },
      { id: 'down', label: 'Down', children: () => [{ id: 'inner', label: 'Inner' }] },
      { id: 'left', label: 'Left' },
    ],
    activate: (id) => {
      activated.push(id);
    },
  };
}

/** A real engine and session; the view is identity, so world coordinates equal viewport px. */
function setup(options: SetupOptions = {}) {
  const engine = new DrawingEngine({ createId: sequentialIds() });
  let view: Similarity = IDENTITY_SIMILARITY;
  const playback = gesturePlayback();
  let size = 8;
  const activated: string[] = [];
  const modes: ControlMode[] = [];
  const menus: (MenuState | null)[] = [];
  let cleared = 0;
  let accepted = 0;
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
    setView: (next) => {
      view = next;
    },
    getBrushSize: () => size,
    setBrushSize: (next) => {
      size = Math.min(Math.max(Math.round(next), 1), 48);
    },
    menu: stubMenu(activated),
    canClear: () => engine.document.strokes.length > 0,
    clear: () => {
      cleared += 1;
      engine.clear();
    },
    setMode: (mode) => {
      modes.push(mode);
      playback.session.setControlMode(mode);
    },
    onAccept: () => {
      accepted += 1;
    },
    ...(options.lock === undefined ? {} : { lock: options.lock }),
  });
  controller.menu.state.subscribe((state) => {
    menus.push(state);
  });
  const log: { time: number; cursor: HandCanvasCursor | null; tip: Vec2 | null }[] = [];
  playback.session.frame.subscribe((frame) => {
    controller.update(frame, {
      mirror: true,
      region: DEFAULT_REGION,
      twoHandRotation: true,
      ...(options.imageRect === undefined ? {} : { imageRect: options.imageRect }),
    });
    if (frame !== null) {
      log.push({
        time: frame.timestamp,
        cursor: controller.cursor.get(),
        tip: frame.hands[0]?.cursor.filtered ?? null,
      });
    }
  });
  const cursorAt = (time: number): Vec2 =>
    log.find((entry) => Math.abs(entry.time - time) < 1)!.cursor!.local;
  return {
    engine,
    controller,
    playback,
    log,
    cursorAt,
    view: () => view,
    size: () => size,
    activated,
    modes,
    menus,
    cleared: () => cleared,
    accepted: () => accepted,
  };
}

const A = { x: 0.56, y: 0.8 };
const B = { x: 0.44, y: 0.8 };

describe('HandInputController', () => {
  it('maps the whole camera image onto the AR image rectangle, so the cursor is on the finger', () => {
    const imageRect = { x: 100, y: 50, width: 640, height: 360 };
    const { playback, log } = setup({ imageRect });
    playback.play([{ pose: 'point', durationMs: 300, from: A, to: B }]);
    const samples = log.filter((entry) => entry.cursor !== null && entry.tip !== null);
    expect(samples.length).toBeGreaterThan(5);
    for (const { cursor, tip } of samples) {
      // Mirrored: camera x is flipped before mapping, as the backdrop video is.
      expect(cursor!.local.x).toBeCloseTo(imageRect.x + (1 - tip!.x) * imageRect.width, 6);
      expect(cursor!.local.y).toBeCloseTo(imageRect.y + tip!.y * imageRect.height, 6);
    }
  });

  it('accepts a shape suggestion with a held thumbs up when no prompt is open', () => {
    const { playback, accepted, engine } = setup();
    playback.session.setAcceptGesture(true);
    playback.play([
      { pose: 'point', durationMs: 300, from: A },
      { pose: 'thumbs-up', durationMs: 700 },
      { pose: 'point', durationMs: 300 },
    ]);
    expect(accepted()).toBe(1);
    expect(engine.document.strokes).toHaveLength(0);

    const other = setup();
    other.playback.play([
      { pose: 'point', durationMs: 300, from: A },
      { pose: 'thumbs-up', durationMs: 700 },
    ]);
    expect(other.accepted()).toBe(0);
  });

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

describe('HandInputController: two hands', () => {
  // The right hand (drawing) appears at the left of the camera image.
  const R0 = { x: 0.42, y: 0.8 };
  const L0 = { x: 0.6, y: 0.8 };

  it('pans, zooms and rotates with both hands pinching, and draws nothing', () => {
    const { engine, playback, view, log } = setup();
    playback.play([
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
    expect(engine.document.strokes).toHaveLength(0);
    expect(engine.getSnapshot().canUndo).toBe(false);
    // The canvas stays pinned to the pinches: the zoom is the change in their distance, and the
    // world point between them stays between them.
    const moving = log.filter((entry) => entry.cursor?.state === 'transforming');
    const first = moving[0]!.cursor!;
    const last = moving.at(-1)!.cursor!;
    const span = (cursor: HandCanvasCursor) =>
      Math.hypot(
        cursor.local.x - cursor.secondary!.local.x,
        cursor.local.y - cursor.secondary!.local.y,
      );
    const middle = (cursor: HandCanvasCursor) => ({
      x: (cursor.local.x + cursor.secondary!.local.x) / 2,
      y: (cursor.local.y + cursor.secondary!.local.y) / 2,
    });
    expect(span(last) / span(first)).toBeGreaterThan(1.5);
    expect(view().scale).toBeCloseTo(span(last) / span(first), 6);
    const pinned = worldToScreen(view(), screenToWorld(IDENTITY_SIMILARITY, middle(first)));
    expect(pinned.x).toBeCloseTo(middle(last).x, 6);
    expect(pinned.y).toBeCloseTo(middle(last).y, 6);
    // Hands level throughout: inside the rotation dead zone.
    expect(view().rotation).toBe(0);
  });

  it('discards a stroke that was the start of a two-hand pinch', () => {
    const { engine, playback } = setup();
    playback.play([
      { pose: 'point', durationMs: 300, from: R0, second: { pose: 'point', from: L0 } },
      {
        pose: 'pinch',
        durationMs: 100,
        from: R0,
        to: { x: 0.4, y: 0.79 },
        second: { pose: 'point', from: L0 },
      },
      { pose: 'pinch', durationMs: 400, second: { pose: 'pinch', from: L0 } },
      { pose: 'point', durationMs: 300, second: { pose: 'point', from: L0 } },
    ]);
    expect(engine.document.strokes).toHaveLength(0);
    expect(engine.getSnapshot().canUndo).toBe(false);
  });

  it('keeps a stroke when the other hand pinches well after it started', () => {
    const { engine, playback } = setup();
    playback.play([
      { pose: 'point', durationMs: 300, from: R0, second: { pose: 'point', from: L0 } },
      {
        pose: 'pinch',
        durationMs: 600,
        from: R0,
        to: { x: 0.36, y: 0.75 },
        second: { pose: 'point', from: L0 },
      },
      { pose: 'pinch', durationMs: 300, second: { pose: 'pinch', from: L0 } },
      { pose: 'point', durationMs: 300, second: { pose: 'point', from: L0 } },
    ]);
    expect(engine.document.strokes).toHaveLength(1);
  });

  it('keeps both roles while the hands cross during a transform', () => {
    const { engine, playback, log } = setup();
    playback.play([
      { pose: 'point', durationMs: 300, from: R0, second: { pose: 'point', from: L0 } },
      { pose: 'pinch', durationMs: 200, from: R0, second: { pose: 'pinch', from: L0 } },
      // The hands swap sides, passing each other (slightly apart vertically).
      {
        pose: 'pinch',
        durationMs: 1200,
        from: R0,
        to: { x: 0.62, y: 0.78 },
        second: { pose: 'pinch', from: L0, to: { x: 0.4, y: 0.84 } },
      },
      { pose: 'pinch', durationMs: 200, second: { pose: 'pinch', from: { x: 0.4, y: 0.84 } } },
    ]);
    const states = log.map((entry) => entry.cursor?.state);
    const first = states.indexOf('transforming');
    expect(first).toBeGreaterThan(0);
    // One continuous transform: never interrupted, never a stroke.
    expect(states.slice(first).every((state) => state === 'transforming')).toBe(true);
    expect(engine.document.strokes).toHaveLength(0);
  });

  it('changes the brush size with the other hand pinching and moving up or down', () => {
    const { engine, playback, size, log } = setup();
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
    expect(engine.document.strokes).toHaveLength(0);
    expect(size()).toBeGreaterThan(12);
    expect(
      log.some((entry) => entry.cursor?.state === 'adjusting' && entry.cursor.size !== null),
    ).toBe(true);
  });
});

/** The prompt kinds shown, in order (each change once; closing is null). */
function promptChanges(controller: HandInputController): (string | null)[] {
  const changes: (string | null)[] = [];
  let last: string | null = null;
  controller.prompt.subscribe((prompt) => {
    const kind = prompt?.kind ?? null;
    if (kind !== last) {
      changes.push(kind);
      last = kind;
    }
  });
  return changes;
}

describe('HandInputController: menu and clear', () => {
  const C = { x: 0.5, y: 0.8 };
  const UP = { x: 0.5, y: 0.7 };

  it('opens the menu with a held open palm and chooses by pointing and pinching', () => {
    const { engine, playback, controller, activated, menus, modes } = setup();
    playback.play([
      { pose: 'open-palm', durationMs: 1000, from: C },
      { pose: 'point', durationMs: 400, from: C, to: UP },
      { pose: 'pinch', durationMs: 300 },
      { pose: 'point', durationMs: 300 },
    ]);
    const opened = menus.find((state) => state !== null)!;
    expect(opened.items).toHaveLength(4);
    expect(menus.some((state) => state?.target === 0)).toBe(true);
    expect(activated).toEqual(['up']);
    expect(controller.menu.isOpen).toBe(false);
    expect(modes).toEqual(['menu', 'normal']);
    // The pinch that chose did not draw.
    expect(engine.document.strokes).toHaveLength(0);
  });

  it('needs a fresh pinch to draw after choosing', () => {
    const { engine, playback, activated } = setup();
    playback.play([
      { pose: 'open-palm', durationMs: 1000, from: C },
      { pose: 'point', durationMs: 400, from: C, to: UP },
      { pose: 'pinch', durationMs: 500 },
      { pose: 'point', durationMs: 300 },
      { pose: 'pinch', durationMs: 400, to: { x: 0.45, y: 0.7 } },
      { pose: 'point', durationMs: 200 },
    ]);
    expect(activated).toEqual(['up']);
    expect(engine.document.strokes).toHaveLength(1);
  });

  it('closes the menu when the hand leaves', () => {
    const { playback, controller, menus } = setup();
    playback.play([
      { pose: 'open-palm', durationMs: 1000, from: C },
      { pose: null, durationMs: 1000 },
    ]);
    expect(menus.some((state) => state !== null)).toBe(true);
    expect(controller.menu.isOpen).toBe(false);
  });

  it('asks before clearing with two open palms, and clears on a held thumbs up', () => {
    const { engine, playback, controller, menus, cleared } = setup();
    const prompts = promptChanges(controller);
    playback.play([
      { pose: 'point', durationMs: 300, from: { x: 0.42, y: 0.8 } },
      { pose: 'pinch', durationMs: 400, to: { x: 0.38, y: 0.75 } },
      { pose: 'point', durationMs: 300, second: { pose: 'point', from: { x: 0.6, y: 0.8 } } },
      {
        pose: 'open-palm',
        durationMs: 1300,
        second: { pose: 'open-palm', from: { x: 0.6, y: 0.8 } },
      },
      { pose: 'thumbs-up', durationMs: 700, second: { pose: 'point', from: { x: 0.6, y: 0.8 } } },
      { pose: 'point', durationMs: 200 },
    ]);
    expect(prompts).toEqual(['clear', null]);
    expect(cleared()).toBe(1);
    expect(engine.document.strokes).toHaveLength(0);
    // Two open palms never open the menu on the way.
    expect(menus.every((state) => state === null)).toBe(true);
  });

  it('cancels the clear with a held fist', () => {
    const { engine, playback, controller, cleared } = setup();
    const prompts = promptChanges(controller);
    const left = { x: 0.6, y: 0.8 };
    playback.play([
      { pose: 'point', durationMs: 300, from: { x: 0.42, y: 0.8 } },
      { pose: 'pinch', durationMs: 400, to: { x: 0.38, y: 0.75 } },
      { pose: 'point', durationMs: 300, second: { pose: 'point', from: left } },
      { pose: 'open-palm', durationMs: 1300, second: { pose: 'open-palm', from: left } },
      { pose: 'fist', durationMs: 700, second: { pose: 'point', from: left } },
      { pose: 'point', durationMs: 300, second: { pose: 'point', from: left } },
    ]);
    expect(prompts).toEqual(['clear', null]);
    expect(cleared()).toBe(0);
    expect(engine.document.strokes).toHaveLength(1);
  });

  it('says when there is nothing to clear, without asking', () => {
    const { playback, controller, modes } = setup();
    const prompts = promptChanges(controller);
    playback.play([
      {
        pose: 'open-palm',
        durationMs: 1300,
        from: { x: 0.42, y: 0.8 },
        second: { pose: 'open-palm', from: { x: 0.6, y: 0.8 } },
      },
      { pose: 'point', durationMs: 1700, second: { pose: 'point', from: { x: 0.6, y: 0.8 } } },
    ]);
    expect(prompts).toEqual(['nothing-to-clear', null]);
    expect(modes).toEqual([]);
  });
});
