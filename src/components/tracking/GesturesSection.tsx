import { useState } from 'react';
import { useSampled, useTrackingSession, useTrackingState } from '../../app/trackingContext';
import { GESTURE_LABELS, INTERACTION_STATE_LABELS } from '../../gestures/gestures';
import { REACH_RANGE } from '../../gestures/interactionRegion';
import {
  ERASE_HOLD_RANGE,
  MENU_HOLD_RANGE,
  PINCH_RELEASE_FACTOR,
  PINCH_THRESHOLD_RANGE,
} from '../../gestures/settings';
import type { Handedness } from '../../hands/landmarks';
import { useEditorStore } from '../../state/editorStore';
import { InspectorSection } from '../inspector/InspectorSection';
import { Field } from '../inspector/Field';
import { Button } from '../ui/Button';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Slider } from '../ui/Slider';
import { Switch } from '../ui/Switch';

const HAND_OPTIONS = [
  { value: 'right', label: 'Right' },
  { value: 'left', label: 'Left' },
] as const satisfies readonly { value: Handedness; label: string }[];

/** Live readout of the drawing hand: state, gesture and pinch ratio. */
function ControlReadout() {
  const session = useTrackingSession();
  const pinchThreshold = useTrackingState((state) => state.preferences.gestures.pinchThreshold);
  const readout = useSampled(() => {
    const frame = session.frame.get();
    const control = frame?.control ?? null;
    if (frame === null || control === null) {
      return null;
    }
    const hand = frame.hands.find((candidate) => candidate.tracked.id === control.handId);
    return {
      state: control.state,
      gesture: control.gesture,
      handId: control.handId,
      pinch: hand?.features.pinchRatio ?? null,
      secondary: control.secondary,
    };
  }, 100);
  if (readout === null) {
    return <p className="text-[11px] text-ink-3">Waiting for a hand.</p>;
  }
  const release = pinchThreshold * PINCH_RELEASE_FACTOR;
  return (
    <dl
      aria-label="Gesture readout"
      className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 rounded-lg border border-line px-2.5 py-2 text-[11px]"
    >
      <dt className="text-ink-3">State</dt>
      <dd className="text-right font-medium text-ink">{INTERACTION_STATE_LABELS[readout.state]}</dd>
      <dt className="text-ink-3">Gesture</dt>
      <dd className="text-right text-ink-2">
        {readout.gesture === null ? '—' : GESTURE_LABELS[readout.gesture]}
        {readout.handId === null ? '' : ` · #${readout.handId}`}
      </dd>
      <dt className="text-ink-3">Other hand</dt>
      <dd className="text-right text-ink-2">
        {readout.secondary === null
          ? '—'
          : `${readout.secondary.gesture === null ? '—' : GESTURE_LABELS[readout.secondary.gesture]} · #${readout.secondary.handId}`}
      </dd>
      <dt className="text-ink-3">Pinch</dt>
      <dd className="text-right text-ink-2 tabular-nums">
        {readout.pinch === null ? '—' : readout.pinch.toFixed(2)}
        <span className="text-ink-3">
          {' '}
          / on &lt; {pinchThreshold.toFixed(2)}, off &gt; {release.toFixed(2)}
        </span>
      </dd>
    </dl>
  );
}

