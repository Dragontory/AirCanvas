import { useEffect } from 'react';
import { resolveShortcut, type ShortcutAction } from '../app/shortcuts';
import type { DrawingEngine } from '../engine/drawingEngine';
import { useEditorStore } from '../state/editorStore';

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

export interface ShortcutContext {
  readonly engine: DrawingEngine;
  readonly toggleFullscreen: () => void;
}

export function dispatchShortcut(action: ShortcutAction, context: ShortcutContext): void {
  const store = useEditorStore.getState();
  switch (action.type) {
    case 'select-tool':
      store.selectTool(action.tool);
      break;
    case 'brush-size':
      store.stepBrushSize(action.direction);
      break;
    case 'undo':
      context.engine.undo();
      break;
    case 'redo':
      context.engine.redo();
      break;
    case 'clear-canvas':
      if (context.engine.document.strokeCount > 0) {
        store.showDialog('clear-canvas');
      }
      break;
    case 'cancel-stroke':
      context.engine.cancelStroke();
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
  }
}

/** Installs the global keyboard shortcut handler. Dialogs handle their own keys while open. */
export function useKeyboardShortcuts(context: ShortcutContext): void {
  const { engine, toggleFullscreen } = context;
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing || isEditableTarget(event.target)) {
        return;
      }
      if (useEditorStore.getState().openDialog !== null) {
        return;
      }
      const action = resolveShortcut(event);
      if (action === null) {
        return;
      }
      event.preventDefault();
      dispatchShortcut(action, { engine, toggleFullscreen });
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [engine, toggleFullscreen]);
}
