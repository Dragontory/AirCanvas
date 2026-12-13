import { describe, expect, it } from 'vitest';
import { MAX_BACKING_STORE_PIXELS, resolveBackingStore } from './backingStore';

describe('resolveBackingStore', () => {
  it('scales the CSS size by the device pixel ratio', () => {
    expect(resolveBackingStore(800, 600, 2)).toEqual({ width: 1600, height: 1200, pixelRatio: 2 });
  });

  it('rounds fractional sizes from fractional scale factors', () => {
    expect(resolveBackingStore(1001, 501, 1.25)).toEqual({
      width: 1251,
      height: 626,
      pixelRatio: 1.25,
    });
  });

  it('treats invalid ratios as 1 and never returns a zero-sized store', () => {
    expect(resolveBackingStore(10, 10, Number.NaN)).toMatchObject({ width: 10, pixelRatio: 1 });
    expect(resolveBackingStore(0, 0, 2)).toEqual({ width: 1, height: 1, pixelRatio: 2 });
  });

  it('caps the area on huge displays while preserving aspect ratio', () => {
    const size = resolveBackingStore(3840, 2160, 3);
    expect(size.width * size.height).toBeLessThanOrEqual(MAX_BACKING_STORE_PIXELS);
    expect(size.width / size.height).toBeCloseTo(3840 / 2160, 2);
    expect(size.pixelRatio).toBeLessThan(3);
  });
});
