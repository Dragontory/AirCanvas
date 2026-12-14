import type { StrokeStyle } from '../engine/types';
import type { BlockReason, EndReason } from '../gestures/gestureMachine';
import type { GestureAction, GestureKind, InteractionState } from '../gestures/gestures';
import {
  mapToViewport,
  regionRect,
  toDisplayed,
  type RegionSettings,
  type Size,
} from '../gestures/interactionRegion';
import type { Vec2 } from '../math/vec2';
import {
  StrokeConditioner,
  type ConditionerOptions,
  type TimedPoint,
} from '../signal/strokeConditioner';
import { createLiveValue, type LiveValue } from '../state/liveValue';
import type { EraserMode, ToolId } from '../state/tools';
import type { AnalyzedFrame } from '../tracking/handTrackingSession';
import type { InputLock } from './inputLock';
import {
  NO_MODIFIERS,
  startToolSession,
  type InputSample,
  type ToolSession,
  type ToolSessionContext,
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

export interface HandInputOptions {
  readonly context: ToolSessionContext;
  /** The tool a pinch acts as (read when the pinch starts). */
  readonly getTool: () => ToolId;
  /** The style of the current tool. */
  readonly getStyle: () => StrokeStyle | null;
  /** The style of the eraser tool, for the two-finger erase gesture. */
  readonly getEraserStyle: () => StrokeStyle;
  readonly getEraserMode: () => EraserMode;
  /** The canvas element's size in CSS pixels. */
  readonly getViewport: () => Size;
  readonly lock?: InputLock;
}

export interface HandMapping {
  /** Map through the mirrored image (the preview's mirror setting). */
  readonly mirror: boolean;
  readonly region: RegionSettings;
}

/** Everything the on-canvas hand cursor shows. Positions are viewport pixels. */
export interface HandCanvasCursor {
  readonly local: Vec2;
  readonly state: InteractionState;
  readonly gesture: GestureKind | null;
  readonly action: GestureAction | null;
  readonly hold: { readonly action: GestureAction; readonly progress: number } | null;
  readonly blocked: BlockReason | null;
  /** The tool acting (or that a pinch would act as). */
  readonly tool: ToolId;
  /** The provisional end of the stroke, not yet committed to the drawing. */
  readonly tail: readonly Vec2[];
  /** The mouse or pen holds the canvas, so gestures cannot act. */
  readonly busy: boolean;
}

interface ActiveSession {
  readonly action: GestureAction;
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
 * Hand input for the canvas: turns the gesture machine's begin/end events (published with each
 * analysed frame) into tool sessions, the same sessions mouse input uses.
 *
 * - The cursor is the filtered index fingertip, mapped through the interaction region.
 * - A pinch acts as a press with the current tool; two fingers erase with the eraser's settings;
 *   a fist pans, following the palm.
 * - A stroke starts where the pinch started (the machine back-dates `begin`), from a short
 *   history of cursor positions.
 * - Freehand strokes pass through the stroke conditioner; stable points go to the engine, and
 *   the provisional tail is drawn by the cursor layer, so ink keeps up with the finger.
 */
export class HandInputController {
  readonly cursor: LiveValue<HandCanvasCursor | null> = createLiveValue<HandCanvasCursor | null>(
    null,
  );

  private readonly options: HandInputOptions;
  private active: ActiveSession | null = null;
  private history: InputSample[] = [];
  private controllerId: number | null = null;
  private lastLocal: Vec2 | null = null;

  constructor(options: HandInputOptions) {
    this.options = options;
  }

  /** Processes one analysed frame (null when tracking stopped). */
  update(frame: AnalyzedFrame | null, mapping: HandMapping): void {
    const control = frame?.control ?? null;
    if (frame === null || control === null) {
      this.finish('reset');
      this.history = [];
      this.lastLocal = null;
      this.cursor.set(null);
      return;
    }

    const viewport = this.options.getViewport();
    const rect = regionRect(
      mapping.region,
      frame.imageHeight > 0 ? frame.imageWidth / frame.imageHeight : 1,
      viewport.height > 0 ? viewport.width / viewport.height : 0,
    );
    const toLocal = (point: Vec2): Vec2 =>
      mapToViewport(toDisplayed(point, mapping.mirror), rect, viewport);
    const hand = frame.hands.find((candidate) => candidate.tracked.id === control.handId);
    const sample: InputSample | null =
      hand === undefined
        ? null
        : { local: toLocal(hand.cursor.filtered), time: frame.timestamp, pressure: HAND_PRESSURE };
    const grip: InputSample | null =
      hand === undefined
        ? null
        : { local: toLocal(hand.cursor.palm), time: frame.timestamp, pressure: HAND_PRESSURE };

    if (control.handId !== this.controllerId) {
      this.controllerId = control.handId;
      this.history = [];
      this.lastLocal = null;
    }
    if (sample !== null) {
      this.history.push(sample);
      while (this.history.length > 0 && sample.time - this.history[0]!.time > HISTORY_MS) {
        this.history.shift();
      }
      this.lastLocal = sample.local;
    }

    let started = false;
    for (const event of control.events) {
      if (event.type === 'end') {
        this.finish(event.reason);
      } else if (sample !== null && grip !== null) {
        this.begin(event.action, event.since, sample, grip);
        started = true;
      }
    }
    // Safety net: never keep a session the machine no longer considers active.
    if (this.active !== null && control.action !== this.active.action) {
      this.finish('reset');
    }
    if (this.active !== null && !started && sample !== null && grip !== null) {
      this.feed(this.active.followsPalm ? grip : sample, control.tentative);
    }

    if (control.state === 'no-hand' || this.lastLocal === null) {
      this.cursor.set(null);
      return;
    }
    const active = this.active;
    this.cursor.set({
      local: this.lastLocal,
      state: control.state,
      gesture: control.gesture,
      action: control.action,
      hold: control.hold,
      blocked: control.blocked,
      tool:
        active?.tool ??
        (control.hold?.action === 'erase'
          ? 'eraser'
          : control.hold?.action === 'pan'
            ? 'hand'
            : this.options.getTool()),
      tail:
        active === null
          ? []
          : active.conditioner === null
            ? []
            : [...active.tail, ...active.pending.map((pending) => pending.local)],
      busy: this.options.lock?.owner === 'pointer',
    });
  }

  /** Ends any session (committing its stroke) and hides the cursor. */
  dispose(): void {
    this.finish('reset');
    this.cursor.set(null);
  }

  private begin(action: GestureAction, since: number, sample: InputSample, grip: InputSample) {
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
    const samples = backDated.length > 0 ? backDated : [followsPalm ? grip : sample];
    const [first, ...rest] = samples as [InputSample, ...InputSample[]];
    const session = startToolSession(this.options.context, {
      tool,
      style,
      eraserMode: this.options.getEraserMode(),
      sample: first,
      modifiers: NO_MODIFIERS,
    });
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

  private finish(reason: EndReason): void {
    const active = this.active;
    if (active === null) {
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
