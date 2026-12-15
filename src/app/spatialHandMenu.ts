import type { StoreApi } from 'zustand/vanilla';
import { CLEAR_MENU_ITEM } from '../input/handInput';
import type { MenuItem, MenuSource } from '../input/radialMenu';
import { VIEW_PRESET_LABELS, type ViewPreset } from '../spatial/orbitView';
import type { SpatialEngine } from '../spatial/spatialEngine';
import { isSpatialTool } from '../spatial/spatialSessions';
import { SPATIAL_ZOOM_STEP, type SpatialViewStore } from '../spatial/spatialStore';
import type { DrawingMode } from '../state/drawingMode';
import { useEditorStore } from '../state/editorStore';
import { isStyledTool, type ToolId } from '../state/tools';
import { activateSharedItem, colorMenuItems, sizeMenuItems, toolMenuItem } from './handMenu';

export interface SpatialHandMenuOptions {
  readonly view: StoreApi<SpatialViewStore>;
  /** Switches the drawing mode (back to the canvas from 3D). */
  readonly switchMode?: (mode: DrawingMode) => void;
}

/** Views offered in the Views submenu. */
const MENU_PRESETS: readonly ViewPreset[] = [
  'front',
  'right',
  'back',
  'left',
  'top',
  'bottom',
  'perspective',
];

/**
 * The radial menu in 3D mode. It keeps the 2D menu's layout (pen at the top, undo and redo on
 * the sides, eraser at the bottom), so the positions learned in 2D still work. The Scene
 * submenu holds the camera: zoom, fit, reset, view presets and the turntable.
 */
export function createSpatialHandMenu(
  engine: SpatialEngine,
  options: SpatialHandMenuOptions,
): MenuSource {
  const editor = () => useEditorStore.getState();
  const view = () => options.view.getState();

  const presetItems = (): readonly MenuItem[] =>
    MENU_PRESETS.map((preset) => ({
      id: `preset.${preset}`,
      label: VIEW_PRESET_LABELS[preset],
      icon: 'view',
    }));

  const sceneItems = (): readonly MenuItem[] => {
    const empty = engine.strokes.length === 0;
    const turning = view().turntable;
    return [
      { id: 'view.zoom-in', label: 'Zoom in', icon: 'zoom-in', keepOpen: true },
      { id: 'view.fit', label: 'Fit drawing', icon: 'fit', disabled: empty },
      {
        id: CLEAR_MENU_ITEM,
        label: 'Clear 3D scene',
        icon: 'clear',
        disabled: !engine.canClear(),
      },
      { id: 'view.reset', label: 'Reset view', icon: 'reset' },
      { id: 'view.zoom-out', label: 'Zoom out', icon: 'zoom-out', keepOpen: true },
      ...(options.switchMode === undefined
        ? []
        : [{ id: 'mode.canvas', label: 'Canvas mode', icon: 'mode-canvas' }]),
      { id: 'views', label: 'Views', icon: 'view', children: presetItems },
      {
        id: 'view.turntable',
        label: turning ? 'Stop turning' : 'Turntable',
        icon: 'turntable',
        active: turning,
      },
    ];
  };

  return {
    root: () => {
      const { tool } = editor();
      const { canUndo, canRedo } = engine.getSnapshot();
      return [
        toolMenuItem('pen'),
        {
          id: 'color',
          label: 'Colour',
          icon: 'color',
          swatch: editor().color,
          children: colorMenuItems,
        },
        { id: 'redo', label: 'Redo', icon: 'redo', disabled: !canRedo, keepOpen: true },
        {
          id: 'size',
          label: 'Size',
          icon: 'size',
          disabled: !isStyledTool(tool),
          children: sizeMenuItems,
        },
        { id: 'scene', label: 'Scene', icon: 'scene', children: sceneItems },
        {
          id: 'tools',
          label: 'Tools',
          icon: 'tools',
          active: tool === 'marker' || tool === 'hand',
          children: () => [toolMenuItem('marker'), toolMenuItem('hand')],
        },
        { id: 'undo', label: 'Undo', icon: 'undo', disabled: !canUndo, keepOpen: true },
        toolMenuItem('eraser'),
      ];
    },
    activate: (id) => {
      const [group = '', value = ''] = id.split(/\.(.*)/s);
      if (group === 'tool' && !isSpatialTool(value as ToolId)) {
        return;
      }
      if (activateSharedItem(group, value)) {
        return;
      }
      const camera = view();
      switch (group) {
        case 'undo':
          engine.undo();
          return;
        case 'redo':
          engine.redo();
          return;
        case 'mode':
          options.switchMode?.('canvas');
          return;
        case 'preset':
          camera.showPreset(value as ViewPreset);
          return;
        case 'view':
          if (value === 'zoom-in') {
            camera.dollyBy(SPATIAL_ZOOM_STEP);
          } else if (value === 'zoom-out') {
            camera.dollyBy(1 / SPATIAL_ZOOM_STEP);
          } else if (value === 'fit') {
            camera.fitTo(engine.bounds());
          } else if (value === 'turntable') {
            camera.setTurntable(!camera.turntable);
          } else {
            camera.resetView();
          }
          return;
      }
    },
  };
}
