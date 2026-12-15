import { afterEach, describe, expect, it, vi } from 'vitest';
import { DrawingEngine } from '../engine/drawingEngine';
import { IDENTITY_SIMILARITY } from '../math/similarity';
import { CanvasRenderer } from '../render/canvasRenderer';
import type { TrackingMetrics } from '../tracking/handTrackingSession';
import { FrameMonitor } from './frameMonitor';
import {
  formatPerformanceSnapshot,
  METRIC_DEFINITIONS,
  metricValues,
  type PerformanceSnapshot,
} from './performanceReport';
import {
  BENCHMARK_SCENES,
  BenchmarkCancelled,
  benchmarkDrawing,
  formatBenchmarkReport,
  percentileOf,
  runRenderBenchmark,
  summarizeFrames,
  WARM_UP_FRAMES,
} from './renderBenchmark';

const TRACKING: TrackingMetrics = {
  cameraFps: 30,
  trackingFps: 29.6,
  inferenceMs: { p50: 21.4, p95: 30 },
  pipelineMs: { p50: 25, p95: 34 },
  captureToResultMs: { p50: 40, p95: 52 },
  gestureMs: { p50: 0.42, p95: 0.9 },
  latencyMs: { p50: 48, p95: 61 },
  latencyFrom: 'capture',
  cameraFrames: 400,
  processedFrames: 380,
  droppedFrames: 20,
  stalledFrames: 0,
  frameErrors: 0,
  lastFrameError: null,
  recordedFrames: 0,
  recordingMs: 0,
  recordingFull: false,
};

function snapshot(overrides: Partial<PerformanceSnapshot> = {}): PerformanceSnapshot {
  return {
    tracking: TRACKING,
    trackingSource: 'camera',
    frames: { fps: 60, renderMs: { p50: 1.2, p95: 3.4 }, frames: 900 },
    strokes: 1234,
    points: 56789,
    heapBytes: 48 * 1048576,
    ...overrides,
  };
}

describe('frame monitor', () => {
  it('reports the drawing rate and per-frame render time, and nothing when idle', () => {
    let now = 0;
    const monitor = new FrameMonitor(() => now);
    expect(monitor.metrics()).toEqual({ fps: 0, renderMs: null, frames: 0 });
    for (let frame = 0; frame < 30; frame += 1) {
      now += 16;
      monitor.record(frame % 10 === 0 ? 9 : 2, now);
    }
    const metrics = monitor.metrics();
    expect(metrics.fps).toBeCloseTo(62.5, 5);
    expect(metrics.renderMs).toEqual({ p50: 2, p95: 9 });
    expect(metrics.frames).toBe(30);
    now += 3000; // the canvas has been idle since
    expect(monitor.metrics().fps).toBe(0);
  });

  it('is told about every frame a canvas renderer draws', () => {
    const durations: number[] = [];
    let clock = 0;
    const renderer = new CanvasRenderer(
      document.createElement('canvas'),
      new DrawingEngine(),
      { getView: () => IDENTITY_SIMILARITY, subscribe: () => () => {} },
      {
        now: () => (clock += 2),
        onFrame: (duration) => {
          durations.push(duration);
        },
      },
    );
    renderer.resize({ cssWidth: 200, cssHeight: 100, devicePixelRatio: 1 });
    renderer.renderNow();
    expect(durations.length).toBe(2);
    expect(durations.every((duration) => duration > 0)).toBe(true);
    renderer.dispose();
  });
});

describe('performance report', () => {
  it('defines every metric it shows', () => {
    const values = metricValues(snapshot());
    expect(Object.keys(values).sort()).toEqual(METRIC_DEFINITIONS.map(({ id }) => id).sort());
    expect(METRIC_DEFINITIONS.every(({ definition }) => definition.length > 20)).toBe(true);
  });

  it('formats medians and 95th percentiles, rates and counts', () => {
    expect(metricValues(snapshot())).toMatchObject({
      camera: '30 fps',
      detection: '30 fps',
      inference: '21 ms / 30 ms',
      gesture: '0.4 ms / 0.9 ms',
      dropped: '20 (5%)',
      captureToHands: '40 ms / 52 ms',
      latency: '48 ms / 61 ms',
      render: '60 fps',
      renderTime: '1.2 ms / 3.4 ms',
      strokes: '1,234',
      points: '56,789',
      heap: '48 MB',
    });
  });

  it('shows what was not measured as such, never as a number', () => {
    const values = metricValues(
      snapshot({
        tracking: null,
        trackingSource: null,
        frames: { fps: 0, renderMs: null, frames: 0 },
        heapBytes: null,
      }),
    );
    expect(values).toMatchObject({
      camera: '—',
      inference: '—',
      latency: '—',
      render: 'idle',
      renderTime: '—',
      heap: 'not reported',
    });
    // A recording drives gestures but has no camera timings.
    const playback = metricValues(snapshot({ trackingSource: 'playback' }));
    expect(playback.camera).toBe('—');
    expect(playback.gesture).toBe('0.4 ms / 0.9 ms');
  });

  it('marks latency measured from the frame callback and copies as Markdown', () => {
    const fromFrame = snapshot({
      tracking: { ...TRACKING, captureToResultMs: null, latencyFrom: 'frame' },
    });
    expect(metricValues(fromFrame).latency).toBe('48 ms / 61 ms ¹');
    expect(metricValues(fromFrame).captureToHands).toBe('not reported');
    const text = formatPerformanceSnapshot(fromFrame, {
      userAgent: 'TestBrowser/1.0',
      details: ['Mode: canvas'],
    });
    expect(text).toContain('| Est. processing latency | 48 ms / 61 ms ¹ |');
    expect(text).toContain('Browser: TestBrowser/1.0');
    expect(text).toContain('does not report capture times');
  });
});

