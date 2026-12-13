import { describe, expect, it } from 'vitest';
import { syntheticHand, translateHand } from '../test/syntheticHand';
import { HandIdentityTracker, solveAssignment } from './handIdentity';
import type { HandFrame, HandObservation } from './landmarks';

const right = syntheticHand({ handedness: 'right', wrist: { x: 0.3, y: 0.7 } });
const left = syntheticHand({ handedness: 'left', wrist: { x: 0.7, y: 0.7 } });

function frame(timestamp: number, hands: HandObservation[]): HandFrame {
  return { timestamp, imageWidth: 1280, imageHeight: 720, hands };
}

describe('solveAssignment', () => {
  it('finds the minimum total cost where greedy matching would not', () => {
    // Greedy would take (0,0)=0.1 and leave row 1 with only 0.9 (> gate).
    const costs = [
      [0.1, 0.2],
      [0.15, 0.9],
    ];
    expect(solveAssignment(costs, 0.5)).toEqual([1, 0]);
  });

  it('leaves rows unmatched when every pair exceeds the gate', () => {
    expect(solveAssignment([[0.8], [0.9]], 0.5)).toEqual([-1, -1]);
  });

  it('handles no tracks and no observations', () => {
    expect(solveAssignment([[], []], 0.5)).toEqual([-1, -1]);
    expect(solveAssignment([], 0.5)).toEqual([]);
  });
});

describe('HandIdentityTracker', () => {
  it('keeps one id for a hand moving smoothly', () => {
    const tracker = new HandIdentityTracker();
    const ids = new Set<number>();
    for (let step = 0; step < 60; step += 1) {
      const update = tracker.update(frame(step * 33, [translateHand(right, step * 0.006, 0)]));
      ids.add(update.hands[0]!.id);
    }
    expect([...ids]).toEqual([1]);
  });

  it('keeps ids when the tracker reports hands in a different order', () => {
    const tracker = new HandIdentityTracker();
    const first = tracker.update(frame(0, [right, left]));
    const rightId = first.hands.find((hand) => hand.handedness === 'right')!.id;
    for (let step = 1; step < 20; step += 1) {
      const order = step % 2 === 0 ? [right, left] : [left, right];
      const update = tracker.update(frame(step * 33, order));
      expect(update.hands.find((hand) => hand.handedness === 'right')!.id).toBe(rightId);
      expect(update.acquired).toEqual([]);
    }
  });

  it('reports acquisition, loss and re-acquisition within the timeout', () => {
    const tracker = new HandIdentityTracker({ lostTimeoutMs: 600 });
    expect(tracker.update(frame(0, [right])).acquired).toEqual([1]);
    expect(tracker.update(frame(33, [])).lost).toEqual([1]);
    const back = tracker.update(frame(400, [translateHand(right, 0.02, 0)]));
    expect(back.reacquired).toEqual([1]);
    expect(back.hands[0]!.id).toBe(1);
  });

  it('starts a new id after the re-acquisition window expires', () => {
    const tracker = new HandIdentityTracker({ lostTimeoutMs: 600 });
    tracker.update(frame(0, [right]));
    tracker.update(frame(33, []));
    const later = tracker.update(frame(1000, [right]));
    expect(later.expired).toEqual([1]);
    expect(later.acquired).toEqual([2]);
  });

  it('treats a large jump as a different hand', () => {
    const tracker = new HandIdentityTracker();
    tracker.update(frame(0, [right]));
    const jumped = tracker.update(frame(33, [translateHand(right, 0.6, 0)]));
    expect(jumped.acquired).toEqual([2]);
    expect(jumped.lost).toEqual([1]);
  });

  it('keeps identities of two hands that cross paths', () => {
    const tracker = new HandIdentityTracker();
    const initial = tracker.update(frame(0, [right, left]));
    const rightId = initial.hands.find((hand) => hand.observation === right)!.id;
    const leftId = initial.hands.find((hand) => hand.observation === left)!.id;
    // Right hand moves right, left hand moves left; they pass through the same spot.
    for (let step = 1; step <= 20; step += 1) {
      const movingRight = translateHand(right, step * 0.02, 0);
      const movingLeft = translateHand(left, -step * 0.02, 0);
      const update = tracker.update(frame(step * 33, [movingLeft, movingRight]));
      expect(update.hands.find((hand) => hand.observation === movingRight)!.id).toBe(rightId);
      expect(update.hands.find((hand) => hand.observation === movingLeft)!.id).toBe(leftId);
    }
  });

  it('smooths a brief handedness flicker', () => {
    const tracker = new HandIdentityTracker();
    for (let step = 0; step < 10; step += 1) {
      tracker.update(frame(step * 33, [right]));
    }
    const flipped = { ...right, handedness: 'left' as const, handednessScore: 0.6 };
    const update = tracker.update(frame(330, [flipped]));
    expect(update.hands[0]!.id).toBe(1);
    expect(update.hands[0]!.handedness).toBe('right');
  });

  it('follows a persistent handedness change', () => {
    const tracker = new HandIdentityTracker();
    tracker.update(frame(0, [right]));
    const flipped = { ...right, handedness: 'left' as const, handednessScore: 0.95 };
    let label = 'right';
    for (let step = 1; step < 30; step += 1) {
      label = tracker.update(frame(step * 33, [flipped])).hands[0]!.handedness;
    }
    expect(label).toBe('left');
  });

  it('reset starts ids from 1 again', () => {
    const tracker = new HandIdentityTracker();
    tracker.update(frame(0, [right, left]));
    tracker.reset();
    expect(tracker.update(frame(10, [left])).acquired).toEqual([1]);
  });
});
