import { DrawingEngine } from '../engine/drawingEngine';
import type { DocumentContents } from '../engine/document';
import { createLayer, type BrushKind, type Layer, type Stroke } from '../engine/types';
import { mulberry32 } from '../math/random';
import { IDENTITY_SIMILARITY, type Similarity } from '../math/similarity';
import { CanvasRenderer, type ViewSource } from '../render/canvasRenderer';

/**
 * The rendering benchmark: fixed, seeded workloads drawn by the real `CanvasRenderer` on a
 * canvas of its own, frame by frame at the display's rate, so anyone can measure their own
 * browser and hardware the same way. Nothing touches the open drawing. See
 * `docs/performance.md` for what each number means.
 */

/** Size of the benchmark canvas in CSS pixels (scaled by the device pixel ratio). */
export const BENCHMARK_SIZE = { width: 960, height: 540 } as const;
/** Frames measured per scene, after the warm-up frames. */
export const BENCHMARK_FRAMES = 240;
/** Frames excluded from the statistics at the start of each scene (caches, JIT warm-up). */
export const WARM_UP_FRAMES = 10;
/** A frame interval longer than this is below 30 fps. */
export const SLOW_FRAME_MS = 1000 / 30 + 1;

export type BenchmarkSceneId = 'live-pen' | 'live-pencil' | 'live-eraser' | 'zoom-pan';

export interface BenchmarkScene {
  readonly id: BenchmarkSceneId;
  readonly title: string;
  readonly description: string;
  readonly strokes: number;
  readonly samples: number;
}

export interface SceneResult extends BenchmarkScene {
  /** Frames measured (after warm-up). */
  readonly frames: number;
  /** Duration of the first frame after loading the drawing (includes building the caches). */
  readonly firstFrameMs: number;
  /** Frames per second from the median interval between drawn frames. */
  readonly fps: number;
  readonly intervalP50: number;
  readonly intervalP95: number;
  /** Main-thread time per frame inside the renderer. */
  readonly renderP50: number;
  readonly renderP95: number;
  readonly renderMax: number;
  /** Share of intervals longer than {@link SLOW_FRAME_MS} (below 30 fps). */
  readonly slowFrames: number;
  /** Full re-rasterisations of the layer caches during the measured frames. */
  readonly cacheRebuilds: number;
}

export interface BenchmarkEnvironment {
  readonly userAgent: string;
  readonly devicePixelRatio: number;
  readonly canvasPixels: { readonly width: number; readonly height: number };
  readonly cpuThreads: number | null;
  readonly gpu: string | null;
  readonly date: string;
}

export interface BenchmarkReport {
  readonly environment: BenchmarkEnvironment;
  readonly scenes: readonly SceneResult[];
}

interface SceneDefinition extends BenchmarkScene {
  /** The drawing loaded before the scene starts. */
  readonly contents: () => DocumentContents;
  /** Changes for frame `index` (0-based, warm-up included). */
  readonly step: (index: number, context: SceneContext) => void;
}

interface SceneContext {
  readonly engine: DrawingEngine;
  readonly view: BenchmarkView;
}

/** A view the benchmark moves itself. */
class BenchmarkView implements ViewSource {
  private view: Similarity = IDENTITY_SIMILARITY;
  private readonly listeners = new Set<() => void>();

  getView(): Similarity {
    return this.view;
  }

