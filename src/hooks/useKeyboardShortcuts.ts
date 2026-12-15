import { useEffect } from 'react';
import { isCharacterKey, resolveShortcut, type ShortcutAction } from '../app/shortcuts';
import { useSettingsStore } from '../settings/settingsStore';
import type { DrawingEngine } from '../engine/drawingEngine';
import { applySimilarityToVector, invertSimilarity } from '../math/similarity';
import { useEditorStore } from '../state/editorStore';
import { viewStore, ZOOM_STEP } from '../state/viewStore';
import type { SpatialEngine } from '../spatial/spatialEngine';
import { isSpatialTool } from '../spatial/spatialSessions';
import { SPATIAL_ZOOM_STEP, spatialStore } from '../spatial/spatialStore';

/** `,` and `.` orbit by this much in 3D mode (they rotate the canvas by 15° in 2D). */
const SPATIAL_ROTATE_STEP = Math.PI / 12;

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'url', 'password', 'tel', 'number']);

/** True when typing into `target` should not trigger single-key shortcuts. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
    return true;
  }
  return target instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(target.type);
}

/** Native controls that react to Space or arrow keys themselves. */
function isNativeControl(target: EventTarget | null): target is HTMLElement {
  return (
    target instanceof HTMLButtonElement ||
    target instanceof HTMLAnchorElement ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLSelectElement ||
    target instanceof HTMLTextAreaElement
  );
}

/** Whether the element was focused with the keyboard (so Space should press it). */
function isKeyboardFocused(element: HTMLElement): boolean {
  try {
    return element.matches(':focus-visible');
  } catch {
    return true; // Unknown: err on the side of native behaviour.
  }
}

/**
 * Space pans unless a keyboard-focused control should receive it. Mouse-clicked buttons keep
 * focus but show no focus ring; for those, Space pans, as in other canvas applications.
 */
function shouldHoldHand(target: EventTarget | null): boolean {
  return !(isNativeControl(target) && isKeyboardFocused(target));
}

/**
 * Whether Enter (or Space) belongs to the focused element: a text field, or a control focused
 * with the keyboard. A control focused by a mouse click does not keep these keys from the canvas.
 */
export function isKeyForFocusedControl(target: EventTarget | null): boolean {
  return isEditableTarget(target) || !shouldHoldHand(target);
}

export interface ShortcutContext {
  readonly engine: DrawingEngine;
  readonly spatial: SpatialEngine;
  readonly toggleSpatialMode: () => void;
  readonly toggleFullscreen: () => void;
  readonly toggleCamera: () => void;
  readonly toggleDrawingMode: () => void;
  readonly toggleArFreeze: () => void;
  /** Saves the open drawing immediately. */
  readonly save: () => void;
}

/**
 * In 3D mode the shared actions act on the 3D scene and its camera: undo, clear, zoom, fit,
 * reset and rotate; tools without a 3D version and the selection actions do nothing. Returns
 * whether the action was handled here.
 */
function dispatchSpatialShortcut(action: ShortcutAction, spatial: SpatialEngine): boolean {
  const store = useEditorStore.getState();
  const view = spatialStore.getState();
  switch (action.type) {
    case 'select-tool':
      if (isSpatialTool(action.tool)) {
        store.selectTool(action.tool);
      }
      return true;
    case 'undo':
      spatial.undo();
      return true;
    case 'redo':
      spatial.redo();
      return true;
    case 'clear-canvas':
      if (spatial.canClear()) {
        store.showDialog('clear-canvas');
      }
      return true;
    case 'cancel':
    case 'delete-selection':
    case 'select-all':
    case 'nudge':
      return true;
    case 'zoom':
      view.dollyBy(action.direction > 0 ? SPATIAL_ZOOM_STEP : 1 / SPATIAL_ZOOM_STEP);
      return true;
    case 'reset-view':
      view.resetView();
      return true;
    case 'fit-view':
      view.fitTo(spatial.bounds());
      return true;
    case 'rotate-view':
      // "." (clockwise in 2D) turns the scene like a drag to the right.
      view.orbitBy(-action.direction * SPATIAL_ROTATE_STEP, 0);
      return true;
    case 'spatial-depth':
      view.stepDepth(action.direction);
      return true;
    case 'spatial-preset':
      view.showPreset(action.preset);
      return true;
    case 'toggle-turntable':
      view.setTurntable(!view.turntable);
      return true;
    default:
      return false;
  }
}

