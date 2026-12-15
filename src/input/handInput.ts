import type { StrokeStyle } from '../engine/types';
import type { ControlEndReason, ControlEvent, HoldKind } from '../gestures/coordinator';
import type { BlockReason } from '../gestures/gestureMachine';
import type {
  CanvasAction,
  ControlMode,
  GestureKind,
  InteractionState,
} from '../gestures/gestures';
import {
  mapToViewport,
  regionRect,
  toDisplayed,
  type RegionSettings,
  type Size,
} from '../gestures/interactionRegion';
import type { Similarity } from '../math/similarity';
import type { Vec2 } from '../math/vec2';
import {
  StrokeConditioner,
  type ConditionerOptions,
  type TimedPoint,
} from '../signal/strokeConditioner';
import { createLiveValue, type LiveValue } from '../state/liveValue';
import type { EraserMode, ToolId } from '../state/tools';
import type { AnalyzedFrame, AnalyzedHand } from '../tracking/handTrackingSession';
import { DEFAULT_TWO_POINT_OPTIONS, twoPointView } from '../view/viewTransform';
import type { InputLock } from './inputLock';
import { RadialMenuController, type MenuSource } from './radialMenu';
import {
  NO_MODIFIERS,
  startToolSession,
  type InputSample,
  type ToolSession,
  type ToolSessionContext,
  type ToolSessionStart,
} from './toolSessions';

/**
 * While a gesture may be ending (the state machine marks such frames tentative), input is held
 * back and dropped if the gesture does end, which removes the hook that opening a pinch draws.
 * Input is never held back longer than this, so a loose pinch cannot lose more than this much ink.
 */
export const MAX_RETRACT_MS = 150;
/** Cursor history kept for starting a stroke where the pinch began (before confirmation). */
const HISTORY_MS = 400;
/** Hands report no pressure. */
const HAND_PRESSURE = 0.5;
/**
 * Stroke conditioning for hand strokes, in viewport pixels: densify to 2 px, and only treat turns
 * as corners between segments of at least 6 px (hand samples jitter more than a mouse).
 */
export const HAND_CONDITIONER: Partial<ConditionerOptions> = {
  maxSpacing: 2,
  minCornerSegment: 6,
};
/** Moving the second hand's pinch up by this fraction of the canvas height doubles the size. */
export const ADJUST_DOUBLING_FRACTION = 0.25;
/** A clear confirmation that is not answered closes after this long. */
export const PROMPT_TIMEOUT_MS = 10_000;
/** "Nothing to clear" is shown this long. */
export const NOTICE_MS = 1_500;
/** The menu item that asks for the clear confirmation (handled here, not by the menu source). */
export const CLEAR_MENU_ITEM = 'canvas.clear';

/**
 * What the second hand's pinch-and-move adjusts. `rise` is how far the hand moved up since the
 * adjustment began, in quarters of the canvas height (negative: down).
 */
export interface AdjustTarget {
  /** The value when the adjustment begins, or null when there is nothing to adjust. */
  begin(): number | null;
  apply(start: number, rise: number): void;
  /** Shown under the cursor while adjusting. */
  hint(): string | null;
}

/** Follows two pinching hands from where the gesture started (so nothing accumulates). */
export type TwoHandUpdate = (points: readonly [Vec2, Vec2], rotate: boolean) => void;

