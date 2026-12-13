import { describe, expect, it } from 'vitest';
import { FULL_CURL, syntheticHand } from '../test/syntheticHand';
import { mulberry32 } from '../math/random';
import { analyzeHand, extensionFromBend, jointBend, palmNormal } from './handModel';
import { FINGER_NAMES, LANDMARK, type FingerName } from './landmarks';

const WIDTH = 1280;
const HEIGHT = 720;

const Y_AXIS = { x: 0, y: 1, z: 0 };
const X_AXIS = { x: 1, y: 0, z: 0 };
const Z_AXIS = { x: 0, y: 0, z: 1 };

function analyze(options: Parameters<typeof syntheticHand>[0] = {}) {
  return analyzeHand(syntheticHand(options), WIDTH, HEIGHT);
}

function allCurled(except: FingerName[] = []): Partial<Record<FingerName, number>> {
  return Object.fromEntries(
    FINGER_NAMES.map((finger) => [finger, except.includes(finger) ? 0 : 1]),
  );
}

describe('jointBend', () => {
  it('is zero for collinear bones and π/2 for a right angle', () => {
    const a = { x: 0, y: 0, z: 0 };
    const b = { x: 1, y: 0, z: 0 };
    expect(jointBend(a, b, { x: 2, y: 0, z: 0 })).toBeCloseTo(0, 12);
    expect(jointBend(a, b, { x: 1, y: 1, z: 0 })).toBeCloseTo(Math.PI / 2, 12);
  });
});

describe('extensionFromBend', () => {
  it('maps straight to 1, curled to 0, and clamps beyond', () => {
    expect(extensionFromBend(0, 'index')).toBe(1);
    expect(extensionFromBend(10, 'index')).toBe(0);
    expect(extensionFromBend(0.35 + (3.4 - 0.35) / 2, 'index')).toBeCloseTo(0.5, 12);
  });
});

describe('analyzeHand: fingers', () => {
  it('measures the exact joint angles of a synthetic hand', () => {
    const analysis = analyze({ curls: { index: 0.5, thumb: 0.5 } });
    const expected = FULL_CURL.index.map((angle) => angle * 0.5);
    analysis.fingers.index.bends.forEach((bend, joint) => {
      expect(bend).toBeCloseTo(expected[joint]!, 9);
    });
    const thumbExpected = FULL_CURL.thumb.map((angle) => angle * 0.5);
    analysis.fingers.thumb.bends.forEach((bend, joint) => {
      expect(bend).toBeCloseTo(thumbExpected[joint]!, 9);
    });
  });

  it('reports an open hand as all fingers extended', () => {
    const analysis = analyze();
    for (const finger of FINGER_NAMES) {
      expect(analysis.fingers[finger].extended).toBe(true);
      expect(analysis.fingers[finger].extension).toBe(1);
    }
  });

  it('reports a fist as all fingers curled', () => {
    const analysis = analyze({ curls: allCurled() });
    for (const finger of FINGER_NAMES) {
      expect(analysis.fingers[finger].extended).toBe(false);
      expect(analysis.fingers[finger].extension).toBe(0);
    }
  });

  it('distinguishes a pointing hand', () => {
    const analysis = analyze({ curls: allCurled(['index']) });
    expect(FINGER_NAMES.filter((finger) => analysis.fingers[finger].extended)).toEqual(['index']);
  });

  it('extension falls monotonically as a finger curls', () => {
    const values = [0, 0.2, 0.4, 0.6, 0.8, 1].map(
      (curl) => analyze({ curls: { middle: curl } }).fingers.middle.extension,
    );
    for (let index = 1; index < values.length; index += 1) {
      expect(values[index]!).toBeLessThanOrEqual(values[index - 1]!);
    }
    expect(values[0]).toBe(1);
    expect(values.at(-1)).toBe(0);
  });

  it('is invariant to hand rotation and size', () => {
    const random = mulberry32(7);
    const reference = analyze({ curls: { index: 0.3, ring: 0.7 } });
    for (let trial = 0; trial < 50; trial += 1) {
      const rotated = analyze({
        curls: { index: 0.3, ring: 0.7 },
        size: 0.7 + random() * 0.6,
        rotations: [
          {
            axis: { x: random() - 0.5, y: random() - 0.5, z: random() - 0.5 },
            angle: random() * 6,
          },
        ],
      });
      for (const finger of FINGER_NAMES) {
        rotated.fingers[finger].bends.forEach((bend, joint) => {
          expect(bend).toBeCloseTo(reference.fingers[finger].bends[joint]!, 9);
        });
      }
      expect(rotated.pinchRatio).toBeCloseTo(reference.pinchRatio, 9);
    }
  });
});

