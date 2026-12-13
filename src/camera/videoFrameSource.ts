import type { CapturedFrame } from '../tracking/trackerClient';

/** Delivers each new camera frame once. */
export interface FrameSource {
  start(onFrame: (frame: CapturedFrame) => void): void;
  stop(): void;
}

interface FrameMetadataWithCapture {
  readonly captureTime?: number;
}

/**
 * Frame source backed by a `<video>` element playing the camera stream.
 *
 * `requestVideoFrameCallback` fires once per new video frame (not per display refresh), and for
 * camera streams Chromium also reports the frame's capture time. Browsers without it fall back to
 * polling on animation frames and detecting new frames through `currentTime`.
 *
 * The element is attached to the document, 1 px and transparent, rather than detached: browsers
 * may stop advancing frames of a video that is not in the document. The visible preview window
 * shows the same stream in its own `<video>`, so hiding the preview never stops tracking.
 */
export function createVideoFrameSource(
  stream: MediaStream,
  host: HTMLElement = document.body,
): FrameSource {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  video.setAttribute('aria-hidden', 'true');
  video.dataset.role = 'tracking-video';
  Object.assign(video.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    width: '1px',
    height: '1px',
    opacity: '0',
    pointerEvents: 'none',
  });
  video.srcObject = stream;

  let running = false;
  let handle: number | null = null;
  let lastTime = -1;

  const emit = (onFrame: (frame: CapturedFrame) => void, captureTime: number | null) => {
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      onFrame({ source: video, receivedAt: performance.now(), captureTime });
    }
  };

  return {
    start(onFrame) {
      if (running) {
        return;
      }
      running = true;
      host.append(video);
      void video.play().catch(() => {
        // Autoplay of a muted camera stream is always allowed; a rejection here means the stream
        // ended, which the camera manager reports.
      });
      if (typeof video.requestVideoFrameCallback === 'function') {
        const onVideoFrame: VideoFrameRequestCallback = (_now, metadata) => {
          if (!running) {
            return;
          }
          const captureTime = (metadata as FrameMetadataWithCapture).captureTime;
          emit(onFrame, typeof captureTime === 'number' && captureTime > 0 ? captureTime : null);
          handle = video.requestVideoFrameCallback(onVideoFrame);
        };
        handle = video.requestVideoFrameCallback(onVideoFrame);
      } else {
        const poll = () => {
          if (!running) {
            return;
          }
          if (video.currentTime !== lastTime) {
            lastTime = video.currentTime;
            emit(onFrame, null);
          }
          handle = requestAnimationFrame(poll);
        };
        handle = requestAnimationFrame(poll);
      }
    },
    stop() {
      running = false;
      if (handle !== null) {
        if (typeof video.cancelVideoFrameCallback === 'function') {
          video.cancelVideoFrameCallback(handle);
        } else {
          cancelAnimationFrame(handle);
        }
        handle = null;
      }
      video.pause();
      video.srcObject = null;
      video.remove();
    },
  };
}
