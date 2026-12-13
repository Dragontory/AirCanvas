import { Brush, Eraser, Highlighter, Pen, type LucideIcon } from 'lucide-react';
import type { BrushKind } from '../engine/types';

export const TOOL_ICONS: Readonly<Record<BrushKind, LucideIcon>> = {
  pen: Pen,
  marker: Brush,
  highlighter: Highlighter,
  eraser: Eraser,
};

export const TOOL_SHORTCUT_IDS: Readonly<Record<BrushKind, string>> = {
  pen: 'tool-pen',
  marker: 'tool-marker',
  highlighter: 'tool-highlighter',
  eraser: 'tool-eraser',
};