describe('analyzeHand: palm', () => {
  it('detects a palm facing the camera, for both hands', () => {
    expect(analyze({ handedness: 'right' }).palmFacing).toBeCloseTo(1, 9);
    expect(analyze({ handedness: 'left' }).palmFacing).toBeCloseTo(1, 9);
  });

  it('detects the back of the hand facing the camera', () => {
    const turned = [{ axis: Y_AXIS, angle: Math.PI }];
    expect(analyze({ handedness: 'right', rotations: turned }).palmFacing).toBeCloseTo(-1, 9);
    expect(analyze({ handedness: 'left', rotations: turned }).palmFacing).toBeCloseTo(-1, 9);
  });

  it('reports an edge-on palm as neither', () => {
    const facing = analyze({ rotations: [{ axis: Y_AXIS, angle: Math.PI / 2 }] }).palmFacing;
    expect(facing).toBeCloseTo(0, 9);
  });

  it('keeps facing the camera when the hand rolls in the image plane', () => {
    const rolled = analyze({ rotations: [{ axis: Z_AXIS, angle: 2 }] });
    expect(rolled.palmFacing).toBeCloseTo(1, 9);
  });

  it('tilting the palm by θ gives cos θ', () => {
    const tilted = analyze({ rotations: [{ axis: X_AXIS, angle: Math.PI / 3 }] });
    expect(tilted.palmFacing).toBeCloseTo(0.5, 9);
  });

  it('palm normal is a unit vector', () => {
    const hand = syntheticHand({ rotations: [{ axis: { x: 1, y: 2, z: 3 }, angle: 1 }] });
    const normal = palmNormal(hand.worldLandmarks, 'right');
    expect(Math.hypot(normal.x, normal.y, normal.z)).toBeCloseTo(1, 12);
  });

  it('palm centre is the mean of the wrist and finger bases', () => {
    const hand = syntheticHand();
    const analysis = analyzeHand(hand, WIDTH, HEIGHT);
    const indices = [0, 5, 9, 13, 17];
    const expectedX = indices.reduce((sum, i) => sum + hand.landmarks[i]!.x, 0) / indices.length;
    expect(analysis.palmCenter.x).toBeCloseTo(expectedX, 12);
  });

  it('measures palm size in metres and image pixels', () => {
    const hand = syntheticHand({ scale: 2, aspect: WIDTH / HEIGHT });
    const analysis = analyzeHand(hand, WIDTH, HEIGHT);
    const wrist = hand.worldLandmarks[LANDMARK.wrist]!;
    const middle = hand.worldLandmarks[LANDMARK.middleMcp]!;
    const metres = Math.hypot(middle.x - wrist.x, middle.y - wrist.y, middle.z - wrist.z);
    expect(analysis.palmSize).toBeCloseTo(metres, 12);
    // The template palm is ~9 cm; at 2 normalised widths per metre that is 0.18 × 1280 px.
    expect(analysis.imagePalmSize).toBeCloseTo(metres * 2 * WIDTH, 6);
  });
});

describe('analyzeHand: pinch', () => {
  it('measures the thumb–index gap in metres and relative to palm size', () => {
    const analysis = analyze({ pinchGap: 0.01 });
    expect(analysis.pinchDistance).toBeCloseTo(0.01, 12);
    expect(analysis.pinchRatio).toBeCloseTo(0.01 / analysis.palmSize, 12);
  });

  it('ratio does not change with hand size (distance from the camera)', () => {
    const small = analyze({ pinchGap: 0.01, size: 0.6 });
    const large = analyze({ pinchGap: 0.01 / 0.6, size: 1 });
    expect(small.pinchRatio).toBeCloseTo(large.pinchRatio, 9);
  });

  it('an open hand has a much larger ratio than a pinch', () => {
    expect(analyze().pinchRatio).toBeGreaterThan(0.5);
    expect(analyze({ pinchGap: 0.005 }).pinchRatio).toBeLessThan(0.1);
  });
});