/** Hand control: gesture sensitivity and the interaction region. */
export function GesturesSection() {
  const session = useTrackingSession();
  const gestures = useTrackingState((state) => state.preferences.gestures);
  const source = useTrackingState((state) => state.source);
  const showDialog = useEditorStore((state) => state.showDialog);
  const [centreFailed, setCentreFailed] = useState(false);
  const reachPercent = Math.round(gestures.region.reach * 100);

  return (
    <InspectorSection title="Gestures">
      <Button
        className="mb-2.5 h-7 w-full px-2 text-xs"
        onClick={() => {
          showDialog('calibration');
        }}
      >
        Calibrate for my hand…
      </Button>
      <Switch
        label="Hand control"
        description="Draw, erase and pan with gestures"
        checked={gestures.enabled}
        onChange={(enabled) => {
          session.setGestureSettings({ enabled });
        }}
      />
      {gestures.enabled && (
        <>
          <div className="mt-2.5">
            {source === null ? (
              <p className="text-[11px] text-ink-3">
                Start the camera or play a recording to control the canvas by hand.
              </p>
            ) : (
              <ControlReadout />
            )}
          </div>
          <Field label="Pinch sensitivity" value={gestures.pinchThreshold.toFixed(2)}>
            <Slider
              label="Pinch threshold"
              min={PINCH_THRESHOLD_RANGE[0]}
              max={PINCH_THRESHOLD_RANGE[1]}
              step={0.01}
              value={gestures.pinchThreshold}
              valueText={`${gestures.pinchThreshold.toFixed(2)} palm widths`}
              onChange={(pinchThreshold) => {
                session.setGestureSettings({ pinchThreshold });
              }}
            />
          </Field>
          <p className="mt-1 text-[10px] leading-snug text-ink-3">
            Thumb–index gap, in palm widths, that starts a pinch. Higher starts more easily.
          </p>
          <Field label="Erase hold" value={`${gestures.eraseHoldMs} ms`}>
            <Slider
              label="Erase hold time"
              min={ERASE_HOLD_RANGE[0]}
              max={ERASE_HOLD_RANGE[1]}
              step={20}
              value={gestures.eraseHoldMs}
              valueText={`${gestures.eraseHoldMs} milliseconds`}
              onChange={(eraseHoldMs) => {
                session.setGestureSettings({ eraseHoldMs });
              }}
            />
          </Field>
          <Field label="Menu hold" value={`${gestures.menuHoldMs} ms`}>
            <Slider
              label="Menu hold time"
              min={MENU_HOLD_RANGE[0]}
              max={MENU_HOLD_RANGE[1]}
              step={50}
              value={gestures.menuHoldMs}
              valueText={`${gestures.menuHoldMs} milliseconds`}
              onChange={(menuHoldMs) => {
                session.setGestureSettings({ menuHoldMs });
              }}
            />
          </Field>
          <p className="mt-1 text-[10px] leading-snug text-ink-3">
            How long to hold an open palm still to open the gesture menu.
          </p>
          <Field label="Drawing hand">
            <SegmentedControl
              label="Drawing hand"
              options={HAND_OPTIONS}
              value={gestures.dominantHand}
              onChange={(dominantHand) => {
                session.setGestureSettings({ dominantHand });
              }}
            />
          </Field>
          <p className="mt-1 text-[10px] leading-snug text-ink-3">
            With both hands in view, this one draws; the other zooms the canvas or sets the brush
            size.
          </p>
          <div className="mt-2.5">
            <Switch
              label="Rotate with two hands"
              description="Twisting both pinches turns the canvas"
              checked={gestures.twoHandRotation}
              onChange={(twoHandRotation) => {
                session.setGestureSettings({ twoHandRotation });
              }}
            />
          </div>
          <Field label="Reach" value={`${reachPercent}%`}>
            <Slider
              label="Interaction region size"
              min={REACH_RANGE[0]}
              max={REACH_RANGE[1]}
              step={0.01}
              value={gestures.region.reach}
              valueText={`${reachPercent} percent of the camera view`}
              onChange={(reach) => {
                session.setInteractionRegion({ reach });
              }}
            />
          </Field>
          <p className="mt-1 text-[10px] leading-snug text-ink-3">
            The part of the camera view that maps to the canvas (the box in the preview). Smaller
            means less arm movement.
          </p>
          <div className="mt-2 flex gap-2">
            <Button
              className="h-7 flex-1 px-2 text-xs"
              disabled={source === null}
              onClick={() => {
                setCentreFailed(!session.centreRegionOnHand());
              }}
            >
              Centre on my hand
            </Button>
            <Button
              className="h-7 px-2 text-xs"
              onClick={() => {
                setCentreFailed(false);
                session.resetInteractionRegion();
              }}
            >
              Reset
            </Button>
          </div>
          {centreFailed && (
            <p role="status" className="mt-1.5 text-[11px] text-ink-3">
              No hand in view to centre on.
            </p>
          )}
        </>
      )}
    </InspectorSection>
  );
}