export interface HandInputOptions {
  /**
   * The 2D drawing and view, for the default sessions and two-hand transform. Without it (3D
   * mode supplies `startSession` and `beginTwoHand`), those defaults do nothing.
   */
  readonly context?: ToolSessionContext;
  /**
   * Starts the session for a pinch, two fingers or a fist. Defaults to the 2D tool sessions;
   * 3D mode supplies its own (strokes on the drawing plane, the 3D eraser, orbiting).
   */
  readonly startSession?: (start: ToolSessionStart) => ToolSession | null;
  /**
   * Begins a two-hand transform at `start` and returns how to follow the hands. Defaults to
   * the 2D view (pan, zoom and rotate with both pinch points pinned); null: not available.
   */
  readonly beginTwoHand?: (start: readonly [Vec2, Vec2]) => TwoHandUpdate | null;
  /** What the second hand adjusts. Defaults to the brush size (doubling per quarter height). */
  readonly adjust?: AdjustTarget;
  /** The tool a pinch acts as (read when the pinch starts). */
  readonly getTool: () => ToolId;
  /** The style of the current tool. */
  readonly getStyle: () => StrokeStyle | null;
  /** The style of the eraser tool, for the two-finger erase gesture. */
  readonly getEraserStyle: () => StrokeStyle;
  readonly getEraserMode: () => EraserMode;
  /** The canvas element's size in CSS pixels. */
  readonly getViewport: () => Size;
  /** Replaces the 2D view (the default two-hand transform). */
  readonly setView?: (view: Similarity) => void;
  /** The current tool's brush size, or null for tools without one. */
  readonly getBrushSize: () => number | null;
  /** Sets the current tool's brush size (clamped and rounded by the store). */
  readonly setBrushSize: (size: number) => void;
  /** The radial menu's contents and actions. */
  readonly menu: MenuSource;
  readonly canClear: () => boolean;
  readonly clear: () => void;
  /** Tells the gesture coordinator what gestures mean now. */
  readonly setMode: (mode: ControlMode) => void;
  /** A thumbs up while nothing else asks for one: accepts a shape suggestion, if one is shown. */
  readonly onAccept?: () => void;
  readonly lock?: InputLock;
}

export interface HandMapping {
  /** Map through the mirrored image (the preview's mirror setting). */
  readonly mirror: boolean;
  readonly region: RegionSettings;
  /** Whether the two-hand transform rotates as well as pans and zooms. */
  readonly twoHandRotation: boolean;
  /**
   * AR mode: where the whole camera image is shown in the viewport (CSS px). The image maps
   * onto it one to one, so the cursor sits on the fingertip; the interaction region is unused.
   */
  readonly imageRect?: { x: number; y: number; width: number; height: number };
}

/** A confirmation (or notice) shown on the canvas, answerable by hand or mouse. */
export type HandPrompt =
  | { readonly kind: 'clear'; readonly openedAt: number }
  | { readonly kind: 'nothing-to-clear'; readonly openedAt: number };

/** Everything the on-canvas hand cursors show. Positions are viewport pixels. */
export interface HandCanvasCursor {
  readonly local: Vec2;
  readonly state: InteractionState;
  readonly mode: ControlMode;
  readonly gesture: GestureKind | null;
  readonly action: CanvasAction | null;
  readonly hold: { readonly kind: HoldKind; readonly progress: number } | null;
  readonly blocked: BlockReason | null;
  /** The tool acting (or that a pinch would act as). */
  readonly tool: ToolId;
  /** The provisional end of the stroke, not yet committed to the drawing. */
  readonly tail: readonly Vec2[];
  /** The mouse or pen holds the canvas, so gestures cannot act. */
  readonly busy: boolean;
  /** The other hand, when two are tracked. */
  readonly secondary: { readonly local: Vec2; readonly gripping: boolean } | null;
  /** The adjusted value (brush size, or depth in 3D) while the second hand adjusts it. */
  readonly size: number | null;
  /** The hint for the adjustment, e.g. "Brush size 12 px". */
  readonly adjustHint: string | null;
}

interface ActiveSession {
  readonly action: 'draw' | 'erase' | 'pan';
  readonly tool: ToolId;
  readonly session: ToolSession;
  /** Freehand strokes are densified through a centripetal Catmull-Rom conditioner. */
  readonly conditioner: StrokeConditioner | null;
  /** Panning follows the palm; everything else the index fingertip. */
  readonly followsPalm: boolean;
  /** Conditioner output points already sent to the session. */
  delivered: number;
  /** Tentative samples, held back until the gesture is firm again. */
  pending: InputSample[];
  /** Provisional conditioner output after the last stable point. */
  tail: Vec2[];
}

