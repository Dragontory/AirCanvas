import { ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTrackingSession, useTrackingState } from '../../app/trackingContext';
import { MODEL_INFO } from '../../tracking/assets';
import type { TrackerState } from '../../tracking/trackerClient';
import { Field } from '../inspector/Field';
import { InspectorSection } from '../inspector/InspectorSection';
import { SENSITIVITY_HINT, SensitivityControl } from '../settings/settingControls';
import { Button } from '../ui/Button';
import { SegmentedControl } from '../ui/SegmentedControl';
import { formatMs } from './format';

function statusText(tracker: TrackerState): string {
  switch (tracker.status) {
    case 'idle':
      return 'Loads when the camera starts';
    case 'loading':
      return tracker.loadingStage === 'runtime' ? 'Starting runtime…' : 'Loading model…';
    case 'ready':
      return tracker.delegate === 'GPU' ? 'Ready · GPU (WebGL)' : 'Ready · CPU (WebAssembly)';
    case 'error':
      return 'Unavailable';
  }
}

function InfoRow({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-3">{term}</dt>
      <dd className="text-right text-ink-2 tabular-nums">{children}</dd>
    </>
  );
}

export function TrackerSection() {
  const session = useTrackingSession();
  const tracker = useTrackingState((state) => state.tracker);
  const preferences = useTrackingState((state) => state.preferences);
  const blockedRequests = useTrackingState((state) => state.blockedRequests);
  const lastBlockedUrl = useTrackingState((state) => state.lastBlockedUrl);

  return (
    <InspectorSection title="Hand tracker">
      <p className="mb-2 text-xs text-ink-2">{statusText(tracker)}</p>
      {tracker.status === 'error' && (
        <div role="alert" className="mb-2.5 rounded-lg bg-danger-soft px-3 py-2 text-xs">
          <p className="text-ink-2">{tracker.error}</p>
          <Button
            variant="secondary"
            className="mt-2 h-7 px-3 text-xs"
            onClick={() => {
              session.retryTracker();
            }}
          >
            Retry
          </Button>
        </div>
      )}
      {tracker.status === 'ready' && tracker.gpuError !== null && (
        <p className="mb-2 text-[11px] break-words text-ink-3">
          GPU not used: {tracker.gpuError}. Running on the CPU.
        </p>
      )}

      <Field label="Inference">
        <SegmentedControl
          label="Inference device"
          value={preferences.delegate}
          options={[
            { value: 'auto', label: 'Auto' },
            { value: 'gpu', label: 'GPU' },
            { value: 'cpu', label: 'CPU' },
          ]}
          onChange={(delegate) => {
            session.setDelegate(delegate);
          }}
        />
      </Field>
      <p className="mt-1 text-[10px] leading-snug text-ink-3">
        Auto uses the GPU unless WebGL is software-rendered, where the CPU is faster.
      </p>
      <Field label="Hands">
        <SegmentedControl
          label="Maximum number of hands"
          value={String(preferences.maxHands) as '1' | '2'}
          options={[
            { value: '1', label: 'One' },
            { value: '2', label: 'Two' },
          ]}
          onChange={(value) => {
            session.setMaxHands(value === '1' ? 1 : 2);
          }}
        />
      </Field>
      <Field label="Sensitivity">
        <SensitivityControl />
      </Field>
      <p className="mt-1 text-[10px] leading-snug text-ink-3">{SENSITIVITY_HINT}</p>

      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
        <InfoRow term="Model">
          {MODEL_INFO.file.replace('.task', '')} · {MODEL_INFO.precision} v{MODEL_INFO.version}
        </InfoRow>
        <InfoRow term="Load time">
          {tracker.loadMs === null ? '—' : formatMs(tracker.loadMs)}
        </InfoRow>
      </dl>

      <div className="mt-3 flex gap-2 rounded-lg border border-line px-2.5 py-2 text-[11px] text-ink-3">
        <ShieldCheck size={14} className="mt-px shrink-0 text-emerald-400" aria-hidden="true" />
        <p>
          Frames are processed on this device and never uploaded.{' '}
          <span title={lastBlockedUrl ?? undefined}>
            External requests blocked: <span className="text-ink-2">{blockedRequests}</span>
          </span>
        </p>
      </div>
    </InspectorSection>
  );
}
