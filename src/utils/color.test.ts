import { describe, expect, it } from 'vitest';
import { normalizeHexColor, relativeLuminance } from './color';

describe('normalizeHexColor', () => {
  it.each([
    ['#AABBCC', '#aabbcc'],
    ['aabbcc', '#aabbcc'],
    ['  #0F0  ', '#00ff00'],
    ['fff', '#ffffff'],
  ])('normalises %j to %s', (input, expected) => {
    expect(normalizeHexColor(input)).toBe(expected);
  });

  it.each(['', '#12', '#12345', 'zzzzzz', '#1234567', 'rgb(0,0,0)'])('rejects %j', (input) => {
    expect(normalizeHexColor(input)).toBeNull();
  });
});

describe('relativeLuminance', () => {
  it('spans 0 (black) to 1 (white)', () => {
    expect(relativeLuminance('#000000')).toBe(0);
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 10);
  });

  it('weights green most and blue least, per BT.709', () => {
    const red = relativeLuminance('#ff0000');
    const green = relativeLuminance('#00ff00');
    const blue = relativeLuminance('#0000ff');
    expect(green).toBeGreaterThan(red);
    expect(red).toBeGreaterThan(blue);
    expect(red + green + blue).toBeCloseTo(1, 10);
  });

  it('throws for invalid colours', () => {
    expect(() => relativeLuminance('nope')).toThrow();
  });
});
