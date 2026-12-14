import { useCallback, useSyncExternalStore } from 'react';
import type { LiveValue } from '../state/liveValue';

/** Renders with a live value. Only for values that change at UI rate, not per frame. */
export function useLiveValue<T>(value: LiveValue<T>): T {
  const subscribe = useCallback((listener: () => void) => value.subscribe(listener), [value]);
  const get = useCallback(() => value.get(), [value]);
  return useSyncExternalStore(subscribe, get);
}
