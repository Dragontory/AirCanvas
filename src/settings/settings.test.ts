import { afterEach, describe, expect, it, vi } from 'vitest';
import { isCharacterKey } from '../app/shortcuts';
import { DEFAULT_EDITOR_PREFERENCES, resetEditorStore, useEditorStore } from '../state/editorStore';
import { fakeTrackingEnvironment } from '../test/fakeTracking';
import { DEFAULT_TRACKING_PREFERENCES, HandTrackingSession } from '../tracking/handTrackingSession';
import { attachSettingsPersistence, type KeyValueStorage } from './attachSettings';
import { readSettings, SETTINGS_KEY, type SettingsDefaults } from './settingsPersistence';
import { DEFAULT_APP_SETTINGS, resetSettingsStore, useSettingsStore } from './settingsStore';
import { attachTheme, resolveTheme } from './theme';

const DEFAULTS: SettingsDefaults = {
  app: DEFAULT_APP_SETTINGS,
  tracking: DEFAULT_TRACKING_PREFERENCES,
  editor: DEFAULT_EDITOR_PREFERENCES,
};

class MemoryStorage implements KeyValueStorage {
  readonly items = new Map<string, string>();
  writes = 0;
  failWrites = false;

  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failWrites) {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    }
    this.writes += 1;
    this.items.set(key, value);
  }
}

function newSession() {
  return new HandTrackingSession(fakeTrackingEnvironment().deps);
}

describe('reading saved settings', () => {
  it('restores every valid field and keeps defaults for the rest', () => {
    const record = readSettings(
      JSON.stringify({
        version: 1,
        app: { theme: 'light', characterKeyShortcuts: false, calibration: { completedAt: 'x' } },
        tracking: {
          resolution: '1080p',
          sensitivity: 'high',
          mirror: false,
          maxHands: 3, // invalid: keeps the default
          smoothing: { kind: 'kalman', strength: 7 }, // clamped to 1
          gestures: { pinchThreshold: 0.05, dominantHand: 'left', region: { reach: 0.5 } },
        },
        editor: { smartShapes: true, arVideoOpacity: 'lots' },
        future: { anything: true },
      }),
      DEFAULTS,
    )!;
    expect(record.app.theme).toBe('light');
    expect(record.app.characterKeyShortcuts).toBe(false);
    expect(record.app.calibration).toBeNull(); // not a date
    expect(record.tracking.resolution).toBe('1080p');
    expect(record.tracking.sensitivity).toBe('high');
    expect(record.tracking.mirror).toBe(false);
    expect(record.tracking.maxHands).toBe(DEFAULT_TRACKING_PREFERENCES.maxHands);
    expect(record.tracking.smoothing).toEqual({ kind: 'kalman', strength: 1 });
    expect(record.tracking.gestures.pinchThreshold).toBe(0.15); // clamped into range
    expect(record.tracking.gestures.dominantHand).toBe('left');
    expect(record.tracking.gestures.region).toEqual({ reach: 0.5, centerX: 0.5, centerY: 0.5 });
    expect(record.tracking.gestures.eraseHoldMs).toBe(
      DEFAULT_TRACKING_PREFERENCES.gestures.eraseHoldMs,
    );
    expect(record.editor.smartShapes).toBe(true);
    expect(record.editor.arVideoOpacity).toBe(DEFAULT_EDITOR_PREFERENCES.arVideoOpacity);
  });

  it('ignores records that are missing, not JSON or not objects', () => {
    expect(readSettings(null, DEFAULTS)).toBeNull();
    expect(readSettings('{not json', DEFAULTS)).toBeNull();
    expect(readSettings('[1, 2]', DEFAULTS)).toBeNull();
    expect(readSettings('"dark"', DEFAULTS)).toBeNull();
  });
});

