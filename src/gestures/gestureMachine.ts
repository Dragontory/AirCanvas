import { clamp } from '../math/scalar';
import { distance } from '../math/vec2';
import { classifyGesture, type GestureThresholds } from './classifier';
import type { GestureFeatures } from './features';
import type { GestureBindings, GestureKind, HandAction, InteractionState } from './gestures';
import {
  DEFAULT_GESTURE_SETTINGS,
  engageThresholds,
  ERASE_HOLD_RANGE,
  MENU_HOLD_RANGE,
  releaseThresholds,
  type GestureSettings,
} from './settings';

/** Timing rules, in milliseconds. Defaults are explained in docs/gesture-recognition.md. */
export interface GestureTiming {
  /** A pinch must persist this long before it acts (rejects single noisy frames). */
  readonly confirmMs: number;
  /** Two fingers must be held this long before erasing starts. */
  readonly eraseHoldMs: number;
  /** A fist must be held this long before panning starts. */
  readonly panHoldMs: number;
  /** An open palm must be held still this long before the menu opens. */
  readonly menuHoldMs: number;
  /** Thumbs up (confirm) or a fist (cancel) must be held this long to answer a prompt. */
  readonly answerHoldMs: number;
  /** An active gesture must be gone this long before its action ends. */
  readonly releaseMs: number;
  /** After an action ends, a *different* action cannot start for this long. */
  readonly switchCooldownMs: number;
  /** Tracking gaps up to this long are bridged: the stroke simply continues. */
  readonly bridgeMs: number;
  /** After this long without the hand, everything is reset (and a pinch must be re-formed). */
  readonly lossTimeoutMs: number;
  /** The displayed gesture changes only after the new one has lasted this long. */
  readonly displayDebounceMs: number;
  /** Frames below this tracker confidence are treated like missing frames. */
  readonly minConfidence: number;
  /**
   * A hold that must be still (the menu) restarts when the palm centre moves further than this
   * from where the hold started, in palm sizes.
   */
  readonly stillTolerance: number;
}

export const DEFAULT_TIMING: GestureTiming = {
  confirmMs: 40,
  eraseHoldMs: 200,
  panHoldMs: 120,
  menuHoldMs: 700,
  answerHoldMs: 400,
  releaseMs: 60,
  switchCooldownMs: 150,
  bridgeMs: 100,
  lossTimeoutMs: 500,
  displayDebounceMs: 80,
  minConfidence: 0.6,
  stillTolerance: 0.35,
};

/** Holds shorter than this are not worth a progress indicator. */
export const MIN_INDICATED_HOLD_MS = 100;

/** Actions that start where their gesture started (the stroke includes the confirmation delay). */
const BACK_DATED: ReadonlySet<HandAction> = new Set<HandAction>(['draw', 'select']);
/** Actions whose hold requires the palm to stay still. */
const STILL: ReadonlySet<HandAction> = new Set<HandAction>(['menu']);

/** The drawing hand's bindings from iteration 5: pinch draws, two fingers erase, fist pans. */
export const DRAWING_BINDINGS: GestureBindings = {
  pinch: 'draw',
  'two-finger': 'erase',
  fist: 'pan',
};

/** The per-hand state each action puts that hand in. */
export const HAND_ACTION_STATE: Readonly<Record<HandAction, InteractionState>> = {
  draw: 'drawing',
  erase: 'erasing',
  pan: 'panning',
  menu: 'menu-open',
  select: 'selecting',
  confirm: 'confirming',
  cancel: 'confirming',
  grip: 'hovering',
};

export interface GestureMachineConfig {
  /** Thresholds for starting a gesture. */
  readonly engage: GestureThresholds;
  /** Looser thresholds for keeping a pinch that is already active (hysteresis). */
  readonly release: GestureThresholds;
  readonly timing: GestureTiming;
}