interface Adjust {
  readonly value: number;
  readonly y: number;
}

/** The two points a hand provides: the index fingertip (cursor) and the palm centre (grip). */
interface HandPoints {
  readonly tip: InputSample;
  readonly palm: InputSample;
}

const toTimed = (sample: InputSample): TimedPoint => ({
  x: sample.local.x,
  y: sample.local.y,
  t: sample.time,
  pressure: sample.pressure,
});

const fromTimed = (point: TimedPoint): InputSample => ({
  local: { x: point.x, y: point.y },
  time: point.t,
  pressure: point.pressure,
});

/**
 * Hand input for the canvas: turns the gesture coordinator's events (published with each analysed
 * frame) into canvas actions.
 *
 * - The cursor is the filtered index fingertip, mapped through the interaction region.
 * - A pinch acts as a press with the current tool, through the same tool sessions mouse input
 *   uses; two fingers erase with the eraser's settings; a fist pans, following the palm.
 * - A stroke starts where the pinch started (back-dated), from a short cursor history. Freehand
 *   strokes pass through the stroke conditioner; the provisional tail is drawn by the cursor
 *   layer, so ink keeps up with the finger.
 * - Two pinching hands transform the view from where the gesture started (`twoPointView`), so
 *   nothing accumulates. The second hand pinching alone changes the brush size.
 * - The radial menu and the clear confirmation are shown here and answered by hand or mouse;
 *   while either is open, the coordinator is told to interpret gestures for it.
 */
export class HandInputController {
  readonly cursor: LiveValue<HandCanvasCursor | null> = createLiveValue<HandCanvasCursor | null>(
    null,
  );
  readonly menu: RadialMenuController;
  readonly prompt: LiveValue<HandPrompt | null> = createLiveValue<HandPrompt | null>(null);

  private readonly options: HandInputOptions;
  private active: ActiveSession | null = null;
  private transform: TwoHandUpdate | null = null;
  private adjust: Adjust | null = null;
  private history: InputSample[] = [];
  private controllerId: number | null = null;
  private lastLocal: Vec2 | null = null;
  private mode: ControlMode = 'normal';
  private clearChosen = false;
  private lastTime = 0;
  private readonly adjustTarget: AdjustTarget;

  constructor(options: HandInputOptions) {
    this.options = options;
    this.adjustTarget = options.adjust ?? {
      begin: () => options.getBrushSize(),
      apply: (start, rise) => {
        options.setBrushSize(start * 2 ** rise);
      },
      hint: () => {
        const size = options.getBrushSize();
        return size === null ? null : `Brush size ${size} px`;
      },
    };
    this.menu = new RadialMenuController(
      {
        root: () => options.menu.root(),
        activate: (id) => {
          if (id === CLEAR_MENU_ITEM) {
            this.clearChosen = true;
          } else {
            options.menu.activate(id);
          }
        },
      },
      () => {
        if (this.clearChosen) {
          this.clearChosen = false;
          this.requestClear(this.lastTime);
        }
        this.syncMode();
      },
    );
  }

