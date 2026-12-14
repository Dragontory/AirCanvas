import type { StoreApi } from 'zustand/vanilla';
import type { EditorStore } from '../state/editorStore';
import type { ViewStore } from '../state/viewStore';
import { arView } from './arFrame';
import { arStore } from './arStore';

export interface ArModeOptions {
  readonly editor: StoreApi<EditorStore>;
  readonly view: StoreApi<ViewStore>;
  /** The camera image's aspect ratio (width / height) now. */
  readonly getAspect: () => number;
  /** Calls `listener` whenever the aspect may have changed. Returns an unsubscribe function. */
  readonly subscribeAspect: (listener: () => void) => () => void;
}

/**
 * Keeps the view in step with the drawing mode. Entering AR mode locks the view so the AR frame
 * covers the camera image (remembering the canvas view); the lock follows viewport and camera
 * aspect changes. Leaving AR mode returns to the remembered view and discards a frozen image.
 */
export function attachArMode(options: ArModeOptions): () => void {
  const { editor, view } = options;
  let fitted: { width: number; height: number; aspect: number } | null = null;

  const sync = (): void => {
    if (editor.getState().mode !== 'ar') {
      fitted = null;
      if (view.getState().lock !== null) {
        view.getState().unlockView();
      }
      arStore.getState().resume();
      return;
    }
    const { viewport } = view.getState();
    const aspect = options.getAspect();
    if (
      fitted !== null &&
      view.getState().lock !== null &&
      fitted.width === viewport.width &&
      fitted.height === viewport.height &&
      fitted.aspect === aspect
    ) {
      return;
    }
    fitted = { width: viewport.width, height: viewport.height, aspect };
    view.getState().lockView(arView(viewport, aspect));
  };

  sync();
  const stopEditor = editor.subscribe((state, previous) => {
    if (state.mode !== previous.mode) {
      sync();
    }
  });
  const stopView = view.subscribe((state, previous) => {
    if (state.viewport !== previous.viewport || state.lock !== previous.lock) {
      sync();
    }
  });
  const stopAspect = options.subscribeAspect(sync);
  return () => {
    stopEditor();
    stopView();
    stopAspect();
  };
}
