import { describe, expect, it } from 'vitest';
import { poseFeatures, type Pose } from '../test/gestureFixtures';
import type { GestureFeatures } from './features';
import {
  DEFAULT_MACHINE_CONFIG,
  DEFAULT_TIMING,
  GestureMachine,
  machineConfig,
  type GestureEvent,
  type GestureUpdate,
} from './gestureMachine';
import { DEFAULT_GESTURE_SETTINGS } from './settings';

const FRAME = 1000 / 30;
const FEATURES = new Map<string, GestureFeatures>();

function features(pose: Pose, score?: number): GestureFeatures {
  const key = `${pose}:${score ?? ''}`;
  let value = FEATURES.get(key);
  if (value === undefined) {
    value = poseFeatures(pose, score === undefined ? {} : { score });
    FEATURES.set(key, value);
  }
  return value;
}

type Step = readonly [pose: Pose | null, durationMs: number, score?: number];

/** Runs scripted steps at 30 fps; returns every update. */
function run(machine: GestureMachine, steps: readonly Step[], start = 0): GestureUpdate[] {
  const updates: GestureUpdate[] = [];
  let time = start;
  let stepStart = start;
  for (const [pose, duration, score] of steps) {
    while (time < stepStart + duration - 1e-9) {
      updates.push(machine.update(time, pose === null ? null : features(pose, score)));
      time += FRAME;
    }
    stepStart += duration;
  }
  return updates;
}

const events = (updates: readonly GestureUpdate[]): (GestureEvent & { time: number })[] =>
  updates.flatMap((update) => update.events.map((event) => ({ ...event, time: update.time })));

