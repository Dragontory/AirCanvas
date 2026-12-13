import { describe, expect, it } from 'vitest';
import { INITIAL_CAMERA_STATE } from '../../camera/cameraManager';
import {
  DEFAULT_TRACKING_PREFERENCES,
  type TrackingState,
} from '../../tracking/handTrackingSession';
import { INITIAL_TRACKER_STATE } from '../../tracking/trackerClient';
import {
  clampGeometry,
  HEADER_HEIGHT,
  MARGIN,
  MAX_WIDTH,
  MIN_WIDTH,
  previewAspect,
} from './previewGeometry';

const CONTAINER = { width: 1000, height: 700 };

describe('clampGeometry', () => {
  it('keeps the window inside the container', () => {
    const placed = clampGeometry(
      { right: -50, top: 5000, width: 320, minimized: false },
      CONTAINER,
      16 / 9,
    );
    expect(placed.right).toBe(MARGIN);
    expect(placed.top).toBe(CONTAINER.height - (HEADER_HEIGHT + 320 / (16 / 9)) - MARGIN);
  });

  it('limits the width to the size range and the container', () => {
    expect(
      clampGeometry({ right: 12, top: 12, width: 50, minimized: false }, CONTAINER, 1).width,
    ).toBe(MIN_WIDTH);
    expect(
      clampGeometry({ right: 12, top: 12, width: 5000, minimized: false }, CONTAINER, 1).width,
    ).toBe(MAX_WIDTH);
    const narrow = { width: 400, height: 700 };
    expect(
      clampGeometry({ right: 12, top: 12, width: 500, minimized: false }, narrow, 1).width,
    ).toBe(400 - 2 * MARGIN);
  });

  it('lets a minimised window go lower, since only its title bar shows', () => {
    const minimized = clampGeometry(
      { right: 12, top: 5000, width: 320, minimized: true },
      CONTAINER,
      1,
    );
    expect(minimized.top).toBe(CONTAINER.height - HEADER_HEIGHT - MARGIN);
  });
});

describe('previewAspect', () => {
  const base: TrackingState = {
    camera: INITIAL_CAMERA_STATE,
    stream: null,
    tracker: INITIAL_TRACKER_STATE,
    source: null,
    preferences: DEFAULT_TRACKING_PREFERENCES,
    previewVisible: true,
    recording: false,
    playback: null,
    blockedRequests: 0,
    lastBlockedUrl: null,
  };

  it('uses the live camera size, then a recording size, then the requested resolution', () => {
    expect(previewAspect(base)).toBeCloseTo(1280 / 720);
    expect(
      previewAspect({
        ...base,
        source: 'camera',
        camera: {
          ...INITIAL_CAMERA_STATE,
          settings: { width: 640, height: 480, frameRate: 30, deviceId: null, label: '' },
        },
      }),
    ).toBeCloseTo(4 / 3);
    expect(
      previewAspect({
        ...base,
        source: 'playback',
        playback: { name: 'x', frames: 1, durationMs: 0, frameSize: { width: 300, height: 400 } },
      }),
    ).toBeCloseTo(0.75);
  });
});
