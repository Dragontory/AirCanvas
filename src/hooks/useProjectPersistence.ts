import { useEffect } from 'react';
import type { ProjectManager } from '../project/projectManager';

/**
 * Connects the project manager to the page lifecycle:
 * - starts change tracking and restores the last drawing;
 * - saves immediately when the page is hidden or closed (tab switch, reload, window close);
 * - asks the browser to confirm leaving while a change is not yet stored (the autosave delay is
 *   about a second, so this only appears right after an edit, after a failed save, or when the
 *   browser offers no storage).
 */
export function useProjectPersistence(manager: ProjectManager): void {
  useEffect(() => manager.attach(), [manager]);

  useEffect(() => {
    const flush = (): void => {
      void manager.flush();
    };
    const handleVisibility = (): void => {
      if (document.visibilityState === 'hidden') {
        flush();
      }
    };
    const handleBeforeUnload = (event: BeforeUnloadEvent): void => {
      if (manager.hasUnsavedChanges) {
        flush();
        event.preventDefault();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [manager]);
}