describe('GestureMachine', () => {
  it('starts drawing after the confirmation delay, dated from the first pinch frame', () => {
    const machine = new GestureMachine();
    const updates = run(machine, [
      ['point', 300],
      ['pinch', 300],
    ]);
    const [begin] = events(updates);
    expect(begin).toMatchObject({ type: 'begin', action: 'draw', resumed: false });
    expect(begin!.time - 300).toBeGreaterThanOrEqual(DEFAULT_TIMING.confirmMs);
    expect(begin?.type === 'begin' && begin.since).toBeCloseTo(300, 6);
    expect(updates.at(-1)!.state).toBe('drawing');
  });

  it('ignores a pinch that lasts a single frame', () => {
    const updates = run(new GestureMachine(), [
      ['point', 200],
      ['pinch', FRAME],
      ['point', 300],
    ]);
    expect(events(updates)).toEqual([]);
    expect(updates.every((update) => update.state === 'hovering')).toBe(true);
  });

  it('keeps drawing through a loosened pinch, but a loose pinch never starts drawing', () => {
    const machine = new GestureMachine();
    const drawing = run(machine, [
      ['point', 200],
      ['pinch', 200],
      ['loose-pinch', 400],
    ]);
    expect(events(drawing).map((event) => event.type)).toEqual(['begin']);
    const loose = drawing.slice(-5);
    expect(loose.every((update) => update.state === 'drawing' && update.tentative)).toBe(true);

    const never = run(new GestureMachine(), [
      ['point', 200],
      ['loose-pinch', 600],
    ]);
    expect(events(never)).toEqual([]);
  });

  it('ends a stroke only after the pinch has been released for releaseMs', () => {
    const machine = new GestureMachine();
    run(machine, [
      ['point', 200],
      ['pinch', 300],
    ]);
    // One open frame (noise) does not end the stroke…
    const blip = run(
      machine,
      [
        ['point', FRAME],
        ['pinch', 100],
      ],
      500,
    );
    expect(events(blip)).toEqual([]);
    expect(blip[0]!.tentative).toBe(true);
    // …a real release does.
    const released = run(machine, [['point', 300]], 500 + FRAME + 100);
    const [end] = events(released);
    expect(end).toMatchObject({ type: 'end', action: 'draw', reason: 'released' });
    expect(end!.time - released[0]!.time).toBeGreaterThanOrEqual(DEFAULT_TIMING.releaseMs);
  });

  it('erases only after two fingers are held, reporting progress meanwhile', () => {
    const machine = new GestureMachine();
    const updates = run(machine, [
      ['point', 200],
      ['two-finger', 400],
    ]);
    const begin = events(updates).find((event) => event.type === 'begin');
    expect(begin).toMatchObject({ action: 'erase' });
    expect(begin!.time - 200).toBeGreaterThanOrEqual(DEFAULT_TIMING.eraseHoldMs);
    const progress = updates
      .filter((update) => update.hold !== null)
      .map((update) => update.hold!.progress);
    expect(progress.length).toBeGreaterThan(3);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    expect(updates.at(-1)!.state).toBe('erasing');

    const short = run(new GestureMachine(), [
      ['point', 200],
      ['two-finger', 150],
      ['point', 300],
    ]);
    expect(events(short)).toEqual([]);
  });

  it('uses the configured erase hold', () => {
    const machine = new GestureMachine(
      machineConfig({ ...DEFAULT_GESTURE_SETTINGS, eraseHoldMs: 0 }),
    );
    const updates = run(machine, [
      ['point', 100],
      ['two-finger', 100],
    ]);
    expect(events(updates)[0]).toMatchObject({ type: 'begin', action: 'erase' });
    expect(events(updates)[0]!.time).toBeCloseTo(100, 6);
  });

  it('pans with a held fist', () => {
    const updates = run(new GestureMachine(), [
      ['open-palm', 200],
      ['fist', 300],
      ['open-palm', 300],
    ]);
    expect(events(updates).map((event) => `${event.type}:${event.action}`)).toEqual([
      'begin:pan',
      'end:pan',
    ]);
  });

  it('never runs two actions at once, and waits out the cooldown when switching', () => {
    const updates = run(new GestureMachine(), [
      ['point', 200],
      ['pinch', 300],
      ['two-finger', 600],
    ]);
    const list = events(updates);
    expect(list.map((event) => `${event.type}:${event.action}`)).toEqual([
      'begin:draw',
      'end:draw',
      'begin:erase',
    ]);
    expect(list[1]).toMatchObject({ reason: 'switched' });
    expect(list[2]!.time - list[1]!.time).toBeGreaterThanOrEqual(DEFAULT_TIMING.switchCooldownMs);
  });

  it('does nothing while gestures change every frame', () => {
    const steps: Step[] = [];
    const cycle: Pose[] = ['pinch', 'point', 'two-finger', 'fist', 'open-palm'];
    for (let index = 0; index < 40; index += 1) {
      steps.push([cycle[index % cycle.length]!, FRAME]);
    }
    const updates = run(new GestureMachine(), [['point', 200], ...steps]);
    expect(events(updates)).toEqual([]);
    // The displayed gesture does not flicker either.
    expect(new Set(updates.map((update) => update.gesture))).toEqual(new Set(['point']));
  });

  it('never names a gesture that contradicts the state', () => {
    const updates = run(new GestureMachine(), [
      ['point', 300],
      ['pinch', 400],
      ['point', 300],
      ['two-finger', 500],
      ['point', 300],
      ['fist', 500],
      ['open-palm', 300],
    ]);
    expect(events(updates).map((event) => event.type)).toEqual([
      'begin',
      'end',
      'begin',
      'end',
      'begin',
      'end',
    ]);
    const expected = { drawing: 'pinch', erasing: 'two-finger', panning: 'fist' } as const;
    for (const update of updates) {
      if (update.state in expected) {
        expect(update.gesture).toBe(expected[update.state as keyof typeof expected]);
      } else if (update.events.some((event) => event.type === 'end')) {
        // The frame that ends an action names what ended it.
        expect(update.gesture).toBe(update.rawGesture);
      }
    }
  });

  it('passes through two fingers on the way to an open palm without erasing', () => {
    const updates = run(new GestureMachine(), [
      ['point', 200],
      ['two-finger', 100],
      ['open-palm', 300],
    ]);
    expect(events(updates)).toEqual([]);
    expect(updates.at(-1)!.gesture).toBe('open-palm');
  });

  describe('tracking loss', () => {
    const drawing: Step[] = [
      ['point', 200],
      ['pinch', 200],
    ];

    it('bridges a short gap: the stroke continues', () => {
      const machine = new GestureMachine();
      run(machine, drawing);
      const updates = run(
        machine,
        [
          [null, 90],
          ['pinch', 200],
        ],
        400,
      );
      expect(events(updates)).toEqual([]);
      expect(updates[0]!.state).toBe('tracking-lost');
      expect(updates[0]!.action).toBe('draw');
      expect(updates.at(-1)!.state).toBe('drawing');
    });

    it('ends the stroke after a longer gap and resumes as a new stroke', () => {
      const machine = new GestureMachine();
      run(machine, drawing);
      const updates = run(
        machine,
        [
          [null, 300],
          ['pinch', 100],
        ],
        400,
      );
      expect(events(updates).map((event) => event.type)).toEqual(['end', 'begin']);
      expect(events(updates)[0]).toMatchObject({ reason: 'lost' });
      expect(events(updates)[1]).toMatchObject({ resumed: true });
    });

    it('never resumes after an extended loss: the pinch must be formed again', () => {
      const machine = new GestureMachine();
      run(machine, drawing);
      const lost = run(machine, [[null, 700]], 400);
      expect(lost.at(-1)!.state).toBe('no-hand');
      const back = run(machine, [['pinch', 300]], 1100);
      expect(events(back)).toEqual([]);
      expect(back.at(-1)!.blocked).toBe('rearm');
      const again = run(
        machine,
        [
          ['point', 100],
          ['pinch', 200],
        ],
        1400,
      );
      expect(events(again)[0]).toMatchObject({ type: 'begin', action: 'draw', resumed: false });
    });

    it('treats low-confidence frames like missing ones', () => {
      const machine = new GestureMachine();
      run(machine, drawing);
      const updates = run(machine, [['pinch', 300, 0.55]], 400);
      expect(events(updates)).toHaveLength(1);
      expect(events(updates)[0]).toMatchObject({ type: 'end', action: 'draw', reason: 'lost' });
      expect(updates.at(-1)!.state).toBe('tracking-lost');
      expect(updates.at(-1)!.rawGesture).toBe('pinch');
    });
  });

  it('requires a hand that enters already pinching to open the pinch first', () => {
    const updates = run(new GestureMachine(), [['pinch', 400]]);
    expect(events(updates)).toEqual([]);
    expect(updates.at(-1)!.blocked).toBe('rearm');
  });

  it('shows open palm and thumbs up without acting on them', () => {
    const updates = run(new GestureMachine(), [
      ['open-palm', 200],
      ['thumbs-up', 200],
    ]);
    expect(events(updates)).toEqual([]);
    expect(updates.every((update) => update.state === 'hovering')).toBe(true);
    expect(updates.at(-1)!.gesture).toBe('thumbs-up');
  });

  it('ends the action when reset', () => {
    const machine = new GestureMachine(DEFAULT_MACHINE_CONFIG);
    run(machine, [
      ['point', 200],
      ['fist', 300],
    ]);
    expect(machine.reset(600)).toMatchObject({
      state: 'no-hand',
      events: [{ type: 'end', action: 'pan', reason: 'reset' }],
    });
    expect(machine.update(633, null).state).toBe('no-hand');
  });

  it('behaves the same at 10 fps', () => {
    const machine = new GestureMachine();
    const updates: GestureUpdate[] = [];
    for (let time = 0; time < 1000; time += 100) {
      updates.push(machine.update(time, features(time < 300 ? 'point' : 'pinch')));
    }
    expect(events(updates)[0]).toMatchObject({ type: 'begin', action: 'draw', since: 300 });
    expect(events(updates)[0]!.time).toBe(400);
  });
});

