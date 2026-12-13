import type { HandFrame } from '../hands/landmarks';
import type {
  Delegate,
  DelegatePreference,
  FromWorkerMessage,
  ToWorkerMessage,
  TrackerAssets,
  TrackerOptions,
} from './protocol';

/** The parts of `Worker` the client uses (a fake implements this in tests). */
export interface WorkerLike {
  postMessage(message: ToWorkerMessage, transfer: Transferable[]): void;
  addEventListener(
    type: 'message',
    listener: (event: MessageEvent<FromWorkerMessage>) => void,
  ): void;
  addEventListener(type: 'error', listener: (event: ErrorEvent) => void): void;
  terminate(): void;
}

export type TrackerStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface TrackerState {
  readonly status: TrackerStatus;
  /** What is loading, while `status` is 'loading'. */
  readonly loadingStage: 'model' | 'runtime' | null;
  readonly delegate: Delegate | null;
  /** Why the GPU delegate is not in use, if `auto` fell back to the CPU. */
  readonly gpuError: string | null;
  readonly loadMs: number | null;
  readonly error: string | null;
}

export const INITIAL_TRACKER_STATE: TrackerState = {
  status: 'idle',
  loadingStage: null,
  delegate: null,
  gpuError: null,
  loadMs: null,
  error: null,
};

/** A camera frame offered to the tracker. */
export interface CapturedFrame {
  readonly source: ImageBitmapSource;
  /** `performance.now()` when the frame callback ran. */
  readonly receivedAt: number;
  /** `performance.now()`-based capture time reported by the browser, when available. */
  readonly captureTime: number | null;
}

export interface TrackerResult {
  readonly frame: HandFrame;
  /** `detectForVideo` duration inside the worker. */
  readonly inferenceMs: number;
  /** Frame callback → result back on the main thread (bitmap, transfer, queueing, inference). */
  readonly pipelineMs: number;
  /** Camera capture → result, when the browser reports capture times; otherwise null. */
  readonly captureToResultMs: number | null;
}

export interface TrackerClientOptions {
  readonly createWorker: () => WorkerLike;
  readonly createBitmap?: (source: ImageBitmapSource) => Promise<ImageBitmap>;
  readonly now?: () => number;
  /** A frame with no answer after this long is abandoned so the pipeline cannot stall. */
  readonly stallTimeoutMs?: number;
  readonly onState?: (state: TrackerState) => void;
  readonly onResult?: (result: TrackerResult) => void;
  readonly onBlockedRequest?: (url: string) => void;
  readonly onFrameError?: (message: string) => void;
}

interface InFlight {
  readonly frameId: number;
  readonly receivedAt: number;
  readonly captureTime: number | null;
  readonly submittedAt: number;
}

/**
 * Main-thread side of the tracker. Owns the worker and enforces **latest-frame-wins**: at most one
 * frame is in flight, and `submit` refuses new frames while it is busy (the caller counts them
 * as dropped). Queued frames could only add latency.
 */
export class TrackerClient {
  private readonly options: TrackerClientOptions;
  private readonly createBitmap: (source: ImageBitmapSource) => Promise<ImageBitmap>;
  private readonly now: () => number;
  private readonly stallTimeoutMs: number;
  private worker: WorkerLike | null = null;
  private trackerState: TrackerState = INITIAL_TRACKER_STATE;
  private inFlight: InFlight | null = null;
  private nextFrameId = 1;
  private stalledFrames = 0;

  constructor(options: TrackerClientOptions) {
    this.options = options;
    this.createBitmap = options.createBitmap ?? ((source) => createImageBitmap(source));
    this.now = options.now ?? (() => performance.now());
    this.stallTimeoutMs = options.stallTimeoutMs ?? 5000;
  }

  get state(): TrackerState {
    return this.trackerState;
  }

  get stalls(): number {
    return this.stalledFrames;
  }

  /** True while a frame is being processed. Clears a stalled frame first. */
  get busy(): boolean {
    const inFlight = this.inFlight;
    if (inFlight !== null && this.now() - inFlight.submittedAt > this.stallTimeoutMs) {
      this.inFlight = null;
      this.stalledFrames += 1;
    }
    return this.inFlight !== null;
  }

