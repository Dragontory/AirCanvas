import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

/**
 * AR mode's camera backdrop: whether it is live or frozen.
 *
 * Freezing copies the current camera image into an in-memory canvas so you can keep drawing over
 * a still. The still is never saved with the drawing or sent anywhere; it is discarded on resume
 * and when leaving AR mode. Only an explicit "Camera and drawing" export writes it to a file.
 */
export interface ArState {
  /** The frozen camera image (unmirrored, at the camera's resolution), or null while live. */
  readonly frozen: HTMLCanvasElement | null;
  /** Copies the live camera image. Returns false when there is no image to copy. */
  readonly freeze: () => boolean;
  /** Back to the live image; the still is discarded. */
  readonly resume: () => void;
  /** Freezes when live, resumes when frozen. Returns whether the backdrop is now frozen. */
  readonly toggleFreeze: () => boolean;
}

let liveVideo: HTMLVideoElement | null = null;

/** The AR backdrop registers its `<video>` here, so freeze and export can read its image. */
export function registerArVideo(video: HTMLVideoElement): () => void {
  liveVideo = video;
  return () => {
    if (liveVideo === video) {
      liveVideo = null;
    }
  };
}

/** The live video, if it has a frame to show. */
function readyVideo(): HTMLVideoElement | null {
  const video = liveVideo;
  return video !== null &&
    video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
    video.videoWidth > 0 &&
    video.videoHeight > 0
    ? video
    : null;
}

/** An image source showing the camera: the frozen still, or the live video frame. */
export interface ArBackdropImage {
  readonly source: CanvasImageSource;
  readonly width: number;
  readonly height: number;
}

export const arStore = createStore<ArState>()((set, get) => ({
  frozen: null,
  freeze: () => {
    const video = readyVideo();
    if (video === null) {
      return false;
    }
    const still = document.createElement('canvas');
    still.width = video.videoWidth;
    still.height = video.videoHeight;
    const context = still.getContext('2d');
    if (context === null) {
      return false;
    }
    context.drawImage(video, 0, 0, still.width, still.height);
    set({ frozen: still });
    return true;
  },
  resume: () => {
    if (get().frozen !== null) {
      set({ frozen: null });
    }
  },
  toggleFreeze: () => {
    if (get().frozen !== null) {
      get().resume();
      return false;
    }
    return get().freeze();
  },
}));

/** What the backdrop shows right now, for export; null when there is no camera image. */
export function captureArBackdrop(): ArBackdropImage | null {
  const frozen = arStore.getState().frozen;
  if (frozen !== null) {
    return { source: frozen, width: frozen.width, height: frozen.height };
  }
  const video = readyVideo();
  return video === null
    ? null
    : { source: video, width: video.videoWidth, height: video.videoHeight };
}

/** Whether a live camera image is available to freeze. */
export function canFreezeArVideo(): boolean {
  return readyVideo() !== null;
}

export function useArStore<T>(selector: (state: ArState) => T): T {
  return useStore(arStore, selector);
}

/** Test helper. */
export function resetArStore(): void {
  arStore.setState({ frozen: null });
  liveVideo = null;
}
