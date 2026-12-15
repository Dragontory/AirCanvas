import { createContext, useContext, useSyncExternalStore } from 'react';
import type { SpatialEngine, SpatialSnapshot } from '../spatial/spatialEngine';
import { loadThreeRenderer, type SpatialRendererFactory } from '../spatial/spatialRendering';

export const SpatialContext = createContext<SpatialEngine | null>(null);

/** How the 3D viewport gets its renderer (Three.js, loaded on demand; a fake in tests). */
export const SpatialRendererContext = createContext<SpatialRendererFactory>(loadThreeRenderer);

export function useSpatialEngine(): SpatialEngine {
  const engine = useContext(SpatialContext);
  if (engine === null) {
    throw new Error('useSpatialEngine must be used inside <SpatialContext>.');
  }
  return engine;
}

/** Subscribes a component to discrete changes of the 3D scene. */
export function useSpatialSnapshot(): SpatialSnapshot {
  const engine = useSpatialEngine();
  return useSyncExternalStore(engine.subscribe, engine.getSnapshot);
}

export function useSpatialRendererFactory(): SpatialRendererFactory {
  return useContext(SpatialRendererContext);
}
