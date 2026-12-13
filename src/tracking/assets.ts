import manifest from './modelManifest.json';
import type { TrackerAssets } from './protocol';

export const MODEL_INFO = manifest.handLandmarker;

/**
 * URLs of the tracker's runtime files. All are on the app's own origin: the WASM runtime is
 * served from the installed npm package (see `vite/mediapipeAssets.ts`) and the model from
 * `public/models/` (installed by `npm run setup:model`).
 */
export function trackerAssets(
  origin: string,
  base: string = import.meta.env.BASE_URL,
): TrackerAssets {
  const url = (path: string) => new URL(`${base}${path}`, origin).href;
  return {
    wasmLoaderUrl: url('mediapipe/vision_wasm_module_internal.js'),
    wasmBinaryUrl: url('mediapipe/vision_wasm_module_internal.wasm'),
    modelUrl: url(`models/${MODEL_INFO.file}`),
    modelSha256: MODEL_INFO.sha256,
    modelBytes: MODEL_INFO.bytes,
  };
}