  /** Processes one analysed frame (null when tracking stopped). */
  update(frame: AnalyzedFrame | null, mapping: HandMapping): void {
    const control = frame?.control ?? null;
    if (frame === null || control === null) {
      this.endAll();
      this.menu.close('dismissed');
      this.prompt.set(null);
      this.syncMode();
      this.cursor.set(null);
      return;
    }
    const time = frame.timestamp;
    this.lastTime = time;

    const viewport = this.options.getViewport();
    const rect = regionRect(
      mapping.region,
      frame.imageHeight > 0 ? frame.imageWidth / frame.imageHeight : 1,
      viewport.height > 0 ? viewport.width / viewport.height : 0,
    );
    const pointsOf = (id: number | null): HandPoints | null => {
      const hand: AnalyzedHand | undefined = frame.hands.find((each) => each.tracked.id === id);
      if (hand === undefined) {
        return null;
      }
      const image = mapping.imageRect;
      const sample = (point: Vec2): InputSample => {
        const displayed = toDisplayed(point, mapping.mirror);
        return {
          local:
            image === undefined
              ? mapToViewport(displayed, rect, viewport)
              : {
                  x: image.x + displayed.x * image.width,
                  y: image.y + displayed.y * image.height,
                },
          time,
          pressure: HAND_PRESSURE,
        };
      };
      return { tip: sample(hand.cursor.filtered), palm: sample(hand.cursor.palm) };
    };
    const primary = pointsOf(control.handId);
    const secondary = pointsOf(control.secondary?.handId ?? null);

    if (control.handId !== this.controllerId) {
      this.controllerId = control.handId;
      this.history = [];
      this.lastLocal = null;
    }
    if (primary !== null) {
      this.history.push(primary.tip);
      while (this.history.length > 0 && time - this.history[0]!.time > HISTORY_MS) {
        this.history.shift();
      }
      this.lastLocal = primary.tip.local;
    }

    let started = false;
    for (const event of control.events) {
      started = this.handle(event, primary, secondary, viewport, time) || started;
    }
    // Safety net: never keep an action the coordinator no longer considers active.
    if (this.active !== null && control.action !== this.active.action) {
      this.finish('reset');
    }
    if (this.transform !== null && control.action !== 'transform') {
      this.endTransform();
    }
    if (this.adjust !== null && control.action !== 'adjust') {
      this.adjust = null;
    }

    if (this.active !== null && !started && primary !== null) {
      this.feed(this.active.followsPalm ? primary.palm : primary.tip, control.tentative);
    }
    if (this.transform !== null && primary !== null && secondary !== null) {
      this.transform([primary.tip.local, secondary.tip.local], mapping.twoHandRotation);
    }
    if (this.adjust !== null && secondary !== null && viewport.height > 0) {
      const rise =
        (this.adjust.y - secondary.tip.local.y) / (viewport.height * ADJUST_DOUBLING_FRACTION);
      this.adjustTarget.apply(this.adjust.value, rise);
    }
    if (this.menu.isOpen) {
      this.menu.point(primary?.tip.local ?? null, time);
    }
    this.expirePrompt(time);
    this.syncMode();

    if (control.state === 'no-hand' || this.lastLocal === null) {
      this.cursor.set(null);
      return;
    }
    const active = this.active;
    const hold = control.hold;
    this.cursor.set({
      local: this.lastLocal,
      state: control.state,
      mode: control.mode,
      gesture: control.gesture,
      action: control.action,
      hold,
      blocked: control.blocked,
      tool:
        active?.tool ??
        (hold?.kind === 'erase'
          ? 'eraser'
          : hold?.kind === 'pan'
            ? 'hand'
            : this.options.getTool()),
      tail:
        active === null || active.conditioner === null
          ? []
          : [...active.tail, ...active.pending.map((pending) => pending.local)],
      busy: this.options.lock?.owner === 'pointer',
      secondary:
        secondary === null || control.secondary === null
          ? null
          : { local: secondary.tip.local, gripping: control.secondary.gripping },
      size: this.adjust === null ? null : this.adjustTarget.begin(),
      adjustHint: this.adjust === null ? null : this.adjustTarget.hint(),
    });
  }

  /** Confirms the open prompt (thumbs up, or the mouse). */
  confirmPrompt(): void {
    const prompt = this.prompt.get();
    this.prompt.set(null);
    if (prompt?.kind === 'clear') {
      this.options.clear();
    }
    this.syncMode();
  }

  /** Closes the open prompt without acting (fist, timeout, hand gone, or the mouse). */
  cancelPrompt(): void {
    this.prompt.set(null);
    this.syncMode();
  }

