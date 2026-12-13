import { clamp, roundTo } from '../math/scalar';
import type { BrushKind, ShapeKind } from './types';

/** Size and opacity ranges for any tool that produces strokes. */
export interface StylePreset {
  readonly label: string;
  readonly minSize: number;
  readonly maxSize: number;
  readonly defaultSize: number;
  readonly defaultOpacity: number;
}

/** Semantic description of a brush. Rendering details live in `render/brushRenderStyles.ts`. */
export interface BrushPreset extends StylePreset {
  readonly kind: BrushKind;
  /** False for the eraser, which removes coverage instead of depositing colour. */
  readonly paintsColor: boolean;
}

export const BRUSH_PRESETS: Readonly<Record<BrushKind, BrushPreset>> = {
  pen: {
    kind: 'pen',
    label: 'Pen',
    minSize: 1,
    maxSize: 48,
    defaultSize: 4,
    defaultOpacity: 1,
    paintsColor: true,
  },
  pencil: {
    kind: 'pencil',
    label: 'Pencil',
    minSize: 1,
    maxSize: 32,
    defaultSize: 3,
    defaultOpacity: 0.9,
    paintsColor: true,
  },
  marker: {
    kind: 'marker',
    label: 'Marker',
    minSize: 2,
    maxSize: 96,
    defaultSize: 14,
    defaultOpacity: 0.85,
    paintsColor: true,
  },
  highlighter: {
    kind: 'highlighter',
    label: 'Highlighter',
    minSize: 4,
    maxSize: 120,
    defaultSize: 26,
    defaultOpacity: 0.35,
    paintsColor: true,
  },
  eraser: {
    kind: 'eraser',
    label: 'Eraser',
    minSize: 2,
    maxSize: 200,
    defaultSize: 28,
    defaultOpacity: 1,
    paintsColor: false,
  },
};

const SHAPE_STYLE: Omit<StylePreset, 'label'> = {
  minSize: 1,
  maxSize: 48,
  defaultSize: 4,
  defaultOpacity: 1,
};

export const SHAPE_PRESETS: Readonly<Record<ShapeKind, StylePreset>> = {
  line: { label: 'Line', ...SHAPE_STYLE },
  rectangle: { label: 'Rectangle', ...SHAPE_STYLE },
  ellipse: { label: 'Ellipse', ...SHAPE_STYLE },
};

/** Display order of brushes in toolbars and menus. */
export const BRUSH_ORDER: readonly BrushKind[] = [
  'pen',
  'pencil',
  'marker',
  'highlighter',
  'eraser',
];

export const MIN_OPACITY = 0.05;

/** Multiplicative step used by the `[` / `]` size shortcuts. */
export const SIZE_STEP_RATIO = 1.15;

export function clampSize(preset: StylePreset, size: number): number {
  return clamp(Math.round(size), preset.minSize, preset.maxSize);
}

export function clampOpacity(opacity: number): number {
  return roundTo(clamp(opacity, MIN_OPACITY, 1), 2);
}

/**
 * Maps a size to a slider position in [0, 1] on a logarithmic scale.
 *
 * Perceived size differences are roughly proportional to the size itself (Weber–Fechner), so a
 * linear slider wastes most of its travel on large sizes. With s = s_min · (s_max / s_min)^v the
 * slider gives the same resolution to 2→4 px as to 40→80 px.
 */
export function sizeToSliderValue(preset: StylePreset, size: number): number {
  const { minSize, maxSize } = preset;
  return Math.log(clamp(size, minSize, maxSize) / minSize) / Math.log(maxSize / minSize);
}

/** Inverse of {@link sizeToSliderValue}, rounded to a whole world unit. */
export function sliderValueToSize(preset: StylePreset, value: number): number {
  const { minSize, maxSize } = preset;
  return clampSize(preset, minSize * (maxSize / minSize) ** clamp(value, 0, 1));
}

/**
 * Grows or shrinks a size by a constant ratio, always changing by at least one unit so that
 * repeated presses never get stuck on small sizes where rounding would cancel the step.
 */
export function stepSize(preset: StylePreset, size: number, direction: 1 | -1): number {
  const scaled = direction > 0 ? size * SIZE_STEP_RATIO : size / SIZE_STEP_RATIO;
  const rounded = Math.round(scaled);
  const next = rounded === size ? size + direction : rounded;
  return clampSize(preset, next);
}
