import { describe, expect, it } from 'vitest';
import type { Vec2 } from '../math/vec2';
import { poseFeatures, type Pose } from '../test/gestureFixtures';
import {
  ControlCoordinator,
  DEFAULT_COORDINATOR_CONFIG,
  type ControlEvent,
  type ControlUpdate,
  type CoordinatorHand,
} from './coordinator';
import type { GestureFeatures } from './features';

const FRAME = 1000 / 30;
const RIGHT_ID = 1;
const LEFT_ID = 2;
const cache = new Map<string, GestureFeatures>();

function features(pose: Pose, handedness: 'left' | 'right', wrist?: Vec2): GestureFeatures {
  const key = `${pose}:${handedness}:${wrist?.x ?? ''}:${wrist?.y ?? ''}`;
  let value = cache.get(key);
  if (value === undefined) {
    value = poseFeatures(pose, { handedness, ...(wrist === undefined ? {} : { wrist }) });
    cache.set(key, value);
  }
  return value;
}

interface Step {
  readonly right?: Pose | null;
  readonly left?: Pose | null;
  readonly ms: number;
  /** Wrist of the right hand per frame index (for movement). */
  readonly rightAt?: (frame: number) => Vec2;
}

/** Runs steps at 30 fps (right hand id 1, left hand id 2); returns every update. */
function run(coordinator: ControlCoordinator, steps: readonly Step[], start = 0): ControlUpdate[] {
  const updates: ControlUpdate[] = [];
  let time = start;
  let stepStart = start;
  for (const step of steps) {
    let frame = 0;
    while (time < stepStart + step.ms - 1e-9) {
      const hands: CoordinatorHand[] = [];
      if (step.left !== undefined && step.left !== null) {
        hands.push({ id: LEFT_ID, handedness: 'left', features: features(step.left, 'left') });
      }
      if (step.right !== undefined && step.right !== null) {
        const wrist = step.rightAt?.(frame);
        hands.push({
          id: RIGHT_ID,
          handedness: 'right',
          features: features(step.right, 'right', wrist),
        });
      }
      updates.push(coordinator.update(time, hands));
      time += FRAME;
      frame += 1;
    }
    stepStart += step.ms;
  }
  return updates;
}

const events = (updates: readonly ControlUpdate[]): ControlEvent[] =>
  updates.flatMap((update) => update.events);
const summary = (updates: readonly ControlUpdate[]): string[] =>
  events(updates).map((event) =>
    event.type === 'trigger'
      ? `trigger ${event.trigger}`
      : event.type === 'end'
        ? `end ${event.action} ${event.reason}`
        : `begin ${event.action}${event.resumed ? ' resumed' : ''}`,
  );

describe('ControlCoordinator: roles', () => {
  it('draws with a single hand exactly like the per-hand machine', () => {
    const updates = run(new ControlCoordinator(), [
      { right: 'point', ms: 200 },
      { right: 'pinch', ms: 300 },
      { right: 'point', ms: 200 },
    ]);
    expect(summary(updates)).toEqual(['begin draw', 'end draw released']);
    const begin = events(updates)[0]!;
    expect(begin.type === 'begin' && begin.since).toBeCloseTo(200, 6);
    expect(updates.at(-1)!).toMatchObject({ handId: RIGHT_ID, state: 'hovering', secondary: null });
  });

  it('lets either hand draw alone, and prefers the dominant hand when both are visible', () => {
    const coordinator = new ControlCoordinator();
    const alone = run(coordinator, [{ left: 'point', ms: 200 }]);
    expect(alone.at(-1)!.handId).toBe(LEFT_ID);
    const both = run(coordinator, [{ left: 'point', right: 'point', ms: 200 }], 200);
    expect(both.at(-1)!.handId).toBe(RIGHT_ID);
    expect(both.at(-1)!.secondary).toMatchObject({ handId: LEFT_ID, gripping: false });

    const lefty = new ControlCoordinator({ ...DEFAULT_COORDINATOR_CONFIG, dominantHand: 'left' });
    expect(run(lefty, [{ left: 'point', right: 'point', ms: 200 }]).at(-1)!.handId).toBe(LEFT_ID);
  });

  it('never moves the drawing role to the other hand mid-stroke', () => {
    const coordinator = new ControlCoordinator();
    const updates = run(coordinator, [
      { left: 'point', ms: 200 },
      { left: 'pinch', ms: 300 },
      // The dominant hand appears while the left hand is drawing.
      { left: 'pinch', right: 'point', ms: 300 },
    ]);
    expect(new Set(updates.map((update) => update.handId))).toEqual(new Set([LEFT_ID]));
    expect(summary(updates)).toEqual(['begin draw']);
  });
});

