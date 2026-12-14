import { describe, expect, it, vi } from 'vitest';
import type { DelegatePreference, FromWorkerMessage, TrackerAssets } from './protocol';
import { DEFAULT_TRACKER_OPTIONS } from './protocol';
import {
  createTrackerWorkerCore,
  toObservations,
  type Landmarker,
  type RawLandmarkerResult,
  type WorkerCoreDependencies,
} from './trackerWorkerCore';

const MODEL = new Uint8Array([1, 2, 3, 4]);
const ASSETS: TrackerAssets = {
  wasmLoaderUrl: 'http://localhost/mediapipe/loader.js',
  wasmBinaryUrl: 'http://localhost/mediapipe/runtime.wasm',
  modelUrl: 'http://localhost/models/hand.task',
  modelSha256: 'good-hash',
  modelBytes: MODEL.byteLength,
};

const point = (x: number) => ({ x, y: x / 2, z: -x });
const RESULT: RawLandmarkerResult = {
  landmarks: [Array.from({ length: 21 }, (_, i) => point(i / 100))],
  worldLandmarks: [Array.from({ length: 21 }, (_, i) => point(i / 1000))],
  handedness: [[{ categoryName: 'Left', score: 0.93 }]],
};

/** A fake bitmap; `closed` counts `close()` calls. */
function fakeBitmap() {
  const close = vi.fn();
  return Object.assign({ width: 640, height: 480, close } as unknown as ImageBitmap, {
    closed: close,
  });
}

function fakeLandmarker(overrides: Partial<Landmarker> = {}): Landmarker {
  return {
    detectForVideo: vi.fn(() => RESULT),
    setOptions: vi.fn(() => Promise.resolve()),
    close: vi.fn(),
    ...overrides,
  };
}

function setup(overrides: Partial<WorkerCoreDependencies> = {}) {
  const posted: FromWorkerMessage[] = [];
  let clock = 0;
  const landmarker = fakeLandmarker();
  const deps: WorkerCoreDependencies = {
    loadModel: vi.fn(() => Promise.resolve(MODEL)),
    sha256: vi.fn(() => Promise.resolve('good-hash')),
    createLandmarker: vi.fn(() => Promise.resolve(landmarker)),
    softwareRenderer: () => null,
    now: () => (clock += 5),
    post: (message) => posted.push(message),
    ...overrides,
  };
  const core = createTrackerWorkerCore(deps);
  const init = (delegate: DelegatePreference = 'auto') =>
    core.handle({ type: 'init', assets: ASSETS, delegate, options: DEFAULT_TRACKER_OPTIONS });
  return { core, deps, posted, landmarker, init };
}

describe('toObservations', () => {
  it('zips MediaPipe arrays into one object per hand with lower-case handedness', () => {
    const [hand] = toObservations(RESULT);
    expect(hand!.handedness).toBe('left');
    expect(hand!.handednessScore).toBe(0.93);
    expect(hand!.landmarks).toHaveLength(21);
    expect(hand!.worldLandmarks[2]).toEqual(point(0.002));
  });
});

