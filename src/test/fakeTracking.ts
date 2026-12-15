import type { FrameSource } from '../camera/videoFrameSource';
import type { HandObservation } from '../hands/landmarks';
import type { FromWorkerMessage, ToWorkerMessage } from '../tracking/protocol';
import type { CapturedFrame, WorkerLike } from '../tracking/trackerClient';
import { FakeMediaDevices } from './fakeMedia';
import { syntheticHand } from './syntheticHand';

/**
 * A fake tracking worker that behaves like the real one: answers `init` with `ready` and each
 * frame with a result containing the hands in `nextHands`. Replies are asynchronous (a
 * microtask), like real worker messages.
 */
export class FakeTrackerWorker implements WorkerLike {
  readonly received: ToWorkerMessage[] = [];
  /** Hands to report for each frame. */
  nextHands: HandObservation[] = [syntheticHand()];
  /** When false, frames get no answer (the tracker stays busy). */
  autoReply = true;
  /** When set, init fails with this model error. */
  initError: string | null = null;
  terminated = false;
  inferenceMs = 9;
  private readonly listeners: ((event: MessageEvent<FromWorkerMessage>) => void)[] = [];

  postMessage(message: ToWorkerMessage): void {
    this.received.push(message);
    if (message.type === 'init') {
      queueMicrotask(() => {
        this.reply(
          this.initError === null
            ? { type: 'ready', delegate: 'GPU', gpuError: null, loadMs: 640 }
            : { type: 'error', stage: 'model', message: this.initError },
        );
      });
    } else if (message.type === 'frame' && this.autoReply) {
      const hands = this.nextHands;
      queueMicrotask(() => {
        this.reply({
          type: 'result',
          frameId: message.frameId,
          timestamp: message.timestamp,
          inferenceMs: this.inferenceMs,
          imageWidth: 1280,
          imageHeight: 720,
          hands,
        });
      });
    }
  }

  addEventListener(
    type: 'message',
    listener: (event: MessageEvent<FromWorkerMessage>) => void,
  ): void;
  addEventListener(type: 'error', listener: (event: ErrorEvent) => void): void;
  addEventListener(
    type: 'message' | 'error',
    listener: ((event: MessageEvent<FromWorkerMessage>) => void) | ((event: ErrorEvent) => void),
  ): void {
    if (type === 'message') {
      this.listeners.push(listener as (event: MessageEvent<FromWorkerMessage>) => void);
    }
  }

  terminate(): void {
    this.terminated = true;
  }

  reply(message: FromWorkerMessage): void {
    for (const listener of this.listeners) {
      listener({ data: message } as MessageEvent<FromWorkerMessage>);
    }
  }

  messages<T extends ToWorkerMessage['type']>(type: T): Extract<ToWorkerMessage, { type: T }>[] {
    return this.received.filter(
      (message): message is Extract<ToWorkerMessage, { type: T }> => message.type === type,
    );
  }
}

/** A frame source the test drives by hand. */
export class ManualFrameSource implements FrameSource {
  private onFrame: ((frame: CapturedFrame) => void) | null = null;
  stopped = false;

  start(onFrame: (frame: CapturedFrame) => void): void {
    this.onFrame = onFrame;
  }

  stop(): void {
    this.stopped = true;
    this.onFrame = null;
  }

  emit(receivedAt: number, captureTime: number | null = null): void {
    this.onFrame?.({ source: {} as ImageBitmapSource, receivedAt, captureTime });
  }
}

/** Everything a `HandTrackingSession` needs, faked. */
export function fakeTrackingEnvironment() {
  const workers: FakeTrackerWorker[] = [];
  const frameSources: ManualFrameSource[] = [];
  const mediaDevices = new FakeMediaDevices();
  let clock = 0;
  return {
    workers,
    frameSources,
    mediaDevices,
    advance(ms: number) {
      clock += ms;
      return clock;
    },
    get now() {
      return clock;
    },
    deps: {
      camera: { mediaDevices, isSecureContext: true },
      createWorker: () => {
        const worker = new FakeTrackerWorker();
        workers.push(worker);
        return worker;
      },
      createFrameSource: () => {
        const source = new ManualFrameSource();
        frameSources.push(source);
        return source;
      },
      createBitmap: () =>
        Promise.resolve({ width: 1280, height: 720, close: () => {} } as unknown as ImageBitmap),
      origin: 'http://localhost:5173',
      now: () => clock,
      // Latency is measured only where a test supplies an animation-frame scheduler.
      requestFrame: null,
    },
  };
}

/** Lets queued microtasks and resolved promises run. */
export async function settle(rounds = 5): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await Promise.resolve();
  }
}
