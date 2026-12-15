import { beforeEach, describe, expect, it } from 'vitest';
import { DrawingEngine } from '../engine/drawingEngine';
import { BRUSH_PRESETS } from '../engine/brushes';
import { CLEAR_MENU_ITEM } from '../input/handInput';
import { resetEditorStore, useEditorStore } from '../state/editorStore';
import { DEFAULT_PALETTE } from '../state/palette';
import { resetViewStore, viewStore } from '../state/viewStore';
import { PEN_STYLE, point, sequentialIds } from '../test/fixtures';
import { arStore, resetArStore } from '../ar/arStore';
import type { DrawingMode } from '../state/drawingMode';
import { createHandMenu, sizeSteps } from './handMenu';

function engineWithStroke() {
  const engine = new DrawingEngine({ createId: sequentialIds() });
  engine.beginStroke(PEN_STYLE, point(0, 0), 1000);
  engine.addPoint(point(40, 10, 16));
  engine.endStroke();
  return engine;
}

describe('hand menu', () => {
  beforeEach(() => {
    resetEditorStore();
    resetViewStore();
    viewStore.getState().setViewport({ width: 800, height: 600 });
  });

  it('offers what is needed to draw without a mouse', () => {
    const menu = createHandMenu(new DrawingEngine({ createId: sequentialIds() }));
    expect(menu.root().map((item) => item.label)).toEqual([
      'Pen',
      'Colour',
      'Redo',
      'Size',
      'Canvas',
      'Tools',
      'Undo',
      'Eraser',
    ]);
    const undo = menu.root().find((item) => item.id === 'undo')!;
    expect(undo.disabled).toBe(true);
  });

  it('switches tools, sizes and colours', () => {
    const menu = createHandMenu(new DrawingEngine({ createId: sequentialIds() }));
    menu.activate('tool.eraser');
    expect(useEditorStore.getState().tool).toBe('eraser');
    const sizes = menu.root().find((item) => item.id === 'size')!.children!();
    expect(sizes.map((item) => Number(item.id.slice(5)))).toEqual(sizeSteps('eraser'));
    menu.activate(sizes[2]!.id);
    expect(useEditorStore.getState().toolSettings.eraser.size).toBe(sizeSteps('eraser')[2]);
    // Choosing a colour with the eraser means drawing with it.
    const coral = DEFAULT_PALETTE[4]!;
    menu.activate(`color.${coral.hex}`);
    expect(useEditorStore.getState()).toMatchObject({ tool: 'pen', color: coral.hex });
  });

  it('spreads size presets logarithmically over the tool range', () => {
    const steps = sizeSteps('pen');
    expect(steps[0]).toBe(BRUSH_PRESETS.pen.minSize);
    expect(steps.at(-1)).toBe(BRUSH_PRESETS.pen.maxSize);
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
    expect(sizeSteps('hand')).toEqual([]);
  });

  it('undoes, redoes and controls the view', () => {
    const engine = engineWithStroke();
    const menu = createHandMenu(engine);
    menu.activate('undo');
    expect(engine.document.strokes).toHaveLength(0);
    expect(menu.root().find((item) => item.id === 'redo')!.disabled).toBe(false);
    menu.activate('redo');
    expect(engine.document.strokes).toHaveLength(1);
    menu.activate('view.zoom-in');
    expect(viewStore.getState().transform.scale).toBeCloseTo(Math.SQRT2, 9);
    menu.activate('view.reset');
    expect(viewStore.getState().transform.scale).toBe(1);
    const canvas = menu.root().find((item) => item.id === 'canvas')!.children!();
    expect(canvas.find((item) => item.id === CLEAR_MENU_ITEM)!.disabled).toBe(false);
  });

  it('adds layers and switches the active layer, top layer first', () => {
    const engine = engineWithStroke();
    const menu = createHandMenu(engine);
    const layers = () =>
      menu.root().find((item) => item.id === 'canvas')!.children!().find(
        (item) => item.id === 'layers',
      )!.children!();
    menu.activate('layers.new');
    expect(engine.layers).toHaveLength(2);
    expect(layers().map((item) => [item.label, item.active === true])).toEqual([
      ['New layer', false],
      ['Layer 2', true],
      ['Layer 1', false],
    ]);
    menu.activate(`layer.${engine.layers[0]!.id}`);
    expect(engine.activeLayerId).toBe(engine.layers[0]!.id);

    engine.setLayerLocked(engine.layers[1]!.id, true);
    expect(layers()[1]!.disabled).toBe(true);
  });

  it('disables Clear canvas when every stroke is on a locked layer', () => {
    const engine = engineWithStroke();
    engine.setLayerLocked(engine.activeLayerId, true);
    const canvas = createHandMenu(engine)
      .root()
      .find((item) => item.id === 'canvas')!.children!();
    expect(canvas.find((item) => item.id === CLEAR_MENU_ITEM)!.disabled).toBe(true);
  });

  it('offers AR mode, and in AR freezes and resumes instead of zooming', () => {
    resetArStore();
    const engine = engineWithStroke();
    const switched: DrawingMode[] = [];
    const menu = createHandMenu(engine, {
      switchMode: (mode) => {
        switched.push(mode);
        useEditorStore.getState().setMode(mode);
      },
    });
    const canvasIds = () =>
      menu.root().find((item) => item.id === 'canvas')!.children!().map((item) => item.id);
    expect(canvasIds()).toContain('mode.ar');
    menu.activate('mode.ar');
    expect(switched).toEqual(['ar']);

    expect(canvasIds()).toEqual(['ar.freeze', CLEAR_MENU_ITEM, 'mode.canvas', 'mode.3d', 'layers']);
    const freeze = menu.root().find((item) => item.id === 'canvas')!.children!().find(
      (item) => item.id === 'ar.freeze',
    )!;
    // No camera image in tests: nothing to freeze.
    expect(freeze.disabled).toBe(true);

    arStore.setState({ frozen: document.createElement('canvas') });
    expect(canvasIds()[0]).toBe('ar.resume');
    menu.activate('ar.resume');
    expect(arStore.getState().frozen).toBeNull();

    menu.activate('mode.canvas');
    expect(switched).toEqual(['ar', 'canvas']);
  });

  it('leaves the mode switch out when the app gives no way to switch', () => {
    const menu = createHandMenu(engineWithStroke());
    const ids = menu.root().find((item) => item.id === 'canvas')!.children!().map(
      (item) => item.id,
    );
    expect(ids.some((id) => id.startsWith('mode.'))).toBe(false);
  });
});
