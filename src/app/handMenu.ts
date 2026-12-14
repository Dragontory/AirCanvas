import {
  presetForTool,
  isStyledTool,
  toolUsesColor,
  TOOL_LABELS,
  type ToolId,
} from '../state/tools';
import type { DrawingEngine } from '../engine/drawingEngine';
import { clampSize } from '../engine/brushes';
import { MAX_LAYERS } from '../engine/types';
import { CLEAR_MENU_ITEM } from '../input/handInput';
import type { MenuItem, MenuSource } from '../input/radialMenu';
import { useEditorStore } from '../state/editorStore';
import { DEFAULT_PALETTE } from '../state/palette';
import { viewStore, ZOOM_STEP } from '../state/viewStore';
import { arStore, canFreezeArVideo } from '../ar/arStore';
import type { DrawingMode } from '../state/drawingMode';

export interface HandMenuOptions {
  /** Switches between Canvas and AR mode (AR starts the camera if needed). */
  readonly switchMode?: (mode: DrawingMode) => void;
}

/** Tools offered in the Tools submenu (Pen and Eraser are on the top level). */
const MENU_TOOLS: readonly ToolId[] = [
  'pencil',
  'marker',
  'highlighter',
  'line',
  'rectangle',
  'ellipse',
  'select',
  'hand',
];

/** Layers listed in the Layers submenu (the topmost ones), beside "New layer". */
export const MAX_MENU_LAYERS = 7;

/** Number of size presets in the Size submenu. */
const SIZE_STEPS = 6;

/** Six sizes spread logarithmically over the tool's range (what a size slider would show). */
export function sizeSteps(tool: ToolId): readonly number[] {
  if (!isStyledTool(tool)) {
    return [];
  }
  const preset = presetForTool(tool);
  const ratio = preset.maxSize / preset.minSize;
  const sizes = Array.from({ length: SIZE_STEPS }, (_, index) =>
    clampSize(preset, preset.minSize * ratio ** (index / (SIZE_STEPS - 1))),
  );
  return [...new Set(sizes)];
}

/** Preview dot diameter (px) for a size in a menu button (58 px). */
function dotFor(size: number, steps: readonly number[]): number {
  const max = steps.at(-1) ?? size;
  const min = steps[0] ?? size;
  const t = max === min ? 1 : Math.log(size / min) / Math.log(max / min);
  return Math.round(4 + t * 22);
}

/**
 * The radial menu reachable with an open palm: everything needed to draw, recolour, erase and
 * undo without touching the computer.
 */
