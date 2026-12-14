import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import type { ProjectManager, ProjectState } from '../project/projectManager';

export const ProjectContext = createContext<ProjectManager | null>(null);

export function useProjectManager(): ProjectManager {
  const manager = useContext(ProjectContext);
  if (manager === null) {
    throw new Error('useProjectManager must be used inside <ProjectContext>.');
  }
  return manager;
}

/** Subscribes to a slice of the project state (save status, recent drawings, notices). */
export function useProjectState<T>(selector: (state: ProjectState) => T): T {
  return useStore(useProjectManager().store, selector);
}
