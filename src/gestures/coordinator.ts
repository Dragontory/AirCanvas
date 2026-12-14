import type { Handedness } from '../hands/landmarks';
import { clamp } from '../math/scalar';
import type { GestureFeatures } from './features';
import {
  DEFAULT_MACHINE_CONFIG,
  DRAWING_BINDINGS,
  GestureMachine,
  type BlockReason,
  type EndReason,
  type GestureMachineConfig,
  type GestureUpdate,
} from './gestureMachine';
import {
  STATE_FOR_ACTION,
  type CanvasAction,
  type ControlMode,
  type GestureBindings,
  type GestureKind,
  type InteractionState,
} from './gestures';

/** One tracked hand in one frame, as the coordinator needs it. */
export interface CoordinatorHand {
  readonly id: number;
  readonly handedness: Handedness;
  readonly features: GestureFeatures;
}

export interface CoordinatorTiming {
  /**
   * A stroke younger than this is discarded when the other hand pinches too: it was the start of
   * a two-hand pinch, not a stroke. An older stroke is kept.
   */
  readonly twoHandGraceMs: number;
  /** The second hand's pinch alone must last this long before it adjusts the brush size. */
  readonly adjustHoldMs: number;
  /** Two open palms must be held this long to request clearing the canvas. */
  readonly clearHoldMs: number;
}

export const DEFAULT_COORDINATOR_TIMING: CoordinatorTiming = {
  twoHandGraceMs: 300,
  adjustHoldMs: 250,
  clearHoldMs: 1000,
};

export interface CoordinatorConfig {
  readonly machine: GestureMachineConfig;
  readonly dominantHand: Handedness;
  readonly timing: CoordinatorTiming;
}

export const DEFAULT_COORDINATOR_CONFIG: CoordinatorConfig = {
  machine: DEFAULT_MACHINE_CONFIG,
  dominantHand: 'right',
  timing: DEFAULT_COORDINATOR_TIMING,
};

/** Held gestures that show a progress indicator. */
export type HoldKind = 'erase' | 'pan' | 'menu' | 'confirm' | 'cancel' | 'clear';

/** Discrete requests for the app: open the menu, choose, answer a prompt, request a clear. */
export type ControlTrigger = 'menu' | 'select' | 'confirm' | 'cancel' | 'clear' | 'dismiss';

/** `cancelled`: the action must be undone, not committed (a stroke that became a transform). */
export type ControlEndReason = EndReason | 'cancelled';

export type ControlEvent =
  | {
      readonly type: 'begin';
      readonly action: CanvasAction;
      /** When the gesture started (drawing is back-dated to the first pinch frame). */
      readonly since: number;
      /** The action continues after a tracking gap: a new stroke, or a re-anchored transform. */
      readonly resumed: boolean;
    }
  | { readonly type: 'end'; readonly action: CanvasAction; readonly reason: ControlEndReason }
  | { readonly type: 'trigger'; readonly trigger: ControlTrigger; readonly since: number };

export interface SecondaryControl {
  readonly handId: number;
  readonly state: InteractionState;
  readonly gesture: GestureKind | null;
  /** The second hand is pinching (for a transform or a brush-size change). */
  readonly gripping: boolean;
}

export interface ControlUpdate {
  readonly time: number;
  readonly mode: ControlMode;
  /** The overall interaction state. */
  readonly state: InteractionState;
  /** The drawing hand, which may be briefly out of view (state `tracking-lost`). */
  readonly handId: number | null;
  /** The drawing hand's debounced gesture. */
  readonly gesture: GestureKind | null;
  readonly rawGesture: GestureKind | null;
  readonly action: CanvasAction | null;
  readonly hold: { readonly kind: HoldKind; readonly progress: number } | null;
  readonly blocked: BlockReason | null;
  /** See `GestureUpdate.tentative`: input from this frame may be discarded. */
  readonly tentative: boolean;
  readonly events: readonly ControlEvent[];
  /** The other hand, when two are tracked. */
  readonly secondary: SecondaryControl | null;
}

/** The machine's hold, if it is one that shows progress. */
function holdOf(update: GestureUpdate | null): ControlUpdate['hold'] {
  const hold = update?.hold ?? null;
  const kind = hold === null ? undefined : HOLD_KINDS[hold.action];
  return hold === null || kind === undefined ? null : { kind, progress: hold.progress };
}

