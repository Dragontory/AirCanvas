const HEX6 = /^#?([0-9a-f]{6})$/i;
const HEX3 = /^#?([0-9a-f]{3})$/i;

/**
 * Normalises user-entered colours to lowercase `#rrggbb`. Accepts 3- or 6-digit hex with or
 * without a leading `#`. Returns `null` for anything else.
 */
export function normalizeHexColor(input: string): string | null {
  const value = input.trim();
  const long = HEX6.exec(value);
  if (long?.[1] !== undefined) {
    return `#${long[1].toLowerCase()}`;
  }
  const short = HEX3.exec(value);
  if (short?.[1] !== undefined) {
    return `#${Array.from(short[1].toLowerCase(), (digit) => digit + digit).join('')}`;
  }
  return null;
}

/**
 * WCAG 2.x relative luminance of a `#rrggbb` colour, in [0, 1].
 * Each sRGB channel is linearised before the weighted sum (ITU-R BT.709 primaries).
 */
export function relativeLuminance(hex: string): number {
  const normalized = normalizeHexColor(hex);
  if (normalized === null) {
    throw new Error(`Invalid colour: ${hex}`);
  }
  const channel = (offset: number): number => {
    const srgb = Number.parseInt(normalized.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
