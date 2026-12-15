import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { clampDepth, DEPTH_STEP } from './drawingPlane';
import {
  DEFAULT_ORBIT_VIEW,
  dollyBy,
  fitView,
  normalizeOrbitView,
  orbitBy,
  orbitByDrag,
  panByPixels,
  presetView,
  sameOrbitView,
  type Bounds3,
  type OrbitView,
  type ViewPreset,
  type ViewportSize,
} from './orbitView';

/** Turntable speed: one full turn in 15 seconds. */
export const TURNTABLE_RADIANS_PER_MS = (Math.PI * 2) / 15_000;
/** Multiplicative zoom step for buttons and keys (two presses double). */
export const SPATIAL_ZOOM_STEP = Math.SQRT2;

export interface SpatialViewState {
  readonly view: OrbitView;
  /** The 3D viewport's size in CSS pixels. */
  readonly viewport: ViewportSize;
  /** Drawing-plane offset from the target (world units; positive is farther away). */
  readonly depth: number;
  readonly showGrid: boolean;
  readonly showAxes: boolean;
  /** Shows the drawing plane around the cursor. */
  readonly showPlane: boolean;
  /** Slowly orbits the scene until switched off or the view is moved by hand. */
  readonly turntable: boolean;
}

export interface SpatialViewActions {
  readonly setViewport: (viewport: ViewportSize) => void;
  readonly setView: (view: OrbitView) => void;
  readonly orbitByDrag: (dx: number, dy: number) => void;
  readonly orbitBy: (deltaAzimuth: number, deltaElevation: number) => void;
  readonly dollyBy: (factor: number) => void;
  readonly panBy: (dx: number, dy: number) => void;
  readonly showPreset: (preset: ViewPreset) => void;
  readonly fitTo: (bounds: Bounds3 | null) => void;
  /** Default camera and depth. */
  readonly resetView: () => void;
  readonly setDepth: (depth: number) => void;
  readonly stepDepth: (direction: 1 | -1) => void;
  readonly setShowGrid: (show: boolean) => void;
  readonly setShowAxes: (show: boolean) => void;
  readonly setShowPlane: (show: boolean) => void;
  readonly setTurntable: (on: boolean) => void;
  /** Advances the turntable by `elapsedMs` (called once per animation frame). */
  readonly advanceTurntable: (elapsedMs: number) => void;
}

export type SpatialViewStore = SpatialViewState & SpatialViewActions;

export const INITIAL_SPATIAL_VIEW: SpatialViewState = {
  view: DEFAULT_ORBIT_VIEW,
  viewport: { width: 0, height: 0 },
  depth: 0,
  showGrid: true,
  showAxes: true,
  showPlane: true,
  turntable: false,
};

export function createSpatialStore() {
  return createStore<SpatialViewStore>()((set, get) => {
    /** Moving the view by hand stops the turntable. */
    const move = (view: OrbitView): void => {
      if (!sameOrbitView(view, get().view) || get().turntable) {
        set({ view, turntable: false });
      }
    };
    return {
      ...INITIAL_SPATIAL_VIEW,
      setViewport: (viewport) => {
        const current = get().viewport;
        if (current.width !== viewport.width || current.height !== viewport.height) {
          set({ viewport });
        }
      },
      setView: (view) => {
        set({ view: normalizeOrbitView(view) });
      },
      orbitByDrag: (dx, dy) => {
        move(orbitByDrag(get().view, dx, dy, get().viewport));
      },
      orbitBy: (deltaAzimuth, deltaElevation) => {
        move(orbitBy(get().view, deltaAzimuth, deltaElevation));
      },
      dollyBy: (factor) => {
        move(dollyBy(get().view, factor));
      },
      panBy: (dx, dy) => {
        move(panByPixels(get().view, dx, dy, get().viewport));
      },
      showPreset: (preset) => {
        move(presetView(get().view, preset));
      },
      fitTo: (bounds) => {
        move(fitView(get().view, bounds, get().viewport));
      },
      resetView: () => {
        set({ view: DEFAULT_ORBIT_VIEW, depth: 0, turntable: false });
      },
      setDepth: (depth) => {
        const next = clampDepth(depth);
        if (next !== get().depth) {
          set({ depth: next });
        }
      },
      stepDepth: (direction) => {
        get().setDepth(get().depth + direction * DEPTH_STEP);
      },
      setShowGrid: (showGrid) => {
        set({ showGrid });
      },
      setShowAxes: (showAxes) => {
        set({ showAxes });
      },
      setShowPlane: (showPlane) => {
        set({ showPlane });
      },
      setTurntable: (turntable) => {
        set({ turntable });
      },
      advanceTurntable: (elapsedMs) => {
        const { view, turntable } = get();
        if (turntable && elapsedMs > 0) {
          // Bounded step, so a frame after a long pause does not jump.
          const step = Math.min(elapsedMs, 100) * TURNTABLE_RADIANS_PER_MS;
          set({ view: orbitBy(view, step, 0) });
        }
      },
    };
  });
}

/** The app's 3D view store. */
export const spatialStore = createSpatialStore();

export function useSpatialStore<T>(selector: (state: SpatialViewStore) => T): T {
  return useStore(spatialStore, selector);
}

/** Restores the initial camera, depth and display settings (tests). */
export function resetSpatialStore(): void {
  spatialStore.setState(INITIAL_SPATIAL_VIEW);
}
