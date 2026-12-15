import type { StoreApi } from 'zustand/vanilla';
import { isSpatialTool } from '../spatial/spatialSessions';
import type { SpatialViewStore } from '../spatial/spatialStore';
import type { EditorStore } from '../state/editorStore';

export interface SpatialModeDeps {
  readonly editor: StoreApi<EditorStore>;
  readonly view: StoreApi<SpatialViewStore>;
}

/**
 * Keeps the editor consistent with 3D mode: in 3D only the pen, marker, eraser and hand exist,
 * so another selected tool (when entering 3D, or a drawing opened in 3D) becomes the pen. The
 * turntable stops when leaving 3D. Returns a function that detaches.
 */
export function attachSpatialMode({ editor, view }: SpatialModeDeps): () => void {
  const enforceTool = (): void => {
    const state = editor.getState();
    if (state.mode === '3d' && !isSpatialTool(state.tool)) {
      state.selectTool('pen');
    }
  };
  enforceTool();
  return editor.subscribe((state, previous) => {
    if (state.mode === '3d' && (state.mode !== previous.mode || state.tool !== previous.tool)) {
      enforceTool();
    }
    if (previous.mode === '3d' && state.mode !== '3d' && view.getState().turntable) {
      view.getState().setTurntable(false);
    }
  });
}
