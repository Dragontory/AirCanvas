import { describe, expect, it } from 'vitest';
import committedReport from '../../docs/benchmarks/shape-recognition.md?raw';
import { renderShapeBenchmark } from './benchmark';

describe('shape recognition benchmark', () => {
  it('matches the committed results file (run `npm run bench:shapes` after changing recognition)', () => {
    expect(renderShapeBenchmark()).toBe(committedReport);
  });
});
