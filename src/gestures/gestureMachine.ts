import { clamp } from '../math/scalar';
import { classifyGesture, type GestureThresholds } from './classifier';
import type { GestureFeatures } from './features';
import {
  ACTION_FOR_GESTURE,
  GESTURE_FOR_ACTION,
  STATE_FOR_ACTION,
  type GestureAction,
  type GestureKind,
  type InteractionState,
} from './gestures';
import {
  DEFAULT_GESTURE_SETTINGS,
  engageThresholds,
  ERASE_HOLD_RANGE,
  releaseThresholds,
  type GestureSettings,
} from './settings';

/** Timing rules, in milliseconds. Defaults are explained in docs/gesture-recognition.md. */
export interface GestureTiming {
  /** A pinch must persist this long before drawing starts (rejects single noisy frames). */
  readonly confirmMs: number;
  /** Two fingers must be held this long before erasing starts. */
  readonly eraseHoldMs: number;
  /** A fist must be held this long before panning starts. */
  readonly panHoldMs: number;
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
}

export const DEFAULT_TIMING: GestureTiming = {
  confirmMs: 40,
  eraseHoldMs: 200,
  panHoldMs: 120,
  releaseMs: 60,
  switchCooldownMs: 150,
  bridgeMs: 100,
  lossTimeoutMs: 500,
  displayDebounceMs: 80,
  minConfidence: 0.6,
};

/** Holds shorter than this are not worth a progress indicator. */
export const MIN_INDICATED_HOLD_MS = 100;

export interface GestureMachineConfig {
  /** Thresholds for starting a gesture. */
  readonly engage: GestureThresholds;
  /** Looser thresholds for keeping a pinch that is already drawing (hysteresis). */
  readonly release: GestureThresholds;
  readonly timing: GestureTiming;
}

