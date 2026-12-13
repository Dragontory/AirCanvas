import { describe, expect, it, vi } from 'vitest';
import { syntheticHand } from '../test/syntheticHand';
import {
  DEFAULT_TRACKER_OPTIONS,
  type FromWorkerMessage,
  type ToWorkerMessage,
  type TrackerAssets,
} from './protocol';
import {
  TrackerClient,
  type TrackerResult,
  type TrackerState,
  type WorkerLike,
} from './trackerClient';

const ASSETS: TrackerAssets = {
  wasmLoaderUrl: '/l.js',
  wasmBinaryUrl: '/r.wasm',
  modelUrl: '/m.task',
  modelSha256: 'x',
  modelBytes: 1,
};

class FakeWorker implements WorkerLike {
  readonly sent: { message: ToWorkerMessage; transfer: Transferable[] }[] = [];
  terminated = false;
  private readonly messageListeners: ((event: MessageEvent<FromWorkerMessage>) => void)[] = [];
  private readonly errorListeners: ((event: ErrorEvent) => void)[] = [];

  postMessage(message: ToWorkerMessage, transfer: Transferable[]): void {
    this.sent.push({ message, transfer });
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
      this.messageListeners.push(listener as (event: MessageEvent<FromWorkerMessage>) => void);
    } else {
      this.errorListeners.push(listener as (event: ErrorEvent) => void);
    }
  }

  terminate(): void {
    this.terminated = true;
  }

  reply(message: FromWorkerMessage): void {
    for (const listener of this.messageListeners) {
      listener({ data: message } as MessageEvent<FromWorkerMessage>);
    }
  }

  fail(message: string): void {
    for (const listener of this.errorListeners) {
      listener({ message } as ErrorEvent);
    }
  }

  frames() {
    return this.sent
      .map((entry) => entry.message)
      .filter(
        (message): message is Extract<ToWorkerMessage, { type: 'frame' }> =>
          message.type === 'frame',
      );
  }
}

function setup() {
  let clock = 1000;
  const workers: FakeWorker[] = [];
  const states: TrackerState[] = [];
  const results: TrackerResult[] = [];
  const blocked: string[] = [];
  const closeBitmap = vi.fn();
  const bitmap = { width: 640, height: 480, close: closeBitmap } as unknown as ImageBitmap;
  const client = new TrackerClient({
    createWorker: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
    createBitmap: () => Promise.resolve(bitmap),
    now: () => clock,
    stallTimeoutMs: 500,
    onState: (state) => states.push(state),
    onResult: (result) => results.push(result),
    onBlockedRequest: (url) => blocked.push(url),
  });
  const ready = () => {
    client.start(ASSETS, 'auto', DEFAULT_TRACKER_OPTIONS);
    workers.at(-1)!.reply({ type: 'ready', delegate: 'GPU', gpuError: null, loadMs: 800 });
    return workers.at(-1)!;
  };
  return {
    client,
    workers,
    states,
    results,
    blocked,
    bitmap,
    closeBitmap,
    ready,
    advance: (ms: number) => (clock += ms),
  };
}