  set(view: Similarity): void {
    this.view = view;
    for (const listener of this.listeners) {
      listener();
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

const PALETTE = ['#f4f4f5', '#f26b5b', '#4ea8f5', '#f5c542', '#5bd49a', '#b07cf5'];

/**
 * A seeded drawing of `count` wavy strokes of `samples` samples each, spread over the canvas
 * (`width` × `height` world units) on `layerCount` layers. Same seed, same drawing.
 */
export function benchmarkDrawing(
  count: number,
  samples: number,
  layerCount: number,
  seed: number,
  width: number = BENCHMARK_SIZE.width,
  height: number = BENCHMARK_SIZE.height,
): DocumentContents {
  const random = mulberry32(seed);
  const layers: Layer[] = Array.from({ length: layerCount }, (_, index) =>
    createLayer(`bench-layer-${index + 1}`, `Layer ${index + 1}`),
  );
  const brushes: readonly BrushKind[] = ['pen', 'pen', 'marker', 'pencil', 'highlighter'];
  const strokes: Stroke[] = [];
  for (let index = 0; index < count; index += 1) {
    const x0 = random() * width;
    const y0 = random() * height;
    const length = 60 + random() * 260;
    const angle = random() * Math.PI * 2;
    const wave = 6 + random() * 24;
    const points = [];
    for (let sample = 0; sample < samples; sample += 1) {
      const u = sample / Math.max(1, samples - 1);
      const along = u * length;
      const across = Math.sin(u * Math.PI * 4 + index) * wave;
      points.push({
        x: x0 + Math.cos(angle) * along - Math.sin(angle) * across,
        y: y0 + Math.sin(angle) * along + Math.cos(angle) * across,
        t: sample * 8,
        pressure: 0.5,
      });
    }
    strokes.push({
      id: `bench-${index}`,
      layerId: layers[index % layerCount]!.id,
      brush: brushes[index % brushes.length]!,
      color: PALETTE[index % PALETTE.length]!,
      width: 2 + random() * 10,
      opacity: 1,
      startedAt: index * 1000,
      points,
    });
  }
  return { layers, strokes };
}

/** Point `index` of the live stroke: a Lissajous curve across the canvas, 2 samples a frame. */
function livePoint(index: number): { x: number; y: number; t: number; pressure: number } {
  const u = index / 120;
  return {
    x: BENCHMARK_SIZE.width / 2 + Math.sin(u * 3) * BENCHMARK_SIZE.width * 0.4,
    y: BENCHMARK_SIZE.height / 2 + Math.sin(u * 2 + 0.5) * BENCHMARK_SIZE.height * 0.4,
    t: index * 8,
    pressure: 0.5 + 0.3 * Math.sin(u * 7),
  };
}

function liveStrokeScene(
  id: BenchmarkSceneId,
  title: string,
  description: string,
  brush: BrushKind,
): SceneDefinition {
  return {
    id,
    title,
    description,
    strokes: 1500,
    samples: 1500 * 60,
    contents: () => benchmarkDrawing(1500, 60, 1, 11),
    step: (index, { engine }) => {
      const first = index * 2;
      if (index === 0) {
        engine.beginStroke(
          { brush, color: '#f26b5b', width: brush === 'eraser' ? 24 : 6, opacity: 1 },
          livePoint(0),
          0,
        );
      }
      for (let sample = Math.max(first, 1); sample < first + 2; sample += 1) {
        engine.addPoint(livePoint(sample));
      }
    },
  };
}

export const BENCHMARK_SCENES: readonly SceneDefinition[] = [
  liveStrokeScene(
    'live-pen',
    'Drawing a pen stroke',
    'A pen stroke growing by two samples a frame over 1,500 committed strokes.',
    'pen',
  ),
  liveStrokeScene(
    'live-pencil',
    'Drawing a pencil stroke',
    'The same with the textured pencil, which is drawn grain by grain.',
    'pencil',
  ),
  liveStrokeScene(
    'live-eraser',
    'Erasing',
    'A pixel-eraser stroke, previewed on a copy of the layer cache every frame.',
    'eraser',
  ),
  {
    id: 'zoom-pan',
    title: 'Zooming and panning',
    description: 'The view zooms between 0.6× and 3× and pans every frame over 6,000 strokes.',
    strokes: 6000,
    samples: 6000 * 60,
    contents: () => benchmarkDrawing(6000, 60, 3, 23),
    step: (index, { view }) => {
      const u = index / 60;
      const scale = 1.8 + 1.2 * Math.sin(u);
      const cx = BENCHMARK_SIZE.width / 2;
      const cy = BENCHMARK_SIZE.height / 2;
      // Zoom about the centre, which drifts in a small circle.
      const fx = cx + Math.cos(u * 0.7) * 120;
      const fy = cy + Math.sin(u * 0.7) * 80;
      view.set({ scale, rotation: 0, tx: cx - fx * scale, ty: cy - fy * scale });
    },
  },
];

/** Nearest-rank percentile of `values` (not mutated); 0 for an empty list. */
export function percentileOf(values: readonly number[], fraction: number): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil(Math.min(Math.max(fraction, 0), 1) * sorted.length);
  return sorted[Math.max(rank - 1, 0)]!;
}

/** Summary statistics of one scene's measured frames. */
export function summarizeFrames(
  frameTimes: readonly number[],
  durations: readonly number[],
): Pick<
  SceneResult,
  | 'frames'
  | 'fps'
  | 'intervalP50'
  | 'intervalP95'
  | 'renderP50'
  | 'renderP95'
  | 'renderMax'
  | 'slowFrames'
> {
  const intervals: number[] = [];
  for (let index = 1; index < frameTimes.length; index += 1) {
    intervals.push(frameTimes[index]! - frameTimes[index - 1]!);
  }
  const intervalP50 = percentileOf(intervals, 0.5);
  return {
    frames: durations.length,
    fps: intervalP50 > 0 ? 1000 / intervalP50 : 0,
    intervalP50,
    intervalP95: percentileOf(intervals, 0.95),
    renderP50: percentileOf(durations, 0.5),
    renderP95: percentileOf(durations, 0.95),
    renderMax: durations.length === 0 ? 0 : Math.max(...durations),
    slowFrames:
      intervals.length === 0
        ? 0
        : intervals.filter((interval) => interval > SLOW_FRAME_MS).length / intervals.length,
  };
}

export class BenchmarkCancelled extends Error {
  constructor() {
    super('The benchmark was cancelled');
    this.name = 'BenchmarkCancelled';
  }
}

export interface RunBenchmarkOptions {
  readonly canvas: HTMLCanvasElement;
  readonly devicePixelRatio: number;
  readonly scenes?: readonly SceneDefinition[];
  readonly frames?: number;
  /** Next-animation-frame scheduler (defaults to `requestAnimationFrame`). */
  readonly requestFrame?: (callback: () => void) => void;
  readonly now?: () => number;
  readonly onProgress?: (done: number, total: number, scene: BenchmarkScene) => void;
  readonly signal?: AbortSignal;
}

/**
 * Runs the scenes one after another on `canvas` and returns their results. Each scene gets a
 * fresh engine and renderer; between frames the scene changes the stroke or the view, and the
 * renderer draws on its own animation-frame schedule, exactly as in the editor.
 */
export async function runRenderBenchmark(options: RunBenchmarkOptions): Promise<SceneResult[]> {
  const scenes = options.scenes ?? BENCHMARK_SCENES;
  const frames = options.frames ?? BENCHMARK_FRAMES;
  const now = options.now ?? (() => performance.now());
  const requestFrame =
    options.requestFrame ??
    ((callback: () => void) => {
      requestAnimationFrame(() => {
        callback();
      });
    });
  const nextFrame = () =>
    new Promise<void>((resolve) => {
      requestFrame(resolve);
    });
  const results: SceneResult[] = [];
  const total = scenes.length * (frames + WARM_UP_FRAMES);
  let done = 0;
  for (const scene of scenes) {
    const engine = new DrawingEngine();
    engine.loadContents(scene.contents());
    const view = new BenchmarkView();
    const frameTimes: number[] = [];
    const durations: number[] = [];
    let counting = false;
    let firstFrameMs: number | null = null;
    const renderer = new CanvasRenderer(options.canvas, engine, view, {
      now,
      onFrame: (duration, at) => {
        firstFrameMs ??= duration;
        if (counting) {
          frameTimes.push(at);
          durations.push(duration);
        }
      },
    });
    renderer.setBackground({ color: '#16171b', grid: 'none' });
    try {
      // Sizing renders the first frame synchronously: loading the drawing into the caches.
      renderer.resize({
        cssWidth: BENCHMARK_SIZE.width,
        cssHeight: BENCHMARK_SIZE.height,
        devicePixelRatio: options.devicePixelRatio,
      });
      let rebuildsAtStart = 0;
      for (let index = 0; index < frames + WARM_UP_FRAMES; index += 1) {
        if (options.signal?.aborted === true) {
          throw new BenchmarkCancelled();
        }
        if (index === WARM_UP_FRAMES) {
          counting = true;
          rebuildsAtStart = renderer.renderStats.fullRebakes;
        }
        scene.step(index, { engine, view });
        await nextFrame();
        done += 1;
        options.onProgress?.(done, total, scene);
      }
      // Let the last change be drawn.
      await nextFrame();
      counting = false;
      results.push({
        id: scene.id,
        title: scene.title,
        description: scene.description,
        strokes: scene.strokes,
        samples: scene.samples,
        firstFrameMs: firstFrameMs ?? 0,
        cacheRebuilds: renderer.renderStats.fullRebakes - rebuildsAtStart,
        ...summarizeFrames(frameTimes, durations),
      });
    } finally {
      if (engine.isDrawing) {
        engine.cancelStroke();
      }
      renderer.dispose();
    }
  }
  return results;
}

/** What the report says about the machine (everything is read locally; nothing is sent). */
export function benchmarkEnvironment(canvas: HTMLCanvasElement): BenchmarkEnvironment {
  return {
    userAgent: navigator.userAgent,
    devicePixelRatio: window.devicePixelRatio,
    canvasPixels: { width: canvas.width, height: canvas.height },
    cpuThreads: navigator.hardwareConcurrency > 0 ? navigator.hardwareConcurrency : null,
    gpu: gpuName(),
    date: new Date().toISOString().slice(0, 10),
  };
}

/** The GPU as WebGL reports it (often generic, or software such as SwiftShader). */
function gpuName(): string | null {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    if (gl === null) {
      return null;
    }
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name: unknown = gl.getParameter(
      info === null ? gl.RENDERER : info.UNMASKED_RENDERER_WEBGL,
    );
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return typeof name === 'string' ? name : null;
  } catch {
    return null;
  }
}

const ms = (value: number): string => `${value.toFixed(value < 10 ? 2 : 1)} ms`;

/** The report as a Markdown section, ready to paste into `docs/performance.md`. */
export function formatBenchmarkReport(report: BenchmarkReport): string {
  const { environment } = report;
  const lines = [
    `#### Rendering benchmark (${environment.date})`,
    '',
    `- Browser: ${environment.userAgent}`,
    `- GPU (WebGL): ${environment.gpu ?? 'not reported'}`,
    `- CPU threads: ${environment.cpuThreads ?? 'not reported'}`,
    `- Canvas: ${BENCHMARK_SIZE.width}×${BENCHMARK_SIZE.height} CSS px at ${environment.devicePixelRatio}× (${environment.canvasPixels.width}×${environment.canvasPixels.height} pixels)`,
    '',
    '| Scene | First frame | Frame rate | Interval p50 / p95 | Render p50 / p95 / max | Below 30 fps | Cache rebuilds |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  for (const scene of report.scenes) {
    lines.push(
      `| ${scene.title} (${scene.strokes.toLocaleString('en')} strokes) | ${ms(scene.firstFrameMs)} | ${scene.fps.toFixed(1)} fps | ${ms(scene.intervalP50)} / ${ms(scene.intervalP95)} | ${ms(scene.renderP50)} / ${ms(scene.renderP95)} / ${ms(scene.renderMax)} | ${(scene.slowFrames * 100).toFixed(1)}% | ${scene.cacheRebuilds} |`,
    );
  }
  lines.push(
    '',
    `${BENCHMARK_FRAMES} frames per scene after ${WARM_UP_FRAMES} warm-up frames. Render times are main-thread time inside the renderer; GPU work and compositing are not included.`,
  );
  return lines.join('\n');
}