describe('tracker worker core', () => {
  it('loads, verifies and starts on the GPU', async () => {
    const { init, posted, deps } = setup();
    await init();
    expect(posted.map((message) => message.type)).toEqual(['loading', 'loading', 'ready']);
    expect(posted.at(-1)).toMatchObject({ type: 'ready', delegate: 'GPU', gpuError: null });
    expect(vi.mocked(deps.createLandmarker).mock.calls[0]![0].delegate).toBe('GPU');
  });

  it('skips a software-rendered GPU in auto mode, but uses it when asked to', async () => {
    const software =
      'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)';
    const auto = setup({ softwareRenderer: () => software });
    await auto.init('auto');
    expect(auto.posted.at(-1)).toMatchObject({
      type: 'ready',
      delegate: 'CPU',
      gpuError: `WebGL is software-rendered (${software})`,
    });
    expect(
      vi.mocked(auto.deps.createLandmarker).mock.calls.map((call) => call[0].delegate),
    ).toEqual(['CPU']);

    const forced = setup({ softwareRenderer: () => software });
    await forced.init('gpu');
    expect(forced.posted.at(-1)).toMatchObject({ type: 'ready', delegate: 'GPU', gpuError: null });
  });

  it('never tries the GPU when the CPU is chosen', async () => {
    const { init, posted, deps } = setup();
    await init('cpu');
    expect(posted.at(-1)).toMatchObject({ type: 'ready', delegate: 'CPU', gpuError: null });
    expect(vi.mocked(deps.createLandmarker).mock.calls.map((call) => call[0].delegate)).toEqual([
      'CPU',
    ]);
  });

  it('falls back to the CPU when the GPU delegate fails, reporting why', async () => {
    const landmarker = fakeLandmarker();
    const createLandmarker = vi
      .fn<WorkerCoreDependencies['createLandmarker']>()
      .mockRejectedValueOnce(new Error('WebGL2 unavailable'))
      .mockResolvedValueOnce(landmarker);
    const { init, posted } = setup({ createLandmarker });
    await init();
    expect(posted.at(-1)).toMatchObject({
      type: 'ready',
      delegate: 'CPU',
      gpuError: 'WebGL2 unavailable',
    });
    // Each attempt receives its own copy of the model bytes.
    const [first, second] = createLandmarker.mock.calls.map((call) => call[0].model);
    expect(first).not.toBe(second);
    expect(Array.from(second!)).toEqual(Array.from(MODEL));
  });

  it('closes a landmarker whose init was superseded by a newer one', async () => {
    const slow = fakeLandmarker();
    const fast = fakeLandmarker();
    let finishSlow: (landmarker: Landmarker) => void = () => {};
    const createLandmarker = vi
      .fn<WorkerCoreDependencies['createLandmarker']>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishSlow = resolve;
          }),
      )
      .mockResolvedValueOnce(fast);
    const { init, posted, core } = setup({ createLandmarker });
    const first = init();
    await vi.waitFor(() => {
      expect(createLandmarker).toHaveBeenCalledOnce();
    });
    await init();
    finishSlow(slow);
    await first;
    expect(slow.close).toHaveBeenCalledOnce();
    expect(posted.filter((message) => message.type === 'ready')).toHaveLength(1);
    await core.handle({ type: 'frame', frameId: 1, timestamp: 10, bitmap: fakeBitmap() });
    expect(fast.detectForVideo).toHaveBeenCalledOnce();
    expect(slow.detectForVideo).not.toHaveBeenCalled();
  });

  it('uses only the CPU when asked to', async () => {
    const { init, posted, deps } = setup();
    await init('cpu');
    expect(vi.mocked(deps.createLandmarker)).toHaveBeenCalledOnce();
    expect(posted.at(-1)).toMatchObject({ delegate: 'CPU' });
  });

  it('reports a missing model', async () => {
    const { init, posted } = setup({
      loadModel: () => Promise.reject(new Error('The hand-tracking model is not installed.')),
    });
    await init();
    expect(posted.at(-1)).toEqual({
      type: 'error',
      stage: 'model',
      message: 'The hand-tracking model is not installed.',
    });
  });

  it('rejects a model with the wrong size or checksum', async () => {
    const wrongSize = setup({
      loadModel: () => Promise.resolve(new Uint8Array(3)),
    });
    await wrongSize.init();
    expect(wrongSize.posted.at(-1)).toMatchObject({ type: 'error', stage: 'model' });
    expect((wrongSize.posted.at(-1) as { message: string }).message).toContain('wrong size');

    const wrongHash = setup({ sha256: () => Promise.resolve('tampered') });
    await wrongHash.init();
    expect((wrongHash.posted.at(-1) as { message: string }).message).toContain('checksum');
    expect(wrongHash.deps.createLandmarker).not.toHaveBeenCalled();
  });

  it('skips frames before it is ready, closing them', async () => {
    const { core, posted } = setup();
    const bitmap = fakeBitmap();
    await core.handle({ type: 'frame', frameId: 7, timestamp: 1, bitmap });
    expect(posted).toEqual([{ type: 'skipped', frameId: 7 }]);
    expect(bitmap.closed).toHaveBeenCalledOnce();
  });

  it('detects hands, timing inference and always closing the bitmap', async () => {
    const { core, init, posted } = setup();
    await init();
    const bitmap = fakeBitmap();
    await core.handle({ type: 'frame', frameId: 1, timestamp: 100, bitmap });
    const result = posted.at(-1);
    expect(result).toMatchObject({
      type: 'result',
      frameId: 1,
      timestamp: 100,
      inferenceMs: 5,
      imageWidth: 640,
      imageHeight: 480,
    });
    expect(bitmap.closed).toHaveBeenCalledOnce();
  });

  it('makes timestamps strictly increasing for MediaPipe', async () => {
    const { core, init, landmarker } = setup();
    await init();
    for (const timestamp of [100, 100, 99, 150]) {
      await core.handle({ type: 'frame', frameId: 1, timestamp, bitmap: fakeBitmap() });
    }
    const sent = vi.mocked(landmarker.detectForVideo).mock.calls.map((call) => call[1]);
    expect(sent).toEqual([100, 101, 102, 150]);
  });

  it('switches to the CPU when GPU inference throws', async () => {
    const failing = fakeLandmarker({
      detectForVideo: vi.fn(() => {
        throw new Error('context lost');
      }),
    });
    const cpu = fakeLandmarker();
    const createLandmarker = vi
      .fn<WorkerCoreDependencies['createLandmarker']>()
      .mockResolvedValueOnce(failing)
      .mockResolvedValueOnce(cpu);
    const { core, init, posted } = setup({ createLandmarker });
    await init();
    const bitmap = fakeBitmap();
    await core.handle({ type: 'frame', frameId: 3, timestamp: 10, bitmap });
    expect(posted.slice(-2)).toEqual([
      { type: 'error', stage: 'inference', message: 'context lost', frameId: 3 },
      expect.objectContaining({ type: 'ready', delegate: 'CPU', gpuError: 'context lost' }),
    ]);
    expect(failing.close).toHaveBeenCalled();
    expect(bitmap.closed).toHaveBeenCalledOnce();
  });

  it('applies options and releases everything on dispose', async () => {
    const { core, init, landmarker, posted } = setup();
    await init();
    const options = { ...DEFAULT_TRACKER_OPTIONS, numHands: 1 as const };
    await core.handle({ type: 'options', options });
    expect(landmarker.setOptions).toHaveBeenCalledWith(options);
    await core.handle({ type: 'dispose' });
    expect(landmarker.close).toHaveBeenCalled();
    await core.handle({ type: 'frame', frameId: 9, timestamp: 1, bitmap: fakeBitmap() });
    expect(posted.at(-1)).toEqual({ type: 'skipped', frameId: 9 });
  });
});