/** Machine configuration for the user's settings (thresholds, erase hold). */
export function machineConfig(settings: GestureSettings): GestureMachineConfig {
  return {
    engage: engageThresholds(settings),
    release: releaseThresholds(settings),
    timing: {
      ...DEFAULT_TIMING,
      eraseHoldMs: clamp(settings.eraseHoldMs, ERASE_HOLD_RANGE[0], ERASE_HOLD_RANGE[1]),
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
      readonly action: GestureAction;
      /**
       * When the gesture started. For drawing this is the first frame of the pinch, before the
       * confirmation delay, so the stroke can start where the pinch did.
       */
      readonly since: number;
      /** True when the action continues after a tracking gap (as a new stroke). */
      readonly resumed: boolean;
    }
  | { readonly type: 'end'; readonly action: GestureAction; readonly reason: EndReason };

/** Why a held gesture is not starting its action. */
export type BlockReason = 'rearm' | 'cooldown';

export interface GestureUpdate {
  readonly time: number;
  readonly state: InteractionState;
  /** The debounced gesture, or null when no hand has been seen. */
  readonly gesture: GestureKind | null;
  /** This frame's classification (engage thresholds), or null without a usable hand. */
  readonly rawGesture: GestureKind | null;
  /** The action in progress. It can outlive its state briefly during a bridged tracking gap. */
  readonly action: GestureAction | null;
  /** Progress towards starting an action that needs a hold. */
  readonly hold: { readonly action: GestureAction; readonly progress: number } | null;
  readonly blocked: BlockReason | null;
  /**
   * The action is running but this frame no longer shows its gesture firmly (it may be ending).
   * Input from such frames should be held back and discarded if the action ends.
   */
  readonly tentative: boolean;
  /** Begin/end events produced by this update, in order. */
  readonly events: readonly GestureEvent[];
}

/**
 * Turns per-frame gesture classifications of one hand into actions, with:
 *
 * - **Hysteresis:** a pinch engages at the engage thresholds and releases only past the looser
 *   release thresholds.
 * - **Debouncing and holds:** an action starts only after its gesture has persisted (40 ms for a
 *   pinch, longer for erasing and panning, with a progress value), and ends only after the
 *   gesture has been gone for `releaseMs`.
 * - **Priorities and cooldowns:** one action at a time; after one ends, a different one must
 *   wait `switchCooldownMs`, so passing through a pose while changing gestures does nothing.
 * - **Tracking loss:** gaps up to `bridgeMs` are bridged; longer ones end the action, which
 *   resumes as a new stroke if the hand returns within `lossTimeoutMs` still making the gesture;
 *   after that everything resets.
 * - **Re-arming:** a hand that appears already pinching must open the pinch before it can draw,
 *   so entering the camera's view mid-pinch never starts a stroke at the frame edge.
 *
 * Time comes from the frames (`update(time, …)`), so behaviour is deterministic and testable.
 */
export class GestureMachine {
  private config: GestureMachineConfig;
  private present = false;
  private lostSince: number | null = null;
  private active: GestureAction | null = null;
  private suspended: GestureAction | null = null;
  private releaseSince: number | null = null;
  private candidate: { gesture: GestureKind; since: number } | null = null;
  private displayed: GestureKind | null = null;
  private armed = false;
  private lastEnded: { action: GestureAction; time: number } | null = null;

  constructor(config: GestureMachineConfig = DEFAULT_MACHINE_CONFIG) {
    this.config = config;
  }

  /** Changes thresholds and timing without interrupting the current action. */
  setConfig(config: GestureMachineConfig): void {
    this.config = config;
  }

  get action(): GestureAction | null {
    return this.active;
  }

  /** Whether a hand is present or only briefly lost (so a new hand should not take over). */
  get engaged(): boolean {
    return this.present;
  }

  /**
   * Advances the machine to `time` with the controlling hand's features, or `null` when the hand
   * is not visible in this frame.
   */
  update(time: number, features: GestureFeatures | null): GestureUpdate {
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
        this.active = null;
      }
      if (lostFor > timing.lossTimeoutMs) {
        this.clear();
        return this.output(time, 'no-hand', rawGesture, events);
      }
      return this.output(time, 'tracking-lost', rawGesture, events);
    }

    if (!this.present) {
      // A newly acquired hand: drawing needs a fresh pinch.
      this.present = true;
      this.armed = false;
      this.candidate = null;
    }
    this.lostSince = null;

    const raw = classifyGesture(features, this.config.engage);
    const keepingPinch = this.active === 'draw' || this.suspended === 'draw';
    const held = keepingPinch ? classifyGesture(features, this.config.release) : raw;

    if (this.candidate?.gesture !== held) {
      this.candidate = { gesture: held, since: time };
    }
    const candidate = this.candidate;
    if (this.displayed === null || time - candidate.since >= timing.displayDebounceMs) {
      this.displayed = held;
    }
    if (held !== 'pinch') {
      this.armed = true;
    }
    const desired = ACTION_FOR_GESTURE[held] ?? null;

    // Back after a gap longer than the bridge: resume if the same gesture is still held.
    if (this.suspended !== null) {
      if (desired === this.suspended) {
        this.active = this.suspended;
        this.releaseSince = null;
        events.push({ type: 'begin', action: this.active, since: time, resumed: true });
      } else {
        this.lastEnded = { action: this.suspended, time };
      }
      this.suspended = null;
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
          this.releaseSince = null;
        }
      }
    }

    // Starting: the desired gesture must persist for its hold time.
    let hold: GestureUpdate['hold'] = null;
    let blocked: BlockReason | null = null;
    if (this.active === null && desired !== null) {
      const holdMs = this.holdFor(desired);
      if (desired === 'draw' && !this.armed) {
        blocked = 'rearm';
      } else if (
        this.lastEnded !== null &&
        this.lastEnded.action !== desired &&
        time - this.lastEnded.time < timing.switchCooldownMs
      ) {
        blocked = 'cooldown';
      }
      const elapsed = time - candidate.since;
      if (blocked === null && elapsed >= holdMs) {
        this.active = desired;
        this.releaseSince = null;
        events.push({
          type: 'begin',
          action: desired,
          since: desired === 'draw' ? candidate.since : time,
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
      this.active === null ? 'hovering' : STATE_FOR_ACTION[this.active],
      raw,
      events,
    );
    return {
      ...update,
      hold,
      blocked,
      tentative: this.active !== null && raw !== GESTURE_FOR_ACTION[this.active],
    };
  }

  /** Ends any action (reason `reset`) and forgets the hand. */
  reset(time: number): GestureUpdate {
    const events: GestureEvent[] =
      this.active === null ? [] : [{ type: 'end', action: this.active, reason: 'reset' }];
    this.clear();
    return this.output(time, 'no-hand', null, events);
  }

  private holdFor(action: GestureAction): number {
    const { timing } = this.config;
    return action === 'draw'
      ? timing.confirmMs
      : action === 'erase'
        ? timing.eraseHoldMs
        : timing.panHoldMs;
  }

  private clear(): void {
    this.present = false;
    this.lostSince = null;
    this.active = null;
    this.suspended = null;
    this.releaseSince = null;
    this.candidate = null;
    this.displayed = null;
    this.armed = false;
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
