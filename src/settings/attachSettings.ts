import type { StoreApi } from 'zustand';
import type { EditorState } from '../state/editorStore';
import type { HandTrackingSession } from '../tracking/handTrackingSession';
import {
  readSettings,
  serializeSettings,
  SETTINGS_KEY,
  type EditorPreferences,
} from './settingsPersistence';
import { selectAppSettings, type SettingsState } from './settingsStore';

/** The part of `Storage` that settings use (`localStorage` in the browser). */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** `localStorage`, or null where it is unavailable (blocked storage, some private modes). */
export function browserSettingsStorage(): KeyValueStorage | null {
  try {
    const storage = window.localStorage;
    storage.getItem(SETTINGS_KEY);
    return storage;
  } catch {
    return null;
  }
}

export const SETTINGS_SAVE_DELAY_MS = 400;

interface Stores {
  readonly storage: KeyValueStorage | null;
  readonly session: Pick<HandTrackingSession, 'store' | 'restorePreferences'>;
  readonly editor: Pick<StoreApi<EditorState>, 'getState' | 'setState' | 'subscribe'>;
  readonly settings: Pick<StoreApi<SettingsState>, 'getState' | 'setState' | 'subscribe'>;
  readonly delayMs?: number;
}

function editorPreferences(state: EditorState): EditorPreferences {
  return {
    smartShapes: state.smartShapes,
    shapeSensitivity: state.shapeSensitivity,
    arVideoOpacity: state.arVideoOpacity,
    arShowSkeleton: state.arShowSkeleton,
  };
}

/**
 * Restores saved settings into the stores, then saves them (debounced) whenever they change,
 * and once more when the page is hidden or this is detached. Returns the detach function.
 */
export function attachSettingsPersistence({
  storage,
  session,
  editor,
  settings,
  delayMs = SETTINGS_SAVE_DELAY_MS,
}: Stores): () => void {
  if (storage === null) {
    return () => undefined;
  }
  const snapshot = () =>
    serializeSettings({
      app: selectAppSettings(settings.getState()),
      tracking: session.store.getState().preferences,
      editor: editorPreferences(editor.getState()),
    });

  let stored: string | null = null;
  try {
    stored = storage.getItem(SETTINGS_KEY);
  } catch {
    // Unreadable storage: start from the defaults.
  }
  const record = readSettings(stored, {
    app: selectAppSettings(settings.getState()),
    tracking: session.store.getState().preferences,
    editor: editorPreferences(editor.getState()),
  });
  if (record !== null) {
    settings.setState(record.app);
    session.restorePreferences(record.tracking);
    editor.setState(record.editor);
  }

  let saved = record === null ? stored : snapshot();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const save = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    const text = snapshot();
    if (text === saved) {
      return;
    }
    try {
      storage.setItem(SETTINGS_KEY, text);
      saved = text;
    } catch {
      // Storage full or blocked: settings still apply for this session.
    }
  };
  const schedule = () => {
    if (timer === null) {
      timer = setTimeout(save, delayMs);
    }
  };
  const unsubscribers = [
    settings.subscribe(schedule),
    session.store.subscribe((state, previous) => {
      if (state.preferences !== previous.preferences) {
        schedule();
      }
    }),
    editor.subscribe((state, previous) => {
      if (
        state.smartShapes !== previous.smartShapes ||
        state.shapeSensitivity !== previous.shapeSensitivity ||
        state.arVideoOpacity !== previous.arVideoOpacity ||
        state.arShowSkeleton !== previous.arShowSkeleton
      ) {
        schedule();
      }
    }),
  ];
  const onHide = () => {
    save();
  };
  window.addEventListener('pagehide', onHide);
  return () => {
    window.removeEventListener('pagehide', onHide);
    for (const unsubscribe of unsubscribers) {
      unsubscribe();
    }
    save();
  };
}
