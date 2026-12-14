import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { Bounds } from '../math/bounds';
import { IDENTITY_SIMILARITY, type Similarity } from '../math/similarity';
import type { Vec2 } from '../math/vec2';
import {
  fitViewToBounds,
  panView,
  rotateViewAt,
  rotateViewTo,
  stepViewRotation,
  viewportCenter,
  zoomViewAt,
  zoomViewTo,
  type ViewportSize,
} from '../view/viewTransform';

/** Multiplicative zoom step for buttons and keyboard shortcuts (√2 → two presses double). */
export const ZOOM_STEP = Math.SQRT2;

export interface ViewLock {
  /** The view to return to when the lock is released (the canvas-mode view). */
  readonly restore: Similarity;
}

export interface ViewState {
  /** World → screen similarity transform. */
  readonly transform: Similarity;
  readonly viewport: ViewportSize;
  /**
   * Set while the view is fixed (AR mode): pan, zoom and rotate are ignored, and `setTransform`
   * changes the view to return to instead of the current one.
   */
  readonly lock: ViewLock | null;
}

export interface ViewActions {
  readonly setViewport: (viewport: ViewportSize) => void;
  readonly setTransform: (transform: Similarity) => void;
  readonly panBy: (dx: number, dy: number) => void;
  /** Zooms by `factor` around `anchor` (screen point); defaults to the viewport centre. */
  readonly zoomBy: (factor: number, anchor?: Vec2) => void;
  readonly zoomTo: (scale: number, anchor?: Vec2) => void;
  readonly rotateBy: (delta: number, anchor?: Vec2) => void;
  readonly stepRotation: (direction: 1 | -1) => void;
  readonly resetRotation: () => void;
  readonly resetView: () => void;
  /** Fits world bounds into the viewport, or resets the view when there is nothing to fit. */
  readonly fitTo: (bounds: Bounds | null) => void;
  /** Fixes the view at `transform`, remembering the current view (if not already locked). */
  readonly lockView: (transform: Similarity) => void;
  /** Releases the lock and returns to the remembered view. */
  readonly unlockView: () => void;
}

export type ViewStore = ViewState & ViewActions;

/**
 * View state lives in a framework-agnostic store: the renderer and input layer use it directly,
 * and React subscribes with selectors (e.g. the zoom percentage), so panning never re-renders
 * components that only display the zoom level.
 */
export const viewStore = createStore<ViewStore>()((set, get) => {
  const center = (): Vec2 => viewportCenter(get().viewport);
  /** User view changes: ignored while the view is locked. */
  const update = (transform: Similarity): void => {
    if (get().lock === null) {
      set({ transform });
    }
  };
  return {
    transform: IDENTITY_SIMILARITY,
    viewport: { width: 0, height: 0 },
    lock: null,
    setViewport: (viewport) => {
      set({ viewport });
    },
    setTransform: (transform) => {
      const { lock } = get();
      if (lock === null) {
        set({ transform });
      } else {
        set({ lock: { restore: transform } });
      }
    },
    panBy: (dx, dy) => {
      update(panView(get().transform, dx, dy));
    },
    zoomBy: (factor, anchor) => {
      update(zoomViewAt(get().transform, anchor ?? center(), factor));
    },
    zoomTo: (scale, anchor) => {
      update(zoomViewTo(get().transform, anchor ?? center(), scale));
    },
    rotateBy: (delta, anchor) => {
      update(rotateViewAt(get().transform, anchor ?? center(), delta));
    },
    stepRotation: (direction) => {
      update(stepViewRotation(get().transform, center(), direction));
    },
    resetRotation: () => {
      update(rotateViewTo(get().transform, center(), 0));
    },
    resetView: () => {
      update(IDENTITY_SIMILARITY);
    },
    fitTo: (bounds) => {
      const { transform, viewport } = get();
      if (viewport.width <= 0 || viewport.height <= 0) {
        return;
      }
      update(bounds === null ? IDENTITY_SIMILARITY : fitViewToBounds(transform, bounds, viewport));
    },
    lockView: (transform) => {
      const { lock, transform: current } = get();
      set({ transform, lock: lock ?? { restore: current } });
    },
    unlockView: () => {
      const { lock } = get();
      if (lock !== null) {
        set({ transform: lock.restore, lock: null });
      }
    },
  };
});

/** The view that belongs to the drawing: the canvas view, even while AR mode fixes the view. */
export function selectDrawingView(state: ViewState): Similarity {
  return state.lock?.restore ?? state.transform;
}

export function useViewStore<T>(selector: (state: ViewStore) => T): T {
  return useStore(viewStore, selector);
}

/** Restores the identity view (used by tests). */
export function resetViewStore(): void {
  viewStore.setState({
    transform: IDENTITY_SIMILARITY,
    viewport: { width: 0, height: 0 },
    lock: null,
  });
}
