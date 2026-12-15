import type { StoreApi } from 'zustand/vanilla';
import type { HandInputOptions } from '../input/handInput';
import { clampDepth, formatDepth } from './drawingPlane';
import { twoHandOrbit } from './orbitView';
import {
  spatialActionFor,
  startSpatialSession,
  toSpatialStyle,
  type SpatialSessionContext,
  type SpatialViewController,
} from './spatialSessions';
import type { SpatialViewStore } from './spatialStore';

/** The second hand's pinch moves the drawing plane this far per quarter of the view height. */
export const DEPTH_PER_RISE = 2;

/** The camera as 3D sessions see it: read from the store at every sample. */
export function spatialViewController(store: StoreApi<SpatialViewStore>): SpatialViewController {
  return {
    getView: () => store.getState().view,
    getViewport: () => store.getState().viewport,
    getDepth: () => store.getState().depth,
    orbitByDrag: (dx, dy) => {
      store.getState().orbitByDrag(dx, dy);
    },
    panBy: (dx, dy) => {
      store.getState().panBy(dx, dy);
    },
  };
}

/** Drawing or erasing stops the turntable: the plane must not turn under the pen. */
export function stopTurntable(store: StoreApi<SpatialViewStore>): void {
  if (store.getState().turntable) {
    store.getState().setTurntable(false);
  }
}

/**
 * What hand gestures do in 3D, for {@link HandInputOptions}: a pinch draws on the drawing plane
 * (or acts as the eraser or orbit tool), two fingers erase whole strokes, a fist orbits, both
 * hands pinching pan, zoom and turn the camera, and the other hand's pinch-and-move sets the
 * drawing depth. The depth is chosen, never measured from the hand.
 */
export function spatialHandOptions(
  context: SpatialSessionContext,
  store: StoreApi<SpatialViewStore>,
): Required<Pick<HandInputOptions, 'startSession' | 'beginTwoHand' | 'adjust'>> {
  return {
    startSession: (start) => {
      // The two-finger gesture asks for the eraser, a fist for the hand (orbit).
      const action = start.tool === 'eraser' ? 'erase' : spatialActionFor(start.tool);
      if (action === 'draw' || action === 'erase') {
        stopTurntable(store);
      }
      return startSpatialSession(context, {
        action,
        style: start.style === null ? null : toSpatialStyle(start.style),
        sample: start.sample,
      });
    },
    beginTwoHand: (start) => {
      stopTurntable(store);
      const view = store.getState().view;
      return (points, rotate) => {
        const state = store.getState();
        state.setView(twoHandOrbit(view, start, points, state.viewport, rotate));
      };
    },
    adjust: {
      begin: () => store.getState().depth,
      apply: (start, rise) => {
        store.getState().setDepth(clampDepth(start + rise * DEPTH_PER_RISE));
      },
      hint: () => `Depth ${formatDepth(store.getState().depth)}`,
    },
  };
}
