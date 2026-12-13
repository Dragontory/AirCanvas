import type { Vec2 } from '../math/vec2';

type Listener = (position: Vec2 | null) => void;

/**
 * Tiny observable for the pointer's world position.
 *
 * Pointer moves arrive at input rate; routing them through React state would re-render the
 * status bar on every event. Subscribers write to the DOM directly instead.
 */
function createPointerReadout() {
  let current: Vec2 | null = null;
  const listeners = new Set<Listener>();
  return {
    get: (): Vec2 | null => current,
    set: (position: Vec2 | null): void => {
      current = position;
      for (const listener of listeners) {
        listener(position);
      }
    },
    subscribe: (listener: Listener): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const pointerReadout = createPointerReadout();
