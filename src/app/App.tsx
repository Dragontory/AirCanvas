import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { CanvasViewport } from '../components/canvas/CanvasViewport';
import { GestureGuide } from '../components/canvas/GestureGuide';
import { ClearCanvasDialog } from '../components/dialogs/ClearCanvasDialog';
import { ExportDialog } from '../components/dialogs/ExportDialog';
import { SpatialExportDialog } from '../components/dialogs/SpatialExportDialog';
import { ProjectsDialog } from '../components/dialogs/ProjectsDialog';
import { ShortcutsDialog } from '../components/dialogs/ShortcutsDialog';
import { SidePanel } from '../components/layout/SidePanel';
import { StatusBar } from '../components/layout/StatusBar';
import { ToolRail } from '../components/layout/ToolRail';
import { TopBar } from '../components/layout/TopBar';
import { ProjectToast } from '../components/project/ProjectToast';
import { ReplayView } from '../components/replay/ReplayView';
import { BenchmarkDialog } from '../components/perf/BenchmarkDialog';
import { PerformancePanel } from '../components/perf/PerformancePanel';
import { CalibrationDialog } from '../components/settings/CalibrationDialog';
import { CalibrationOffer } from '../components/settings/CalibrationOffer';
import { SettingsDialog } from '../components/settings/SettingsDialog';
import { CameraPreview } from '../components/tracking/CameraPreview';
import { SpatialViewport } from '../components/spatial/SpatialViewport';
import { DrawingEngine } from '../engine/drawingEngine';
import { useFullscreen } from '../hooks/useFullscreen';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { useProjectPersistence } from '../hooks/useProjectPersistence';
import { ProjectManager } from '../project/projectManager';
import { createBrowserProjectStorage, type ProjectStorage } from '../project/projectStorage';
import {
  attachSettingsPersistence,
  browserSettingsStorage,
  type KeyValueStorage,
} from '../settings/attachSettings';
import { useSettingsStore } from '../settings/settingsStore';
import { attachTheme } from '../settings/theme';
import { useEditorStore } from '../state/editorStore';
import { isStyledTool } from '../state/tools';
import { createBrowserTrackingSession } from '../tracking/browserSession';
import { attachArMode } from '../ar/arMode';
import { previewAspect } from '../components/tracking/previewGeometry';
import { viewStore } from '../state/viewStore';
import { SpatialEngine } from '../spatial/spatialEngine';
import { loadThreeRenderer, type SpatialRendererFactory } from '../spatial/spatialRendering';
import { spatialStore } from '../spatial/spatialStore';
import { toggleArFreeze, toggleDrawingMode, toggleSpatialMode } from './drawingModeActions';
import { SpatialContext, SpatialRendererContext, useSpatialEngine } from './spatialContext';
import { attachSpatialMode } from './spatialMode';
import type { HandTrackingSession } from '../tracking/handTrackingSession';
import { EngineContext, useEngine } from './engineContext';
import { ProjectContext, useProjectManager } from './projectContext';
import { TrackingContext, useTrackingSession } from './trackingContext';

function Workspace() {
  const engine = useEngine();
  const spatial = useSpatialEngine();
  const tracking = useTrackingSession();
  const project = useProjectManager();
  const fullscreen = useFullscreen();
  const inspectorOpen = useEditorStore((state) => state.inspectorOpen);
  const spatialMode = useEditorStore((state) => state.mode === '3d');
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
  const toggleSpatial = useCallback(() => {
    toggleSpatialMode(tracking);
  }, [tracking]);
  useKeyboardShortcuts({
    engine,
    spatial,
    toggleSpatialMode: toggleSpatial,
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

  // 3D mode offers only the tools that exist in 3D, and stops the turntable when it closes.
  useEffect(() => attachSpatialMode({ editor: useEditorStore, view: spatialStore }), []);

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

  if (openDialog === 'replay' && !spatialMode) {
    // The replay takes the whole window; the canvas (and hand input with it) is unmounted, so
    // nothing can change the drawing while it plays.
    return (
      <div className="flex h-full flex-col">
        <ReplayView />
        <ProjectToast />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <TopBar fullscreen={fullscreen} />
      <div className="flex min-h-0 flex-1">
        <ToolRail />
        <main className="relative min-w-0 flex-1">
          {spatialMode ? <SpatialViewport /> : <CanvasViewport />}
          <GestureGuide />
          <CameraPreview />
          <PerformancePanel />
          <CalibrationOffer />
        </main>
        {inspectorOpen && <SidePanel />}
      </div>
      <StatusBar />
      {openDialog === 'clear-canvas' && <ClearCanvasDialog />}
      {openDialog === 'shortcuts' && <ShortcutsDialog />}
      {openDialog === 'projects' && <ProjectsDialog />}
      {openDialog === 'export' && (spatialMode ? <SpatialExportDialog /> : <ExportDialog />)}
      {openDialog === 'settings' && <SettingsDialog />}
      {openDialog === 'calibration' && <CalibrationDialog />}
      {openDialog === 'benchmark' && <BenchmarkDialog />}
      <ProjectToast />
    </div>
  );
}

interface AppProps {
  /** Injected in tests; the browser session (real camera and worker) is used otherwise. */
  readonly tracking?: HandTrackingSession;
  /** Injected in tests; IndexedDB is used otherwise (`null`: no persistence). */
  readonly storage?: ProjectStorage | null;
  /** Injected in tests (jsdom has no WebGL); Three.js is loaded on demand otherwise. */
  readonly spatialRenderer?: SpatialRendererFactory;
  /** Injected in tests; `localStorage` otherwise (`null`: settings are not kept). */
  readonly settingsStorage?: KeyValueStorage | null;
}

export function App({
  tracking,
  storage,
  spatialRenderer = loadThreeRenderer,
  settingsStorage,
}: AppProps = {}) {
  const [engine] = useState(() => new DrawingEngine());
  const [spatial] = useState(() => new SpatialEngine());
  const [session] = useState(() => tracking ?? createBrowserTrackingSession());
  const [project] = useState(
    () =>
      new ProjectManager({
        engine,
        spatial,
        storage: storage === undefined ? createBrowserProjectStorage() : storage,
      }),
  );
  const [keyValueStorage] = useState(() =>
    settingsStorage === undefined ? browserSettingsStorage() : settingsStorage,
  );
  // Saved settings are restored before the first paint (no flash of the wrong theme).
  useLayoutEffect(
    () =>
      attachSettingsPersistence({
        storage: keyValueStorage,
        session,
        editor: useEditorStore,
        settings: useSettingsStore,
      }),
    [session, keyValueStorage],
  );
  useLayoutEffect(() => attachTheme(useSettingsStore), []);
  // Turn the camera and worker off when the app unmounts (and between StrictMode double mounts).
  useEffect(
    () => () => {
      session.shutdown();
    },
    [session],
  );
  return (
    <EngineContext value={engine}>
      <SpatialContext value={spatial}>
        <SpatialRendererContext value={spatialRenderer}>
          <ProjectContext value={project}>
            <TrackingContext value={session}>
              <Workspace />
            </TrackingContext>
          </ProjectContext>
        </SpatialRendererContext>
      </SpatialContext>
    </EngineContext>
  );
}
