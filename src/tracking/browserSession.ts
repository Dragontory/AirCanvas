import { createVideoFrameSource } from '../camera/videoFrameSource';
import { HandTrackingSession } from './handTrackingSession';

/** The hand-tracking session wired to the real browser APIs. */
export function createBrowserTrackingSession(): HandTrackingSession {
  return new HandTrackingSession({
    camera: {
      // Undefined in insecure contexts and old browsers; the camera manager reports why.
      mediaDevices: navigator.mediaDevices,
      isSecureContext: window.isSecureContext,
    },
    createWorker: () =>
      new Worker(new URL('./handTracker.worker.ts', import.meta.url), {
        type: 'module',
        name: 'hand-tracker',
      }),
    createFrameSource: (stream) => createVideoFrameSource(stream),
    origin: window.location.origin,
  });
}
