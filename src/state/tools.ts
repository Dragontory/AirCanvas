import { BRUSH_PRESETS, SHAPE_PRESETS, type StylePreset } from '../engine/brushes';
import type { BrushKind, ShapeKind } from '../engine/types';

/** Every tool in the tool rail. */
export type ToolId = 'select' | 'hand' | BrushKind | ShapeKind;

/** Tools that create strokes and therefore have size/opacity settings. */
export type StyledToolId = BrushKind | ShapeKind;

export type EraserMode = 'pixel' | 'stroke';

export const BRUSH_TOOLS: readonly BrushKind[] = [
  'pen',
  'pencil',
  'marker',
  'highlighter',
  'eraser',
];
export const SHAPE_TOOLS: readonly ShapeKind[] = ['line', 'rectangle', 'ellipse'];

/** Tool rail layout: navigation, brushes, shapes. */
export const TOOL_GROUPS: readonly (readonly ToolId[])[] = [
  ['select', 'hand'],
  BRUSH_TOOLS,
  SHAPE_TOOLS,
];

export const STYLED_TOOLS: readonly StyledToolId[] = [...BRUSH_TOOLS, ...SHAPE_TOOLS];

export function isBrushTool(tool: ToolId): tool is BrushKind {
  return (BRUSH_TOOLS as readonly ToolId[]).includes(tool);
}

export function isShapeTool(tool: ToolId): tool is ShapeKind {
  return (SHAPE_TOOLS as readonly ToolId[]).includes(tool);
}

export function isStyledTool(tool: ToolId): tool is StyledToolId {
  return isBrushTool(tool) || isShapeTool(tool);
}

export function presetForTool(tool: StyledToolId): StylePreset {
  return isBrushTool(tool) ? BRUSH_PRESETS[tool] : SHAPE_PRESETS[tool];
}

/** Whether the tool deposits colour (so the colour controls are relevant). */
export function toolUsesColor(tool: ToolId): boolean {
  return isShapeTool(tool) || (isBrushTool(tool) && BRUSH_PRESETS[tool].paintsColor);
}

export const TOOL_LABELS: Readonly<Record<ToolId, string>> = {
  select: 'Select',
  hand: 'Hand',
  pen: BRUSH_PRESETS.pen.label,
  pencil: BRUSH_PRESETS.pencil.label,
  marker: BRUSH_PRESETS.marker.label,
  highlighter: BRUSH_PRESETS.highlighter.label,
  eraser: BRUSH_PRESETS.eraser.label,
  line: SHAPE_PRESETS.line.label,
  rectangle: SHAPE_PRESETS.rectangle.label,
  ellipse: SHAPE_PRESETS.ellipse.label,
};
