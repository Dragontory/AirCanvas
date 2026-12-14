import { useTrackingSession, useTrackingState } from '../../app/trackingContext';
import { describeParameters, filterParameters, type SmoothingKind } from '../../signal/smoothing';
import { Field } from '../inspector/Field';
import { InspectorSection } from '../inspector/InspectorSection';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Slider } from '../ui/Slider';
import { Switch } from '../ui/Switch';

const OPTIONS: readonly { readonly value: SmoothingKind; readonly label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'ema', label: 'EMA' },
  { value: 'one-euro', label: 'One Euro' },
  { value: 'kalman', label: 'Kalman' },
];

const DESCRIPTIONS: Readonly<Record<SmoothingKind, string>> = {
  off: 'Raw tracker output: every bit of jitter shows.',
  ema: 'Moving average: the same delay at every speed.',
  'one-euro': 'Smooths strongly when still, lightly when moving. Recommended.',
  kalman: 'Constant-velocity model: no delay at steady speed, but overshoots sudden moves.',
};

/** Cursor smoothing: which filter, how strong, and the raw-vs-filtered overlay. */
export function SmoothingSection() {
  const session = useTrackingSession();
  const smoothing = useTrackingState((state) => state.preferences.smoothing);
  const showCursorTrails = useTrackingState((state) => state.preferences.showCursorTrails);
  const percent = Math.round(smoothing.strength * 100);

  return (
    <InspectorSection title="Smoothing">
      <p className="mb-2.5 text-[11px] leading-snug text-ink-3">
        Filters each hand&apos;s cursor (index fingertip) before it is used.
      </p>
      <SegmentedControl
        label="Cursor filter"
        value={smoothing.kind}
        options={OPTIONS}
        onChange={(kind) => {
          session.setSmoothing({ kind });
        }}
      />
      <p className="mt-1.5 text-[11px] leading-snug text-ink-2">{DESCRIPTIONS[smoothing.kind]}</p>
      {smoothing.kind !== 'off' && (
        <Field label="Strength" value={`${percent}%`}>
          <Slider
            label="Smoothing strength"
            min={0}
            max={1}
            step={0.01}
            value={smoothing.strength}
            valueText={`${percent} percent`}
            onChange={(strength) => {
              session.setSmoothing({ strength });
            }}
          />
        </Field>
      )}
      <p className="mt-1.5 text-[10px] leading-snug text-ink-3 tabular-nums">
        {describeParameters(filterParameters(smoothing))}
      </p>
      <div className="mt-2">
        <Switch
          label="Show cursor trails"
          description="White: raw path. Colour: filtered path"
          checked={showCursorTrails}
          onChange={(show) => {
            session.setShowCursorTrails(show);
          }}
        />
      </div>
    </InspectorSection>
  );
}
