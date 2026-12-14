import { useCallback, useEffect, useState } from 'react';
import { CanvasViewport } from '../components/canvas/CanvasViewport';
import { GestureGuide } from '../components/canvas/GestureGuide';
import { ClearCanvasDialog } from '../components/dialogs/ClearCanvasDialog';
import { ShortcutsDialog } from '../components/dialogs/ShortcutsDialog';
import { SidePanel } from '../components/layout/SidePanel';
import { StatusBar } from '../components/layout/StatusBar';
import { ToolRail } from '../components/layout/ToolRail';
import { TopBar } from '../components/layout/TopBar';
import { CameraPreview } from '../components/tracking/CameraPreview';
import { DrawingEngine } from '../engine/drawingEngine';
import { useFullscreen } from '../hooks/useFullscreen';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { useUnsavedWorkWarning } from '../hooks/useUnsavedWorkWarning';
import { useEditorStore } from '../state/editorStore';
import { isStyledTool } from '../state/tools';
import { createBrowserTrackingSession } from '../tracking/browserSession';
import type { HandTrackingSession } from '../tracking/handTrackingSession';
import { EngineContext, useEngine, useEngineSnapshot } from './engineContext';
import { TrackingContext, useTrackingSession } from './trackingContext';

function Workspace() {
  const engine = useEngine();
  const tracking = useTrackingSession();
  const fullscreen = useFullscreen();
  const inspectorOpen = useEditorStore((state) => state.inspectorOpen);
  const openDialog = useEditorStore((state) => state.openDialog);
  const { strokeCount } = useEngineSnapshot();

  const toggleCamera = useCallback(() => {
    tracking.toggleCamera();
  }, [tracking]);
  useKeyboardShortcuts({ engine, toggleFullscreen: fullscreen.toggle, toggleCamera });
  useUnsavedWorkWarning(strokeCount > 0);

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
    </div>
  );
}

interface AppProps {
  /** Injected in tests; the browser session (real camera and worker) is used otherwise. */
  readonly tracking?: HandTrackingSession;
}

export function App({ tracking }: AppProps = {}) {
  const [engine] = useState(() => new DrawingEngine());
  const [session] = useState(() => tracking ?? createBrowserTrackingSession());
  // Turn the camera and worker off when the app unmounts (and between StrictMode double mounts).
  useEffect(
    () => () => {
      session.shutdown();
    },
    [session],
  );
  return (
    <EngineContext value={engine}>
      <TrackingContext value={session}>
        <Workspace />
      </TrackingContext>
    </EngineContext>
  );
}