/** Machine configuration for the user's settings (thresholds, hold times). */
export function machineConfig(settings: GestureSettings): GestureMachineConfig {
  return {
    engage: engageThresholds(settings),
    release: releaseThresholds(settings),
    timing: {
      ...DEFAULT_TIMING,
      eraseHoldMs: clamp(settings.eraseHoldMs, ERASE_HOLD_RANGE[0], ERASE_HOLD_RANGE[1]),
      menuHoldMs: clamp(settings.menuHoldMs, MENU_HOLD_RANGE[0], MENU_HOLD_RANGE[1]),
    },
  };
}

export const DEFAULT_MACHINE_CONFIG: GestureMachineConfig = machineConfig(DEFAULT_GESTURE_SETTINGS);

/**
 * - `released`: the gesture stopped. `switched`: another action's gesture replaced it.
 * - `lost`: tracking was lost for longer than the bridge. `reset`: the machine was reset.
 */
export type EndReason = 'released' | 'switched' | 'lost' | 'reset';

export type GestureEvent =
  | {
      readonly type: 'begin';
      readonly action: HandAction;
      /**
       * When the gesture started. For drawing and menu selection this is the first frame of the
       * pinch, before the confirmation delay, so the action uses where the pinch began.
       */
      readonly since: number;
      /** True when the action continues after a tracking gap (as a new stroke). */
      readonly resumed: boolean;
    }
  | { readonly type: 'end'; readonly action: HandAction; readonly reason: EndReason };

/** Why a held gesture is not starting its action. */
export type BlockReason = 'rearm' | 'cooldown';

export interface GestureUpdate {
  readonly time: number;
  /** This hand's state. */
  readonly state: InteractionState;
  /** The debounced gesture, or null when no hand has been seen. */
  readonly gesture: GestureKind | null;
  /** This frame's classification (engage thresholds), or null without a usable hand. */
  readonly rawGesture: GestureKind | null;
  /** The action in progress. It can outlive its state briefly during a bridged tracking gap. */
  readonly action: HandAction | null;
  /** Progress towards starting an action that needs a hold. */
  readonly hold: { readonly action: HandAction; readonly progress: number } | null;
  readonly blocked: BlockReason | null;
  /**
   * The action is running but this frame no longer shows its gesture firmly (it may be ending).
   * Input from such frames should be held back and discarded if the action ends.
   */
  readonly tentative: boolean;
  /** Begin/end events produced by this update, in order. */
  readonly events: readonly GestureEvent[];
}

interface Candidate {
  readonly gesture: GestureKind;
  /** First frame of this gesture: display debounce and back-dating. */
  readonly since: number;
  /** When the hold towards its action started (restarted by movement or a binding change). */
  holdSince: number;
  /** Palm position where the hold started, for still holds. */
  anchor: { readonly x: number; readonly y: number };
}

/**
 * Turns per-frame gesture classifications of one hand into actions, with:
 *
 * - **Bindings:** which gesture performs which action is set by the owner (the coordinator), and
 *   depends on the hand's role and the mode (drawing, menu, confirmation).
 * - **Hysteresis:** a pinch engages at the engage thresholds and releases only past the looser
 *   release thresholds.
 * - **Debouncing and holds:** an action starts only after its gesture has persisted (40 ms for a
 *   pinch, longer for erasing, panning and the menu, with a progress value), and ends only after
 *   the gesture has been gone for `releaseMs`. The menu hold also requires a still palm.
 * - **Priorities and cooldowns:** one action at a time; after one ends, a different one must
 *   wait `switchCooldownMs`, so passing through a pose while changing gestures does nothing.
 * - **Tracking loss:** gaps up to `bridgeMs` are bridged; longer ones end the action, which
 *   resumes as a new stroke if the hand returns within `lossTimeoutMs` still making the gesture;
 *   after that everything resets.
 * - **Latching:** a gesture that is already held when it becomes meaningful must be released
 *   first. A hand that appears pinching cannot draw, and after the menu closes, the pinch that
 *   chose an item cannot start a stroke.
 *
 * Time comes from the frames (`update(time, …)`), so behaviour is deterministic and testable.
 */
