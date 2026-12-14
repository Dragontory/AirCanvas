import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetEditorStore, useEditorStore } from '../state/editorStore';
import { resetViewStore, selectDrawingView, viewStore } from '../state/viewStore';
import { arView } from './arFrame';
import { attachArMode } from './arMode';
import { arStore, resetArStore } from './arStore';

function setup(initialAspect = 16 / 9) {
  let aspect = initialAspect;
  const listeners = new Set<() => void>();
  const detach = attachArMode({
    editor: useEditorStore,
    view: viewStore,
    getAspect: () => aspect,
    subscribeAspect: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  return {
    detach,
    setAspect: (next: number) => {
      aspect = next;
      listeners.forEach((listener) => {
        listener();
      });
    },
  };
}

const CANVAS_VIEW = { scale: 2, rotation: 0.3, tx: 50, ty: -20 };

describe('attachArMode', () => {
  beforeEach(() => {
    resetEditorStore();
    resetViewStore();
    resetArStore();
    viewStore.getState().setViewport({ width: 1000, height: 800 });
    viewStore.getState().setTransform(CANVAS_VIEW);
  });
  afterEach(() => {
    resetArStore();
  });

  it('locks the view on the AR frame and restores the canvas view afterwards', () => {
    const { detach } = setup();
    useEditorStore.getState().setMode('ar');
    expect(viewStore.getState().transform).toEqual(arView({ width: 1000, height: 800 }, 16 / 9));
    expect(selectDrawingView(viewStore.getState())).toEqual(CANVAS_VIEW);

    // Pan, zoom and rotate do nothing while locked.
    viewStore.getState().panBy(40, 40);
    viewStore.getState().zoomBy(2);
    expect(viewStore.getState().transform).toEqual(arView({ width: 1000, height: 800 }, 16 / 9));

    useEditorStore.getState().setMode('canvas');
    expect(viewStore.getState().transform).toEqual(CANVAS_VIEW);
    expect(viewStore.getState().lock).toBeNull();
    detach();
  });

  it('refits when the viewport or the camera aspect changes', () => {
    const { detach, setAspect } = setup();
    useEditorStore.getState().setMode('ar');
    viewStore.getState().setViewport({ width: 600, height: 900 });
    expect(viewStore.getState().transform).toEqual(arView({ width: 600, height: 900 }, 16 / 9));
    setAspect(4 / 3);
    expect(viewStore.getState().transform).toEqual(arView({ width: 600, height: 900 }, 4 / 3));
    // The remembered canvas view is untouched by refits.
    expect(selectDrawingView(viewStore.getState())).toEqual(CANVAS_VIEW);
    detach();
  });

  it('locks immediately when attached in AR mode (a drawing restored in AR)', () => {
    useEditorStore.getState().setMode('ar');
    const { detach } = setup(4 / 3);
    expect(viewStore.getState().lock).not.toBeNull();
    expect(viewStore.getState().transform).toEqual(arView({ width: 1000, height: 800 }, 4 / 3));
    detach();
  });

  it('discards a frozen image when leaving AR mode', () => {
    const { detach } = setup();
    useEditorStore.getState().setMode('ar');
    arStore.setState({ frozen: document.createElement('canvas') });
    useEditorStore.getState().setMode('canvas');
    expect(arStore.getState().frozen).toBeNull();
    detach();
  });

  it('a drawing view set while locked (opening a drawing) is what returns afterwards', () => {
    const { detach } = setup();
    useEditorStore.getState().setMode('ar');
    viewStore.getState().setTransform({ scale: 0.5, rotation: 0, tx: 1, ty: 2 });
    expect(viewStore.getState().transform).toEqual(arView({ width: 1000, height: 800 }, 16 / 9));
    useEditorStore.getState().setMode('canvas');
    expect(viewStore.getState().transform).toEqual({ scale: 0.5, rotation: 0, tx: 1, ty: 2 });
    detach();
  });
});

describe('arStore', () => {
  beforeEach(() => {
    resetArStore();
  });

  it('cannot freeze without a camera image', () => {
    expect(arStore.getState().freeze()).toBe(false);
    expect(arStore.getState().toggleFreeze()).toBe(false);
    expect(arStore.getState().frozen).toBeNull();
  });

  it('toggles back to live from a frozen image', () => {
    arStore.setState({ frozen: document.createElement('canvas') });
    expect(arStore.getState().toggleFreeze()).toBe(false);
    expect(arStore.getState().frozen).toBeNull();
  });
});
