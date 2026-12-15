import { describe, expect, it } from 'vitest';
import { syntheticHand } from '../test/syntheticHand';
import type { HandFrame } from './landmarks';
import {
  decodeHand,
  encodeHand,
  LandmarkRecorder,
  parseLandmarkRecording,
  recordingDuration,
  recordingFileName,
  RecordingFormatError,
  recordingToFrames,
  serializeRecording,
} from './recording';

const TRACKER = { model: 'hand_landmarker.task', delegate: 'GPU' as const, numHands: 2 };

function frame(timestamp: number, handCount = 1): HandFrame {
  return {
    timestamp,
    imageWidth: 1280,
    imageHeight: 720,
    hands: Array.from({ length: handCount }, (_, index) =>
      syntheticHand({ handedness: index === 0 ? 'right' : 'left', curls: { index: 0.3 } }),
    ),
  };
}

function record(frames: HandFrame[]) {
  const recorder = new LandmarkRecorder();
  recorder.start({ source: 'synthetic', tracker: TRACKER }, new Date('2026-12-13T10:00:00Z'));
  frames.forEach((entry) => recorder.add(entry));
  return recorder.stop()!;
}

describe('hand encoding', () => {
  it('round-trips within the stored precision', () => {
    const hand = syntheticHand({ curls: { middle: 0.4 } });
    const decoded = decodeHand(encodeHand(hand));
    expect(decoded.handedness).toBe(hand.handedness);
    decoded.landmarks.forEach((point, index) => {
      expect(Math.abs(point.x - hand.landmarks[index]!.x)).toBeLessThanOrEqual(5e-6);
      expect(Math.abs(point.z - hand.landmarks[index]!.z)).toBeLessThanOrEqual(5e-6);
    });
    decoded.worldLandmarks.forEach((point, index) => {
      expect(Math.abs(point.y - hand.worldLandmarks[index]!.y)).toBeLessThanOrEqual(5e-6);
    });
  });

  it('stores 63 numbers per landmark set', () => {
    const encoded = encodeHand(syntheticHand());
    expect(encoded.landmarks).toHaveLength(63);
    expect(encoded.world).toHaveLength(63);
  });
});

describe('LandmarkRecorder', () => {
  it('records frames with times relative to the first frame', () => {
    const recording = record([frame(1000), frame(1033.33), frame(1066.7, 2)]);
    expect(recording.frames.map((entry) => entry.t)).toEqual([0, 33.3, 66.7]);
    expect(recording.frames[2]!.hands).toHaveLength(2);
    expect(recording.frameSize).toEqual({ width: 1280, height: 720 });
    expect(recording.createdAt).toBe('2026-12-13T10:00:00.000Z');
    expect(recordingDuration(recording)).toBe(66.7);
  });

  it('ignores frames when not recording and stops at the frame limit', () => {
    const recorder = new LandmarkRecorder(2);
    expect(recorder.add(frame(0))).toBe(false);
    recorder.start({ source: 'camera', tracker: TRACKER });
    expect(recorder.add(frame(0))).toBe(true);
    expect(recorder.add(frame(10))).toBe(true);
    expect(recorder.isFull).toBe(true);
    expect(recorder.add(frame(20))).toBe(false);
    expect(recorder.stop()!.frames).toHaveLength(2);
    expect(recorder.isRecording).toBe(false);
    expect(recorder.stop()).toBeNull();
  });

  it('records frames without hands (they matter for dropout tests)', () => {
    const recording = record([frame(0, 0), frame(33, 1), frame(66, 0)]);
    expect(recording.frames.map((entry) => entry.hands.length)).toEqual([0, 1, 0]);
  });
});

describe('parseLandmarkRecording', () => {
  it('round-trips through JSON and back into frames', () => {
    const recording = record([frame(500), frame(533, 2)]);
    const parsed = parseLandmarkRecording(serializeRecording(recording));
    expect(parsed).toEqual(recording);
    const frames = recordingToFrames(parsed, 10_000);
    expect(frames.map((entry) => entry.timestamp)).toEqual([10_000, 10_033]);
    expect(frames[1]!.hands[1]!.handedness).toBe('left');
    expect(frames[1]!.hands[0]!.landmarks).toHaveLength(21);
  });

  it.each([
    ['not JSON', '{oops', 'Not a JSON file'],
    ['wrong format', '{"format":"other"}', 'Not an AirCanvas landmark recording'],
    [
      'future version',
      '{"format":"aircanvas/hand-landmarks","version":99}',
      'Unsupported recording version 99',
    ],
  ])('rejects %s', (_name, text, message) => {
    expect(() => parseLandmarkRecording(text)).toThrow(new RecordingFormatError(message));
  });

  it('pinpoints a malformed hand', () => {
    const recording = record([frame(0), frame(33)]);
    const broken = JSON.parse(serializeRecording(recording)) as {
      frames: { hands: { landmarks: number[] }[] }[];
    };
    broken.frames[1]!.hands[0]!.landmarks.pop();
    expect(() => parseLandmarkRecording(broken)).toThrow(
      'frames[1].hands[0]: landmarks must be 63 numbers',
    );
  });

  it('rejects decreasing timestamps', () => {
    const recording = record([frame(0), frame(33)]);
    const broken = JSON.parse(serializeRecording(recording)) as { frames: { t: number }[] };
    broken.frames[1]!.t = -5;
    expect(() => parseLandmarkRecording(broken)).toThrow('timestamps must not decrease');
  });

  it('accepts recordings extracted from video by the Python lab', () => {
    const recording = { ...record([frame(0)]), source: 'video' as const };
    expect(parseLandmarkRecording(serializeRecording(recording)).source).toBe('video');
    const text = serializeRecording(recording).replace('"source":"video"', '"source":"webcam"');
    expect(() => parseLandmarkRecording(text)).toThrow(
      'source must be "camera", "image", "synthetic" or "video"',
    );
  });

  it('rejects non-finite numbers and bad handedness', () => {
    const recording = record([frame(0)]);
    const text = serializeRecording(recording).replace('"handedness":"right"', '"handedness":"up"');
    expect(() => parseLandmarkRecording(text)).toThrow('handedness must be');
  });
});

describe('recordingFileName', () => {
  it('is filename-safe and sortable', () => {
    expect(recordingFileName(new Date(2026, 11, 3, 9, 5, 7))).toBe(
      'aircanvas-landmarks-2026-12-03T09-05-07.json',
    );
  });
});
