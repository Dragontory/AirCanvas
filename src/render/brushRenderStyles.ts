import type { BrushKind } from '../engine/types';

/** How a brush maps onto Canvas 2D state. Kept separate from the semantic `BrushPreset`. */
export interface BrushRenderStyle {
  readonly lineCap: CanvasLineCap;
  readonly lineJoin: CanvasLineJoin;
  readonly compositeOperation: GlobalCompositeOperation;
  /** Erasing brushes remove coverage; their colour is irrelevant. */
  readonly erases: boolean;
}

export const BRUSH_RENDER_STYLES: Readonly<Record<BrushKind, BrushRenderStyle>> = {
  pen: { lineCap: 'round', lineJoin: 'round', compositeOperation: 'source-over', erases: false },
  marker: { lineCap: 'round', lineJoin: 'round', compositeOperation: 'source-over', erases: false },
  // Flat ends mimic a chisel-tip highlighter.
  highlighter: {
    lineCap: 'butt',
    lineJoin: 'round',
    compositeOperation: 'source-over',
    erases: false,
  },
  // destination-out multiplies existing alpha by (1 − source alpha): it "cuts" ink out of the
  // stroke layer without painting a background colour, so erased areas stay transparent.
  eraser: {
    lineCap: 'round',
    lineJoin: 'round',
    compositeOperation: 'destination-out',
    erases: true,
  },
};
