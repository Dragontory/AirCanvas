import { useTrackingSession, useTrackingState } from '../../app/trackingContext';
import type { TrackingSensitivity } from '../../tracking/handTrackingSession';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Switch } from '../ui/Switch';

/**
 * Setting controls shared by the side panel and the Settings dialog, so both always show and
 * change the same values (the tracking session's preferences).
 */

const SENSITIVITY_OPTIONS: readonly { value: TrackingSensitivity; label: string }[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

export const SENSITIVITY_HINT =
  'Higher finds hands in dim light or at steep angles, but may follow things that are not hands. Lower ignores uncertain detections.';

export function SensitivityControl() {
  const session = useTrackingSession();
  const sensitivity = useTrackingState((state) => state.preferences.sensitivity);
  return (
    <SegmentedControl
      label="Tracking sensitivity"
      value={sensitivity}
      options={SENSITIVITY_OPTIONS}
      onChange={(value) => {
        session.setSensitivity(value);
      }}
    />
  );
}

export function ShowLandmarksSwitch() {
  const session = useTrackingSession();
  const showLandmarks = useTrackingState((state) => state.preferences.showLandmarks);
  return (
    <Switch
      label="Show hand landmarks in preview"
      checked={showLandmarks}
      onChange={(show) => {
        session.setShowLandmarks(show);
      }}
    />
  );
}
