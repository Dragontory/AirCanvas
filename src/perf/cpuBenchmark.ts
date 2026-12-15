import { DrawingEngine } from '../engine/drawingEngine';
import { DEFAULT_REGION } from '../gestures/interactionRegion';
import { HandInputController } from '../input/handInput';
import { IDENTITY_SIMILARITY } from '../math/similarity';
import { exampleProject } from '../replay/exampleDrawing';
import { buildReplayScript } from '../replay/replayScript';
import { ReplayPlayer } from '../replay/replayPlayer';
import { parseProjectJson, serializeProject, type Project } from '../project/projectFormat';
import { recognizeShape } from '../recognition/shapeRecognition';
import { syntheticShape } from '../recognition/syntheticStrokes';
import { mulberry32 } from '../math/random';
import { gestureRecording } from '../test/gesturePlayback';
import { fakeTrackingEnvironment } from '../test/fakeTracking';
import type { SequenceStep } from '../test/gestureFixtures';
import { HandTrackingSession } from '../tracking/handTrackingSession';
import type { FrameScheduler } from '../tracking/recordingPlayer';
import { benchmarkDrawing, percentileOf } from './renderBenchmark';

/**
 * CPU timings of the main-thread work that does not need a browser: the hand pipeline after
 * inference, shape recognition, saving and opening projects, and replay seeking. Run by
 * `npm run bench:cpu` in Node (V8, the engine Chrome and Edge use), which writes
 * `docs/benchmarks/cpu-timing.md`. Unlike the other benchmarks these are wall-clock times: they
 * differ between runs and machines, and the file records one measured run. Not part of the app
 * bundle.
 */

export interface TimingRow {
  readonly operation: string;
  readonly workload: string;
  readonly unit: string;
  readonly p50: number;
  readonly p95: number;
  readonly samples: number;
}

/** Times `run` `count` times after `warmUp` untimed runs; returns per-run milliseconds. */
function time(run: () => void, count: number, warmUp = Math.ceil(count / 5)): number[] {
  for (let index = 0; index < warmUp; index += 1) {
    run();
  }
  const times: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const start = performance.now();
    run();
    times.push(performance.now() - start);
  }
  return times;
}

function row(
  operation: string,
  workload: string,
  unit: string,
  times: readonly number[],
): TimingRow {
  return {
    operation,
    workload,
    unit,
    p50: percentileOf(times, 0.5),
    p95: percentileOf(times, 0.95),
    samples: times.length,
  };
}

const PEN = { brush: 'pen', color: '#f4f4f5', width: 4, opacity: 1 } as const;
const ERASER = { brush: 'eraser', color: '#000000', width: 24, opacity: 1 } as const;

/** Hand drawing with one hand, then two-hand zooming: 30 fps synthetic tracker frames. */
const DRAWING_SEQUENCE: readonly SequenceStep[] = [
  { pose: 'point', durationMs: 500, from: { x: 0.5, y: 0.75 } },
  { pose: 'pinch', durationMs: 2000, to: { x: 0.62, y: 0.6 } },
  { pose: 'point', durationMs: 400 },
  { pose: 'pinch', durationMs: 2000, to: { x: 0.45, y: 0.7 } },
  { pose: 'point', durationMs: 400 },
];

const TWO_HAND_SEQUENCE: readonly SequenceStep[] = [
  {
    pose: 'point',
    durationMs: 500,
    from: { x: 0.6, y: 0.75 },
    second: { pose: 'point', from: { x: 0.4, y: 0.75 } },
  },
  {
    pose: 'pinch',
    durationMs: 2500,
    to: { x: 0.7, y: 0.7 },
    second: { pose: 'pinch', from: { x: 0.4, y: 0.75 }, to: { x: 0.3, y: 0.7 } },
  },
];

/**
 * Plays a synthetic sequence through the real tracking session and hand input (as the canvas
 * does) and returns the main-thread time of each frame, from the tracker result to the end of
 * the canvas's response.
 */
function handPipelineTimes(
  steps: readonly SequenceStep[],
  repeats: number,
  check: (result: { strokes: number; viewChanged: boolean }) => boolean,
): number[] {
  const times: number[] = [];
  for (let repeat = 0; repeat < repeats; repeat += 1) {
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
    const session = new HandTrackingSession({
      ...fakeTrackingEnvironment().deps,
      playbackScheduler: scheduler,
    });
    const engine = new DrawingEngine();
    let view = IDENTITY_SIMILARITY;
    const controller = new HandInputController({
      context: {
        engine,
        view: {
          getView: () => view,
          panBy: () => undefined,
          zoomBy: () => undefined,
          rotateBy: () => undefined,
        },
      },
      getTool: () => 'pen',
      getStyle: () => PEN,
      getEraserStyle: () => ERASER,
      getEraserMode: () => 'pixel',
      getViewport: () => ({ width: 1280, height: 720 }),
      setView: (next) => {
        view = next;
      },
      getBrushSize: () => 4,
      setBrushSize: () => undefined,
      menu: { root: () => [], activate: () => undefined },
      canClear: () => false,
      clear: () => undefined,
      setMode: (mode) => {
        session.setControlMode(mode);
      },
    });
    session.frame.subscribe((frame) => {
      controller.update(frame, { mirror: true, region: DEFAULT_REGION, twoHandRotation: true });
    });
    const recording = gestureRecording(steps);
    session.playRecording(recording, 'benchmark.json');
    for (const frame of recording.frames) {
      clock = frame.t + 0.5;
      const run = pending as (() => void) | null;
      pending = null;
      const start = performance.now();
      run?.();
      times.push(performance.now() - start);
    }
    session.stopPlayback();
    // Make sure the workload did what it is meant to (drew, or moved the view).
    if (
      !check({ strokes: engine.document.strokes.length, viewChanged: view !== IDENTITY_SIMILARITY })
    ) {
      throw new Error('The synthetic hand sequence did not produce the expected canvas actions');
    }
  }
  return times;
}

