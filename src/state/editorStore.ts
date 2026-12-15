import { create } from 'zustand';
import { clampOpacity, clampSize, stepSize } from '../engine/brushes';
import type { StrokeStyle } from '../engine/types';
import type { ShapeSensitivity } from '../recognition/shapeRecognition';
import type { CanvasBackground, GridStyle } from '../render/background';
import { clamp } from '../math/scalar';
import type { DrawingMode } from './drawingMode';
import { normalizeHexColor } from '../utils/color';
import { DEFAULT_COLOR } from './palette';
import {
  isBrushTool,
  isStyledTool,
  presetForTool,
  STYLED_TOOLS,
  type EraserMode,
  type StyledToolId,
  type ToolId,
} from './tools';

export type DialogId =
  | 'clear-canvas'
  | 'shortcuts'
  | 'projects'
  | 'export'
  | 'replay'
  | 'settings'
  | 'calibration'
  | 'benchmark';

export type SidePanelTab = 'properties' | 'layers' | 'tracking';

export interface ToolSettings {
  readonly size: number;
  readonly opacity: number;
}

export type BackgroundPreset = 'dark' | 'light' | 'transparent' | 'custom';

export const BACKGROUND_COLORS: Readonly<Record<'dark' | 'light', string>> = {
  dark: '#16171b',
  light: '#f7f7f4',
};

export const MAX_RECENT_COLORS = 8;

/** Editor values that are settings (kept between sessions, not part of a drawing). */
export const DEFAULT_EDITOR_PREFERENCES = {
  arVideoOpacity: 1,
  arShowSkeleton: false,
  smartShapes: false,
  shapeSensitivity: 'medium',
} as const satisfies Pick<
  EditorState,
  'arVideoOpacity' | 'arShowSkeleton' | 'smartShapes' | 'shapeSensitivity'
>;
/** AR mode: the camera image's opacity is adjustable within this range. */
export const AR_VIDEO_OPACITY_RANGE = [0.1, 1] as const;
export const DEFAULT_DRAWING_NAME = 'Untitled drawing';
export const MAX_DRAWING_NAME_LENGTH = 80;

/**
 * UI-level editor state: the active tool and its settings, canvas appearance, plus panel/dialog
 * visibility.
 *
 * Document data (strokes, history, selection) deliberately lives in `DrawingEngine`, and the
 * view transform in `viewStore`. Keeping high-volume data out of React state means a stroke with
 * thousands of samples, or a 120 Hz pan, never triggers a React render of the editor.
 */
export interface EditorState {
  readonly tool: ToolId;
  /** True while Space is held: the hand tool temporarily overrides the selected tool. */
  readonly panOverride: boolean;
  readonly color: string;
  /** Each styled tool remembers its own size and opacity, like most professional drawing tools. */
  readonly toolSettings: Readonly<Record<StyledToolId, ToolSettings>>;
  readonly eraserMode: EraserMode;
  readonly backgroundPreset: BackgroundPreset;
  readonly customBackground: string;
  readonly grid: GridStyle;
  /** Canvas or AR (the camera image as the background). Saved with the drawing. */
  readonly mode: DrawingMode;
  /** AR mode: opacity of the camera image over a black backdrop. */
  readonly arVideoOpacity: number;
  /** AR mode: draw the tracked hand skeleton over the camera image. */
  readonly arShowSkeleton: boolean;
  /** Offer to turn finished freehand strokes into recognised shapes. */
  readonly smartShapes: boolean;
  readonly shapeSensitivity: ShapeSensitivity;
  readonly recentColors: readonly string[];
  readonly drawingName: string;
  readonly inspectorOpen: boolean;
  readonly sidePanelTab: SidePanelTab;
  readonly openDialog: DialogId | null;
  /** The floating gesture reference card (not a dialog: it must not block the canvas). */
  readonly gestureGuideOpen: boolean;
}

/** Actions are closures over the store, so they are typed as properties and safe to detach. */
export interface EditorActions {
  readonly selectTool: (tool: ToolId) => void;
  readonly setPanOverride: (active: boolean) => void;
  /** Ignores values that are not valid hex colours. */
  readonly setColor: (color: string) => void;
  /** Size/opacity of the active tool; ignored for tools without stroke settings. */
  readonly setToolSize: (size: number) => void;
  readonly setToolOpacity: (opacity: number) => void;
  readonly stepToolSize: (direction: 1 | -1) => void;
  readonly setEraserMode: (mode: EraserMode) => void;
  readonly setBackgroundPreset: (preset: BackgroundPreset) => void;
  /** Sets and selects a custom background colour. */
  readonly setCustomBackground: (color: string) => void;
  readonly setGrid: (grid: GridStyle) => void;
  readonly setMode: (mode: DrawingMode) => void;
  readonly setArVideoOpacity: (opacity: number) => void;
  readonly setArShowSkeleton: (show: boolean) => void;
  readonly setSmartShapes: (enabled: boolean) => void;
  readonly setShapeSensitivity: (sensitivity: ShapeSensitivity) => void;
  readonly recordColorUse: (color: string) => void;
  readonly renameDrawing: (name: string) => void;
  readonly toggleInspector: () => void;
  /** Shows the side panel on the given tab. */
  readonly showSidePanelTab: (tab: SidePanelTab) => void;
  readonly showDialog: (dialog: DialogId) => void;
  readonly closeDialog: () => void;
  readonly toggleGestureGuide: () => void;
  readonly closeGestureGuide: () => void;
}

export type EditorStore = EditorState & EditorActions;

