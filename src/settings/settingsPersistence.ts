import { CAMERA_RESOLUTIONS } from '../camera/resolutions';
import {
  ERASE_HOLD_RANGE,
  MENU_HOLD_RANGE,
  PINCH_THRESHOLD_RANGE,
  type GestureSettings,
} from '../gestures/settings';
import { REACH_RANGE, type RegionSettings } from '../gestures/interactionRegion';
import { clamp } from '../math/scalar';
import { SMOOTHING_KINDS, type SmoothingSettings } from '../signal/smoothing';
import { AR_VIDEO_OPACITY_RANGE, type EditorState } from '../state/editorStore';
import type { TrackingPreferences } from '../tracking/handTrackingSession';
import type { AppSettings, CalibrationRecord } from './settingsStore';

/**
 * Settings saved between sessions, in `localStorage` under {@link SETTINGS_KEY} as one JSON
 * record. Reading is lenient, field by field: a missing, unknown or out-of-range value keeps its
 * default and never discards the rest, so a newer or hand-edited record still restores what it
 * can. Nothing here leaves the browser.
 */

export const SETTINGS_KEY = 'aircanvas:settings';
export const SETTINGS_VERSION = 1;

/** The editor preferences that are settings (not part of a drawing). */
export type EditorPreferences = Pick<
  EditorState,
  'smartShapes' | 'shapeSensitivity' | 'arVideoOpacity' | 'arShowSkeleton'
>;

export interface SettingsRecord {
  readonly version: number;
  readonly app: AppSettings;
  readonly tracking: TrackingPreferences;
  readonly editor: EditorPreferences;
}

export interface SettingsDefaults {
  readonly app: AppSettings;
  readonly tracking: TrackingPreferences;
  readonly editor: EditorPreferences;
}

// --- Lenient readers ----------------------------------------------------------------------------

type Raw = Readonly<Record<string, unknown>>;

function object(value: unknown): Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Raw) : {};
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function number(value: unknown, fallback: number, [min, max]: readonly [number, number]): number {
  return typeof value === 'number' && Number.isFinite(value) ? clamp(value, min, max) : fallback;
}

function oneOf<T extends string | number>(value: unknown, options: readonly T[], fallback: T): T {
  return options.includes(value as T) ? (value as T) : fallback;
}

function optionalNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

const HANDS = ['left', 'right'] as const;
const LEVELS = ['low', 'medium', 'high'] as const;

function readSmoothing(value: unknown, fallback: SmoothingSettings): SmoothingSettings {
  const raw = object(value);
  return {
    kind: oneOf(raw.kind, SMOOTHING_KINDS, fallback.kind),
    strength: number(raw.strength, fallback.strength, [0, 1]),
  };
}

function readRegion(value: unknown, fallback: RegionSettings): RegionSettings {
  const raw = object(value);
  return {
    reach: number(raw.reach, fallback.reach, REACH_RANGE),
    centerX: number(raw.centerX, fallback.centerX, [0, 1]),
    centerY: number(raw.centerY, fallback.centerY, [0, 1]),
  };
}

function readGestures(value: unknown, fallback: GestureSettings): GestureSettings {
  const raw = object(value);
  return {
    enabled: bool(raw.enabled, fallback.enabled),
    pinchThreshold: number(raw.pinchThreshold, fallback.pinchThreshold, PINCH_THRESHOLD_RANGE),
    eraseHoldMs: Math.round(number(raw.eraseHoldMs, fallback.eraseHoldMs, ERASE_HOLD_RANGE)),
    menuHoldMs: Math.round(number(raw.menuHoldMs, fallback.menuHoldMs, MENU_HOLD_RANGE)),
    dominantHand: oneOf(raw.dominantHand, HANDS, fallback.dominantHand),
    twoHandRotation: bool(raw.twoHandRotation, fallback.twoHandRotation),
    region: readRegion(raw.region, fallback.region),
  };
}

