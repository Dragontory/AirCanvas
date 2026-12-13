import { useCallback, useSyncExternalStore } from 'react';

function subscribe(onChange: () => void): () => void {
  document.addEventListener('fullscreenchange', onChange);
  return () => {
    document.removeEventListener('fullscreenchange', onChange);
  };
}

// `Boolean(...)` rather than `!== null`: some environments leave the property undefined.
const isFullscreenNow = (): boolean => Boolean(document.fullscreenElement);

export interface FullscreenControls {
  readonly isFullscreen: boolean;
  readonly isSupported: boolean;
  readonly toggle: () => void;
}

/** Tracks and toggles document fullscreen via the Fullscreen API. */
export function useFullscreen(): FullscreenControls {
  const isFullscreen = useSyncExternalStore(subscribe, isFullscreenNow);
  const isSupported = document.fullscreenEnabled === true;

  const toggle = useCallback(() => {
    const request = document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen();
    // Rejected when the browser denies the request (e.g. not triggered by a user gesture).
    request.catch(() => undefined);
  }, []);

  return { isFullscreen, isSupported, toggle };
}