describe('settings persistence', () => {
  afterEach(() => {
    vi.useRealTimers();
    resetSettingsStore();
    resetEditorStore();
  });

  it('restores saved settings into the stores and the tracking session', () => {
    const storage = new MemoryStorage();
    storage.items.set(
      SETTINGS_KEY,
      JSON.stringify({
        app: { theme: 'system', performanceOverlay: true },
        tracking: { sensitivity: 'low', gestures: { pinchThreshold: 0.3 } },
        editor: { smartShapes: true },
      }),
    );
    const session = newSession();
    const setOptions = vi.spyOn(
      (session as unknown as { tracker: { setOptions: (options: unknown) => void } }).tracker,
      'setOptions',
    );
    const detach = attachSettingsPersistence({
      storage,
      session,
      editor: useEditorStore,
      settings: useSettingsStore,
    });
    expect(useSettingsStore.getState().theme).toBe('system');
    expect(useSettingsStore.getState().performanceOverlay).toBe(true);
    expect(session.store.getState().preferences.sensitivity).toBe('low');
    expect(session.store.getState().preferences.gestures.pinchThreshold).toBe(0.3);
    expect(useEditorStore.getState().smartShapes).toBe(true);
    // The tracker gets the stricter confidences.
    expect(setOptions).toHaveBeenCalledWith(
      expect.objectContaining({ minHandDetectionConfidence: 0.7, minTrackingConfidence: 0.7 }),
    );
    // Restoring does not write anything back.
    expect(storage.writes).toBe(0);
    detach();
    expect(storage.writes).toBe(0);
  });

  it('saves changes once they settle, and on detach', () => {
    vi.useFakeTimers();
    const storage = new MemoryStorage();
    const session = newSession();
    const detach = attachSettingsPersistence({
      storage,
      session,
      editor: useEditorStore,
      settings: useSettingsStore,
      delayMs: 300,
    });
    useSettingsStore.getState().setTheme('light');
    session.setSensitivity('high');
    session.setGestureSettings({ menuHoldMs: 900 });
    useEditorStore.getState().setArShowSkeleton(true);
    expect(storage.writes).toBe(0);
    vi.advanceTimersByTime(300);
    expect(storage.writes).toBe(1);
    const saved = JSON.parse(storage.getItem(SETTINGS_KEY)!) as {
      version: number;
      app: { theme: string };
      tracking: { sensitivity: string; gestures: { menuHoldMs: number } };
      editor: { arShowSkeleton: boolean };
    };
    expect(saved.version).toBe(1);
    expect(saved.app.theme).toBe('light');
    expect(saved.tracking.sensitivity).toBe('high');
    expect(saved.tracking.gestures.menuHoldMs).toBe(900);
    expect(saved.editor.arShowSkeleton).toBe(true);

    // Changes that are not settings (the brush colour) are not a reason to write.
    useEditorStore.getState().setColor('#f26b5b');
    vi.advanceTimersByTime(1000);
    expect(storage.writes).toBe(1);

    useSettingsStore.getState().setPerformanceOverlay(true);
    detach(); // flushes without waiting
    expect(storage.writes).toBe(2);
    expect(storage.getItem(SETTINGS_KEY)).toContain('"performanceOverlay":true');
  });

  it('keeps working when storage is unavailable or full', () => {
    const session = newSession();
    const none = attachSettingsPersistence({
      storage: null,
      session,
      editor: useEditorStore,
      settings: useSettingsStore,
    });
    none();
    const full = new MemoryStorage();
    full.failWrites = true;
    const detach = attachSettingsPersistence({
      storage: full,
      session,
      editor: useEditorStore,
      settings: useSettingsStore,
    });
    useSettingsStore.getState().setTheme('light');
    expect(() => {
      detach();
    }).not.toThrow();
    expect(useSettingsStore.getState().theme).toBe('light');
  });
});

describe('theme', () => {
  it('resolves System from the operating system preference', () => {
    expect(resolveTheme('dark', true)).toBe('dark');
    expect(resolveTheme('light', false)).toBe('light');
    expect(resolveTheme('system', true)).toBe('light');
    expect(resolveTheme('system', false)).toBe('dark');
  });

  it('keeps data-theme in step with the setting and the system', () => {
    const listeners = new Set<() => void>();
    const media = {
      matches: false,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    } as unknown as MediaQueryList & { matches: boolean };
    const root = document.createElement('html');
    const detach = attachTheme(useSettingsStore, root, media);
    expect(root.dataset.theme).toBe('dark');
    useSettingsStore.getState().setTheme('light');
    expect(root.dataset.theme).toBe('light');
    useSettingsStore.getState().setTheme('system');
    expect(root.dataset.theme).toBe('dark');
    (media as { matches: boolean }).matches = true;
    for (const listener of listeners) {
      listener();
    }
    expect(root.dataset.theme).toBe('light');
    detach();
    expect(listeners.size).toBe(0);
    resetSettingsStore();
  });
});

describe('character-key shortcuts (WCAG 2.1.4)', () => {
  it('covers letters, digits and symbols without Ctrl, ⌘ or Alt', () => {
    const key = (
      k: string,
      modifiers: Partial<Record<'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey', boolean>> = {},
    ) => ({
      key: k,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      ...modifiers,
    });
    expect(isCharacterKey(key('p'))).toBe(true);
    expect(isCharacterKey(key('R', { shiftKey: true }))).toBe(true);
    expect(isCharacterKey(key('?', { shiftKey: true }))).toBe(true);
    expect(isCharacterKey(key('z', { ctrlKey: true }))).toBe(false);
    expect(isCharacterKey(key(' '))).toBe(false);
    expect(isCharacterKey(key('ArrowLeft'))).toBe(false);
    expect(isCharacterKey(key('Escape'))).toBe(false);
  });
});