describe('rendering benchmark', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('generates the same drawing from the same seed', () => {
    const a = benchmarkDrawing(50, 12, 3, 7);
    const b = benchmarkDrawing(50, 12, 3, 7);
    expect(a).toEqual(b);
    expect(a.strokes).toHaveLength(50);
    expect(a.layers).toHaveLength(3);
    expect(a.strokes.every((stroke) => stroke.points.length === 12)).toBe(true);
    expect(benchmarkDrawing(50, 12, 3, 8)).not.toEqual(a);
  });

  it('summarises frame intervals and render times', () => {
    expect(percentileOf([5, 1, 3], 0.5)).toBe(3);
    expect(percentileOf([], 0.5)).toBe(0);
    const summary = summarizeFrames([0, 16, 32, 48, 98, 114], [1, 2, 3, 4, 20, 2]);
    expect(summary.frames).toBe(6);
    expect(summary.intervalP50).toBe(16);
    expect(summary.fps).toBeCloseTo(62.5, 5);
    expect(summary.intervalP95).toBe(50);
    expect(summary.slowFrames).toBeCloseTo(1 / 5, 5);
    expect(summary.renderMax).toBe(20);
  });

  function manualFrames() {
    let time = 0;
    let queue: (() => void)[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      queue.push(() => {
        callback(time);
      });
      return queue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    return {
      now: () => time,
      /** Runs animation frames, 16 ms apart, until `promise` settles. */
      async pump<T>(promise: Promise<T>): Promise<T> {
        let settled = false;
        const done = () => {
          settled = true;
        };
        promise.then(done, done);
        while (!settled) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          time += 16;
          const due = queue;
          queue = [];
          for (const callback of due) {
            callback();
          }
        }
        return promise;
      },
    };
  }

  const small = BENCHMARK_SCENES.map((scene) => ({
    ...scene,
    contents: () => benchmarkDrawing(20, 8, 2, 3),
  }));

  it('runs every scene on its own canvas, one renderer frame per step', async () => {
    const frames = manualFrames();
    const progress: number[] = [];
    const results = await frames.pump(
      runRenderBenchmark({
        canvas: document.createElement('canvas'),
        devicePixelRatio: 1,
        scenes: small,
        frames: 12,
        now: frames.now,
        onProgress: (done) => {
          progress.push(done);
        },
      }),
    );
    expect(results.map((result) => result.id)).toEqual([
      'live-pen',
      'live-pencil',
      'live-eraser',
      'zoom-pan',
    ]);
    for (const result of results) {
      expect(result.frames).toBe(12);
      expect(result.fps).toBeCloseTo(62.5, 5);
      expect(result.slowFrames).toBe(0);
    }
    expect(progress.at(-1)).toBe(4 * (12 + WARM_UP_FRAMES));
    const report = formatBenchmarkReport({
      environment: {
        userAgent: 'TestBrowser/1.0',
        devicePixelRatio: 1,
        canvasPixels: { width: 960, height: 540 },
        cpuThreads: 8,
        gpu: null,
        date: '2026-12-15',
      },
      scenes: results,
    });
    expect(report).toContain('| Drawing a pen stroke (1,500 strokes) |');
    expect(report).toContain('GPU (WebGL): not reported');
  });

  it('can be cancelled', async () => {
    const frames = manualFrames();
    const abort = new AbortController();
    const run = runRenderBenchmark({
      canvas: document.createElement('canvas'),
      devicePixelRatio: 1,
      scenes: small,
      frames: 12,
      now: frames.now,
      signal: abort.signal,
      onProgress: (done) => {
        if (done === 5) {
          abort.abort();
        }
      },
    });
    await expect(frames.pump(run)).rejects.toBeInstanceOf(BenchmarkCancelled);
  });
});