const frame = (receivedAt: number, captureTime: number | null = null) => ({
  source: {} as ImageBitmapSource,
  receivedAt,
  captureTime,
});

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('TrackerClient', () => {
  it('starts a worker and reports loading → ready', () => {
    const { client, workers, states } = setup();
    client.start(ASSETS, 'auto', DEFAULT_TRACKER_OPTIONS);
    expect(workers[0]!.sent[0]!.message).toMatchObject({ type: 'init', delegate: 'auto' });
    workers[0]!.reply({ type: 'loading', stage: 'runtime' });
    workers[0]!.reply({ type: 'ready', delegate: 'CPU', gpuError: 'no WebGL2', loadMs: 900 });
    expect(states.map((state) => [state.status, state.loadingStage])).toEqual([
      ['loading', 'model'],
      ['loading', 'runtime'],
      ['ready', null],
    ]);
    expect(client.state).toMatchObject({ delegate: 'CPU', gpuError: 'no WebGL2', loadMs: 900 });
  });

  it('refuses frames until ready', () => {
    const { client } = setup();
    expect(client.submit(frame(0))).toBe(false);
    client.start(ASSETS, 'auto', DEFAULT_TRACKER_OPTIONS);
    expect(client.submit(frame(0))).toBe(false);
  });

  it('keeps one frame in flight and transfers the bitmap', async () => {
    const { client, ready, bitmap } = setup();
    const worker = ready();
    expect(client.submit(frame(1000))).toBe(true);
    expect(client.busy).toBe(true);
    expect(client.submit(frame(1016))).toBe(false);
    await flush();
    const sent = worker.sent.at(-1)!;
    expect(sent.message).toMatchObject({ type: 'frame', frameId: 1, timestamp: 1000 });
    expect(sent.transfer).toEqual([bitmap]);
  });

  it('turns a result into a frame with timings, then accepts the next frame', async () => {
    const { client, ready, results, advance } = setup();
    const worker = ready();
    client.submit(frame(990, 970));
    await flush();
    advance(25);
    worker.reply({
      type: 'result',
      frameId: 1,
      timestamp: 990,
      inferenceMs: 12,
      imageWidth: 640,
      imageHeight: 480,
      hands: [syntheticHand()],
    });
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      inferenceMs: 12,
      pipelineMs: 35, // received at 990, result at 1025
      captureToResultMs: 55,
    });
    expect(results[0]!.frame).toMatchObject({ timestamp: 990, imageWidth: 640 });
    expect(client.busy).toBe(false);
    expect(client.submit(frame(1030))).toBe(true);
  });

  it('reports no capture latency when the browser gives no capture time', async () => {
    const { client, ready, results } = setup();
    const worker = ready();
    client.submit(frame(1000, null));
    await flush();
    worker.reply({
      type: 'result',
      frameId: 1,
      timestamp: 1000,
      inferenceMs: 1,
      imageWidth: 1,
      imageHeight: 1,
      hands: [],
    });
    expect(results[0]!.captureToResultMs).toBeNull();
  });

  it('abandons a stalled frame and ignores its late result', async () => {
    const { client, ready, results, advance } = setup();
    const worker = ready();
    client.submit(frame(1000));
    await flush();
    advance(600);
    expect(client.busy).toBe(false);
    expect(client.stalls).toBe(1);
    worker.reply({
      type: 'result',
      frameId: 1,
      timestamp: 1000,
      inferenceMs: 1,
      imageWidth: 1,
      imageHeight: 1,
      hands: [],
    });
    expect(results).toHaveLength(0);
  });

  it('frees the slot on skipped frames and inference errors', async () => {
    const { client, ready } = setup();
    const worker = ready();
    client.submit(frame(1000));
    await flush();
    worker.reply({ type: 'skipped', frameId: 1 });
    expect(client.busy).toBe(false);
    client.submit(frame(1010));
    await flush();
    worker.reply({ type: 'error', stage: 'inference', message: 'boom', frameId: 2 });
    expect(client.busy).toBe(false);
    // A failed frame is not fatal: the tracker stays ready for the next one.
    expect(client.state.status).toBe('ready');
  });

  it('reports load failures and worker crashes as errors', () => {
    const { client, workers } = setup();
    client.start(ASSETS, 'auto', DEFAULT_TRACKER_OPTIONS);
    workers[0]!.reply({ type: 'error', stage: 'model', message: 'not installed' });
    expect(client.state).toMatchObject({ status: 'error', error: 'not installed' });
    client.start(ASSETS, 'auto', DEFAULT_TRACKER_OPTIONS);
    workers[1]!.fail('SyntaxError');
    expect(client.state.error).toBe('The tracking worker failed to start: SyntaxError');
  });

  it('forwards blocked requests', () => {
    const { ready, blocked } = setup();
    ready().reply({ type: 'network-blocked', url: 'https://example.com/log' });
    expect(blocked).toEqual(['https://example.com/log']);
  });

  it('restarting replaces the worker and ignores the old one', async () => {
    const { client, ready, workers, results } = setup();
    const first = ready();
    client.submit(frame(1000));
    await flush();
    const second = ready();
    expect(first.terminated).toBe(true);
    expect(first.sent.at(-1)!.message).toEqual({ type: 'dispose' });
    first.reply({
      type: 'result',
      frameId: 1,
      timestamp: 1000,
      inferenceMs: 1,
      imageWidth: 1,
      imageHeight: 1,
      hands: [],
    });
    expect(results).toHaveLength(0);
    expect(client.busy).toBe(false);
    expect(second).toBe(workers[1]);
  });

  it('closes a bitmap that arrives after its frame was abandoned', async () => {
    const { client, ready, closeBitmap, advance } = setup();
    const worker = ready();
    client.submit(frame(1000));
    advance(600);
    expect(client.busy).toBe(false); // abandoned before the bitmap resolved
    await flush();
    expect(worker.frames()).toHaveLength(0);
    expect(closeBitmap).toHaveBeenCalled();
  });

  it('dispose terminates the worker and resets state', () => {
    const { client, ready } = setup();
    const worker = ready();
    client.dispose();
    expect(worker.terminated).toBe(true);
    expect(client.state.status).toBe('idle');
  });
});
