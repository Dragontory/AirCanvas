import type { HandObservation } from '../hands/landmarks';

/** Messages between the main thread and the hand-tracking worker. */

export type Delegate = 'GPU' | 'CPU';
/** `auto` tries the GPU (WebGL) delegate first and falls back to the CPU (WASM) one. */
/**
 * `auto`: the GPU (WebGL) delegate unless WebGL is software-rendered, else the CPU.
 * `gpu`: the GPU delegate even when software-rendered. `cpu`: WebAssembly on the CPU.
 * Both GPU choices fall back to the CPU if the GPU delegate cannot start.
 */
export type DelegatePreference = 'auto' | 'gpu' | 'cpu';

export interface TrackerOptions {
  readonly numHands: 1 | 2;
  readonly minHandDetectionConfidence: number;
  readonly minHandPresenceConfidence: number;
  readonly minTrackingConfidence: number;
}

/** MediaPipe's defaults, with two hands. */
export const DEFAULT_TRACKER_OPTIONS: TrackerOptions = {
  numHands: 2,
  minHandDetectionConfidence: 0.5,
  minHandPresenceConfidence: 0.5,
  minTrackingConfidence: 0.5,
};

export interface TrackerAssets {
  /** Absolute URLs (same origin). */
  readonly wasmLoaderUrl: string;
  readonly wasmBinaryUrl: string;
  readonly modelUrl: string;
  readonly modelSha256: string;
  readonly modelBytes: number;
}

export type ToWorkerMessage =
  | {
      readonly type: 'init';
      readonly assets: TrackerAssets;
      readonly delegate: DelegatePreference;
      readonly options: TrackerOptions;
    }
  | {
      readonly type: 'frame';
      readonly frameId: number;
      /** Main-thread time the frame was received; must increase (it is made strictly increasing). */
      readonly timestamp: number;
      readonly bitmap: ImageBitmap;
    }
  | { readonly type: 'options'; readonly options: TrackerOptions }
  | { readonly type: 'dispose' };

export type TrackerErrorStage = 'model' | 'runtime' | 'inference';

export type FromWorkerMessage =
  | { readonly type: 'loading'; readonly stage: 'model' | 'runtime' }
  | {
      readonly type: 'ready';
      readonly delegate: Delegate;
      /** Why the GPU delegate was not used, when `auto` fell back to the CPU. */
      readonly gpuError: string | null;
      /** Model download + verification + runtime initialisation, in milliseconds. */
      readonly loadMs: number;
    }
  | {
      readonly type: 'result';
      readonly frameId: number;
      readonly timestamp: number;
      /** Duration of `detectForVideo` alone, measured inside the worker. */
      readonly inferenceMs: number;
      readonly imageWidth: number;
      readonly imageHeight: number;
      readonly hands: HandObservation[];
    }
  | { readonly type: 'skipped'; readonly frameId: number }
  | {
      readonly type: 'error';
      readonly stage: TrackerErrorStage;
      readonly message: string;
      readonly frameId?: number;
    }
  | { readonly type: 'network-blocked'; readonly url: string };
