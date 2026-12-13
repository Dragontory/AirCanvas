import { CAMERA_RESOLUTIONS } from '../../camera/resolutions';
import { clamp } from '../../math/scalar';
import type { TrackingState } from '../../tracking/handTrackingSession';

export const HEADER_HEIGHT = 30;
export const MIN_WIDTH = 200;
export const MAX_WIDTH = 720;
export const MARGIN = 12;
export const KEY_STEP = 16;

export interface Geometry {
  /** Distance from the container's right edge (the window is anchored top-right). */
  readonly right: number;
  readonly top: number;
  readonly width: number;
  readonly minimized: boolean;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Width/height of what the preview shows: the live camera, a recording, or the requested size. */
export function previewAspect(state: TrackingState): number {
  const settings = state.camera.settings;
  if (state.source === 'camera' && settings !== null && settings.width > 0 && settings.height > 0) {
    return settings.width / settings.height;
  }
  if (state.source === 'playback' && state.playback !== null) {
    return state.playback.frameSize.width / state.playback.frameSize.height;
  }
  const requested = CAMERA_RESOLUTIONS[state.preferences.resolution];
  return requested.width / requested.height;
}

/** Keeps the window inside the container and within its size limits. */
export function clampGeometry(geometry: Geometry, container: Size, aspect: number): Geometry {
  const maxWidth = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, container.width - 2 * MARGIN));
  const width = clamp(geometry.width, MIN_WIDTH, maxWidth);
  const height = geometry.minimized ? HEADER_HEIGHT : HEADER_HEIGHT + width / aspect;
  return {
    ...geometry,
    width,
    right: clamp(geometry.right, MARGIN, Math.max(MARGIN, container.width - width - MARGIN)),
    top: clamp(geometry.top, MARGIN, Math.max(MARGIN, container.height - height - MARGIN)),
  };
}
