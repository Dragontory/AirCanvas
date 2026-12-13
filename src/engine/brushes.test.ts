import { describe, expect, it } from 'vitest';
import {
  BRUSH_ORDER,
  BRUSH_PRESETS,
  clampOpacity,
  clampSize,
  SHAPE_PRESETS,
  sizeToSliderValue,
  sliderValueToSize,
  stepSize,
  type StylePreset,
} from './brushes';

const ALL_PRESETS: readonly StylePreset[] = [
  ...Object.values(BRUSH_PRESETS),
  ...Object.values(SHAPE_PRESETS),
];

describe('tool presets', () => {
  it('have coherent ranges for every brush and shape', () => {
    for (const preset of ALL_PRESETS) {
      expect(preset.minSize).toBeGreaterThan(0);
      expect(preset.defaultSize).toBeGreaterThanOrEqual(preset.minSize);
      expect(preset.defaultSize).toBeLessThanOrEqual(preset.maxSize);
      expect(preset.defaultOpacity).toBeGreaterThan(0);
      expect(preset.defaultOpacity).toBeLessThanOrEqual(1);
    }
  });

  it('lists every brush once, keyed by its kind', () => {
    expect(BRUSH_ORDER).toEqual(['pen', 'pencil', 'marker', 'highlighter', 'eraser']);
    for (const kind of BRUSH_ORDER) {
      expect(BRUSH_PRESETS[kind].kind).toBe(kind);
    }
  });

  it('marks only the eraser as not painting colour', () => {
    expect(BRUSH_ORDER.filter((kind) => !BRUSH_PRESETS[kind].paintsColor)).toEqual(['eraser']);
  });
});

describe('logarithmic size slider', () => {
  const pen = BRUSH_PRESETS.pen;

  it('maps the range endpoints to 0 and 1', () => {
    expect(sizeToSliderValue(pen, 1)).toBe(0);
    expect(sizeToSliderValue(pen, 48)).toBeCloseTo(1, 10);
    expect(sliderValueToSize(pen, 0)).toBe(1);
    expect(sliderValueToSize(pen, 1)).toBe(48);
  });

  it('round-trips every integer size of every preset', () => {
    for (const preset of ALL_PRESETS) {
      for (let size = preset.minSize; size <= preset.maxSize; size += 1) {
        expect(sliderValueToSize(preset, sizeToSliderValue(preset, size))).toBe(size);
      }
    }
  });

  it('places the geometric mean at the slider midpoint', () => {
    // s(0.5) = min · √(max/min) = √(min · max)
    expect(sliderValueToSize(BRUSH_PRESETS.eraser, 0.5)).toBe(Math.round(Math.sqrt(2 * 200)));
  });

  it('is monotonic', () => {
    let previous = 0;
    for (let value = 0; value <= 1; value += 0.01) {
      const size = sliderValueToSize(BRUSH_PRESETS.marker, value);
      expect(size).toBeGreaterThanOrEqual(previous);
      previous = size;
    }
  });
});

describe('size stepping and clamping', () => {
  const pen = BRUSH_PRESETS.pen;
  const eraser = BRUSH_PRESETS.eraser;

  it('always changes size by at least one unit', () => {
    expect(stepSize(pen, 1, 1)).toBe(2);
    expect(stepSize(pen, 2, 1)).toBe(3);
    expect(stepSize(pen, 3, -1)).toBe(2);
  });

  it('scales proportionally for large sizes', () => {
    expect(stepSize(eraser, 100, 1)).toBe(115);
    expect(stepSize(eraser, 115, -1)).toBe(100);
  });

  it('stops at the preset bounds', () => {
    expect(stepSize(pen, 48, 1)).toBe(48);
    expect(stepSize(pen, 1, -1)).toBe(1);
    expect(clampSize(pen, 1000)).toBe(48);
    expect(clampSize(pen, 3.6)).toBe(4);
  });

  it('clamps opacity to a visible minimum', () => {
    expect(clampOpacity(0)).toBe(0.05);
    expect(clampOpacity(2)).toBe(1);
    expect(clampOpacity(0.456)).toBe(0.46);
  });
});
