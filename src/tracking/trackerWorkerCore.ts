import type { HandObservation } from '../hands/landmarks';
import type {
  Delegate,
  FromWorkerMessage,
  ToWorkerMessage,
  TrackerAssets,
  TrackerOptions,
} from './protocol';

/**
 * The tracking worker's logic, independent of MediaPipe and of the worker global scope, so it can
 * be unit-tested with fakes. `handTracker.worker.ts` supplies the real dependencies.
 */

interface RawPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** The subset of MediaPipe's `HandLandmarkerResult` the worker uses. */
export interface RawLandmarkerResult {
  readonly landmarks: readonly (readonly RawPoint[])[];
  readonly worldLandmarks: readonly (readonly RawPoint[])[];
  readonly handedness: readonly (readonly {
    readonly categoryName: string;
    readonly score: number;
  }[])[];
}

export interface Landmarker {
  readonly detectForVideo: (image: ImageBitmap, timestamp: number) => RawLandmarkerResult;
  readonly setOptions: (options: TrackerOptions) => Promise<void>;
  readonly close: () => void;
}

export type ModelBytes = Uint8Array<ArrayBuffer>;

export interface WorkerCoreDependencies {
  /** Downloads the model; rejects with a readable error. */
  readonly loadModel: (url: string) => Promise<ModelBytes>;
  readonly sha256: (bytes: ModelBytes) => Promise<string>;
  readonly createLandmarker: (request: {
    readonly assets: TrackerAssets;
    readonly delegate: Delegate;
    readonly model: ModelBytes;
    readonly options: TrackerOptions;
  }) => Promise<Landmarker>;
  /** Name of the WebGL renderer when it is a software implementation, else null. */
  readonly softwareRenderer: () => string | null;
  readonly now: () => number;
  readonly post: (message: FromWorkerMessage) => void;
}

export interface WorkerCore {
  handle(message: ToWorkerMessage): Promise<void>;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === 'string' ? error : 'Unknown error';
}

function toPoints(points: readonly RawPoint[] | undefined): HandObservation['landmarks'] {
  return (points ?? []).map((point) => ({ x: point.x, y: point.y, z: point.z }));
}

/** Converts MediaPipe's parallel arrays into one object per hand. */
export function toObservations(result: RawLandmarkerResult): HandObservation[] {
  return result.landmarks.map((landmarks, index) => {
    const category = result.handedness[index]?.[0];
    const label = category?.categoryName.toLowerCase();
    return {
      handedness: label === 'left' ? 'left' : 'right',
      handednessScore: category?.score ?? 0,
      landmarks: toPoints(landmarks),
      worldLandmarks: toPoints(result.worldLandmarks[index]),
    };
  });
}

