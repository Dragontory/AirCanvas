import { describe, expect, it } from 'vitest';
import committed from '../../lab/tests/data/reference.json?raw';
import fist from './fixtures/landmarks/fist.json?raw';
import pointingUp from './fixtures/landmarks/pointing_up.json?raw';
import rightHands from './fixtures/landmarks/right_hands.json?raw';
import thumbUp from './fixtures/landmarks/thumb_up.json?raw';
import victory from './fixtures/landmarks/victory.json?raw';
import { labReference, referenceSignal } from './labReference';

describe('Python lab reference data', () => {
  it('matches the committed file (run `npm run lab:reference` after changing filters or hand features)', () => {
    const fixtures = {
      right_hands: rightHands,
      thumb_up: thumbUp,
      pointing_up: pointingUp,
      victory,
      fist,
    };
    expect(labReference(fixtures)).toBe(committed);
  });

  it('exercises a dropout and a duplicate timestamp', () => {
    const { times } = referenceSignal();
    const steps = times.slice(1).map((time, index) => time - times[index]!);
    expect(Math.max(...steps)).toBeGreaterThan(250);
    expect(steps).toContain(0);
  });
});
