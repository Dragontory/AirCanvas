import type { TrackingMetrics } from '../tracking/handTrackingSession';
import type { Percentiles } from '../tracking/stats';
import type { FrameMetrics } from './frameMonitor';

/**
 * The developer performance panel's metrics: one definition each (shown in the panel and in
 * `docs/performance.md`), and the snapshot the panel shows or copies.
 */

export type MetricId =
  | 'camera'
  | 'detection'
  | 'inference'
  | 'gesture'
  | 'dropped'
  | 'frameToHands'
  | 'captureToHands'
  | 'latency'
  | 'render'
  | 'renderTime'
  | 'strokes'
  | 'points'
  | 'heap';

export interface MetricDefinition {
  readonly id: MetricId;
  readonly label: string;
  readonly definition: string;
}

export const METRIC_DEFINITIONS: readonly MetricDefinition[] = [
  {
    id: 'camera',
    label: 'Camera',
    definition: 'New camera frames per second, counted by the video frame callback.',
  },
  {
    id: 'detection',
    label: 'Hand detection',
    definition:
      'Tracker results per second. Lower than the camera rate when frames are skipped because the previous one is still being processed.',
  },
  {
    id: 'inference',
    label: 'Inference',
    definition: 'Time MediaPipe spends on one frame (detectForVideo), measured inside the worker.',
  },
  {
    id: 'gesture',
    label: 'Gesture processing',
    definition:
      'Main-thread time from a tracker result to the end of the canvas response: hand identity, hand model, cursor filters, gesture state machines, two-hand rules and hand input.',
  },
  {
    id: 'dropped',
    label: 'Dropped frames',
    definition:
      'Camera frames skipped because one was already being tracked (latest frame wins), as a share of all camera frames.',
  },
  {
    id: 'frameToHands',
    label: 'Frame → hands',
    definition:
      'From the video frame callback to the tracker result back on the main thread: copying the frame, transfer to the worker, waiting and inference.',
  },
  {
    id: 'captureToHands',
    label: 'Capture → hands',
    definition:
      'From the capture time the browser reports for the frame to the tracker result (Chromium only).',
  },
  {
    id: 'latency',
    label: 'Est. processing latency',
    definition:
      'From capture (or the frame callback when no capture time is reported) to the first animation frame after the result was applied. Not end-to-end: camera exposure and driver buffering before capture, and compositing and display afterwards, are not included.',
  },
  {
    id: 'render',
    label: 'Canvas rendering',
    definition:
      'Frames the visible canvas (2D or 3D) drew in the last second. The canvas draws on demand, so this is 0 while nothing changes.',
  },
  {
    id: 'renderTime',
    label: 'Render time',
    definition:
      'Main-thread time to draw one canvas frame (JavaScript and canvas commands). GPU work and compositing happen later and are not included.',
  },
  { id: 'strokes', label: 'Strokes', definition: 'Strokes in the drawing shown (2D or 3D).' },
  {
    id: 'points',
    label: 'Points',
    definition: 'Samples stored in those strokes (shapes count their outline samples).',
  },
  {
    id: 'heap',
    label: 'JS heap',
    definition:
      'JavaScript heap in use, as Chromium reports it (performance.memory, rounded by the browser). Not available in other browsers.',
  },
];

export interface PerformanceSnapshot {
  /** Null when neither a camera nor a recording is running. */
  readonly tracking: TrackingMetrics | null;
  readonly trackingSource: 'camera' | 'playback' | null;
  readonly frames: FrameMetrics;
  readonly strokes: number;
  readonly points: number;
  /** Bytes, or null when the browser does not report it. */
  readonly heapBytes: number | null;
}

export type MetricValue = { readonly text: string; readonly title?: string };

const fps = (value: number): string =>
  value > 0 ? `${value.toFixed(value < 10 ? 1 : 0)} fps` : '—';

const ms = (value: number): string => `${value.toFixed(value < 10 ? 1 : 0)} ms`;

const spread = (value: Percentiles | null): string =>
  value === null ? '—' : `${ms(value.p50)} / ${ms(value.p95)}`;

/** The panel's text for each metric. Timings are "median / 95th percentile". */
export function metricValues(snapshot: PerformanceSnapshot): Record<MetricId, string> {
  const { tracking, frames } = snapshot;
  const camera = snapshot.trackingSource === 'camera' ? tracking : null;
  return {
    camera: camera === null ? '—' : fps(camera.cameraFps),
    detection: camera === null ? '—' : fps(camera.trackingFps),
    inference: spread(camera?.inferenceMs ?? null),
    gesture: spread(tracking?.gestureMs ?? null),
    dropped:
      camera === null || camera.cameraFrames === 0
        ? '—'
        : `${camera.droppedFrames.toLocaleString('en')} (${((camera.droppedFrames / camera.cameraFrames) * 100).toFixed(0)}%)`,
    frameToHands: spread(camera?.pipelineMs ?? null),
    captureToHands:
      camera === null
        ? '—'
        : camera.captureToResultMs === null
          ? 'not reported'
          : spread(camera.captureToResultMs),
    latency:
      (camera?.latencyMs ?? null) === null
        ? '—'
        : `${spread(camera?.latencyMs ?? null)}${camera?.latencyFrom === 'frame' ? ' ¹' : ''}`,
    render: frames.fps > 0 ? fps(frames.fps) : 'idle',
    renderTime: spread(frames.renderMs),
    strokes: snapshot.strokes.toLocaleString('en'),
    points: snapshot.points.toLocaleString('en'),
    heap:
      snapshot.heapBytes === null
        ? 'not reported'
        : `${(snapshot.heapBytes / 1048576).toFixed(0)} MB`,
  };
}

/** The current values as a Markdown table, for bug reports and `docs/performance.md`. */
export function formatPerformanceSnapshot(
  snapshot: PerformanceSnapshot,
  context: { readonly userAgent: string; readonly details: readonly string[] },
): string {
  const values = metricValues(snapshot);
  const lines = [
    '| Metric | Value (median / p95) |',
    '| --- | --- |',
    ...METRIC_DEFINITIONS.map(({ id, label }) => `| ${label} | ${values[id]} |`),
    '',
    `Browser: ${context.userAgent}`,
    ...context.details,
  ];
  if (snapshot.tracking?.latencyFrom === 'frame') {
    lines.push('¹ Measured from the frame callback: this browser does not report capture times.');
  }
  return lines.join('\n');
}
