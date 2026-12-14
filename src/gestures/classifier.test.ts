import { describe, expect, it } from 'vitest';
import { analyzeHand } from '../hands/handModel';
import { parseLandmarkRecording, recordingToFrames } from '../hands/recording';
import fist from '../test/fixtures/landmarks/fist.json';
import pointingUp from '../test/fixtures/landmarks/pointing_up.json';
import rightHands from '../test/fixtures/landmarks/right_hands.json';
import thumbUp from '../test/fixtures/landmarks/thumb_up.json';
import victory from '../test/fixtures/landmarks/victory.json';
import { POSES, poseFeatures, type Pose } from '../test/gestureFixtures';
import { syntheticHand } from '../test/syntheticHand';
import { classifyGesture, DEFAULT_THRESHOLDS } from './classifier';
import { gestureFeatures } from './features';
import type { GestureKind } from './gestures';
import { DEFAULT_GESTURE_SETTINGS, releaseThresholds } from './settings';

function realGestures(recording: unknown): GestureKind[] {
  const [frame] = recordingToFrames(parseLandmarkRecording(recording));
  return frame!.hands.map((hand) =>
    classifyGesture(
      gestureFeatures(
        hand,
        analyzeHand(hand, frame!.imageWidth, frame!.imageHeight),
        frame!.imageWidth,
        frame!.imageHeight,
      ),
    ),
  );
}

describe('classifyGesture', () => {
  it('recognises the real MediaPipe fixtures', () => {
    expect(realGestures(pointingUp)).toEqual(['point']);
    expect(realGestures(victory)).toEqual(['two-finger']);
    expect(realGestures(fist)).toEqual(['fist']);
    expect(realGestures(thumbUp)).toEqual(['thumbs-up']);
    expect(realGestures(rightHands)).toEqual(['open-palm', 'open-palm']);
  });

  it('keeps a real fist from counting as a pinch, though its thumb is close to the index', () => {
    const [frame] = recordingToFrames(parseLandmarkRecording(fist));
    const hand = frame!.hands[0]!;
    const features = gestureFeatures(
      hand,
      analyzeHand(hand, frame!.imageWidth, frame!.imageHeight),
      frame!.imageWidth,
      frame!.imageHeight,
    );
    expect(features.pinchRatio).toBeLessThan(DEFAULT_THRESHOLDS.pinchRatio);
    expect(features.indexReach).toBeLessThan(DEFAULT_THRESHOLDS.pinchMinReach);
    expect(classifyGesture(features)).toBe('fist');
  });

  it.each<[Pose, GestureKind]>([
    ['point', 'point'],
    ['pinch', 'pinch'],
    ['loose-pinch', 'point'],
    ['two-finger', 'two-finger'],
    ['fist', 'fist'],
    ['open-palm', 'open-palm'],
    ['thumbs-up', 'thumbs-up'],
    ['three', 'none'],
  ])('classifies the synthetic %s pose as %s', (pose, expected) => {
    expect(classifyGesture(poseFeatures(pose))).toBe(expected);
  });

  it('treats a loosened pinch as still pinching under the release thresholds (hysteresis)', () => {
    const loose = poseFeatures('loose-pinch');
    expect(classifyGesture(loose, releaseThresholds(DEFAULT_GESTURE_SETTINGS))).toBe('pinch');
  });

  it('gives pinch priority over other poses (an "OK" sign pinches)', () => {
    const ok = syntheticHand({ pinchGap: 0.01 }); // other fingers straight
    const features = gestureFeatures(ok, analyzeHand(ok, 1280, 720), 1280, 720);
    expect(classifyGesture(features)).toBe('pinch');
  });

  it('is independent of hand size and distance from the camera', () => {
    for (const pose of Object.keys(POSES) as Pose[]) {
      const expected = classifyGesture(poseFeatures(pose));
      for (const [size, scale] of [
        [0.8, 1.5],
        [1.25, 5],
      ] as const) {
        const hand = syntheticHand({ ...POSES[pose], size, scale });
        const features = gestureFeatures(hand, analyzeHand(hand, 1280, 720), 1280, 720);
        expect(classifyGesture(features)).toBe(expected);
      }
    }
  });

  it('recognises a left hand the same way', () => {
    for (const pose of Object.keys(POSES) as Pose[]) {
      expect(classifyGesture(poseFeatures(pose, { handedness: 'left' }))).toBe(
        classifyGesture(poseFeatures(pose)),
      );
    }
  });

  it('only calls it thumbs up when the thumb points up', () => {
    const upsideDown = syntheticHand({
      ...POSES['thumbs-up'],
      rotations: [{ axis: { x: 0, y: 0, z: 1 }, angle: Math.PI }],
    });
    const features = gestureFeatures(upsideDown, analyzeHand(upsideDown, 1280, 720), 1280, 720);
    expect(features.thumbUpAngle).toBeGreaterThan(Math.PI / 2);
    expect(classifyGesture(features)).toBe('fist');
  });

  it('refuses fingers that are neither clearly extended nor clearly folded', () => {
    // Middle finger half bent: not two fingers, not pointing.
    const hand = syntheticHand({ curls: { thumb: 1, middle: 0.45, ring: 1, pinky: 1 } });
    const features = gestureFeatures(hand, analyzeHand(hand, 1280, 720), 1280, 720);
    expect(features.extension.middle).toBeGreaterThan(DEFAULT_THRESHOLDS.folded);
    expect(features.extension.middle).toBeLessThan(DEFAULT_THRESHOLDS.extended);
    expect(classifyGesture(features)).toBe('none');
  });
});