export function dispatchShortcut(action: ShortcutAction, context: ShortcutContext): void {
  const store = useEditorStore.getState();
  if (store.mode === '3d' && dispatchSpatialShortcut(action, context.spatial)) {
    return;
  }
  const view = viewStore.getState();
  const { engine } = context;
  switch (action.type) {
    case 'select-tool':
      store.selectTool(action.tool);
      break;
    case 'hold-hand':
      store.setPanOverride(true);
      break;
    case 'brush-size':
      store.stepToolSize(action.direction);
      break;
    case 'undo':
      engine.undo();
      break;
    case 'redo':
      engine.redo();
      break;
    case 'clear-canvas':
      if (engine.canClear()) {
        store.showDialog('clear-canvas');
      }
      break;
    case 'cancel':
      if (engine.isDrawing) {
        engine.cancelStroke();
      } else if (engine.transient !== null) {
        engine.cancelTransient();
      } else {
        engine.clearSelection();
      }
      break;
    case 'delete-selection':
      engine.deleteSelection();
      break;
    case 'select-all':
      store.selectTool('select');
      engine.selectAll();
      break;
    case 'nudge': {
      // Arrow keys move in screen directions by screen pixels, whatever the zoom and rotation.
      const offset = applySimilarityToVector(invertSimilarity(view.transform), {
        x: action.dx,
        y: action.dy,
      });
      engine.nudgeSelection(offset.x, offset.y);
      break;
    }
    case 'zoom':
      view.zoomBy(action.direction > 0 ? ZOOM_STEP : 1 / ZOOM_STEP);
      break;
    case 'reset-view':
      view.resetView();
      break;
    case 'fit-view':
      view.fitTo(engine.visibleBounds());
      break;
    case 'rotate-view':
      view.stepRotation(action.direction);
      break;
    case 'toggle-fullscreen':
      context.toggleFullscreen();
      break;
    case 'toggle-inspector':
      store.toggleInspector();
      break;
    case 'show-shortcuts':
      store.showDialog('shortcuts');
      break;
    case 'toggle-camera':
      context.toggleCamera();
      break;
    case 'toggle-ar':
      context.toggleDrawingMode();
      break;
    case 'toggle-ar-freeze':
      context.toggleArFreeze();
      break;
    case 'toggle-gesture-guide':
      store.toggleGestureGuide();
      break;
    case 'toggle-3d':
      context.toggleSpatialMode();
      break;
    case 'spatial-depth':
    case 'spatial-preset':
    case 'toggle-turntable':
      break; // 3D only
    case 'save':
      context.save();
      break;
    case 'show-projects':
      store.showDialog('projects');
      break;
    case 'show-export':
      store.showDialog('export');
      break;
    case 'show-replay':
      if (store.mode !== '3d') {
        store.showDialog('replay');
      }
      break;
    case 'show-settings':
      store.showDialog('settings');
      break;
    case 'toggle-performance-panel': {
      const settings = useSettingsStore.getState();
      settings.setPerformanceOverlay(!settings.performanceOverlay);
      break;
    }
  }
}

/** Installs the global keyboard shortcut handler. Dialogs handle their own keys while open. */
export function useKeyboardShortcuts(context: ShortcutContext): void {
  const {
    engine,
    spatial,
    toggleFullscreen,
    toggleCamera,
    toggleDrawingMode,
    toggleSpatialMode,
    toggleArFreeze,
    save,
  } = context;
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing || isEditableTarget(event.target)) {
        return;
      }
      const store = useEditorStore.getState();
      if (store.openDialog !== null) {
        return;
      }
      if (event.key === ' ' && event.repeat && store.panOverride) {
        event.preventDefault(); // swallow auto-repeat while panning
        return;
      }
      if (!useSettingsStore.getState().characterKeyShortcuts && isCharacterKey(event)) {
        return; // switched off in Settings (WCAG 2.1.4)
      }
      const action = resolveShortcut(event);
      if (action === null) {
        return;
      }
      if (action.type === 'hold-hand' && !shouldHoldHand(event.target)) {
        return;
      }
      if (action.type === 'nudge' && isNativeControl(event.target)) {
        return; // let sliders and other controls use their arrow keys
      }
      event.preventDefault();
      dispatchShortcut(action, {
        engine,
        spatial,
        toggleFullscreen,
        toggleCamera,
        toggleDrawingMode,
        toggleSpatialMode,
        toggleArFreeze,
        save,
      });
    };
    const handleKeyUp = (event: KeyboardEvent): void => {
      if (event.key === ' ' && useEditorStore.getState().panOverride) {
        event.preventDefault();
        useEditorStore.getState().setPanOverride(false);
      }
    };
    const handleBlur = (): void => {
      // The keyup is never delivered if the window loses focus while Space is held.
      useEditorStore.getState().setPanOverride(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [
    engine,
    spatial,
    toggleFullscreen,
    toggleCamera,
    toggleDrawingMode,
    toggleSpatialMode,
    toggleArFreeze,
    save,
  ]);
}