const NO_BINDINGS: GestureBindings = {};
const GRIP_BINDINGS: GestureBindings = { pinch: 'grip' };
const MENU_BINDINGS: GestureBindings = { pinch: 'select' };
const CONFIRM_BINDINGS: GestureBindings = { 'thumbs-up': 'confirm', fist: 'cancel' };

const HOLD_KINDS: Readonly<Partial<Record<string, HoldKind>>> = {
  erase: 'erase',
  pan: 'pan',
  menu: 'menu',
  confirm: 'confirm',
  cancel: 'cancel',
};

/**
 * Combines both hands into one interaction.
 *
 * **Roles.** The drawing hand ("primary") is the user's dominant hand when it is visible,
 * otherwise whichever hand is. Roles switch only while nothing is happening, so a stroke never
 * jumps between hands, and a hand keeps its role while briefly out of view. Each hand has its own
 * `GestureMachine`, so hysteresis, holds and loss handling apply to both.
 *
 * **Modes.** In `normal` mode the drawing hand draws, erases and pans, and an open palm held still
 * requests the menu. In `menu` mode a pinch chooses; in `confirm` mode thumbs up confirms and a
 * fist cancels. The app switches modes (`setMode`), which drops whatever gesture is held: it must
 * be released before it acts again, so the pinch that chose a menu item never starts a stroke.
 *
 * **Two hands.**
 * - Both hands pinching → `transform` (pan, zoom, rotate). A stroke started less than
 *   `twoHandGraceMs` before the second pinch is cancelled (it was the start of the two-hand
 *   pinch); an older one is kept. When either hand lets go, both pinches are dropped, so the
 *   other hand cannot start drawing or resizing with its leftover pinch.
 * - One hand briefly out of view during a transform freezes it; if the hand returns still
 *   pinching within the loss timeout, the transform continues (re-anchored, so nothing jumps).
 * - The second hand pinching alone for `adjustHoldMs` → `adjust` (brush size).
 * - Both palms open for `clearHoldMs` → a clear request (never the menu).
 */
export class ControlCoordinator {
  private config: CoordinatorConfig;
  private mode: ControlMode = 'normal';
  /** A held thumbs up in normal mode accepts something on offer (a shape suggestion). */
  private accepting = false;
  private readonly machines = new Map<number, GestureMachine>();
  private readonly handedness = new Map<number, Handedness>();
  private primaryId: number | null = null;
  private secondaryId: number | null = null;
  private active: CanvasAction | null = null;
  private activeSince = 0;
  private gripSince: number | null = null;
  private palmSince: number | null = null;
  private palmLatched = false;
  private dismissSent = false;
  private pending: ControlEvent[] = [];

  constructor(config: CoordinatorConfig = DEFAULT_COORDINATOR_CONFIG) {
    this.config = config;
  }

  setConfig(config: CoordinatorConfig): void {
    this.config = config;
    for (const machine of this.machines.values()) {
      machine.setConfig(config.machine);
    }
  }

  get currentMode(): ControlMode {
    return this.mode;
  }

  /**
   * Switches what gestures mean. Any canvas action ends (reported with the next update) and held
   * gestures are dropped and must be released before they act again.
   */
  setMode(mode: ControlMode): void {
    if (mode === this.mode) {
      return;
    }
    this.mode = mode;
    this.dismissSent = false;
    this.endActive('reset');
    for (const machine of this.machines.values()) {
      machine.abandon();
    }
    this.palmSince = null;
    this.palmLatched = true;
  }

  /**
   * While enabled (the app offers something to accept, such as a recognised shape), a thumbs up
   * held in normal mode sends a `confirm` trigger. Drawing gestures keep working meanwhile.
   */
  setAcceptGesture(enabled: boolean): void {
    this.accepting = enabled;
  }

