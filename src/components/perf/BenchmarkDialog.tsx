import { useEffect, useRef, useState } from 'react';
import {
  BENCHMARK_FRAMES,
  BENCHMARK_SCENES,
  BENCHMARK_SIZE,
  BenchmarkCancelled,
  benchmarkEnvironment,
  formatBenchmarkReport,
  runRenderBenchmark,
  WARM_UP_FRAMES,
  type BenchmarkReport,
} from '../../perf/renderBenchmark';
import { useEditorStore } from '../../state/editorStore';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

type Status =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'running';
      readonly done: number;
      readonly total: number;
      readonly scene: string;
    }
  | { readonly kind: 'finished'; readonly report: BenchmarkReport }
  | { readonly kind: 'failed'; readonly message: string };

const ms = (value: number): string => `${value.toFixed(value < 10 ? 2 : 1)} ms`;

/**
 * The rendering benchmark (performance panel → Rendering benchmark…): runs fixed scenes on a
 * canvas of its own and shows what this browser and machine achieved. The open drawing is not
 * involved. Results can be copied as Markdown for `docs/performance.md`.
 */
export function BenchmarkDialog() {
  const closeDialog = useEditorStore((state) => state.closeDialog);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [copied, setCopied] = useState(false);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const run = async () => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return;
    }
    const abort = new AbortController();
    abortRef.current = abort;
    setStatus({ kind: 'running', done: 0, total: 1, scene: BENCHMARK_SCENES[0]!.title });
    try {
      const scenes = await runRenderBenchmark({
        canvas,
        devicePixelRatio: window.devicePixelRatio,
        signal: abort.signal,
        onProgress: (done, total, scene) => {
          if (done % 10 === 0 || done === total) {
            setStatus({ kind: 'running', done, total, scene: scene.title });
          }
        },
      });
      setStatus({
        kind: 'finished',
        report: { environment: benchmarkEnvironment(canvas), scenes },
      });
    } catch (error) {
      if (error instanceof BenchmarkCancelled) {
        setStatus({ kind: 'idle' });
      } else {
        setStatus({
          kind: 'failed',
          message: error instanceof Error ? error.message : String(error),
        });
      }
    } finally {
      abortRef.current = null;
    }
  };

  const close = () => {
    abortRef.current?.abort();
    closeDialog();
  };

  const copy = async (report: BenchmarkReport) => {
    try {
      await navigator.clipboard.writeText(formatBenchmarkReport(report));
      setCopied(true);
      window.setTimeout(() => {
        setCopied(false);
      }, 2000);
    } catch {
      setCopied(false);
    }
  };

  const running = status.kind === 'running';
  return (
    <Modal
      titleId="benchmark-title"
      onClose={close}
      className="max-h-[calc(100dvh-2rem)] w-[min(1000px,94vw)] overflow-y-auto p-5"
    >
      <h2 id="benchmark-title" className="text-[15px] font-semibold text-ink">
        Rendering benchmark
      </h2>
      <p className="mt-1 text-[12px] leading-snug text-ink-3">
        Draws {BENCHMARK_SCENES.length} fixed scenes with the real canvas renderer,{' '}
        {BENCHMARK_FRAMES} frames each, on a separate canvas: your drawing is not touched. Keep this
        tab visible while it runs (about{' '}
        {Math.round((BENCHMARK_SCENES.length * (BENCHMARK_FRAMES + WARM_UP_FRAMES)) / 60)} seconds
        at 60 Hz); hidden tabs are throttled by the browser.
      </p>
      <div className="mt-3 overflow-hidden rounded-lg border border-line bg-app">
        <canvas
          ref={canvasRef}
          aria-label="Benchmark canvas"
          className="mx-auto block max-w-full"
          style={{
            aspectRatio: `${BENCHMARK_SIZE.width} / ${BENCHMARK_SIZE.height}`,
            // Small enough that the results and buttons fit below it on a laptop screen.
            width: `min(100%, calc(40dvh * ${BENCHMARK_SIZE.width / BENCHMARK_SIZE.height}))`,
          }}
        />
      </div>
      {running && (
        <div className="mt-3">
          <div
            role="progressbar"
            aria-label="Benchmark progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round((status.done / status.total) * 100)}
            className="h-1.5 overflow-hidden rounded-full bg-raised"
          >
            <div
              className="h-full bg-accent"
              style={{ width: `${(status.done / status.total) * 100}%` }}
            />
          </div>
          <p className="mt-1.5 text-[12px] text-ink-3">{status.scene}…</p>
        </div>
      )}
      {status.kind === 'failed' && (
        <p role="alert" className="mt-3 text-[12px] text-danger">
          The benchmark failed: {status.message}
        </p>
      )}
      {status.kind === 'finished' && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-[12px] tabular-nums">
            <caption className="sr-only">Benchmark results</caption>
            <thead className="text-[11px] text-ink-3">
              <tr>
                <th className="py-1 pr-3 font-medium">Scene</th>
                <th className="py-1 pr-3 text-right font-medium">First frame</th>
                <th className="py-1 pr-3 text-right font-medium">Frame rate</th>
                <th className="py-1 pr-3 text-right font-medium">Render p50 / p95</th>
                <th className="py-1 pr-3 text-right font-medium">Below 30 fps</th>
              </tr>
            </thead>
            <tbody className="text-ink-2">
              {status.report.scenes.map((scene) => (
                <tr key={scene.id} className="border-t border-line">
                  <th scope="row" className="py-1.5 pr-3 font-normal text-ink">
                    {scene.title}
                    <span className="block text-[11px] text-ink-3">{scene.description}</span>
                  </th>
                  <td className="py-1.5 pr-3 text-right">{ms(scene.firstFrameMs)}</td>
                  <td className="py-1.5 pr-3 text-right">{scene.fps.toFixed(1)} fps</td>
                  <td className="py-1.5 pr-3 text-right">
                    {ms(scene.renderP50)} / {ms(scene.renderP95)}
                  </td>
                  <td className="py-1.5 pr-3 text-right">{(scene.slowFrames * 100).toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] leading-snug text-ink-3">
            {status.report.environment.gpu ?? 'GPU not reported'} ·{' '}
            {status.report.environment.canvasPixels.width}×
            {status.report.environment.canvasPixels.height} pixels. Render times are main-thread
            time inside the renderer; GPU work and compositing are not included. The frame rate
            cannot exceed the display&apos;s refresh rate.
          </p>
        </div>
      )}
      <div className="mt-5 flex justify-end gap-2">
        {status.kind === 'finished' && (
          <Button onClick={() => void copy(status.report)}>
            {copied ? 'Copied' : 'Copy as Markdown'}
          </Button>
        )}
        <Button onClick={close}>{running ? 'Cancel' : 'Close'}</Button>
        <Button variant="primary" disabled={running} onClick={() => void run()}>
          {status.kind === 'finished' ? 'Run again' : 'Run benchmark'}
        </Button>
      </div>
    </Modal>
  );
}
