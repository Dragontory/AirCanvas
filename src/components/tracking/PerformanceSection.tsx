import { useSampled, useTrackingSession, useTrackingState } from '../../app/trackingContext';
import type { TrackingMetrics } from '../../tracking/handTrackingSession';
import { InspectorSection } from '../inspector/InspectorSection';
import { formatFps, formatPercentiles } from './format';

function Row({ term, value, hint }: { term: string; value: string; hint?: string }) {
  return (
    <>
      <dt className="text-ink-3" title={hint}>
        {term}
      </dt>
      <dd className="text-right text-ink-2 tabular-nums">{value}</dd>
    </>
  );
}

function sameMetrics(a: TrackingMetrics, b: TrackingMetrics): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Live pipeline timings, measured in this browser. They describe the tracking pipeline only:
 * camera exposure, driver buffering and display latency are not included.
 */
export function PerformanceSection() {
  const session = useTrackingSession();
  const source = useTrackingState((state) => state.source);
  const metrics = useSampled(() => session.metrics(), 250, sameMetrics);
  const dropRate =
    metrics.cameraFrames > 0 ? Math.round((metrics.droppedFrames / metrics.cameraFrames) * 100) : 0;

  return (
    <InspectorSection title="Performance">
      {source !== 'camera' ? (
        <p className="text-xs text-ink-3">Live timings appear while the camera is running.</p>
      ) : (
        <>
          <dl
            aria-label="Pipeline timings"
            className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]"
          >
            <Row term="Camera" value={formatFps(metrics.cameraFps)} />
            <Row term="Tracking" value={formatFps(metrics.trackingFps)} />
            <Row
              term="Inference"
              value={formatPercentiles(metrics.inferenceMs)}
              hint="Hand Landmarker run time inside the worker (median and 95th percentile)"
            />
            <Row
              term="Frame → hands"
              value={formatPercentiles(metrics.pipelineMs)}
              hint="From the new-frame callback to landmarks back on the main thread"
            />
            <Row
              term="Capture → hands"
              value={
                metrics.captureToResultMs === null
                  ? 'not reported'
                  : formatPercentiles(metrics.captureToResultMs)
              }
              hint="From the browser-reported capture time to landmarks (Chromium only)"
            />
            <Row
              term="Dropped"
              value={`${metrics.droppedFrames.toLocaleString()} (${dropRate}%)`}
              hint="Frames skipped because the tracker was still busy (latest frame wins)"
            />
            {metrics.stalledFrames > 0 && (
              <Row term="Stalled" value={metrics.stalledFrames.toLocaleString()} />
            )}
            {metrics.frameErrors > 0 && (
              <Row term="Frame errors" value={metrics.frameErrors.toLocaleString()} />
            )}
          </dl>
          <p className="mt-2 text-[10px] leading-snug text-ink-3">
            Measured live in this browser. Excludes camera exposure and display latency.
          </p>
        </>
      )}
    </InspectorSection>
  );
}
