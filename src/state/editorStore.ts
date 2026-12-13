import { create } from 'zustand';
import {
  BRUSH_PRESETS,
  clampBrushSize,
  clampOpacity,
  stepBrushSize as computeSteppedSize,
} from '../engine/brushes';
import type { BrushKind, StrokeStyle } from '../engine/types';
import { normalizeHexColor } from '../utils/color';
import { DEFAULT_COLOR } from './palette';

export type DialogId = 'clear-canvas' | 'shortcuts';

export interface BrushSettings {
  readonly size: number;
  readonly opacity: number;
}

export const MAX_RECENT_COLORS = 8;
export const DEFAULT_DRAWING_NAME = 'Untitled drawing';
export const MAX_DRAWING_NAME_LENGTH = 80;

/**
 * UI-level editor state: the active tool and its settings, plus panel/dialog visibility.
 *
 * Document data (strokes, history) deliberately lives in `DrawingEngine`, not here. Keeping
 * high-volume drawing data out of React state means a stroke with thousands of samples never
 * triggers a React render.
 */
export interface EditorState {
  readonly tool: BrushKind;
  readonly color: string;
  /** Each brush remembers its own size and opacity, like most professional drawing tools. */
  readonly brushSettings: Readonly<Record<BrushKind, BrushSettings>>;
  readonly recentColors: readonly string[];
  readonly drawingName: string;
  readonly inspectorOpen: boolean;
  readonly openDialog: DialogId | null;
}

/** Actions are closures over the store, so they are typed as properties and safe to detach. */
export interface EditorActions {
  readonly selectTool: (tool: BrushKind) => void;
  /** Ignores values that are not valid hex colours. */
  readonly setColor: (color: string) => void;
  readonly setBrushSize: (size: number) => void;
  readonly setBrushOpacity: (opacity: number) => void;
  readonly stepBrushSize: (direction: 1 | -1) => void;
  readonly recordColorUse: (color: string) => void;
  readonly renameDrawing: (name: string) => void;
  readonly toggleInspector: () => void;
  readonly showDialog: (dialog: DialogId) => void;
  readonly closeDialog: () => void;
}

export type EditorStore = EditorState & EditorActions;

export function createInitialEditorState(): EditorState {
  const brushSettings = Object.fromEntries(
    Object.values(BRUSH_PRESETS).map((preset) => [
      preset.kind,
      { size: preset.defaultSize, opacity: preset.defaultOpacity },
    ]),
  ) as Record<BrushKind, BrushSettings>;
  return {
    tool: 'pen',
    color: DEFAULT_COLOR,
    brushSettings,
    recentColors: [],
    drawingName: DEFAULT_DRAWING_NAME,
    inspectorOpen: true,
    openDialog: null,
  };
}

/** Moves `color` to the front of the recent list, de-duplicated and capped. */
export function pushRecentColor(recent: readonly string[], color: string): readonly string[] {
  const normalized = normalizeHexColor(color);
  if (normalized === null || recent[0] === normalized) {
    return recent;
  }
  return [normalized, ...recent.filter((entry) => entry !== normalized)].slice(
    0,
    MAX_RECENT_COLORS,
  );
}

/** Collapses whitespace, trims, caps length, and falls back to the default name when empty. */
export function sanitizeDrawingName(name: string): string {
  const cleaned = name.replace(/\s+/g, ' ').trim().slice(0, MAX_DRAWING_NAME_LENGTH).trim();
  return cleaned.length > 0 ? cleaned : DEFAULT_DRAWING_NAME;
}

/** The style a stroke started right now would use. */
export function selectStrokeStyle(state: EditorState): StrokeStyle {
  const settings = state.brushSettings[state.tool];
  return { brush: state.tool, color: state.color, width: settings.size, opacity: settings.opacity };
}

export const useEditorStore = create<EditorStore>()((set, get) => {
  const updateActiveBrush = (update: Partial<BrushSettings>): void => {
    set((state) => ({
      brushSettings: {
        ...state.brushSettings,
        [state.tool]: { ...state.brushSettings[state.tool], ...update },
      },
    }));
  };

  return {
    ...createInitialEditorState(),
    selectTool: (tool) => {
      set({ tool });
    },
    setColor: (color) => {
      const normalized = normalizeHexColor(color);
      if (normalized !== null) {
        set({ color: normalized });
      }
    },
    setBrushSize: (size) => {
      updateActiveBrush({ size: clampBrushSize(get().tool, size) });
    },
    setBrushOpacity: (opacity) => {
      updateActiveBrush({ opacity: clampOpacity(opacity) });
    },
    stepBrushSize: (direction) => {
      const { tool, brushSettings } = get();
      updateActiveBrush({ size: computeSteppedSize(tool, brushSettings[tool].size, direction) });
    },
    recordColorUse: (color) => {
      set((state) => ({ recentColors: pushRecentColor(state.recentColors, color) }));
    },
    renameDrawing: (name) => {
      set({ drawingName: sanitizeDrawingName(name) });
    },
    toggleInspector: () => {
      set((state) => ({ inspectorOpen: !state.inspectorOpen }));
    },
    showDialog: (dialog) => {
      set({ openDialog: dialog });
    },
    closeDialog: () => {
      set({ openDialog: null });
    },
  };
});

/** Restores the initial state (used by tests). */
export function resetEditorStore(): void {
  useEditorStore.setState(createInitialEditorState());
}