describe('GestureMachine: bindings', () => {
  it('acts only on bound gestures, with each action’s own hold', () => {
    const machine = new GestureMachine(DEFAULT_MACHINE_CONFIG, { 'thumbs-up': 'confirm' });
    const updates = run(machine, [
      ['point', 200],
      ['pinch', 300],
      ['point', 200],
      ['thumbs-up', 600],
    ]);
    const [begin] = events(updates);
    expect(events(updates)).toHaveLength(1);
    expect(begin).toMatchObject({ type: 'begin', action: 'confirm' });
    // The answer hold, timed from the thumbs-up step at 700 ms.
    expect(begin!.time - 700).toBeGreaterThanOrEqual(DEFAULT_TIMING.answerHoldMs);
    expect(updates.find((update) => update.hold !== null)!.hold!.action).toBe('confirm');
    expect(updates.at(-1)!.state).toBe('confirming');
  });

  it('opens the menu only for an open palm held still', () => {
    const machine = new GestureMachine(DEFAULT_MACHINE_CONFIG, { 'open-palm': 'menu' });
    const begins = events(run(machine, [['open-palm', 1000]]));
    expect(begins).toHaveLength(1);
    expect(begins[0]!.time).toBeGreaterThanOrEqual(DEFAULT_TIMING.menuHoldMs);
  });

  it('back-dates a menu selection to the start of the pinch, like a stroke', () => {
    const machine = new GestureMachine(DEFAULT_MACHINE_CONFIG, { pinch: 'select' });
    const [begin] = events(
      run(machine, [
        ['point', 300],
        ['pinch', 200],
      ]),
    );
    expect(begin).toMatchObject({ type: 'begin', action: 'select' });
    expect(begin?.type === 'begin' && begin.since).toBeCloseTo(300, 6);
  });

  it('restarts a hold when the gesture’s meaning changes mid-hold', () => {
    const machine = new GestureMachine(DEFAULT_MACHINE_CONFIG, { 'open-palm': 'menu' });
    run(machine, [['open-palm', 500]]);
    machine.setBindings({});
    run(machine, [['open-palm', 100]], 500);
    machine.setBindings({ 'open-palm': 'menu' });
    // 600 ms of palm in total, but the hold restarted at 600 ms: no menu yet at 1200 ms.
    expect(events(run(machine, [['open-palm', 600]], 600))).toEqual([]);
    expect(events(run(machine, [['open-palm', 200]], 1200))).toHaveLength(1);
  });

  it('drops an abandoned action silently and needs the gesture released before it acts again', () => {
    const machine = new GestureMachine();
    run(machine, [
      ['point', 200],
      ['pinch', 300],
    ]);
    expect(machine.action).toBe('draw');
    machine.abandon();
    expect(machine.action).toBeNull();
    const held = run(machine, [['pinch', 400]], 500);
    expect(events(held)).toEqual([]);
    expect(held.at(-1)!.blocked).toBe('rearm');
    const again = run(
      machine,
      [
        ['point', 100],
        ['pinch', 200],
      ],
      900,
    );
    expect(events(again)).toMatchObject([{ type: 'begin', action: 'draw' }]);
  });
});
