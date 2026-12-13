import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import type { HandTrackingSession, TrackingState } from '../tracking/handTrackingSession';

export const TrackingContext = createContext<HandTrackingSession | null>(null);

export function useTrackingSession(): HandTrackingSession {
  const session = useContext(TrackingContext);
  if (session === null) {
    throw new Error('useTrackingSession must be used inside <TrackingContext>.');
  }
  return session;
}

/** Subscribes to low-frequency tracking state (status, preferences, errors). */
export function useTrackingState<T>(selector: (state: TrackingState) => T): T {
  return useStore(useTrackingSession().store, selector);
}

/**
 * Samples a fast-changing value at a fixed rate. Camera-rate data (landmarks, timings) would
 * re-render React 30–60 times a second; readouts only need a few updates per second.
 */
export function useSampled<T>(
  sample: () => T,
  intervalMs: number,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const sampleRef = useRef(sample);
  const equalRef = useRef(isEqual);
  useEffect(() => {
    sampleRef.current = sample;
    equalRef.current = isEqual;
  });
  const [value, setValue] = useState(sample);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = sampleRef.current();
      setValue((previous) => (equalRef.current(previous, next) ? previous : next));
    }, intervalMs);
    return () => {
      window.clearInterval(timer);
    };
  }, [intervalMs]);
  return value;
}
