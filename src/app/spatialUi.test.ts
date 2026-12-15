import { beforeEach, describe, expect, it } from 'vitest';
import { DrawingEngine } from '../engine/drawingEngine';
import { dispatchShortcut, type ShortcutContext } from '../hooks/useKeyboardShortcuts';
import { CLEAR_MENU_ITEM } from '../input/handInput';
import { SpatialEngine } from '../spatial/spatialEngine';
import { createSpatialStore, resetSpatialStore, spatialStore } from '../spatial/spatialStore';
import { resetEditorStore, useEditorStore } from '../state/editorStore';
import { sequentialIds } from '../test/fixtures';
import { createSpatialHandMenu } from './spatialHandMenu';
import { attachSpatialMode } from './spatialMode';

function drawTube(engine: SpatialEngine): void {
  engine.beginStroke({ color: '#ffffff', width: 0.1, opacity: 1 }, { x: 0, y: 0, z: 0, t: 0 }, 0);
  engine.addPoint({ x: 1, y: 0, z: 0, t: 16 });
  engine.endStroke();
}

describe('3D radial menu', () => {
  beforeEach(() => {
    resetEditorStore();
  });

  it('keeps the 2D layout and offers the camera in the Scene submenu', () => {
    const engine = new SpatialEngine({ createId: sequentialIds() });
    const view = createSpatialStore();
    const switched: string[] = [];
    const menu = createSpatialHandMenu(engine, {
      view,
      switchMode: (mode) => switched.push(mode),
    });
    const root = menu.root();
    expect(root.map((item) => item.id)).toEqual([
      'tool.pen',
      'color',
      'redo',
      'size',
      'scene',
      'tools',
      'undo',
      'tool.eraser',
    ]);
    const scene = () => root.find((item) => item.id === 'scene')!.children!();
    expect(scene().map((item) => item.id)).toEqual([
      'view.zoom-in',
      'view.fit',
      CLEAR_MENU_ITEM,
      'view.reset',
      'view.zoom-out',
      'mode.canvas',
      'views',
      'view.turntable',
    ]);
    expect(scene().find((item) => item.id === 'view.fit')!.disabled).toBe(true);
    drawTube(engine);
    expect(scene().find((item) => item.id === 'view.fit')!.disabled).toBe(false);

    const distance = view.getState().view.distance;
    menu.activate('view.zoom-in');
    expect(view.getState().view.distance).toBeLessThan(distance);
    menu.activate('preset.top');
    expect(view.getState().view.elevation).toBeGreaterThan(1.5);
    menu.activate('view.turntable');
    expect(view.getState().turntable).toBe(true);
    expect(scene().find((item) => item.id === 'view.turntable')!.label).toBe('Stop turning');
    menu.activate('undo');
    expect(engine.strokes).toHaveLength(0);
    menu.activate('redo');
    expect(engine.strokes).toHaveLength(1);
    menu.activate('mode.canvas');
    expect(switched).toEqual(['canvas']);
  });

  it('offers only the 3D tools and ignores others', () => {
    const menu = createSpatialHandMenu(new SpatialEngine(), { view: createSpatialStore() });
    const tools = menu.root().find((item) => item.id === 'tools')!.children!();
    expect(tools.map((item) => item.id)).toEqual(['tool.marker', 'tool.hand']);
    menu.activate('tool.marker');
    expect(useEditorStore.getState().tool).toBe('marker');
    menu.activate('tool.rectangle');
    expect(useEditorStore.getState().tool).toBe('marker');
    menu.activate('color.#f26b5b');
    expect(useEditorStore.getState().color).toBe('#f26b5b');
  });
});

describe('3D mode rules', () => {
  beforeEach(() => {
    resetEditorStore();
    resetSpatialStore();
  });

  it('turns a 2D-only tool into the pen in 3D, and stops the turntable on leaving', () => {
    const editor = useEditorStore;
    const view = createSpatialStore();
    editor.getState().selectTool('rectangle');
    const detach = attachSpatialMode({ editor, view });
    editor.getState().setMode('3d');
    expect(editor.getState().tool).toBe('pen');
    editor.getState().selectTool('select');
    expect(editor.getState().tool).toBe('pen');
    editor.getState().selectTool('eraser');
    expect(editor.getState().tool).toBe('eraser');
    view.getState().setTurntable(true);
    editor.getState().setMode('canvas');
    expect(view.getState().turntable).toBe(false);
    // Back in 2D every tool is available again.
    editor.getState().selectTool('rectangle');
    expect(editor.getState().tool).toBe('rectangle');
    detach();
  });

  it('routes shared shortcuts to the 3D scene in 3D mode', () => {
    const engine = new DrawingEngine();
    const spatial = new SpatialEngine();
    let toggled = 0;
    const context: ShortcutContext = {
      engine,
      spatial,
      toggleFullscreen: () => undefined,
      toggleCamera: () => undefined,
      toggleDrawingMode: () => undefined,
      toggleSpatialMode: () => {
        toggled += 1;
      },
      toggleArFreeze: () => undefined,
      save: () => undefined,
    };
    useEditorStore.getState().setMode('3d');
    drawTube(spatial);
    dispatchShortcut({ type: 'undo' }, context);
    expect(spatial.strokes).toHaveLength(0);
    dispatchShortcut({ type: 'redo' }, context);
    expect(spatial.strokes).toHaveLength(1);
    dispatchShortcut({ type: 'clear-canvas' }, context);
    expect(useEditorStore.getState().openDialog).toBe('clear-canvas');
    useEditorStore.getState().closeDialog();

    const distance = spatialStore.getState().view.distance;
    dispatchShortcut({ type: 'zoom', direction: 1 }, context);
    expect(spatialStore.getState().view.distance).toBeLessThan(distance);
    dispatchShortcut({ type: 'spatial-depth', direction: 1 }, context);
    expect(spatialStore.getState().depth).toBe(0.25);
    dispatchShortcut({ type: 'spatial-preset', preset: 'right' }, context);
    expect(spatialStore.getState().view.azimuth).toBeCloseTo(Math.PI / 2, 9);
    dispatchShortcut({ type: 'rotate-view', direction: 1 }, context);
    expect(spatialStore.getState().view.azimuth).toBeCloseTo(Math.PI / 2 - Math.PI / 12, 9);
    dispatchShortcut({ type: 'select-tool', tool: 'rectangle' }, context);
    expect(useEditorStore.getState().tool).not.toBe('rectangle');
    dispatchShortcut({ type: 'toggle-3d' }, context);
    expect(toggled).toBe(1);

    // 3D-only actions do nothing in 2D.
    useEditorStore.getState().setMode('canvas');
    dispatchShortcut({ type: 'spatial-depth', direction: 1 }, context);
    expect(spatialStore.getState().depth).toBe(0.25);
  });
});
