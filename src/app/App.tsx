import { useEffect, useState } from 'react';
import { CanvasViewport } from '../components/canvas/CanvasViewport';
import { ClearCanvasDialog } from '../components/dialogs/ClearCanvasDialog';
import { ShortcutsDialog } from '../components/dialogs/ShortcutsDialog';
import { Inspector } from '../components/layout/Inspector';
import { StatusBar } from '../components/layout/StatusBar';
import { ToolRail } from '../components/layout/ToolRail';
import { TopBar } from '../components/layout/TopBar';
import { DrawingEngine } from '../engine/drawingEngine';
import { useFullscreen } from '../hooks/useFullscreen';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { useUnsavedWorkWarning } from '../hooks/useUnsavedWorkWarning';
import { useEditorStore } from '../state/editorStore';
import { isStyledTool } from '../state/tools';
import { EngineContext, useEngine, useEngineSnapshot } from './engineContext';

function Workspace() {
  const engine = useEngine();
  const fullscreen = useFullscreen();
  const inspectorOpen = useEditorStore((state) => state.inspectorOpen);
  const openDialog = useEditorStore((state) => state.openDialog);
  const { strokeCount } = useEngineSnapshot();

  useKeyboardShortcuts({ engine, toggleFullscreen: fullscreen.toggle });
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
        </main>
        {inspectorOpen && <Inspector />}
      </div>
      <StatusBar />
      {openDialog === 'clear-canvas' && <ClearCanvasDialog />}
      {openDialog === 'shortcuts' && <ShortcutsDialog />}
    </div>
  );
}

export function App() {
  const [engine] = useState(() => new DrawingEngine());
  return (
    <EngineContext value={engine}>
      <Workspace />
    </EngineContext>
  );
}
