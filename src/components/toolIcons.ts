import {
  Brush,
  Circle,
  Eraser,
  Hand,
  Highlighter,
  MousePointer2,
  Pen,
  Pencil,
  Slash,
  Square,
  type LucideIcon,
} from 'lucide-react';
import type { ToolId } from '../state/tools';

export const TOOL_ICONS: Readonly<Record<ToolId, LucideIcon>> = {
  select: MousePointer2,
  hand: Hand,
  pen: Pen,
  pencil: Pencil,
  marker: Brush,
  highlighter: Highlighter,
  eraser: Eraser,
  line: Slash,
  rectangle: Square,
  ellipse: Circle,
};

/** Shortcut binding id for each tool (see `SHORTCUT_BINDINGS`). */
export function toolShortcutId(tool: ToolId): string {
  return `tool-${tool}`;
}