  update(time: number, hands: readonly CoordinatorHand[]): ControlUpdate {
    const events: ControlEvent[] = this.pending;
    this.pending = [];
    for (const hand of hands) {
      this.handedness.set(hand.id, hand.handedness);
      if (!this.machines.has(hand.id)) {
        this.machines.set(hand.id, new GestureMachine(this.config.machine, NO_BINDINGS));
      }
    }
    this.assignRoles(hands, events);
    const byId = new Map(hands.map((hand) => [hand.id, hand.features]));

    const secondary = this.machineFor(this.secondaryId);
    secondary?.setBindings(this.mode === 'normal' ? GRIP_BINDINGS : NO_BINDINGS);
    const su =
      secondary === null ? null : secondary.update(time, byId.get(this.secondaryId!) ?? null);

    const primary = this.machineFor(this.primaryId);
    primary?.setBindings(this.primaryBindings(su));
    const pu = primary === null ? null : primary.update(time, byId.get(this.primaryId!) ?? null);

    // Hands with no role (gone, or a third id) only age out.
    for (const [id, machine] of this.machines) {
      if (id !== this.primaryId && id !== this.secondaryId) {
        machine.update(time, byId.get(id) ?? null);
        if (!machine.engaged) {
          this.machines.delete(id);
          this.handedness.delete(id);
        }
      }
    }

    if (this.mode !== 'normal') {
      return this.promptUpdate(time, pu, su, events);
    }

    let hold: ControlUpdate['hold'] = null;
    this.trackPalms(time, pu, su, events);
    if (this.palmSince !== null) {
      hold = {
        kind: 'clear',
        progress: clamp((time - this.palmSince) / this.config.timing.clearHoldMs, 0, 1),
      };
    }
    for (const event of pu?.events ?? []) {
      if (event.type === 'begin' && event.action === 'menu') {
        events.push({ type: 'trigger', trigger: 'menu', since: event.since });
      }
      if (event.type === 'begin' && event.action === 'confirm') {
        events.push({ type: 'trigger', trigger: 'confirm', since: event.since });
      }
    }
    this.updateCanvasAction(time, primary, pu, secondary, su, events);

    hold ??= holdOf(pu);
    const handAction = this.active === 'draw' || this.active === 'erase' || this.active === 'pan';
    return this.output(time, pu, su, events, {
      state:
        this.active === 'transform' || this.active === 'adjust'
          ? STATE_FOR_ACTION[this.active]
          : (pu?.state ?? 'no-hand'),
      hold,
      blocked: pu?.blocked ?? null,
      tentative: handAction && (pu?.tentative ?? false),
    });
  }

  /** Ends any action (reason `reset`) and forgets both hands. The mode is kept. */
  reset(time: number): ControlUpdate {
    const events = this.pending;
    this.pending = [];
    if (this.active !== null) {
      events.push({ type: 'end', action: this.active, reason: 'reset' });
      this.active = null;
    }
    this.machines.clear();
    this.handedness.clear();
    this.primaryId = null;
    this.secondaryId = null;
    this.gripSince = null;
    this.palmSince = null;
    this.palmLatched = false;
    return this.output(time, null, null, events, {
      state: 'no-hand',
      hold: null,
      blocked: null,
      tentative: false,
    });
  }

  private machineFor(id: number | null): GestureMachine | null {
    return id === null ? null : (this.machines.get(id) ?? null);
  }

  private primaryBindings(secondary: GestureUpdate | null): GestureBindings {
    switch (this.mode) {
      case 'menu':
        return MENU_BINDINGS;
      case 'confirm':
        return CONFIRM_BINDINGS;
      case 'normal':
        // Both palms open is the clear gesture: it must never open the menu on the way.
        return {
          ...DRAWING_BINDINGS,
          ...(secondary?.gesture === 'open-palm' ? {} : { 'open-palm': 'menu' as const }),
          ...(this.accepting ? { 'thumbs-up': 'confirm' as const } : {}),
        };
    }
  }

