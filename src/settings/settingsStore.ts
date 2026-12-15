import { create } from 'zustand';
import type { Handedness } from '../hands/landmarks';

export type ThemePreference = 'dark' | 'light' | 'system';

/** What the last completed calibration measured and applied. */
export interface CalibrationRecord {
  /** ISO time it was applied. */
  readonly completedAt: string;
  readonly hand: Handedness | null;
  /** Pinch ratios measured (thumb–index distance in palm sizes). */
  readonly closedRatio: number | null;
  readonly openRatio: number | null;
  readonly pinchThreshold: number | null;
  /** Whether the interaction region was set from the comfortable area. */
  readonly regionSet: boolean;
}

/**
 * App-wide settings that belong to no other store. Tracking preferences live in the tracking
 * session and drawing preferences in the editor store; all of them are saved together by
 * `settingsPersistence.ts`.
 */
export interface AppSettings {
  readonly theme: ThemePreference;
  /**
   * Single-character shortcuts (tool letters, `?`, Shift+letter). WCAG 2.1.4 asks that they can
   * be turned off, for speech-input users whose dictation would trigger them.
   */
  readonly characterKeyShortcuts: boolean;
  /** The developer performance panel over the canvas (saved under its original name). */
  readonly performanceOverlay: boolean;
  /** Whether the performance panel shows every metric or only its summary line. */
  readonly performancePanelExpanded: boolean;
  /** Whether the calibration wizard has been offered (it is offered once, when the camera starts). */
  readonly calibrationOffered: boolean;
  readonly calibration: CalibrationRecord | null;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: 'dark',
  characterKeyShortcuts: true,
  performanceOverlay: false,
  performancePanelExpanded: true,
  calibrationOffered: false,
  calibration: null,
};

interface SettingsActions {
  readonly setTheme: (theme: ThemePreference) => void;
  readonly setCharacterKeyShortcuts: (enabled: boolean) => void;
  readonly setPerformanceOverlay: (shown: boolean) => void;
  readonly setPerformancePanelExpanded: (expanded: boolean) => void;
  readonly markCalibrationOffered: () => void;
  readonly setCalibration: (record: CalibrationRecord | null) => void;
}

export type SettingsState = AppSettings & SettingsActions;

export const useSettingsStore = create<SettingsState>()((set) => ({
  ...DEFAULT_APP_SETTINGS,
  setTheme: (theme) => {
    set({ theme });
  },
  setCharacterKeyShortcuts: (characterKeyShortcuts) => {
    set({ characterKeyShortcuts });
  },
  setPerformanceOverlay: (performanceOverlay) => {
    set({ performanceOverlay });
  },
  setPerformancePanelExpanded: (performancePanelExpanded) => {
    set({ performancePanelExpanded });
  },
  markCalibrationOffered: () => {
    set({ calibrationOffered: true });
  },
  setCalibration: (calibration) => {
    set({ calibration, calibrationOffered: true });
  },
}));

export function selectAppSettings(state: SettingsState): AppSettings {
  return {
    theme: state.theme,
    characterKeyShortcuts: state.characterKeyShortcuts,
    performanceOverlay: state.performanceOverlay,
    performancePanelExpanded: state.performancePanelExpanded,
    calibrationOffered: state.calibrationOffered,
    calibration: state.calibration,
  };
}

/** Test helper. */
export function resetSettingsStore(): void {
  useSettingsStore.setState(DEFAULT_APP_SETTINGS);
}