export function createInitialEditorState(): EditorState {
  const toolSettings = Object.fromEntries(
    STYLED_TOOLS.map((tool) => {
      const preset = presetForTool(tool);
      return [tool, { size: preset.defaultSize, opacity: preset.defaultOpacity }];
    }),
  ) as Record<StyledToolId, ToolSettings>;
  return {
    tool: 'pen',
    panOverride: false,
    color: DEFAULT_COLOR,
    toolSettings,
    eraserMode: 'pixel',
    backgroundPreset: 'dark',
    customBackground: '#24304a',
    grid: 'dots',
    mode: 'canvas',
    ...DEFAULT_EDITOR_PREFERENCES,
    recentColors: [],
    drawingName: DEFAULT_DRAWING_NAME,
    inspectorOpen: true,
    sidePanelTab: 'properties',
    openDialog: null,
    gestureGuideOpen: false,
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

/** The tool pointer input currently acts as (the hand while Space is held). */
export function selectEffectiveTool(state: EditorState): ToolId {
  return state.panOverride ? 'hand' : state.tool;
}

/**
 * The style a stroke started right now would use, or `null` if the active tool does not draw.
 * Shapes are drawn with the pen brush using the shape tool's own size and opacity.
 */
export function selectStrokeStyle(state: EditorState): StrokeStyle | null {
  return isStyledTool(state.tool) ? selectToolStyle(state, state.tool) : null;
}

/** The style a stroke with `tool` would use (e.g. the eraser for the two-finger gesture). */
export function selectToolStyle(state: EditorState, tool: StyledToolId): StrokeStyle {
  const settings = state.toolSettings[tool];
  return {
    brush: isBrushTool(tool) ? tool : 'pen',
    color: state.color,
    width: settings.size,
    opacity: settings.opacity,
  };
}

/**
 * What the renderer paints behind the ink. In AR mode the camera image is shown behind a
 * transparent canvas instead, and the grid is hidden.
 */
export function selectCanvasBackground(
  state: Pick<EditorState, 'backgroundPreset' | 'customBackground' | 'grid'> &
    Partial<Pick<EditorState, 'mode'>>,
): CanvasBackground {
  if (state.mode === 'ar') {
    return { color: null, grid: 'none' };
  }
  const color =
    state.backgroundPreset === 'transparent'
      ? null
      : state.backgroundPreset === 'custom'
        ? state.customBackground
        : BACKGROUND_COLORS[state.backgroundPreset];
  return { color, grid: state.grid };
}

export const useEditorStore = create<EditorStore>()((set, get) => {
  const updateActiveTool = (
    update: (tool: StyledToolId, current: ToolSettings) => ToolSettings,
  ) => {
    const { tool, toolSettings } = get();
    if (!isStyledTool(tool)) {
      return;
    }
    set({ toolSettings: { ...toolSettings, [tool]: update(tool, toolSettings[tool]) } });
  };

  return {
    ...createInitialEditorState(),
    selectTool: (tool) => {
      set({ tool });
    },
    setPanOverride: (active) => {
      if (get().panOverride !== active) {
        set({ panOverride: active });
      }
    },
    setColor: (color) => {
      const normalized = normalizeHexColor(color);
      if (normalized !== null) {
        set({ color: normalized });
      }
    },
    setToolSize: (size) => {
      updateActiveTool((tool, current) => ({
        ...current,
        size: clampSize(presetForTool(tool), size),
      }));
    },
    setToolOpacity: (opacity) => {
      updateActiveTool((_tool, current) => ({ ...current, opacity: clampOpacity(opacity) }));
    },
    stepToolSize: (direction) => {
      updateActiveTool((tool, current) => ({
        ...current,
        size: stepSize(presetForTool(tool), current.size, direction),
      }));
    },
    setEraserMode: (mode) => {
      set({ eraserMode: mode });
    },
    setBackgroundPreset: (preset) => {
      set({ backgroundPreset: preset });
    },
    setCustomBackground: (color) => {
      const normalized = normalizeHexColor(color);
      if (normalized !== null) {
        set({ customBackground: normalized, backgroundPreset: 'custom' });
      }
    },
    setGrid: (grid) => {
      set({ grid });
    },
    setMode: (mode) => {
      if (get().mode !== mode) {
        set({ mode });
      }
    },
    setArVideoOpacity: (opacity) => {
      if (Number.isFinite(opacity)) {
        set({
          arVideoOpacity: clamp(opacity, AR_VIDEO_OPACITY_RANGE[0], AR_VIDEO_OPACITY_RANGE[1]),
        });
      }
    },
    setArShowSkeleton: (show) => {
      set({ arShowSkeleton: show });
    },
    setSmartShapes: (enabled) => {
      set({ smartShapes: enabled });
    },
    setShapeSensitivity: (sensitivity) => {
      set({ shapeSensitivity: sensitivity });
    },
    recordColorUse: (color) => {
      set((state) => ({ recentColors: pushRecentColor(state.recentColors, color) }));
    },
    renameDrawing: (name) => {
      set({ drawingName: sanitizeDrawingName(name) });
    },
    toggleGestureGuide: () => {
      set((state) => ({ gestureGuideOpen: !state.gestureGuideOpen }));
    },
    closeGestureGuide: () => {
      set({ gestureGuideOpen: false });
    },
    toggleInspector: () => {
      set((state) => ({ inspectorOpen: !state.inspectorOpen }));
    },
    showSidePanelTab: (tab) => {
      set({ inspectorOpen: true, sidePanelTab: tab });
    },
    showDialog: (dialog) => {
      set({ openDialog: dialog, panOverride: false });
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
