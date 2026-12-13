import { useEffect, useRef } from 'react';
import type { ShapeDescriptor, StrokePoint, StrokeStyle } from '../../engine/types';
import { highlighterBlendFor, type CanvasBackground } from '../../render/background';
import { drawStroke } from '../../render/drawStroke';
import type { StyledToolId } from '../../state/tools';
import { isShapeTool, TOOL_LABELS } from '../../state/tools';
import { cx } from '../../utils/cx';
import { relativeLuminance } from '../../utils/color';

const WIDTH = 204;
const HEIGHT = 64;
/** The preview is 64 px tall; wider strokes are capped so the shape stays legible. */
const MAX_PREVIEW_WIDTH = 40;
const MAX_SHAPE_PREVIEW_WIDTH = 14;

/** A gentle S-curve sampled like real input. */
const CURVE: readonly StrokePoint[] = Array.from({ length: 48 }, (_, index) => {
  const t = index / 47;
  return { x: 20 + t * 164, y: 32 - Math.sin(t * Math.PI * 2) * 14, t: index * 8, pressure: 0.5 };
});

const BAND: readonly StrokePoint[] = [
  { x: 16, y: 32, t: 0, pressure: 0.5 },
  { x: 188, y: 32, t: 0, pressure: 0.5 },
];

const PREVIEW_SHAPES: Readonly<Record<'line' | 'rectangle' | 'ellipse', ShapeDescriptor>> = {
  line: { kind: 'line', start: { x: 28, y: 48 }, end: { x: 176, y: 16 } },
  rectangle: {
    kind: 'rectangle',
    center: { x: 102, y: 32 },
    halfWidth: 64,
    halfHeight: 18,
    rotation: 0,
  },
  ellipse: {
    kind: 'ellipse',
    center: { x: 102, y: 32 },
    halfWidth: 66,
    halfHeight: 20,
    rotation: 0,
  },
};

interface ToolPreviewProps {
  readonly tool: StyledToolId;
  readonly style: StrokeStyle;
  readonly background: CanvasBackground;
}

/**
 * Renders a sample stroke with the real stroke renderer, so the preview matches the canvas
 * exactly (pencil grain, highlighter blending on the current background, eraser cut-out).
 */
export function ToolPreview({ tool, style, background }: ToolPreviewProps) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext('2d');
    if (canvas === null || context === null || context === undefined) {
      return;
    }
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(WIDTH * ratio);
    canvas.height = Math.round(HEIGHT * ratio);
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const options = { highlighterBlend: highlighterBlendFor(background) };

    if (isShapeTool(tool)) {
      drawStroke(
        context,
        {
          ...style,
          width: Math.min(style.width, MAX_SHAPE_PREVIEW_WIDTH),
          points: [],
          shape: PREVIEW_SHAPES[tool],
        },
        options,
      );
      return;
    }
    if (style.brush === 'eraser') {
      // Erase through a band of neutral ink; the background shows through the cut.
      const ink =
        background.color !== null && relativeLuminance(background.color) > 0.4
          ? '#3a3b44'
          : '#8c8d99';
      drawStroke(
        context,
        { brush: 'pen', color: ink, width: 26, opacity: 1, points: BAND },
        options,
      );
    }
    drawStroke(
      context,
      { ...style, width: Math.min(style.width, MAX_PREVIEW_WIDTH), points: CURVE },
      options,
    );
  }, [tool, style, background]);

  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={`${TOOL_LABELS[tool]} preview`}
      className={cx(
        'mb-3 block h-16 w-full rounded-lg border border-line',
        background.color === null && 'checkerboard',
      )}
      style={{
        backgroundColor: background.color ?? undefined,
        aspectRatio: `${WIDTH} / ${HEIGHT}`,
      }}
    />
  );
}