  private assignRoles(hands: readonly CoordinatorHand[], events: ControlEvent[]): void {
    const visible = new Set(hands.map((hand) => hand.id));
    const alive = (id: number | null): id is number =>
      id !== null && (visible.has(id) || (this.machines.get(id)?.engaged ?? false));
    let primary = alive(this.primaryId) ? this.primaryId : null;
    let secondary =
      alive(this.secondaryId) && this.secondaryId !== primary ? this.secondaryId : null;

    const byId = [...hands].sort((a, b) => a.id - b.id);
    const dominant = byId.find((hand) => hand.handedness === this.config.dominantHand)?.id ?? null;
    const idle =
      this.mode === 'normal' &&
      this.active === null &&
      (primary === null || (this.machines.get(primary)?.action ?? null) === null);

    if (primary === null) {
      primary = dominant ?? secondary ?? byId[0]?.id ?? null;
      if (primary === secondary) {
        secondary = null;
      }
    } else if (
      idle &&
      dominant !== null &&
      dominant !== primary &&
      this.handedness.get(primary) !== this.config.dominantHand
    ) {
      // The dominant hand came into view while the other hand was only hovering: it takes over.
      secondary = primary;
      primary = dominant;
    }
    secondary ??= byId.find((hand) => hand.id !== primary)?.id ?? null;

    const primaryChanged = primary !== this.primaryId;
    const secondaryChanged = secondary !== this.secondaryId;
    if (!primaryChanged && !secondaryChanged) {
      return;
    }
    // A hand whose role changed drops its held gesture: it must be released before it acts.
    const roleBefore = (id: number) =>
      id === this.primaryId ? 'primary' : id === this.secondaryId ? 'secondary' : null;
    const roleAfter = (id: number) =>
      id === primary ? 'primary' : id === secondary ? 'secondary' : null;
    for (const id of new Set([primary, secondary, this.primaryId, this.secondaryId])) {
      if (id !== null && roleBefore(id) !== null && roleBefore(id) !== roleAfter(id)) {
        this.machineFor(id)?.abandon();
      }
    }
    // A second hand arriving does not disturb the drawing hand; losing a hand of a two-hand
    // action, or a new drawing hand, ends the action.
    const twoHand = this.active === 'transform' || this.active === 'adjust';
    if (this.active !== null && (primaryChanged || twoHand)) {
      events.push({ type: 'end', action: this.active, reason: 'reset' });
      this.active = null;
    }
    if (secondaryChanged) {
      this.gripSince = null;
    }
    this.primaryId = primary;
    this.secondaryId = secondary;
  }

  /** Both palms open and held: request a clear (once per hold). */
  private trackPalms(
    time: number,
    pu: GestureUpdate | null,
    su: GestureUpdate | null,
    events: ControlEvent[],
  ): void {
    const palms =
      this.active === null &&
      pu?.state === 'hovering' &&
      su?.state === 'hovering' &&
      pu.gesture === 'open-palm' &&
      su.gesture === 'open-palm';
    if (!palms) {
      this.palmSince = null;
      this.palmLatched = false;
      return;
    }
    if (this.palmLatched) {
      return;
    }
    this.palmSince ??= time;
    if (time - this.palmSince >= this.config.timing.clearHoldMs) {
      events.push({ type: 'trigger', trigger: 'clear', since: this.palmSince });
      this.palmSince = null;
      this.palmLatched = true;
    }
  }

