import {
  Download,
  FolderOpen,
  Hand,
  History,
  Keyboard,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Redo2,
  Settings,
  Undo2,
  Video,
  VideoOff,
} from 'lucide-react';
import { useModeHistory } from '../../app/modeHistory';
import { isApplePlatform } from '../../app/platform';
import { shortcutLabel } from '../../app/shortcuts';
import { useTrackingSession, useTrackingState } from '../../app/trackingContext';
import type { FullscreenControls } from '../../hooks/useFullscreen';
import { useEditorStore } from '../../state/editorStore';
import { LogoMark } from '../brand/LogoMark';
import { SaveStatus } from '../project/SaveStatus';
import { IconButton } from '../ui/IconButton';
import { DrawingModeSelector } from './DrawingModeSelector';
import { DrawingNameField } from './DrawingNameField';

const apple = isApplePlatform();

/** Starts and stops the webcam; lit while the camera is on. */
function CameraButton() {
  const session = useTrackingSession();
  const status = useTrackingState((state) => state.camera.status);
  const active = status === 'live' || status === 'starting';
  return (
    <IconButton
      icon={active ? Video : VideoOff}
      label={active ? 'Stop camera' : 'Start camera'}
      shortcut={shortcutLabel('toggle-camera', apple)}
      className={active ? 'bg-accent-soft text-accent-strong hover:bg-accent-soft' : undefined}
      onClick={() => {
        session.toggleCamera();
      }}
    />
  );
}

/** Shows or hides the floating gesture guide; lit while it is open. */
function GestureGuideButton() {
  const open = useEditorStore((state) => state.gestureGuideOpen);
  const toggle = useEditorStore((state) => state.toggleGestureGuide);
  return (
    <IconButton
      icon={Hand}
      label="Gesture guide"
      shortcut={shortcutLabel('toggle-gesture-guide', apple)}
      active={open}
      onClick={toggle}
    />
  );
}

/** "Undo draw 3D stroke": the action's label in running text (only its first letter lowered). */
function actionLabel(verb: string, label: string | null): string {
  return label === null ? verb : `${verb} ${label.charAt(0).toLowerCase()}${label.slice(1)}`;
}

export function TopBar({ fullscreen }: { fullscreen: FullscreenControls }) {
  const { canUndo, canRedo, undoLabel, redoLabel, undo, redo } = useModeHistory();
  const inspectorOpen = useEditorStore((state) => state.inspectorOpen);
  const toggleInspector = useEditorStore((state) => state.toggleInspector);
  const showDialog = useEditorStore((state) => state.showDialog);
  const spatialMode = useEditorStore((state) => state.mode === '3d');

  return (
    <header className="flex h-11 shrink-0 items-center gap-1.5 border-b border-line bg-panel px-2">
      <div className="flex items-center gap-2 pr-2 pl-1">
        <LogoMark className="size-6" />
        <span className="text-[13px] font-semibold tracking-tight text-ink">AirCanvas</span>
      </div>
      <div className="h-5 w-px bg-line" aria-hidden="true" />
      <IconButton
        icon={FolderOpen}
        label="Drawings"
        shortcut={shortcutLabel('show-projects', apple)}
        onClick={() => {
          showDialog('projects');
        }}
      />
      <DrawingNameField />
      <SaveStatus />

      <div className="flex-1" />
      <DrawingModeSelector />
      <div className="flex-1" />

      <IconButton
        icon={Undo2}
        label={actionLabel('Undo', undoLabel)}
        shortcut={shortcutLabel('undo', apple)}
        disabled={!canUndo}
        onClick={undo}
      />
      <IconButton
        icon={Redo2}
        label={actionLabel('Redo', redoLabel)}
        shortcut={shortcutLabel('redo', apple)}
        disabled={!canRedo}
        onClick={redo}
      />

      {!spatialMode && (
        <IconButton
          icon={History}
          label="Replay drawing"
          shortcut={shortcutLabel('show-replay', apple)}
          onClick={() => {
            showDialog('replay');
          }}
        />
      )}
      <IconButton
        icon={Download}
        label="Export"
        shortcut={shortcutLabel('show-export', apple)}
        onClick={() => {
          showDialog('export');
        }}
      />

      <div className="mx-1 h-5 w-px bg-line" aria-hidden="true" />

      <CameraButton />
      <GestureGuideButton />
      <IconButton
        icon={Settings}
        label="Settings"
        shortcut={shortcutLabel('show-settings', apple)}
        onClick={() => {
          showDialog('settings');
        }}
      />
      <IconButton
        icon={Keyboard}
        label="Keyboard shortcuts"
        shortcut="?"
        onClick={() => {
          showDialog('shortcuts');
        }}
      />
      <IconButton
        icon={inspectorOpen ? PanelRightClose : PanelRightOpen}
        label={inspectorOpen ? 'Hide side panel' : 'Show side panel'}
        shortcut={shortcutLabel('toggle-inspector', apple)}
        tooltipSide="bottom-end"
        onClick={toggleInspector}
      />
      <IconButton
        icon={fullscreen.isFullscreen ? Minimize2 : Maximize2}
        label={fullscreen.isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
        shortcut={shortcutLabel('toggle-fullscreen', apple)}
        tooltipSide="bottom-end"
        disabled={!fullscreen.isSupported}
        onClick={fullscreen.toggle}
      />
    </header>
  );
}
