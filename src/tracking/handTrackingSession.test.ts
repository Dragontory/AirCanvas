import { describe, expect, it } from 'vitest';
import { LandmarkRecorder } from '../hands/recording';
import { fakeTrackingEnvironment, settle } from '../test/fakeTracking';
import { syntheticHand, translateHand } from '../test/syntheticHand';
import { HandTrackingSession } from './handTrackingSession';
import type { FrameScheduler } from './recordingPlayer';

function setup() {
  const environment = fakeTrackingEnvironment();
  const session = new HandTrackingSession(environment.deps);
  return { ...environment, session };
}

async function startLive() {
  const context = setup();
  await context.session.startCamera();
  await settle();
  return context;
}

/** Emits a camera frame and lets the fake worker answer it. */
async function frame(context: Awaited<ReturnType<typeof startLive>>, ms = 33) {
  context.frameSources.at(-1)!.emit(context.advance(ms));
  await settle();
}

describe('HandTrackingSession: camera and tracker', () => {
  it('starts the camera and loads the tracker in parallel', async () => {
    const { session, workers } = await startLive();
    const state = session.store.getState();
    expect(workers).toHaveLength(1);
    expect(workers[0]!.messages('init')[0]).toMatchObject({
      delegate: 'auto',
      options: { numHands: 2 },
      assets: {
        modelUrl: 'http://localhost:5173/models/hand_landmarker.task',
        wasmLoaderUrl: 'http://localhost:5173/mediapipe/vision_wasm_module_internal.js',
      },
    });
    expect(state.camera.status).toBe('live');
    expect(state.tracker.status).toBe('ready');
    expect(state.source).toBe('camera');
    expect(state.previewVisible).toBe(true);
    expect(state.stream).not.toBeNull();
  });

  it('turns tracker results into analysed hands with stable ids', async () => {
    const context = await startLive();
    const ids: number[] = [];
    for (let index = 0; index < 5; index += 1) {
      await frame(context);
      const latest = context.session.frame.get();
      expect(latest?.source).toBe('camera');
      ids.push(latest!.hands[0]!.tracked.id);
    }
    expect(ids).toEqual([1, 1, 1, 1, 1]);
    const hand = context.session.frame.get()!.hands[0]!;
    expect(hand.analysis.fingers.index.extended).toBe(true);
    expect(hand.analysis.palmFacing).toBeGreaterThan(0.9);
  });

  it('attaches a smoothed cursor (index fingertip) to every analysed hand', async () => {
    const context = await startLive();
    const worker = context.workers[0]!;
    for (let index = 0; index < 5; index += 1) {
      worker.nextHands = [translateHand(syntheticHand(), index * 0.01, 0)];
      await frame(context);
    }
    const cursor = context.session.frame.get()!.hands[0]!.cursor;
    expect(cursor.rawTrail).toHaveLength(5);
    expect(cursor.filteredTrail).toHaveLength(5);
    // The default One Euro filter trails a moving fingertip slightly.
    expect(cursor.filtered.x).toBeLessThan(cursor.raw.x);
    expect(cursor.filtered.x).toBeGreaterThan(cursor.rawTrail[0]!.x);
  });

  it('restarts every cursor filter when the smoothing settings change', async () => {
    const context = await startLive();
    const worker = context.workers[0]!;
    worker.nextHands = [syntheticHand()];
    await frame(context);
    worker.nextHands = [translateHand(syntheticHand(), 0.05, 0)];
    await frame(context);
    expect(context.session.frame.get()!.hands[0]!.cursor.filtered.x).not.toBeCloseTo(
      context.session.frame.get()!.hands[0]!.cursor.raw.x,
      6,
    );
    context.session.setSmoothing({ kind: 'ema', strength: 0.3 });
    expect(context.session.store.getState().preferences.smoothing).toEqual({
      kind: 'ema',
      strength: 0.3,
    });
    await frame(context);
    const cursor = context.session.frame.get()!.hands[0]!.cursor;
    expect(cursor.filtered.x).toBeCloseTo(cursor.raw.x, 12);
    expect(cursor.rawTrail).toHaveLength(1);
    context.session.setSmoothing({ strength: 0.9 });
    expect(context.session.store.getState().preferences.smoothing.kind).toBe('ema');
    context.session.setShowCursorTrails(false);
    expect(context.session.store.getState().preferences.showCursorTrails).toBe(false);
  });

  it('drops frames while the tracker is busy, and reports timings', async () => {
    const context = await startLive();
    const worker = context.workers[0]!;
    worker.autoReply = false;
    await frame(context); // in flight
    await frame(context); // dropped
    await frame(context); // dropped
    let metrics = context.session.metrics();
    expect(metrics.droppedFrames).toBe(2);
    expect(metrics.cameraFrames).toBe(3);
    worker.autoReply = true;
    const pending = worker.messages('frame').at(-1)!;
    worker.reply({
      type: 'result',
      frameId: pending.frameId,
      timestamp: pending.timestamp,
      inferenceMs: 11,
      imageWidth: 1280,
      imageHeight: 720,
      hands: [],
    });
    metrics = context.session.metrics();
    expect(metrics.processedFrames).toBe(1);
    expect(metrics.inferenceMs).toEqual({ p50: 11, p95: 11 });
    expect(metrics.pipelineMs!.p50).toBe(66); // received at 33, answered at 99
    expect(metrics.captureToResultMs).toBeNull();
  });

  it('times gesture processing and estimates processing latency at the next frame', async () => {
    const environment = fakeTrackingEnvironment();
    const frames: (() => void)[] = [];
    const session = new HandTrackingSession({
      ...environment.deps,
      requestFrame: (callback) => {
        frames.push(callback);
      },
    });
    const context = { ...environment, session };
    await session.startCamera();
    await settle();
    // Whatever reacts to a published frame (hand input, tool sessions) counts as gesture time.
    session.frame.subscribe(() => {
      context.advance(3);
    });
    context.frameSources.at(-1)!.emit(context.advance(33));
    await settle();
    let metrics = session.metrics();
    expect(metrics.gestureMs).toEqual({ p50: 3, p95: 3 });
    expect(metrics.latencyMs).toBeNull(); // waiting for the next animation frame
    expect(frames).toHaveLength(1);
    // A second result before that frame is not measured (one probe at a time).
    context.frameSources.at(-1)!.emit(context.advance(33));
    await settle();
    expect(frames).toHaveLength(1);
    context.advance(5);
    frames.shift()!();
    metrics = session.metrics();
    // No capture time in this fake, so it is measured from the frame callback. The fake worker
    // answers at once (0 ms before the result); the animation frame came 44 ms after the first
    // result: its 3 ms of gestures, the next camera frame (33 + 3 ms), then 5 ms more.
    expect(metrics.latencyFrom).toBe('frame');
    expect(metrics.pipelineMs!.p50).toBe(0);
    expect(metrics.latencyMs).toEqual({ p50: 44, p95: 44 });
  });

  it('starts a fresh timing history when the tracker restarts', async () => {
    const context = await startLive();
    await frame(context);
    await frame(context);
    expect(context.session.metrics().inferenceMs).not.toBeNull();
    context.session.setDelegate('cpu');
    await settle();
    const metrics = context.session.metrics();
    expect(context.session.store.getState().tracker.status).toBe('ready');
    expect(metrics.inferenceMs).toBeNull();
    expect(metrics.pipelineMs).toBeNull();
    // Camera-level counters continue.
    expect(metrics.cameraFrames).toBe(2);
  });

  it('does not count frames that arrive while the model is loading as drops', async () => {
    const context = setup();
    await context.session.startCamera();
    context.frameSources[0]!.emit(1); // tracker reply not processed yet
    expect(context.session.metrics().droppedFrames).toBe(0);
  });

  it('stopping the camera clears the frame and stops the frame source', async () => {
    const context = await startLive();
    await frame(context);
    context.session.stopCamera();
    expect(context.session.frame.get()).toBeNull();
    expect(context.frameSources[0]!.stopped).toBe(true);
    expect(context.session.store.getState()).toMatchObject({ source: null, stream: null });
    expect(context.mediaDevices.streams[0]!.track.stopped).toBe(true);
  });

  it('keeps the model loaded across camera restarts', async () => {
    const context = await startLive();
    context.session.stopCamera();
    await context.session.startCamera();
    await settle();
    expect(context.workers).toHaveLength(1);
  });

  it('restarts the camera with a newly selected device or resolution', async () => {
    const context = await startLive();
    context.mediaDevices.cameras.push({ deviceId: 'cam-2', label: 'USB camera' });
    context.session.selectDevice('cam-2');
    await settle();
    expect(context.session.store.getState().camera.settings?.label).toBe('USB camera');
    context.session.setResolution('480p');
    await settle();
    expect(context.session.store.getState().camera.settings?.width).toBe(640);
    expect(context.frameSources).toHaveLength(3);
  });

  it('applies max hands to the running tracker and restarts it for a new delegate', async () => {
    const context = await startLive();
    context.session.setMaxHands(1);
    expect(context.workers[0]!.messages('options')[0]!.options.numHands).toBe(1);
    context.session.setDelegate('cpu');
    expect(context.workers).toHaveLength(2);
    expect(context.workers[0]!.terminated).toBe(true);
    expect(context.workers[1]!.messages('init')[0]!.delegate).toBe('cpu');
  });

  it('reports a missing model, and can retry', async () => {
    const context = setup();
    const original = context.deps.createWorker;
    let first = true;
    context.deps.createWorker = () => {
      const worker = original();
      if (first) {
        (worker as unknown as { initError: string }).initError = 'not installed';
        first = false;
      }
      return worker;
    };
    const session = new HandTrackingSession(context.deps);
    await session.startCamera();
    await settle();
    expect(session.store.getState().tracker).toMatchObject({
      status: 'error',
      error: 'not installed',
    });
    session.retryTracker();
    await settle();
    expect(session.store.getState().tracker.status).toBe('ready');
  });

  it('counts requests the worker refused to send', async () => {
    const context = await startLive();
    context.workers[0]!.reply({ type: 'network-blocked', url: 'https://example.com/log' });
    expect(context.session.store.getState()).toMatchObject({
      blockedRequests: 1,
      lastBlockedUrl: 'https://example.com/log',
    });
  });

  it('reports a camera disconnect', async () => {
    const context = await startLive();
    context.mediaDevices.streams[0]!.track.end();
    expect(context.session.store.getState().camera.error?.kind).toBe('disconnected');
    expect(context.session.store.getState().source).toBeNull();
  });
});

