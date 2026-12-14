import { useCallback, useEffect, useState } from 'react';
import { CanvasViewport } from '../components/canvas/CanvasViewport';
import { GestureGuide } from '../components/canvas/GestureGuide';
import { ClearCanvasDialog } from '../components/dialogs/ClearCanvasDialog';
import { ExportDialog } from '../components/dialogs/ExportDialog';
import { ProjectsDialog } from '../components/dialogs/ProjectsDialog';
import { ShortcutsDialog } from '../components/dialogs/ShortcutsDialog';
import { SidePanel } from '../components/layout/SidePanel';
import { StatusBar } from '../components/layout/StatusBar';
import { ToolRail } from '../components/layout/ToolRail';
import { TopBar } from '../components/layout/TopBar';
import { ProjectToast } from '../components/project/ProjectToast';
import { CameraPreview } from '../components/tracking/CameraPreview';
import { DrawingEngine } from '../engine/drawingEngine';
import { useFullscreen } from '../hooks/useFullscreen';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { useProjectPersistence } from '../hooks/useProjectPersistence';
import { ProjectManager } from '../project/projectManager';
import { createBrowserProjectStorage, type ProjectStorage } from '../project/projectStorage';
import { useEditorStore } from '../state/editorStore';
import { isStyledTool } from '../state/tools';
import { createBrowserTrackingSession } from '../tracking/browserSession';
import { attachArMode } from '../ar/arMode';
import { previewAspect } from '../components/tracking/previewGeometry';
import { viewStore } from '../state/viewStore';
import { toggleArFreeze, toggleDrawingMode } from './drawingModeActions';
import type { HandTrackingSession } from '../tracking/handTrackingSession';
import { EngineContext, useEngine } from './engineContext';
import { ProjectContext, useProjectManager } from './projectContext';
import { TrackingContext, useTrackingSession } from './trackingContext';

function Workspace() {
  const engine = useEngine();
  const tracking = useTrackingSession();
  const project = useProjectManager();
  const fullscreen = useFullscreen();
  const inspectorOpen = useEditorStore((state) => state.inspectorOpen);
  const openDialog = useEditorStore((state) => state.openDialog);

  const toggleCamera = useCallback(() => {
    tracking.toggleCamera();
  }, [tracking]);
  const save = useCallback(() => {
    void project.save({ forceThumbnail: true });
  }, [project]);
  const toggleMode = useCallback(() => {
    toggleDrawingMode(tracking);
  }, [tracking]);
  useKeyboardShortcuts({
    engine,
    toggleFullscreen: fullscreen.toggle,
    toggleCamera,
    toggleDrawingMode: toggleMode,
    toggleArFreeze,
    save,
  });
  useProjectPersistence(project);

  // AR mode locks the view onto the camera image; leaving it restores the canvas view.
  useEffect(
    () =>
      attachArMode({
        editor: useEditorStore,
        view: viewStore,
        getAspect: () => previewAspect(tracking.store.getState()),
        subscribeAspect: (listener) => tracking.store.subscribe(listener),
      }),
    [tracking],
  );

  // Picking a drawing tool ends the selection; the hand tool keeps it, so you can pan to inspect.
  useEffect(
    () =>
      useEditorStore.subscribe((state, previous) => {
        if (state.tool !== previous.tool && isStyledTool(state.tool)) {
          engine.clearSelection();
        }
      }),
    [engine],
  );

  return (
    <div className="flex h-full flex-col">
      <TopBar fullscreen={fullscreen} />
      <div className="flex min-h-0 flex-1">
        <ToolRail />
        <main className="relative min-w-0 flex-1">
          <CanvasViewport />
          <GestureGuide />
          <CameraPreview />
        </main>
        {inspectorOpen && <SidePanel />}
      </div>
      <StatusBar />
      {openDialog === 'clear-canvas' && <ClearCanvasDialog />}
      {openDialog === 'shortcuts' && <ShortcutsDialog />}
      {openDialog === 'projects' && <ProjectsDialog />}
      {openDialog === 'export' && <ExportDialog />}
      <ProjectToast />
    </div>
  );
}

interface AppProps {
  /** Injected in tests; the browser session (real camera and worker) is used otherwise. */
  readonly tracking?: HandTrackingSession;
  /** Injected in tests; IndexedDB is used otherwise (`null`: no persistence). */
  readonly storage?: ProjectStorage | null;
}

export function App({ tracking, storage }: AppProps = {}) {
  const [engine] = useState(() => new DrawingEngine());
  const [session] = useState(() => tracking ?? createBrowserTrackingSession());
  const [project] = useState(
    () =>
      new ProjectManager({
        engine,
        storage: storage === undefined ? createBrowserProjectStorage() : storage,
      }),
  );
  // Turn the camera and worker off when the app unmounts (and between StrictMode double mounts).
  useEffect(
    () => () => {
      session.shutdown();
    },
    [session],
  );
  return (
    <EngineContext value={engine}>
      <ProjectContext value={project}>
        <TrackingContext value={session}>
          <Workspace />
        </TrackingContext>
      </ProjectContext>
    </EngineContext>
  );
}
