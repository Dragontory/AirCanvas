import { useEffect } from 'react';

/**
 * Asks the browser to confirm before unloading the page while there is unsaved work.
 * Temporary safeguard until autosave to IndexedDB is implemented.
 */
export function useUnsavedWorkWarning(hasUnsavedWork: boolean): void {
  useEffect(() => {
    if (!hasUnsavedWork) {
      return;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [hasUnsavedWork]);
}