export function createTrackerWorkerCore(deps: WorkerCoreDependencies): WorkerCore {
  let landmarker: Landmarker | null = null;
  let delegate: Delegate | null = null;
  let assets: TrackerAssets | null = null;
  let model: ModelBytes | null = null;
  let options: TrackerOptions | null = null;
  let lastTimestamp = -Infinity;
  let generation = 0;

  async function create(requested: Delegate): Promise<Landmarker> {
    if (assets === null || model === null || options === null) {
      throw new Error('Tracker is not initialised');
    }
    // MediaPipe copies the buffer into its virtual file system; pass a copy so a failed GPU
    // attempt cannot leave the CPU fallback with a detached buffer.
    return deps.createLandmarker({ assets, delegate: requested, model: model.slice(), options });
  }

  async function init(message: Extract<ToWorkerMessage, { type: 'init' }>): Promise<void> {
    generation += 1;
    const current = generation;
    landmarker?.close();
    landmarker = null;
    delegate = null;
    assets = message.assets;
    options = message.options;
    const started = deps.now();

    deps.post({ type: 'loading', stage: 'model' });
    let bytes: ModelBytes;
    try {
      bytes = await deps.loadModel(message.assets.modelUrl);
    } catch (error) {
      deps.post({ type: 'error', stage: 'model', message: errorMessage(error) });
      return;
    }
    if (bytes.byteLength !== message.assets.modelBytes) {
      deps.post({
        type: 'error',
        stage: 'model',
        message:
          `The hand-tracking model has the wrong size (${bytes.byteLength} bytes, expected ` +
          `${message.assets.modelBytes}). Run \`npm run setup:model\` to download it again.`,
      });
      return;
    }
    const digest = await deps.sha256(bytes);
    if (digest !== message.assets.modelSha256) {
      deps.post({
        type: 'error',
        stage: 'model',
        message:
          'The hand-tracking model failed its checksum. Run `npm run setup:model` to download ' +
          'it again.',
      });
      return;
    }
    model = bytes;

    deps.post({ type: 'loading', stage: 'runtime' });
    let gpuError: string | null = null;
    let created: Landmarker | null = null;
    let createdDelegate: Delegate = 'CPU';
    const software = message.delegate === 'auto' ? deps.softwareRenderer() : null;
    if (software !== null) {
      gpuError = `WebGL is software-rendered (${software})`;
    } else if (message.delegate !== 'cpu') {
      try {
        created = await create('GPU');
        createdDelegate = 'GPU';
      } catch (error) {
        gpuError = errorMessage(error);
      }
    }
    if (created === null) {
      try {
        created = await create('CPU');
        createdDelegate = 'CPU';
      } catch (error) {
        deps.post({ type: 'error', stage: 'runtime', message: errorMessage(error) });
        return;
      }
    }
    if (current !== generation) {
      // A newer init superseded this one while it was loading.
      created.close();
      return;
    }
    landmarker = created;
    delegate = createdDelegate;
    deps.post({ type: 'ready', delegate: createdDelegate, gpuError, loadMs: deps.now() - started });
  }

  function detect(message: Extract<ToWorkerMessage, { type: 'frame' }>): Promise<void> | void {
    const { bitmap, frameId } = message;
    if (landmarker === null) {
      bitmap.close();
      deps.post({ type: 'skipped', frameId });
      return;
    }
    // MediaPipe requires strictly increasing timestamps (it works in whole microseconds).
    const timestamp = message.timestamp > lastTimestamp ? message.timestamp : lastTimestamp + 1;
    lastTimestamp = timestamp;
    try {
      const started = deps.now();
      const result = landmarker.detectForVideo(bitmap, timestamp);
      const inferenceMs = deps.now() - started;
      deps.post({
        type: 'result',
        frameId,
        timestamp: message.timestamp,
        inferenceMs,
        imageWidth: bitmap.width,
        imageHeight: bitmap.height,
        hands: toObservations(result),
      });
    } catch (error) {
      deps.post({ type: 'error', stage: 'inference', message: errorMessage(error), frameId });
      if (delegate === 'GPU') {
        return fallBackToCpu(errorMessage(error));
      }
    } finally {
      bitmap.close();
    }
  }

  /** The GPU delegate can fail at run time (e.g. a lost WebGL context); retry on the CPU once. */
  async function fallBackToCpu(reason: string): Promise<void> {
    landmarker?.close();
    landmarker = null;
    delegate = null;
    const started = deps.now();
    try {
      landmarker = await create('CPU');
      delegate = 'CPU';
      deps.post({ type: 'ready', delegate: 'CPU', gpuError: reason, loadMs: deps.now() - started });
    } catch (error) {
      deps.post({ type: 'error', stage: 'runtime', message: errorMessage(error) });
    }
  }

  return {
    async handle(message) {
      switch (message.type) {
        case 'init':
          await init(message);
          return;
        case 'frame':
          await detect(message);
          return;
        case 'options':
          options = message.options;
          if (landmarker !== null) {
            await landmarker.setOptions(message.options);
          }
          return;
        case 'dispose':
          generation += 1;
          landmarker?.close();
          landmarker = null;
          delegate = null;
          model = null;
          return;
      }
    },
  };
}