export class GestureMachine {
  private config: GestureMachineConfig;
  private bindings: GestureBindings;
  private present = false;
  private lostSince: number | null = null;
  private active: HandAction | null = null;
  private activeGesture: GestureKind | null = null;
  private suspended: HandAction | null = null;
  private suspendedGesture: GestureKind | null = null;
  private releaseSince: number | null = null;
  private candidate: Candidate | null = null;
  private displayed: GestureKind | null = null;
  private latched: GestureKind | null = null;
  private lastEnded: { action: HandAction; time: number } | null = null;
  private lastTime = 0;

  constructor(
    config: GestureMachineConfig = DEFAULT_MACHINE_CONFIG,
    bindings: GestureBindings = DRAWING_BINDINGS,
  ) {
    this.config = config;
    this.bindings = bindings;
  }

  /** Changes thresholds and timing without interrupting the current action. */
  setConfig(config: GestureMachineConfig): void {
    this.config = config;
  }

  /**
   * Changes what each gesture does. A hold in progress restarts if its gesture now means
   * something else, so a gesture already held cannot complete a new hold early.
   */
  setBindings(bindings: GestureBindings): void {
    const candidate = this.candidate;
    if (candidate !== null && this.bindings[candidate.gesture] !== bindings[candidate.gesture]) {
      candidate.holdSince = this.lastTime;
    }
    this.bindings = bindings;
  }

  get action(): HandAction | null {
    return this.active;
  }

  /** The action interrupted by a tracking gap, which resumes if the hand returns in time. */
  get suspendedAction(): HandAction | null {
    return this.suspended;
  }

  /** Whether a hand is present or only briefly lost (so a new hand should not take over). */
  get engaged(): boolean {
    return this.present;
  }

  /**
   * Drops the current action without an end event (its owner has taken over), and latches the
   * held gesture: it acts again only after being released.
   */
  abandon(): void {
    const dropped = this.active ?? this.suspended;
    if (dropped !== null) {
      this.lastEnded = { action: dropped, time: this.lastTime };
    }
    this.active = null;
    this.activeGesture = null;
    this.suspended = null;
    this.suspendedGesture = null;
    this.releaseSince = null;
    this.latched = this.candidate?.gesture ?? null;
  }

