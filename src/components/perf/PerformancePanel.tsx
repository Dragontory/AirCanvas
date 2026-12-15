import { ChevronDown, ChevronRight, Copy, Gauge, Info, X } from 'lucide-react';
import { useState } from 'react';
import { useEngineSnapshot } from '../../app/engineContext';
import { useSpatialSnapshot } from '../../app/spatialContext';
import { useSampled, useTrackingSession, useTrackingState } from '../../app/trackingContext';
import { canvasFrames } from '../../perf/frameMonitor';
import {
  formatPerformanceSnapshot,
  METRIC_DEFINITIONS,
  metricValues,
  type MetricId,
  type PerformanceSnapshot,
} from '../../perf/performanceReport';
import { useSettingsStore } from '../../settings/settingsStore';
import { useEditorStore } from '../../state/editorStore';
import { cx } from '../../utils/cx';

const GROUPS: readonly { readonly title: string; readonly ids: readonly MetricId[] }[] = [
  { title: 'Tracking', ids: ['camera', 'detection', 'inference', 'gesture', 'dropped'] },
  { title: 'Latency', ids: ['frameToHands', 'captureToHands', 'latency'] },
  { title: 'Canvas', ids: ['render', 'renderTime', 'strokes', 'points', 'heap'] },
];

const LABELS = new Map(METRIC_DEFINITIONS.map((metric) => [metric.id, metric]));

interface ChromiumMemory {
  readonly usedJSHeapSize: number;
}

function heapBytes(): number | null {
  const memory = (performance as Performance & { memory?: ChromiumMemory }).memory;
  return memory === undefined ? null : memory.usedJSHeapSize;
}

function sameJson<T>(a: T, b: T): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The developer performance panel (Settings → General, or `Shift+P`): measured rates, timings
 * and counts, each defined in the panel itself and in `docs/performance.md`. Collapsible to a
 * one-line summary. Nothing here is estimated from assumptions: values not measured in this
 * browser are shown as "—" or "not reported".
 */
export function PerformancePanel() {
  const shown = useSettingsStore((state) => state.performanceOverlay);
  return shown ? <PanelContent /> : null;
}