  /** Ends any action (committing strokes), closes the menu and prompt, and hides the cursor. */
  dispose(): void {
    this.endAll();
    this.menu.close('dismissed');
    this.prompt.set(null);
    this.syncMode();
    this.cursor.set(null);
  }

  /** Returns whether a hand session started (its first samples are already delivered). */
  private handle(
    event: ControlEvent,
    primary: HandPoints | null,
    secondary: HandPoints | null,
    viewport: Size,
    time: number,
  ): boolean {
    if (event.type === 'end') {
      if (event.action === 'transform') {
        this.endTransform();
      } else if (event.action === 'adjust') {
        this.adjust = null;
      } else {
        this.finish(event.reason);
      }
      return false;
    }
    if (event.type === 'begin') {
      switch (event.action) {
        case 'transform':
          if (primary !== null && secondary !== null) {
            this.beginTransform(primary.tip.local, secondary.tip.local, event.resumed);
          }
          return false;
        case 'adjust': {
          const value = this.adjustTarget.begin();
          this.adjust =
            value === null || secondary === null ? null : { value, y: secondary.tip.local.y };
          return false;
        }
        default:
          if (primary === null) {
            return false;
          }
          this.begin(event.action, event.since, primary);
          return true;
      }
    }
    switch (event.trigger) {
      case 'menu':
        if (!this.menu.isOpen && this.prompt.get()?.kind !== 'clear' && primary !== null) {
          this.menu.open(primary.tip.local, viewport, time);
        }
        break;
      case 'select':
        this.menu.choose(event.since, time);
        break;
      case 'confirm':
        if (this.prompt.get() === null) {
          this.options.onAccept?.();
        } else {
          this.confirmPrompt();
        }
        break;
      case 'cancel':
        this.cancelPrompt();
        break;
      case 'clear':
        this.requestClear(time);
        break;
      case 'dismiss':
        this.menu.close('dismissed');
        if (this.prompt.get()?.kind === 'clear') {
          this.cancelPrompt();
        }
        break;
    }
    return false;
  }

  private requestClear(time: number): void {
    this.menu.close('dismissed');
    this.prompt.set(
      this.options.canClear()
        ? { kind: 'clear', openedAt: time }
        : { kind: 'nothing-to-clear', openedAt: time },
    );
    this.syncMode();
  }

  private expirePrompt(time: number): void {
    const prompt = this.prompt.get();
    if (prompt === null) {
      return;
    }
    const limit = prompt.kind === 'clear' ? PROMPT_TIMEOUT_MS : NOTICE_MS;
    if (time - prompt.openedAt > limit) {
      this.cancelPrompt();
    }
  }

  /** Keeps the coordinator's mode in step with what is on screen. */
  private syncMode(): void {
    const mode: ControlMode =
      this.prompt.get()?.kind === 'clear' ? 'confirm' : this.menu.isOpen ? 'menu' : 'normal';
    if (mode !== this.mode) {
      this.mode = mode;
      if (mode !== 'normal') {
        this.endAll();
      }
      this.options.setMode(mode);
    }
  }

  private beginTransform(a: Vec2, b: Vec2, resumed: boolean): void {
    if (this.transform === null && !resumed) {
      this.finish('reset');
      if (this.options.lock !== undefined && !this.options.lock.acquire('hand')) {
        return;
      }
    } else if (this.transform === null) {
      return;
    }
    // A resumed transform is re-anchored where the hands are now, so the canvas does not jump.
    const { context } = this.options;
    const begin =
      this.options.beginTwoHand ??
      ((start: readonly [Vec2, Vec2]): TwoHandUpdate | null => {
        if (context === undefined) {
          return null;
        }
        const view = context.view.getView();
        return (points, rotate) => {
          this.options.setView?.(
            twoPointView(view, start, points, { ...DEFAULT_TWO_POINT_OPTIONS, rotate }),
          );
        };
      });
    const update = begin([a, b]);
    if (update === null && this.transform === null) {
      this.options.lock?.release('hand');
    }
    this.transform = update;
  }

