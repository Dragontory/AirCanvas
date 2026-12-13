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

export interface ViewState {
  /** World → screen similarity transform. */
  readonly transform: Similarity;
  readonly viewport: ViewportSize;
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
}

export type ViewStore = ViewState & ViewActions;

/**
 * View state lives in a framework-agnostic store: the renderer and input layer use it directly,
 * and React subscribes with selectors (e.g. the zoom percentage), so panning never re-renders
 * components that only display the zoom level.
 */
export const viewStore = createStore<ViewStore>()((set, get) => {
  const center = (): Vec2 => viewportCenter(get().viewport);
  const update = (transform: Similarity): void => {
    set({ transform });
  };
  return {
    transform: IDENTITY_SIMILARITY,
    viewport: { width: 0, height: 0 },
    setViewport: (viewport) => {
      set({ viewport });
    },
    setTransform: update,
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
  };
});

export function useViewStore<T>(selector: (state: ViewStore) => T): T {
  return useStore(viewStore, selector);
}

/** Restores the identity view (used by tests). */
export function resetViewStore(): void {
  viewStore.setState({ transform: IDENTITY_SIMILARITY, viewport: { width: 0, height: 0 } });
}
