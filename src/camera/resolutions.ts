export type CameraResolutionId = '480p' | '720p' | '1080p';

export interface CameraResolution {
  readonly width: number;
  readonly height: number;
  readonly label: string;
}

/**
 * Requested capture sizes. They are `ideal` constraints: the browser picks the closest mode the
 * camera supports, and the actual size is read back from the track.
 *
 * Higher resolutions give the landmark model a sharper crop of a distant hand, but cost more to
 * copy and upload each frame. 720p is a good default for laptop webcams.
 */
export const CAMERA_RESOLUTIONS: Readonly<Record<CameraResolutionId, CameraResolution>> = {
  '480p': { width: 640, height: 480, label: '480p' },
  '720p': { width: 1280, height: 720, label: '720p' },
  '1080p': { width: 1920, height: 1080, label: '1080p' },
};

export const CAMERA_RESOLUTION_IDS: readonly CameraResolutionId[] = ['480p', '720p', '1080p'];

export const DEFAULT_CAMERA_RESOLUTION: CameraResolutionId = '720p';

/** 30 fps is what most webcams deliver; asking for more can make them drop resolution. */
export const IDEAL_FRAME_RATE = 30;

export function videoConstraints(
  deviceId: string | null,
  resolution: CameraResolutionId,
): MediaTrackConstraints {
  const { width, height } = CAMERA_RESOLUTIONS[resolution];
  return {
    width: { ideal: width },
    height: { ideal: height },
    frameRate: { ideal: IDEAL_FRAME_RATE },
    ...(deviceId === null ? { facingMode: 'user' } : { deviceId: { exact: deviceId } }),
  };
}