describe('ControlCoordinator: two-hand pinch', () => {
  it('transforms instead of drawing when both hands pinch together', () => {
    const updates = run(new ControlCoordinator(), [
      { right: 'point', left: 'point', ms: 200 },
      { right: 'pinch', left: 'pinch', ms: 400 },
    ]);
    expect(summary(updates)).toEqual(['begin transform']);
    expect(updates.at(-1)!).toMatchObject({ state: 'transforming', action: 'transform' });
  });

  it('cancels a stroke that was only the start of a two-hand pinch', () => {
    const updates = run(new ControlCoordinator(), [
      { right: 'point', left: 'point', ms: 200 },
      { right: 'pinch', left: 'point', ms: 133 },
      { right: 'pinch', left: 'pinch', ms: 300 },
    ]);
    expect(summary(updates)).toEqual(['begin draw', 'end draw cancelled', 'begin transform']);
  });

  it('keeps a real stroke when the other hand pinches later', () => {
    const updates = run(new ControlCoordinator(), [
      { right: 'point', left: 'point', ms: 200 },
      { right: 'pinch', left: 'point', ms: 600 },
      { right: 'pinch', left: 'pinch', ms: 300 },
    ]);
    expect(summary(updates)).toEqual(['begin draw', 'end draw switched', 'begin transform']);
  });

  it('ends when either hand lets go, and the leftover pinch does not draw', () => {
    const updates = run(new ControlCoordinator(), [
      { right: 'point', left: 'point', ms: 200 },
      { right: 'pinch', left: 'pinch', ms: 400 },
      { right: 'pinch', left: 'point', ms: 600 },
      { right: 'point', left: 'point', ms: 200 },
      { right: 'pinch', left: 'point', ms: 300 },
    ]);
    expect(summary(updates)).toEqual([
      'begin transform',
      'end transform released',
      // Only the fresh pinch after the release draws.
      'begin draw',
    ]);
    const leftover = updates.filter((update) => update.time > 700 && update.time < 1100);
    expect(leftover.some((update) => update.blocked === 'rearm')).toBe(true);
  });

  it('freezes through a brief dropout of one hand and continues when it returns', () => {
    const updates = run(new ControlCoordinator(), [
      { right: 'point', left: 'point', ms: 200 },
      { right: 'pinch', left: 'pinch', ms: 300 },
      { right: 'pinch', left: null, ms: 250 },
      { right: 'pinch', left: 'pinch', ms: 300 },
    ]);
    expect(summary(updates)).toEqual(['begin transform', 'begin transform resumed']);
  });

  it('ends after the loss timeout when a hand does not come back', () => {
    const updates = run(new ControlCoordinator(), [
      { right: 'point', left: 'point', ms: 200 },
      { right: 'pinch', left: 'pinch', ms: 300 },
      { right: 'pinch', left: null, ms: 800 },
    ]);
    expect(summary(updates)).toEqual(['begin transform', 'end transform lost']);
    expect(updates.at(-1)!.state).toBe('hovering');
  });

  it('adjusts the brush size with the other hand pinching alone', () => {
    const updates = run(new ControlCoordinator(), [
      { right: 'point', left: 'point', ms: 200 },
      { right: 'point', left: 'pinch', ms: 500 },
      { right: 'point', left: 'point', ms: 200 },
    ]);
    expect(summary(updates)).toEqual(['begin adjust', 'end adjust released']);
    const begin = updates.find((update) => update.events.length > 0)!;
    // 40 ms confirmation + 250 ms hold after the pinch started at 200 ms.
    expect(begin.time).toBeGreaterThanOrEqual(490 - FRAME);
    expect(begin.time).toBeLessThan(560);
  });
});