function readTracking(value: unknown, fallback: TrackingPreferences): TrackingPreferences {
  const raw = object(value);
  const deviceId =
    raw.deviceId === null || (typeof raw.deviceId === 'string' && raw.deviceId.length <= 512)
      ? raw.deviceId
      : fallback.deviceId;
  return {
    deviceId,
    resolution: oneOf(
      raw.resolution,
      Object.keys(CAMERA_RESOLUTIONS) as (keyof typeof CAMERA_RESOLUTIONS)[],
      fallback.resolution,
    ),
    delegate: oneOf(raw.delegate, ['auto', 'gpu', 'cpu'] as const, fallback.delegate),
    maxHands: oneOf(raw.maxHands, [1, 2] as const, fallback.maxHands),
    mirror: bool(raw.mirror, fallback.mirror),
    sensitivity: oneOf(raw.sensitivity, LEVELS, fallback.sensitivity),
    showLandmarks: bool(raw.showLandmarks, fallback.showLandmarks),
    showLandmarkIds: bool(raw.showLandmarkIds, fallback.showLandmarkIds),
    smoothing: readSmoothing(raw.smoothing, fallback.smoothing),
    showCursorTrails: bool(raw.showCursorTrails, fallback.showCursorTrails),
    gestures: readGestures(raw.gestures, fallback.gestures),
  };
}

function readCalibration(value: unknown): CalibrationRecord | null {
  const raw = object(value);
  if (typeof raw.completedAt !== 'string' || Number.isNaN(Date.parse(raw.completedAt))) {
    return null;
  }
  return {
    completedAt: raw.completedAt,
    hand: raw.hand === null ? null : oneOf(raw.hand, HANDS, 'right'),
    closedRatio: optionalNumber(raw.closedRatio),
    openRatio: optionalNumber(raw.openRatio),
    pinchThreshold: optionalNumber(raw.pinchThreshold),
    regionSet: bool(raw.regionSet, false),
  };
}

function readApp(value: unknown, fallback: AppSettings): AppSettings {
  const raw = object(value);
  return {
    theme: oneOf(raw.theme, ['dark', 'light', 'system'] as const, fallback.theme),
    characterKeyShortcuts: bool(raw.characterKeyShortcuts, fallback.characterKeyShortcuts),
    performanceOverlay: bool(raw.performanceOverlay, fallback.performanceOverlay),
    performancePanelExpanded: bool(raw.performancePanelExpanded, fallback.performancePanelExpanded),
    calibrationOffered: bool(raw.calibrationOffered, fallback.calibrationOffered),
    calibration:
      raw.calibration === undefined ? fallback.calibration : readCalibration(raw.calibration),
  };
}

function readEditor(value: unknown, fallback: EditorPreferences): EditorPreferences {
  const raw = object(value);
  return {
    smartShapes: bool(raw.smartShapes, fallback.smartShapes),
    shapeSensitivity: oneOf(raw.shapeSensitivity, LEVELS, fallback.shapeSensitivity),
    arVideoOpacity: number(raw.arVideoOpacity, fallback.arVideoOpacity, AR_VIDEO_OPACITY_RANGE),
    arShowSkeleton: bool(raw.arShowSkeleton, fallback.arShowSkeleton),
  };
}

/**
 * Reads a stored record over `defaults`. Returns null when there is nothing usable (no record,
 * not JSON, or not an object), so callers can leave their state untouched.
 */
export function readSettings(
  text: string | null,
  defaults: SettingsDefaults,
): SettingsRecord | null {
  if (text === null) {
    return null;
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return null;
  }
  const raw = data as Raw;
  return {
    version: SETTINGS_VERSION,
    app: readApp(raw.app, defaults.app),
    tracking: readTracking(raw.tracking, defaults.tracking),
    editor: readEditor(raw.editor, defaults.editor),
  };
}

export function serializeSettings(record: Omit<SettingsRecord, 'version'>): string {
  return JSON.stringify({ version: SETTINGS_VERSION, ...record });
}