describe('HandTrackingSession: recording and playback', () => {
  it('records analysed camera frames and returns the recording', async () => {
    const context = await startLive();
    context.session.startRecording();
    expect(context.session.store.getState().recording).toBe(true);
    for (let index = 0; index < 4; index += 1) {
      await frame(context);
    }
    expect(context.session.metrics().recordedFrames).toBe(4);
    const recording = context.session.stopRecording()!;
    expect(recording.frames).toHaveLength(4);
    expect(recording.source).toBe('camera');
    expect(recording.tracker).toEqual({
      model: 'hand_landmarker.task (float16 v1)',
      delegate: 'GPU',
      numHands: 2,
    });
    expect(context.session.store.getState().recording).toBe(false);
  });

  it('ends a recording when the camera stops', async () => {
    const context = await startLive();
    context.session.startRecording();
    await frame(context);
    context.session.stopCamera();
    expect(context.session.store.getState().recording).toBe(false);
  });

  it('only records from the camera', () => {
    const { session } = setup();
    session.startRecording();
    expect(session.store.getState().recording).toBe(false);
  });

  it('plays a recording through the same analysis path, replacing the camera', async () => {
    const context = await startLive();
    const recorder = new LandmarkRecorder();
    recorder.start({ source: 'synthetic', tracker: { model: 't', delegate: null, numHands: 2 } });
    [0, 33, 66].forEach((timestamp) =>
      recorder.add({
        timestamp,
        imageWidth: 640,
        imageHeight: 480,
        hands: [syntheticHand(), syntheticHand({ handedness: 'left', wrist: { x: 0.2, y: 0.7 } })],
      }),
    );
    const recording = recorder.stop()!;

    let clock = 0;
    let pending: (() => void) | null = null;
    const scheduler: FrameScheduler = {
      now: () => clock,
      request: (callback) => {
        pending = callback;
        return 1;
      },
      cancel: () => {
        pending = null;
      },
    };
    const session = new HandTrackingSession({ ...context.deps, playbackScheduler: scheduler });
    await session.startCamera();
    session.playRecording(recording, 'two-hands.json');
    expect(session.store.getState()).toMatchObject({
      source: 'playback',
      playback: { name: 'two-hands.json', frames: 3, durationMs: 66 },
    });
    expect(session.store.getState().camera.status).toBe('off');
    clock += 1;
    (pending as (() => void) | null)?.();
    const played = session.frame.get()!;
    expect(played.source).toBe('playback');
    expect(played.hands.map((hand) => hand.tracked.handedness)).toEqual(['right', 'left']);

    session.stopPlayback();
    expect(session.store.getState()).toMatchObject({ source: null, playback: null });
    expect(session.frame.get()).toBeNull();
  });
});
