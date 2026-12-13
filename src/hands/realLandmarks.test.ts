import { describe, expect, it } from 'vitest';
import fist from '../test/fixtures/landmarks/fist.json';
import pointingUp from '../test/fixtures/landmarks/pointing_up.json';
import rightHands from '../test/fixtures/landmarks/right_hands.json';
import thumbUp from '../test/fixtures/landmarks/thumb_up.json';
import victory from '../test/fixtures/landmarks/victory.json';
import { analyzeHand } from './handModel';
import { FINGER_NAMES, isCompleteHand } from './landmarks';
import { parseLandmarkRecording, recordingToFrames } from './recording';

/**
 * Regression tests on real MediaPipe output (see src/test/fixtures/landmarks/README.md).
 * They pin down how the hand model interprets genuine landmarks, which synthetic hands cannot
 * fully represent (real joints are never perfectly straight or perfectly bent).
 */
const FIXTURES: Record<string, unknown> = {
  right_hands: rightHands,
  thumb_up: thumbUp,
  pointing_up: pointingUp,
  victory,
  fist,
};

function load(name: string) {
  const recording = parseLandmarkRecording(FIXTURES[name]);
  const [frame] = recordingToFrames(recording);
  if (frame === undefined) {
    throw new Error(`${name} has no frames`);
  }
  return frame.hands.map((hand) => ({
    hand,
    analysis: analyzeHand(hand, frame.imageWidth, frame.imageHeight),
  }));
}

function extendedFingers(name: string, handIndex = 0): string[] {
  const entry = load(name)[handIndex];
  if (entry === undefined) {
    throw new Error(`${name} has no hand ${handIndex}`);
  }
  return FINGER_NAMES.filter((finger) => entry.analysis.fingers[finger].extended);
}

describe('real MediaPipe landmarks', () => {
  it('fixtures are complete 21-point hands in both coordinate systems', () => {
    for (const name of ['right_hands', 'thumb_up', 'pointing_up', 'victory', 'fist']) {
      for (const { hand } of load(name)) {
        expect(isCompleteHand(hand.landmarks)).toBe(true);
        expect(isCompleteHand(hand.worldLandmarks)).toBe(true);
      }
    }
  });

  it.each([
    ['thumb_up', ['thumb']],
    ['pointing_up', ['index']],
    ['victory', ['index', 'middle']],
    ['fist', []],
  ])('%s: extended fingers are %j', (name, expected) => {
    expect(extendedFingers(name)).toEqual(expected);
  });

  it('two open right hands: all fingers extended, backs facing the camera', () => {
    const hands = load('right_hands');
    expect(hands).toHaveLength(2);
    for (const { hand, analysis } of hands) {
      expect(hand.handedness).toBe('right');
      expect(FINGER_NAMES.every((finger) => analysis.fingers[finger].extended)).toBe(true);
      // The photo shows the backs of both hands.
      expect(analysis.palmFacing).toBeLessThan(-0.5);
      expect(analysis.pinchRatio).toBeGreaterThan(0.5);
    }
  });

  it('palm sizes are plausible for adult hands', () => {
    for (const name of ['right_hands', 'thumb_up', 'pointing_up', 'victory', 'fist']) {
      for (const { analysis } of load(name)) {
        // Wrist to middle-finger base: a few centimetres in MediaPipe's world units.
        expect(analysis.palmSize).toBeGreaterThan(0.04);
        expect(analysis.palmSize).toBeLessThan(0.12);
      }
    }
  });
});