function largeProject(strokes: number, samples: number): Project {
  const base = exampleProject();
  const contents = benchmarkDrawing(strokes, samples, 3, 5);
  return {
    ...base,
    name: 'Benchmark',
    layers: contents.layers,
    activeLayerId: contents.layers[0]!.id,
    strokes: contents.strokes,
  };
}

export function runCpuBenchmark(): TimingRow[] {
  const rows: TimingRow[] = [];

  rows.push(
    row(
      'Hand pipeline, one hand drawing',
      '5.3 s of 30 fps frames, 20 runs',
      'per frame',
      handPipelineTimes(DRAWING_SEQUENCE, 20, ({ strokes }) => strokes === 2),
    ),
    row(
      'Hand pipeline, two hands zooming',
      '3 s of 30 fps frames, 20 runs',
      'per frame',
      handPipelineTimes(TWO_HAND_SEQUENCE, 20, ({ viewChanged }) => viewChanged),
    ),
  );

  const random = mulberry32(42);
  const kinds = ['line', 'circle', 'ellipse', 'rectangle', 'triangle', 'polygon'] as const;
  const shapes = Array.from({ length: 120 }, (_, index) =>
    syntheticShape(kinds[index % kinds.length]!, 120 + random() * 200, random() * 3, 0.01, index),
  );
  let next = 0;
  rows.push(
    row(
      'Shape recognition',
      `${shapes.length} synthetic hand-drawn shapes, 120–320 units`,
      'per stroke',
      time(() => {
        recognizeShape(shapes[next++ % shapes.length]!, { sensitivity: 'medium', minSize: 24 });
      }, 600),
    ),
  );

  const project = largeProject(5000, 100);
  const json = serializeProject(project);
  rows.push(
    row(
      'Save a project (serialise)',
      `5,000 strokes × 100 samples (${(json.length / 1048576).toFixed(1)} MB JSON)`,
      'per save',
      time(() => {
        serializeProject(project);
      }, 15),
    ),
    row(
      'Open a project (parse and validate)',
      '5,000 strokes × 100 samples',
      'per open',
      time(() => {
        parseProjectJson(json);
      }, 15),
    ),
  );

  const example = exampleProject();
  const exampleJson = serializeProject(example);
  rows.push(
    row(
      'Open the example drawing (incl. timeline check)',
      '18 strokes, 29 timeline events',
      'per open',
      time(() => {
        parseProjectJson(exampleJson);
      }, 200),
    ),
  );
  const script = buildReplayScript(example.timeline!, { skipIdle: true });
  const player = new ReplayPlayer(script);
  const seekRandom = mulberry32(7);
  rows.push(
    row(
      'Replay seek to a random time',
      'example drawing, checkpoints every 64 steps',
      'per seek',
      time(() => {
        player.seek(seekRandom() * script.duration);
      }, 400),
    ),
  );
  player.dispose();
  return rows;
}

export interface CpuEnvironment {
  readonly cpu: string;
  readonly threads: number;
  readonly memoryGb: number;
  readonly platform: string;
  readonly node: string;
  readonly date: string;
}

const ms = (value: number): string =>
  value < 0.1 ? `${(value * 1000).toFixed(0)} µs` : `${value.toFixed(value < 10 ? 2 : 1)} ms`;

export function renderCpuBenchmark(
  rows: readonly TimingRow[],
  environment: CpuEnvironment,
): string {
  const lines = [
    '# CPU timing benchmark',
    '',
    '<!-- Written by `npm run bench:cpu` (scripts/bench-cpu.mjs). Wall-clock timings of one run. -->',
    '',
    `Measured ${environment.date} with Node ${environment.node} on ${environment.platform},`,
    `${environment.cpu} (${environment.threads} threads), ${environment.memoryGb} GB RAM.`,
    '',
    'These are **wall-clock times of one run on one machine**, not guarantees: they vary between',
    'runs and between machines (over three runs on this machine the medians moved by under 10%,',
    'the 95th percentiles by up to 50%). Rerun `npm run bench:cpu` to measure',
    'yours. Node runs the same V8 engine as Chrome and Edge but without a page, rendering or',
    'garbage from the UI, so the browser adds overhead; rendering itself is measured by the',
    'in-app rendering benchmark instead (see [performance.md](../performance.md)).',
    '',
    '| Operation | Workload | Unit | Median | p95 | Samples |',
    '| --- | --- | --- | ---: | ---: | ---: |',
    ...rows.map(
      (entry) =>
        `| ${entry.operation} | ${entry.workload} | ${entry.unit} | ${ms(entry.p50)} | ${ms(entry.p95)} | ${entry.samples.toLocaleString('en')} |`,
    ),
    '',
    '- **Hand pipeline** is what the performance panel calls _gesture processing_: hand identity,',
    '  hand model, cursor filters, gesture state machines, the two-hand coordinator and the hand',
    '  input controller (tool sessions, stroke conditioning) for one tracker result. Inference is',
    '  not included; it runs in the worker and is measured in the browser.',
    '- Synthetic hands from `src/test/gestureFixtures.ts`; seeded strokes and drawings.',
    '',
  ];
  return lines.join('\n');
}