describe('ControlCoordinator: menu, clear and prompts', () => {
  it('requests the menu when an open palm is held still', () => {
    const updates = run(new ControlCoordinator(), [{ right: 'open-palm', ms: 900 }]);
    expect(summary(updates)).toEqual(['trigger menu']);
    const trigger = updates.findIndex((update) => update.events.length > 0);
    expect(updates[trigger]!.time).toBeGreaterThanOrEqual(700);
    const progress = updates.slice(0, trigger).map((update) => update.hold?.progress ?? 0);
    expect(progress.at(-1)).toBeGreaterThan(0.9);
    expect(updates[trigger - 1]!.hold?.kind).toBe('menu');
  });

  it('restarts the menu hold while the palm moves', () => {
    const updates = run(new ControlCoordinator(), [
      // Sweeping the open hand across the image: never still for long.
      {
        right: 'open-palm',
        ms: 1200,
        rightAt: (frame) => ({ x: 0.3 + frame * 0.012, y: 0.8 }),
      },
    ]);
    expect(summary(updates)).toEqual([]);
  });

  it('requests a clear with both palms open, never the menu, once per hold', () => {
    const updates = run(new ControlCoordinator(), [
      { right: 'open-palm', left: 'open-palm', ms: 2500 },
    ]);
    expect(summary(updates)).toEqual(['trigger clear']);
    const before = updates.filter((update) => update.time < 990);
    expect(before.at(-1)!.hold?.kind).toBe('clear');
  });

  it('chooses with a pinch in menu mode and never draws with it', () => {
    const coordinator = new ControlCoordinator();
    run(coordinator, [{ right: 'point', ms: 200 }]);
    coordinator.setMode('menu');
    const updates = run(coordinator, [{ right: 'pinch', ms: 300 }], 200);
    expect(summary(updates)).toEqual(['trigger select']);
    const select = events(updates)[0]!;
    expect(select.type === 'trigger' && select.since).toBeCloseTo(200, 6);
    expect(updates.at(-1)!.state).toBe('selecting');

    // Back to drawing with the pinch still held: it must be released first.
    coordinator.setMode('normal');
    const after = run(
      coordinator,
      [
        { right: 'pinch', ms: 300 },
        { right: 'point', ms: 100 },
        { right: 'pinch', ms: 200 },
      ],
      500,
    );
    expect(summary(after)).toEqual(['begin draw']);
    expect(after[0]!.blocked).toBe('rearm');
  });

  it('dismisses a menu or prompt once when the hand leaves', () => {
    const coordinator = new ControlCoordinator();
    run(coordinator, [{ right: 'point', ms: 200 }]);
    coordinator.setMode('menu');
    const updates = run(coordinator, [{ right: null, ms: 1000 }], 200);
    expect(summary(updates)).toEqual(['trigger dismiss']);
  });

  it('confirms with a held thumbs up and cancels with a fist', () => {
    const coordinator = new ControlCoordinator();
    run(coordinator, [{ right: 'point', ms: 200 }]);
    coordinator.setMode('confirm');
    const confirmed = run(coordinator, [{ right: 'thumbs-up', ms: 600 }], 200);
    expect(summary(confirmed)).toEqual(['trigger confirm']);
    expect(confirmed.find((update) => update.hold !== null)!.hold!.kind).toBe('confirm');

    const other = new ControlCoordinator();
    run(other, [{ right: 'point', ms: 200 }]);
    other.setMode('confirm');
    expect(summary(run(other, [{ right: 'fist', ms: 600 }], 200))).toEqual(['trigger cancel']);
  });

  it('accepts with a held thumbs up in normal mode only while acceptance is enabled', () => {
    const idle = new ControlCoordinator();
    run(idle, [{ right: 'point', ms: 200 }]);
    expect(summary(run(idle, [{ right: 'thumbs-up', ms: 600 }], 200))).toEqual([]);

    const accepting = new ControlCoordinator();
    accepting.setAcceptGesture(true);
    run(accepting, [{ right: 'point', ms: 200 }]);
    const updates = run(accepting, [{ right: 'thumbs-up', ms: 600 }], 200);
    expect(summary(updates)).toEqual(['trigger confirm']);
    expect(updates.find((update) => update.hold !== null)!.hold!.kind).toBe('confirm');

    // Drawing still works while a suggestion is on offer.
    const drawing = run(
      accepting,
      [
        { right: 'point', ms: 200 },
        { right: 'pinch', ms: 300 },
      ],
      800,
    );
    expect(summary(drawing)).toContain('begin draw');
  });

  it('ends a running action when the mode changes', () => {
    const coordinator = new ControlCoordinator();
    run(coordinator, [
      { right: 'point', ms: 200 },
      { right: 'pinch', ms: 300 },
    ]);
    coordinator.setMode('confirm');
    const updates = run(coordinator, [{ right: 'pinch', ms: 100 }], 500);
    expect(summary(updates)).toEqual(['end draw reset']);
  });
});