  /** Starts (or restarts) the worker and loads the model. */
  start(assets: TrackerAssets, delegate: DelegatePreference, options: TrackerOptions): void {
    this.terminateWorker();
    const worker = this.options.createWorker();
    this.worker = worker;
    worker.addEventListener('message', (event) => {
      if (this.worker === worker) {
        this.handleMessage(event.data);
      }
    });
    worker.addEventListener('error', (event) => {
      if (this.worker === worker) {
        this.setState({
          ...INITIAL_TRACKER_STATE,
          status: 'error',
          error: `The tracking worker failed to start${event.message ? `: ${event.message}` : '.'}`,
        });
      }
    });
    this.setState({ ...INITIAL_TRACKER_STATE, status: 'loading', loadingStage: 'model' });
    this.post({ type: 'init', assets, delegate, options });
  }

  setOptions(options: TrackerOptions): void {
    this.post({ type: 'options', options });
  }

  /**
   * Offers a frame. Returns false (the frame is dropped) when the tracker is not ready or a frame
   * is already in flight.
   */
  submit(frame: CapturedFrame): boolean {
    if (this.trackerState.status !== 'ready' || this.worker === null || this.busy) {
      return false;
    }
    const frameId = this.nextFrameId;
    this.nextFrameId += 1;
    const inFlight: InFlight = {
      frameId,
      receivedAt: frame.receivedAt,
      captureTime: frame.captureTime,
      submittedAt: this.now(),
    };
    this.inFlight = inFlight;
    this.createBitmap(frame.source)
      .then((bitmap) => {
        if (this.inFlight !== inFlight || this.worker === null) {
          bitmap.close();
          return;
        }
        this.post({ type: 'frame', frameId, timestamp: frame.receivedAt, bitmap }, [bitmap]);
      })
      .catch((error: unknown) => {
        if (this.inFlight === inFlight) {
          this.inFlight = null;
        }
        this.options.onFrameError?.(
          error instanceof Error ? error.message : 'Could not capture the camera frame',
        );
      });
    return true;
  }

  dispose(): void {
    this.terminateWorker();
    this.setState(INITIAL_TRACKER_STATE);
  }

  private terminateWorker(): void {
    if (this.worker !== null) {
      this.post({ type: 'dispose' });
      this.worker.terminate();
      this.worker = null;
    }
    this.inFlight = null;
  }

  private post(message: ToWorkerMessage, transfer: Transferable[] = []): void {
    this.worker?.postMessage(message, transfer);
  }

  private setState(state: TrackerState): void {
    this.trackerState = state;
    this.options.onState?.(state);
  }

  private settle(frameId: number): InFlight | null {
    const inFlight = this.inFlight;
    if (inFlight === null || inFlight.frameId !== frameId) {
      return null;
    }
    this.inFlight = null;
    return inFlight;
  }

  private handleMessage(message: FromWorkerMessage): void {
    switch (message.type) {
      case 'loading':
        this.setState({ ...this.trackerState, status: 'loading', loadingStage: message.stage });
        return;
      case 'ready':
        this.setState({
          status: 'ready',
          loadingStage: null,
          delegate: message.delegate,
          gpuError: message.gpuError,
          loadMs: message.loadMs,
          error: null,
        });
        return;
      case 'result': {
        const inFlight = this.settle(message.frameId);
        if (inFlight === null) {
          return; // Stale: abandoned after a stall, or from before a restart.
        }
        const now = this.now();
        this.options.onResult?.({
          frame: {
            timestamp: message.timestamp,
            imageWidth: message.imageWidth,
            imageHeight: message.imageHeight,
            hands: message.hands,
          },
          inferenceMs: message.inferenceMs,
          pipelineMs: now - inFlight.receivedAt,
          captureToResultMs: inFlight.captureTime === null ? null : now - inFlight.captureTime,
        });
        return;
      }
      case 'skipped':
        this.settle(message.frameId);
        return;
      case 'error':
        if (message.frameId !== undefined) {
          this.settle(message.frameId);
        }
        if (message.stage === 'inference') {
          this.options.onFrameError?.(message.message);
          return;
        }
        this.setState({
          ...INITIAL_TRACKER_STATE,
          status: 'error',
          error: message.message,
        });
        return;
      case 'network-blocked':
        this.options.onBlockedRequest?.(message.url);
        return;
    }
  }
}