function PanelContent() {
  const session = useTrackingSession();
  const source = useTrackingState((state) => state.source);
  const delegate = useTrackingState((state) => state.tracker.delegate);
  const resolution = useTrackingState((state) => state.preferences.resolution);
  const mode = useEditorStore((state) => state.mode);
  const showDialog = useEditorStore((state) => state.showDialog);
  const expanded = useSettingsStore((state) => state.performancePanelExpanded);
  const setExpanded = useSettingsStore((state) => state.setPerformancePanelExpanded);
  const close = useSettingsStore((state) => state.setPerformanceOverlay);
  const document2d = useEngineSnapshot();
  const document3d = useSpatialSnapshot();
  const [definitionsOpen, setDefinitionsOpen] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  const tracking = useSampled(() => session.metrics(), 500, sameJson);
  const frames = useSampled(() => canvasFrames.metrics(), 500, sameJson);
  const heap = useSampled(heapBytes, 1000);

  const counts = mode === '3d' ? document3d : document2d;
  const snapshot: PerformanceSnapshot = {
    tracking: source === null ? null : tracking,
    trackingSource: source,
    frames,
    strokes: counts.strokeCount,
    points: counts.pointCount,
    heapBytes: heap,
  };
  const values = metricValues(snapshot);
  const summary = [
    `Canvas ${values.render}`,
    source === 'camera' ? `Tracking ${values.detection}` : null,
    source === 'camera' && tracking.latencyMs !== null
      ? `~${Math.round(tracking.latencyMs.p50)} ms`
      : null,
  ]
    .filter((part) => part !== null)
    .join(' · ');

  const copy = async () => {
    const text = formatPerformanceSnapshot(snapshot, {
      userAgent: navigator.userAgent,
      details: [
        `Mode: ${mode}; tracking: ${source ?? 'off'}${source === 'camera' ? ` (${resolution}, ${delegate ?? 'delegate pending'})` : ''}`,
        `Captured: ${new Date().toISOString()}`,
      ],
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
    window.setTimeout(() => {
      setCopyState('idle');
    }, 2000);
  };

  return (
    <aside
      aria-label="Performance"
      className={cx(
        'absolute top-3 left-3 z-10 rounded-lg border border-white/10 bg-black/75 text-white/90 shadow-lg backdrop-blur-sm',
        expanded ? 'w-[300px]' : 'w-auto',
      )}
    >
      <header className="flex items-center gap-1 py-1 pr-1 pl-1">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls="performance-metrics"
          onClick={() => {
            setExpanded(!expanded);
          }}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-0.5 text-left text-[11px] font-medium hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-accent"
        >
          {expanded ? (
            <ChevronDown aria-hidden className="size-3.5 shrink-0" />
          ) : (
            <ChevronRight aria-hidden className="size-3.5 shrink-0" />
          )}
          <span>Performance</span>
          {!expanded && (
            <span className="truncate font-mono text-[10px] font-normal text-white/70">
              {summary}
            </span>
          )}
        </button>
        {expanded && (
          <>
            <PanelButton
              icon={Copy}
              label={
                copyState === 'copied'
                  ? 'Copied'
                  : copyState === 'failed'
                    ? 'Copy failed'
                    : 'Copy as Markdown'
              }
              onClick={() => void copy()}
            />
            <PanelButton
              icon={Gauge}
              label="Rendering benchmark…"
              onClick={() => {
                showDialog('benchmark');
              }}
            />
          </>
        )}
        <PanelButton
          icon={X}
          label="Hide performance panel"
          onClick={() => {
            close(false);
          }}
        />
      </header>
      {expanded && (
        <div id="performance-metrics" className="border-t border-white/10 px-2.5 pt-1.5 pb-2">
          {GROUPS.map((group) => (
            <section key={group.title} aria-label={group.title} className="mb-1.5">
              <h3 className="text-[9px] font-semibold tracking-wider text-white/45 uppercase">
                {group.title}
              </h3>
              <dl className="grid grid-cols-[1fr_auto] gap-x-3 font-mono text-[10px] leading-[15px]">
                {group.ids.map((id) => (
                  <div key={id} className="contents" title={LABELS.get(id)?.definition}>
                    <dt className="text-white/60">{LABELS.get(id)?.label}</dt>
                    <dd className="text-right tabular-nums">{values[id]}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
          <p className="text-[9.5px] leading-snug text-white/50">
            Timings are median / 95th percentile of recent frames, measured in this browser. Latency
            is processing only, not end-to-end.
            {tracking.latencyFrom === 'frame' && source === 'camera'
              ? ' ¹ From the frame callback: no capture times reported.'
              : ''}
          </p>
          <button
            type="button"
            aria-expanded={definitionsOpen}
            onClick={() => {
              setDefinitionsOpen(!definitionsOpen);
            }}
            className="mt-1 flex items-center gap-1 rounded text-[10px] text-white/70 hover:text-white focus-visible:outline-2 focus-visible:outline-accent"
          >
            <Info aria-hidden className="size-3" />
            How each value is measured
          </button>
          {definitionsOpen && (
            <dl className="mt-1 max-h-48 space-y-1 overflow-y-auto pr-1 text-[10px] leading-snug">
              {METRIC_DEFINITIONS.map((metric) => (
                <div key={metric.id}>
                  <dt className="font-medium text-white/85">{metric.label}</dt>
                  <dd className="text-white/60">{metric.definition}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
    </aside>
  );
}

function PanelButton({
  icon: Icon,
  label,
  onClick,
}: {
  readonly icon: typeof Copy;
  readonly label: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="grid size-6 shrink-0 place-items-center rounded text-white/70 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-accent"
    >
      <Icon aria-hidden className="size-3.5" />
    </button>
  );
}
