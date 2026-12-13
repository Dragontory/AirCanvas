import { createContext, useContext, useSyncExternalStore } from 'react';
import type { DrawingEngine, EngineSnapshot } from '../engine/drawingEngine';

export const EngineContext = createContext<DrawingEngine | null>(null);

export function useEngine(): DrawingEngine {
  const engine = useContext(EngineContext);
  if (engine === null) {
    throw new Error('useEngine must be used inside <EngineContext>.');
  }
  return engine;
}

/** Subscribes a component to discrete engine changes (never to individual input samples). */
export function useEngineSnapshot(): EngineSnapshot {
  const engine = useEngine();
  return useSyncExternalStore(engine.subscribe, engine.getSnapshot);
}