  /**
   * Advances the machine to `time` with this hand's features, or `null` when the hand is not
   * visible in this frame.
   */
  update(time: number, features: GestureFeatures | null): GestureUpdate {
    this.lastTime = time;
    const { timing } = this.config;
    const events: GestureEvent[] = [];
    const reliable = features !== null && features.confidence >= timing.minConfidence;

    if (!reliable) {
      const rawGesture = features === null ? null : classifyGesture(features, this.config.engage);
      if (!this.present) {
        return this.output(time, 'no-hand', rawGesture, events);
      }
      this.lostSince ??= time;
      const lostFor = time - this.lostSince;
      if (this.active !== null && lostFor > timing.bridgeMs) {
        events.push({ type: 'end', action: this.active, reason: 'lost' });
        this.suspended = this.active;
        this.suspendedGesture = this.activeGesture;
        this.active = null;
        this.activeGesture = null;
      }
      if (lostFor > timing.lossTimeoutMs) {
        this.clear();
        return this.output(time, 'no-hand', rawGesture, events);
      }
      return this.output(time, 'tracking-lost', rawGesture, events);
    }

    if (!this.present) {
      // A newly acquired hand: pinching needs a fresh pinch.
      this.present = true;
      this.latched = 'pinch';
      this.candidate = null;
    }
    this.lostSince = null;

    const raw = classifyGesture(features, this.config.engage);
    const keepingPinch = this.activeGesture === 'pinch' || this.suspendedGesture === 'pinch';
    const held = keepingPinch ? classifyGesture(features, this.config.release) : raw;

    if (this.candidate?.gesture !== held) {
      this.candidate = { gesture: held, since: time, holdSince: time, anchor: features.palm };
    }
    const candidate = this.candidate;
    if (this.displayed === null || time - candidate.since >= timing.displayDebounceMs) {
      this.displayed = held;
    }
    if (held !== this.latched) {
      this.latched = null;
    }
    const desired = this.bindings[held] ?? null;
    if (desired !== null && STILL.has(desired)) {
      const moved = distance(features.palm, candidate.anchor);
      if (moved > timing.stillTolerance * Math.max(features.palmScale, 1e-6)) {
        candidate.holdSince = time;
        candidate.anchor = features.palm;
      }
    }

    // Back after a gap longer than the bridge: resume if the same gesture is still held.
    if (this.suspended !== null) {
      if (desired === this.suspended) {
        this.active = this.suspended;
        this.activeGesture = held;
        this.releaseSince = null;
        events.push({ type: 'begin', action: this.active, since: time, resumed: true });
      } else {
        this.lastEnded = { action: this.suspended, time };
      }
      this.suspended = null;
      this.suspendedGesture = null;
    }

    // Ending: the active gesture must be gone for `releaseMs`.
    if (this.active !== null) {
      if (desired === this.active) {
        this.releaseSince = null;
      } else {
        this.releaseSince ??= time;
        if (time - this.releaseSince >= timing.releaseMs) {
          events.push({
            type: 'end',
            action: this.active,
            reason: desired === null ? 'released' : 'switched',
          });
          this.lastEnded = { action: this.active, time };
          this.active = null;
          this.activeGesture = null;
          this.releaseSince = null;
        }
      }
    }

    // Starting: the desired gesture must persist for its hold time.
    let hold: GestureUpdate['hold'] = null;
    let blocked: BlockReason | null = null;
    if (this.active === null && desired !== null) {
      const holdMs = this.holdFor(desired);
      if (held === this.latched) {
        blocked = 'rearm';
      } else if (
        this.lastEnded !== null &&
        this.lastEnded.action !== desired &&
        time - this.lastEnded.time < timing.switchCooldownMs
      ) {
        blocked = 'cooldown';
      }
      const elapsed = time - candidate.holdSince;
      if (blocked === null && elapsed >= holdMs) {
        this.active = desired;
        this.activeGesture = held;
        this.releaseSince = null;
        events.push({
          type: 'begin',
          action: desired,
          since: BACK_DATED.has(desired) ? candidate.since : time,
          resumed: false,
        });
      } else if (blocked === null && holdMs >= MIN_INDICATED_HOLD_MS) {
        hold = { action: desired, progress: clamp(elapsed / holdMs, 0, 1) };
      }
    }

    // The state just changed: name the gesture that changed it, so the label never contradicts
    // the state (no "Drawing · Point" while the debounce catches up).
    if (events.length > 0) {
      this.displayed = held;
    }
    const update = this.output(
      time,
      this.active === null ? 'hovering' : HAND_ACTION_STATE[this.active],
      raw,
      events,
    );
    return {
      ...update,
      hold,
      blocked,
      tentative: this.active !== null && raw !== this.activeGesture,
    };
  }

  /** Ends any action (reason `reset`) and forgets the hand. */
  reset(time: number): GestureUpdate {
    this.lastTime = time;
    const events: GestureEvent[] =
      this.active === null ? [] : [{ type: 'end', action: this.active, reason: 'reset' }];
    this.clear();
    return this.output(time, 'no-hand', null, events);
  }

  private holdFor(action: HandAction): number {
    const { timing } = this.config;
    switch (action) {
      case 'erase':
        return timing.eraseHoldMs;
      case 'pan':
        return timing.panHoldMs;
      case 'menu':
        return timing.menuHoldMs;
      case 'confirm':
      case 'cancel':
        return timing.answerHoldMs;
      case 'draw':
      case 'select':
      case 'grip':
        return timing.confirmMs;
    }
  }

  private clear(): void {
    this.present = false;
    this.lostSince = null;
    this.active = null;
    this.activeGesture = null;
    this.suspended = null;
    this.suspendedGesture = null;
    this.releaseSince = null;
    this.candidate = null;
    this.displayed = null;
    this.latched = null;
    this.lastEnded = null;
  }

  private output(
    time: number,
    state: InteractionState,
    rawGesture: GestureKind | null,
    events: readonly GestureEvent[],
  ): GestureUpdate {
    return {
      time,
      state,
      gesture: state === 'no-hand' ? null : this.displayed,
      rawGesture,
      action: this.active,
      hold: null,
      blocked: null,
      tentative: false,
      events,
    };
  }
}
