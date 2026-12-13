export interface PaletteColor {
  readonly name: string;
  readonly hex: string;
}

/** Curated default swatches, tuned to read well on both dark and light backgrounds. */
export const DEFAULT_PALETTE: readonly PaletteColor[] = [
  { name: 'Snow', hex: '#f4f4f5' },
  { name: 'Silver', hex: '#a1a1aa' },
  { name: 'Graphite', hex: '#4a4a55' },
  { name: 'Ink', hex: '#0f0f12' },
  { name: 'Coral', hex: '#f26b5b' },
  { name: 'Amber', hex: '#f5a524' },
  { name: 'Lemon', hex: '#f2d74b' },
  { name: 'Mint', hex: '#4cc38a' },
  { name: 'Teal', hex: '#2fb5aa' },
  { name: 'Sky', hex: '#4ea8f5' },
  { name: 'Periwinkle', hex: '#8a8ff7' },
  { name: 'Orchid', hex: '#d07cf2' },
];

export const DEFAULT_COLOR = '#f4f4f5';
