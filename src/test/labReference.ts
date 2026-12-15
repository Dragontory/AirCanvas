import { analyzeHand } from '../hands/handModel';
import { PALM_LANDMARKS } from '../hands/landmarks';
import { decodeHand, parseLandmarkRecording } from '../hands/recording';
import { mulberry32 } from '../math/random';
import { createFilter, filterParameters, SMOOTHING_KINDS } from '../signal/smoothing';

/**
 * Reference values for the Python lab's tests (`lab/tests/data/reference.json`), computed by
 * the app's own TypeScript code, so the lab's NumPy ports of the filters and hand features are
 * checked against the real thing. Regenerate with `npm run lab:reference`; a test fails when the
 * committed file is out of date.
 */

const FIXTURE_NAMES = ['right_hands', 'thumb_up', 'pointing_up', 'victory', 'fist'] as const;

const round = (value: number): number => Number(value.toPrecision(12));

/**
 * A fingertip-like 2D signal in image heights: a slow curve with noise, sampled at a jittery
 * 30 fps with a 400 ms dropout and a duplicate timestamp, to exercise every filter branch.
 */
export function referenceSignal(): { times: number[]; values: number[][] } {
  const random = mulberry32(2026);
  const times: number[] = [];
  const values: number[][] = [];
  let time = 0;
  for (let index = 0; index < 150; index += 1) {
    time += index === 60 ? 400 : index === 90 ? 0 : 33.3 + (random() - 0.5) * 8;
    const u = time / 1000;
    times.push(round(time));
    values.push([
      round(0.9 + 0.3 * Math.sin(u * 1.7) + (random() - 0.5) * 0.004),
      round(0.5 + 0.2 * Math.cos(u * 2.3) + (random() - 0.5) * 0.004),
    ]);
  }
  return { times, values };
}

export function labReference(fixtures: Readonly<Record<string, string>>): string {
  const signal = referenceSignal();
  const filters = SMOOTHING_KINDS.flatMap((kind) =>
    [0, 0.5, 1].map((strength) => {
      const parameters = filterParameters({ kind, strength });
      const filter = createFilter(parameters);
      const output = signal.times.map((time, index) =>
        filter.filter(signal.values[index]!, time).map(round),
      );
      return { kind, strength, parameters, output };
    }),
  );
  const features = FIXTURE_NAMES.map((name) => {
    const text = fixtures[name];
    if (text === undefined) {
      throw new Error(`Missing fixture ${name}`);
    }
    const recording = parseLandmarkRecording(text);
    const { width, height } = recording.frameSize;
    return {
      fixture: `${name}.json`,
      hands: recording.frames[0]!.hands.map((encoded) => {
        const hand = decodeHand(encoded);
        const analysis = analyzeHand(hand, width, height);
        return {
          handedness: hand.handedness,
          palmSize: round(analysis.palmSize),
          pinchDistance: round(analysis.pinchDistance),
          pinchRatio: round(analysis.pinchRatio),
          imagePalmSize: round(analysis.imagePalmSize),
          palmCenter: [round(analysis.palmCenter.x), round(analysis.palmCenter.y)],
        };
      }),
    };
  });
  return `${JSON.stringify({
    generator: 'npm run lab:reference (src/test/labReference.ts)',
    palmLandmarks: PALM_LANDMARKS,
    signal,
    filters,
    features,
  })}\n`;
}
