import { useSampled, useTrackingSession, useTrackingState } from '../../app/trackingContext';
import type { TrackingMetrics } from '../../tracking/handTrackingSession';
import { useSettingsStore } from '../../settings/settingsStore';
import { formatFps, formatMs } from '../tracking/format';

function sameMetrics(a: TrackingMetrics, b: TrackingMetrics): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Settings → Performance overlay: the tracking pipeline's rates in a corner of the canvas,
 * measured in this browser (medians over the last few seconds). They cover the pipeline only:
 * camera exposure, driver buffering and display latency are not measured.
 */
export function PerformanceOverlay() {
  const shown = useSettingsStore((state) => state.performanceOverlay);
  return shown ? <OverlayContent /> : null;
}

function OverlayContent() {
  const session = useTrackingSession();
  const source = useTrackingState((state) => state.source);
  const metrics = useSampled(() => session.metrics(), 500, sameMetrics);
  const rows: [string, string][] =
    source === null
      ? [['Tracking', 'camera off']]
      : [
          ['Camera', formatFps(metrics.cameraFps)],
          ['Tracking', formatFps(metrics.trackingFps)],
          ['Inference', metrics.inferenceMs === null ? '—' : formatMs(metrics.inferenceMs.p50)],
          ['Frame → hands', metrics.pipelineMs === null ? '—' : formatMs(metrics.pipelineMs.p50)],
          [
            'Dropped',
            metrics.cameraFrames === 0
              ? '—'
              : `${Math.round((metrics.droppedFrames / metrics.cameraFrames) * 100)}%`,
          ],
        ];
  return (
    <aside
      aria-label="Performance"
      className="pointer-events-none absolute top-3 left-3 z-10 rounded-lg bg-black/70 px-2.5 py-2 font-mono text-[10px] text-white/90"
    >
      <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5">
        {rows.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-white/60">{term}</dt>
            <dd className="text-right tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-1 text-white/50">medians · pipeline only</p>
    </aside>
  );
}
