import { describe, expect, it } from 'vitest';
import {
  BRUSH_ORDER,
  BRUSH_PRESETS,
  brushSizeToSliderValue,
  clampBrushSize,
  clampOpacity,
  sliderValueToBrushSize,
  stepBrushSize,
} from './brushes';

describe('brush presets', () => {
  it('have coherent ranges for every brush', () => {
    for (const kind of BRUSH_ORDER) {
      const preset = BRUSH_PRESETS[kind];
      expect(preset.kind).toBe(kind);
      expect(preset.minSize).toBeGreaterThan(0);
      expect(preset.defaultSize).toBeGreaterThanOrEqual(preset.minSize);
      expect(preset.defaultSize).toBeLessThanOrEqual(preset.maxSize);
      expect(preset.defaultOpacity).toBeGreaterThan(0);
      expect(preset.defaultOpacity).toBeLessThanOrEqual(1);
    }
  });

  it('marks only the eraser as not painting colour', () => {
    expect(BRUSH_ORDER.filter((kind) => !BRUSH_PRESETS[kind].paintsColor)).toEqual(['eraser']);
  });
});

describe('logarithmic size slider', () => {
  it('maps the range endpoints to 0 and 1', () => {
    expect(brushSizeToSliderValue('pen', 1)).toBe(0);
    expect(brushSizeToSliderValue('pen', 48)).toBeCloseTo(1, 10);
    expect(sliderValueToBrushSize('pen', 0)).toBe(1);
    expect(sliderValueToBrushSize('pen', 1)).toBe(48);
  });

  it('round-trips every integer size', () => {
    for (const kind of BRUSH_ORDER) {
      const { minSize, maxSize } = BRUSH_PRESETS[kind];
      for (let size = minSize; size <= maxSize; size += 1) {
        expect(sliderValueToBrushSize(kind, brushSizeToSliderValue(kind, size))).toBe(size);
      }
    }
  });

  it('places the geometric mean at the slider midpoint', () => {
    // s(0.5) = min · √(max/min) = √(min · max)
    expect(sliderValueToBrushSize('eraser', 0.5)).toBe(Math.round(Math.sqrt(2 * 200)));
  });

  it('is monotonic', () => {
    let previous = 0;
    for (let value = 0; value <= 1; value += 0.01) {
      const size = sliderValueToBrushSize('marker', value);
      expect(size).toBeGreaterThanOrEqual(previous);
      previous = size;
    }
  });
});

describe('size stepping and clamping', () => {
  it('always changes size by at least one unit', () => {
    expect(stepBrushSize('pen', 1, 1)).toBe(2);
    expect(stepBrushSize('pen', 2, 1)).toBe(3);
    expect(stepBrushSize('pen', 3, -1)).toBe(2);
  });

  it('scales proportionally for large sizes', () => {
    expect(stepBrushSize('eraser', 100, 1)).toBe(115);
    expect(stepBrushSize('eraser', 115, -1)).toBe(100);
  });

  it('stops at the preset bounds', () => {
    expect(stepBrushSize('pen', 48, 1)).toBe(48);
    expect(stepBrushSize('pen', 1, -1)).toBe(1);
    expect(clampBrushSize('pen', 1000)).toBe(48);
    expect(clampBrushSize('pen', 3.6)).toBe(4);
  });

  it('clamps opacity to a visible minimum', () => {
    expect(clampOpacity(0)).toBe(0.05);
    expect(clampOpacity(2)).toBe(1);
    expect(clampOpacity(0.456)).toBe(0.46);
  });
});