  private endTransform(): void {
    if (this.transform !== null) {
      this.transform = null;
      this.options.lock?.release('hand');
    }
  }

  private endAll(): void {
    this.finish('reset');
    this.endTransform();
    this.adjust = null;
  }

  private begin(action: 'draw' | 'erase' | 'pan', since: number, hand: HandPoints): void {
    this.finish('reset');
    const { lock } = this.options;
    if (lock !== undefined && !lock.acquire('hand')) {
      return;
    }
    const tool: ToolId =
      action === 'erase' ? 'eraser' : action === 'pan' ? 'hand' : this.options.getTool();
    const style =
      action === 'erase'
        ? this.options.getEraserStyle()
        : tool === 'hand' || tool === 'select'
          ? null
          : this.options.getStyle();
    const followsPalm = action === 'pan';
    // A stroke starts where the pinch did, before the confirmation delay.
    const backDated = action === 'draw' ? this.history.filter((entry) => entry.time >= since) : [];
    const samples = backDated.length > 0 ? backDated : [followsPalm ? hand.palm : hand.tip];
    const [first, ...rest] = samples as [InputSample, ...InputSample[]];
    const start: ToolSessionStart = {
      tool,
      style,
      eraserMode: this.options.getEraserMode(),
      sample: first,
      modifiers: NO_MODIFIERS,
    };
    const { context, startSession } = this.options;
    const session =
      startSession !== undefined
        ? startSession(start)
        : context !== undefined
          ? startToolSession(context, start)
          : null;
    if (session === null) {
      lock?.release('hand');
      return;
    }
    const conditioner = session.kind === 'draw' ? new StrokeConditioner(HAND_CONDITIONER) : null;
    conditioner?.push(toTimed(first));
    this.active = {
      action,
      tool,
      session,
      conditioner,
      followsPalm,
      delivered: 1,
      pending: [],
      tail: [],
    };
    for (const input of rest) {
      this.deliver(input);
    }
  }

  private feed(input: InputSample, tentative: boolean): void {
    const active = this.active;
    if (active === null) {
      return;
    }
    if (tentative) {
      active.pending.push(input);
      while (active.pending.length > 0 && input.time - active.pending[0]!.time > MAX_RETRACT_MS) {
        this.deliver(active.pending.shift()!);
      }
      return;
    }
    const pending = active.pending;
    active.pending = [];
    for (const held of pending) {
      this.deliver(held);
    }
    this.deliver(input);
  }

  private deliver(input: InputSample): void {
    const active = this.active;
    if (active === null) {
      return;
    }
    if (active.conditioner === null) {
      active.session.move([input], NO_MODIFIERS);
      return;
    }
    const { stable, tail } = active.conditioner.push(toTimed(input));
    if (stable.length > 0) {
      active.session.move(stable.map(fromTimed), NO_MODIFIERS);
      active.delivered += stable.length;
    }
    active.tail = tail.map((point) => ({ x: point.x, y: point.y }));
  }

  private finish(reason: ControlEndReason): void {
    const active = this.active;
    if (active === null) {
      return;
    }
    if (reason === 'cancelled') {
      // The stroke was the start of a two-hand pinch: nothing is committed.
      this.active = null;
      active.session.cancel();
      this.options.lock?.release('hand');
      return;
    }
    // A released or switched gesture drops its held-back input (the hook of the release);
    // a stroke ended by tracking loss or a reset keeps everything that was drawn.
    if (reason !== 'released' && reason !== 'switched') {
      for (const held of active.pending) {
        this.deliver(held);
      }
    }
    active.pending = [];
    if (active.conditioner !== null) {
      const remaining = active.conditioner.finish().slice(active.delivered);
      if (remaining.length > 0) {
        active.session.move(remaining.map(fromTimed), NO_MODIFIERS);
      }
    }
    this.active = null;
    active.session.end();
    this.options.lock?.release('hand');
  }
}