export function createHandMenu(engine: DrawingEngine, options: HandMenuOptions = {}): MenuSource {
  const editor = () => useEditorStore.getState();

  const toolItem = (tool: ToolId): MenuItem => ({
    id: `tool.${tool}`,
    label: TOOL_LABELS[tool],
    icon: tool,
    active: editor().tool === tool,
  });

  const sizeItems = (): readonly MenuItem[] => {
    const { tool, toolSettings } = editor();
    if (!isStyledTool(tool)) {
      return [];
    }
    const steps = sizeSteps(tool);
    const current = toolSettings[tool].size;
    return steps.map((size) => ({
      id: `size.${size}`,
      label: `${size} px`,
      dot: dotFor(size, steps),
      active: size === current,
    }));
  };

  const colorItems = (): readonly MenuItem[] =>
    DEFAULT_PALETTE.map((color) => ({
      id: `color.${color.hex}`,
      label: color.name,
      swatch: color.hex,
      active: editor().color === color.hex,
    }));

  /** New layer, then the layers top first. Locked or hidden ones cannot take strokes. */
  const layerItems = (): readonly MenuItem[] => {
    const { layers, activeLayerId } = engine.getSnapshot();
    return [
      {
        id: 'layers.new',
        label: 'New layer',
        icon: 'layer-add',
        disabled: layers.length >= MAX_LAYERS,
      },
      ...[...layers]
        .reverse()
        .slice(0, MAX_MENU_LAYERS)
        .map((layer) => ({
          id: `layer.${layer.id}`,
          label: layer.name,
          active: layer.id === activeLayerId,
          disabled: layer.locked || !layer.visible,
        })),
    ];
  };

  const modeItem = (): MenuItem[] => {
    if (options.switchMode === undefined) {
      return [];
    }
    return editor().mode === 'ar'
      ? [{ id: 'mode.canvas', label: 'Canvas mode', icon: 'mode-canvas' }]
      : [{ id: 'mode.ar', label: 'AR mode', icon: 'mode-ar' }];
  };

  const canvasItems = (): readonly MenuItem[] => {
    const empty = engine.document.strokes.length === 0;
    if (editor().mode === 'ar') {
      // The view is fixed to the camera image: no zoom or fit, but freeze and resume.
      const frozen = arStore.getState().frozen !== null;
      return [
        frozen
          ? { id: 'ar.resume', label: 'Resume image', icon: 'resume' }
          : {
              id: 'ar.freeze',
              label: 'Freeze image',
              icon: 'freeze',
              disabled: !canFreezeArVideo(),
            },
        { id: CLEAR_MENU_ITEM, label: 'Clear canvas', icon: 'clear', disabled: !engine.canClear() },
        ...modeItem(),
        { id: 'layers', label: 'Layers', icon: 'layers', children: layerItems },
      ];
    }
    return [
      { id: 'view.zoom-in', label: 'Zoom in', icon: 'zoom-in', keepOpen: true },
      { id: 'view.fit', label: 'Fit drawing', icon: 'fit', disabled: empty },
      { id: CLEAR_MENU_ITEM, label: 'Clear canvas', icon: 'clear', disabled: !engine.canClear() },
      { id: 'view.reset', label: 'Reset view', icon: 'reset' },
      { id: 'view.zoom-out', label: 'Zoom out', icon: 'zoom-out', keepOpen: true },
      ...modeItem(),
      { id: 'layers', label: 'Layers', icon: 'layers', children: layerItems },
    ];
  };

  return {
    root: () => {
      const { tool } = editor();
      const { canUndo, canRedo } = engine.getSnapshot();
      // Clockwise from the top: drawing tools at the top, undo on the left, redo on the right.
      return [
        toolItem('pen'),
        {
          id: 'color',
          label: 'Colour',
          icon: 'color',
          swatch: editor().color,
          children: colorItems,
        },
        { id: 'redo', label: 'Redo', icon: 'redo', disabled: !canRedo, keepOpen: true },
        {
          id: 'size',
          label: 'Size',
          icon: 'size',
          disabled: !isStyledTool(tool),
          children: sizeItems,
        },
        { id: 'canvas', label: 'Canvas', icon: 'canvas', children: canvasItems },
        {
          id: 'tools',
          label: 'Tools',
          icon: 'tools',
          active: !['pen', 'eraser'].includes(tool),
          children: () => MENU_TOOLS.map(toolItem),
        },
        { id: 'undo', label: 'Undo', icon: 'undo', disabled: !canUndo, keepOpen: true },
        toolItem('eraser'),
      ];
    },
    activate: (id) => {
      const [group, value = ''] = id.split(/\.(.*)/s);
      const state = editor();
      switch (group) {
        case 'tool':
          state.selectTool(value as ToolId);
          return;
        case 'size':
          state.setToolSize(Number(value));
          return;
        case 'color':
          state.setColor(value);
          if (!toolUsesColor(state.tool)) {
            // Choosing a colour means drawing with it.
            state.selectTool('pen');
          }
          return;
        case 'layers':
          engine.addLayer();
          return;
        case 'layer':
          engine.setActiveLayer(value);
          return;
        case 'undo':
          engine.undo();
          return;
        case 'redo':
          engine.redo();
          return;
        case 'ar':
          if (value === 'freeze') {
            arStore.getState().freeze();
          } else {
            arStore.getState().resume();
          }
          return;
        case 'mode':
          options.switchMode?.(value === 'ar' ? 'ar' : 'canvas');
          return;
        case 'view': {
          const view = viewStore.getState();
          if (value === 'zoom-in') {
            view.zoomBy(ZOOM_STEP);
          } else if (value === 'zoom-out') {
            view.zoomBy(1 / ZOOM_STEP);
          } else if (value === 'fit') {
            view.fitTo(engine.visibleBounds());
          } else {
            view.resetView();
          }
          return;
        }
      }
    },
  };
}
