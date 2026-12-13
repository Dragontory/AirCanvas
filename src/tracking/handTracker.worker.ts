/// <reference lib="webworker" />
/**
 * Hand-tracking worker: runs MediaPipe Hand Landmarker off the main thread.
 *
 * Receives camera frames as transferred `ImageBitmap`s (at most one in flight, see
 * `TrackerClient`) and posts back landmarks with timings. All logic lives in
 * `trackerWorkerCore.ts`; this file only provides the real dependencies.
 */
import { HandLandmarker } from '@mediapipe/tasks-vision';
import { restrictFetchToOrigin } from './networkGuard';
import type { FromWorkerMessage, ToWorkerMessage } from './protocol';
import { createTrackerWorkerCore } from './trackerWorkerCore';
import { isSoftwareRenderer, webglRendererName } from './webglRenderer';

declare const self: DedicatedWorkerGlobalScope;

function post(message: FromWorkerMessage): void {
  self.postMessage(message);
}

// Installed before MediaPipe runs, so its usage-metrics requests never leave the machine.
restrictFetchToOrigin(self, self.location.origin, (url) => {
  post({ type: 'network-blocked', url });
});

const NOT_INSTALLED =
  'The hand-tracking model is not installed. Run `npm run setup:model`, then reload the page.';

const core = createTrackerWorkerCore({
  async loadModel(url) {
    let response: Response;
    try {
      response = await fetch(url);
    } catch {
      throw new Error('The hand-tracking model could not be loaded (network error).');
    }
    // A dev server may answer a missing file with the app's HTML page.
    const contentType = response.headers.get('content-type') ?? '';
    if (response.status === 404 || contentType.includes('text/html')) {
      throw new Error(NOT_INSTALLED);
    }
    if (!response.ok) {
      throw new Error(`The hand-tracking model could not be loaded (HTTP ${response.status}).`);
    }
    return new Uint8Array(await response.arrayBuffer());
  },
  async sha256(bytes) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  },
  softwareRenderer() {
    const renderer = webglRendererName();
    return renderer !== null && isSoftwareRenderer(renderer) ? renderer : null;
  },
  async createLandmarker({ assets, delegate, model, options }) {
    const landmarker = await HandLandmarker.createFromOptions(
      { wasmLoaderPath: assets.wasmLoaderUrl, wasmBinaryPath: assets.wasmBinaryUrl },
      {
        baseOptions: { modelAssetBuffer: model, delegate },
        runningMode: 'VIDEO',
        ...options,
      },
    );
    return {
      detectForVideo: (image, timestamp) => landmarker.detectForVideo(image, timestamp),
      setOptions: (next) => landmarker.setOptions(next),
      close: () => {
        landmarker.close();
      },
    };
  },
  now: () => performance.now(),
  post,
});

self.addEventListener('message', (event: MessageEvent<ToWorkerMessage>) => {
  core.handle(event.data).catch((error: unknown) => {
    post({
      type: 'error',
      stage: 'runtime',
      message: error instanceof Error ? error.message : 'Unknown worker error',
    });
  });
});
