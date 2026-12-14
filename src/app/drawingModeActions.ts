import { arStore } from '../ar/arStore';
import { useEditorStore } from '../state/editorStore';
import type { DrawingMode } from '../state/drawingMode';
import type { HandTrackingSession } from '../tracking/handTrackingSession';

/**
 * Switches between Canvas and AR mode. Choosing AR starts the camera (it shows the camera image),
 * unless a recording is playing or the camera is already starting. A drawing *opened* in AR mode
 * does not start the camera by itself: the canvas asks first.
 */
export function switchDrawingMode(mode: DrawingMode, tracking: HandTrackingSession): void {
  useEditorStore.getState().setMode(mode);
  if (mode === 'ar') {
    const { source, camera } = tracking.store.getState();
    if (source === null && camera.status !== 'starting') {
      void tracking.startCamera();
    }
  }
}

export function toggleDrawingMode(tracking: HandTrackingSession): void {
  switchDrawingMode(useEditorStore.getState().mode === 'ar' ? 'canvas' : 'ar', tracking);
}

/** Freezes or resumes the AR camera image. Does nothing outside AR mode. */
export function toggleArFreeze(): void {
  if (useEditorStore.getState().mode === 'ar') {
    arStore.getState().toggleFreeze();
  }
}