  private updateCanvasAction(
    time: number,
    primary: GestureMachine | null,
    pu: GestureUpdate | null,
    secondary: GestureMachine | null,
    su: GestureUpdate | null,
    events: ControlEvent[],
  ): void {
    const { timing } = this.config;
    for (const event of su?.events ?? []) {
      if (event.type === 'begin' && event.action === 'grip') {
        this.gripSince = time;
      }
    }
    const gripping = secondary?.action === 'grip';
    const gripBegan = (su?.events ?? []).some(
      (event) => event.type === 'begin' && event.action === 'grip' && !event.resumed,
    );
    const handEvents = (pu?.events ?? []).filter(
      (event) => event.action === 'draw' || event.action === 'erase' || event.action === 'pan',
    );

    if (this.active === 'transform') {
      const pHolding = primary?.action === 'draw' || primary?.suspendedAction === 'draw';
      const sHolding = secondary?.action === 'grip' || secondary?.suspendedAction === 'grip';
      if (!pHolding || !sHolding) {
        const gone = pu === null || pu.state === 'no-hand' || su === null || su.state === 'no-hand';
        this.endActive(gone ? 'lost' : 'released', events);
        primary?.abandon();
        secondary?.abandon();
        return;
      }
      const resumed = [...(pu?.events ?? []), ...(su?.events ?? [])].some(
        (event) => event.type === 'begin' && event.resumed,
      );
      if (resumed && primary?.action === 'draw' && secondary?.action === 'grip') {
        events.push({ type: 'begin', action: 'transform', since: time, resumed: true });
      }
      return;
    }

    if (this.active === 'adjust') {
      const begin = handEvents.find((event) => event.type === 'begin');
      if (begin !== undefined && begin.type === 'begin') {
        this.endActive('switched', events);
        if (begin.action === 'draw') {
          this.beginActive('transform', time, time, events);
        } else {
          this.beginActive(begin.action as CanvasAction, time, begin.since, events);
        }
      } else if (!gripping) {
        const end = su?.events.find((event) => event.type === 'end');
        this.endActive(end?.type === 'end' ? end.reason : 'released', events);
      }
      return;
    }

    for (const event of handEvents) {
      const action = event.action as CanvasAction;
      if (event.type === 'end') {
        if (this.active === action) {
          events.push({ type: 'end', action, reason: event.reason });
          this.active = null;
        }
      } else if (this.active === null) {
        if (action === 'draw' && gripping) {
          // The other hand is already pinching: this is a two-hand pinch, not a stroke.
          this.beginActive('transform', time, time, events);
        } else {
          events.push({ type: 'begin', action, since: event.since, resumed: event.resumed });
          this.active = action;
          this.activeSince = time;
        }
      }
    }
    if (this.active === 'draw' && gripBegan) {
      // The other hand joined the pinch. A fresh stroke was the start of the two-hand gesture.
      this.endActive(
        time - this.activeSince < timing.twoHandGraceMs ? 'cancelled' : 'switched',
        events,
      );
      this.beginActive('transform', time, time, events);
      return;
    }
    if (
      this.active === null &&
      gripping &&
      (primary?.action ?? null) === null &&
      this.gripSince !== null &&
      time - this.gripSince >= timing.adjustHoldMs
    ) {
      this.beginActive('adjust', time, time, events);
    }
  }

  private promptUpdate(
    time: number,
    pu: GestureUpdate | null,
    su: GestureUpdate | null,
    events: ControlEvent[],
  ): ControlUpdate {
    for (const event of pu?.events ?? []) {
      if (event.type !== 'begin') {
        continue;
      }
      if (event.action === 'select' || event.action === 'confirm' || event.action === 'cancel') {
        events.push({ type: 'trigger', trigger: event.action, since: event.since });
      }
    }
    if ((pu === null || pu.state === 'no-hand') && !this.dismissSent) {
      // The hand is gone: menus and prompts close rather than wait for a hand that left.
      events.push({ type: 'trigger', trigger: 'dismiss', since: time });
      this.dismissSent = true;
    }
    let state: InteractionState;
    if (pu === null || pu.state === 'no-hand' || pu.state === 'tracking-lost') {
      state = pu?.state ?? 'no-hand';
    } else if (this.mode === 'menu') {
      state = pu.action === 'select' ? 'selecting' : 'menu-open';
    } else {
      state = 'confirming';
    }
    return this.output(time, pu, su, events, {
      state,
      hold: holdOf(pu),
      blocked: pu?.blocked ?? null,
      tentative: false,
    });
  }

  private beginActive(
    action: CanvasAction,
    time: number,
    since: number,
    events: ControlEvent[],
  ): void {
    events.push({ type: 'begin', action, since, resumed: false });
    this.active = action;
    this.activeSince = time;
  }

  private endActive(reason: ControlEndReason, events: ControlEvent[] = this.pending): void {
    if (this.active !== null) {
      events.push({ type: 'end', action: this.active, reason });
      this.active = null;
    }
  }

  private output(
    time: number,
    pu: GestureUpdate | null,
    su: GestureUpdate | null,
    events: readonly ControlEvent[],
    fields: Pick<ControlUpdate, 'state' | 'hold' | 'blocked' | 'tentative'>,
  ): ControlUpdate {
    return {
      time,
      mode: this.mode,
      ...fields,
      handId: this.primaryId,
      gesture: pu?.gesture ?? null,
      rawGesture: pu?.rawGesture ?? null,
      action: this.active,
      events,
      secondary:
        this.secondaryId === null || su === null || su.state === 'no-hand'
          ? null
          : {
              handId: this.secondaryId,
              state: su.state,
              gesture: su.gesture,
              gripping: this.machineFor(this.secondaryId)?.action === 'grip',
            },
    };
  }
}
