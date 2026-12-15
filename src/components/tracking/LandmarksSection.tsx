import { useState } from 'react';
import { useSampled, useTrackingSession, useTrackingState } from '../../app/trackingContext';
import { LANDMARK_NAMES } from '../../hands/landmarks';
import { InspectorSection } from '../inspector/InspectorSection';
import { ShowLandmarksSwitch } from '../settings/settingControls';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Switch } from '../ui/Switch';

/** Raw landmark coordinates of one hand, for debugging the tracker. */
export function LandmarksSection() {
  const session = useTrackingSession();
  const showLandmarkIds = useTrackingState((state) => state.preferences.showLandmarkIds);
  const frame = useSampled(() => session.frame.get(), 100);
  const [selected, setSelected] = useState<number | null>(null);

  const hands = frame?.hands ?? [];
  const hand = hands.find((entry) => entry.tracked.id === selected) ?? hands[0];

  return (
    <InspectorSection title="Landmarks" defaultOpen={false}>
      <ShowLandmarksSwitch />
      <Switch
        label="Number landmarks in preview"
        checked={showLandmarkIds}
        onChange={(show) => {
          session.setShowLandmarkIds(show);
        }}
      />
      {hand === undefined ? (
        <p className="mt-2 text-xs text-ink-3">No hand to inspect.</p>
      ) : (
        <>
          {hands.length > 1 && (
            <div className="mt-2">
              <SegmentedControl
                label="Hand to inspect"
                value={String(hand.tracked.id)}
                options={hands.map((entry) => ({
                  value: String(entry.tracked.id),
                  label: `#${entry.tracked.id}`,
                }))}
                onChange={(value) => {
                  setSelected(Number(value));
                }}
              />
            </div>
          )}
          <p className="mt-2 text-[10px] leading-snug text-ink-3">
            x, y: fraction of the camera image (unmirrored). z: depth relative to the wrist.
          </p>
          <table className="mt-1.5 w-full text-[10px] tabular-nums">
            <caption className="sr-only">Landmarks of hand {hand.tracked.id}</caption>
            <thead className="text-ink-3">
              <tr>
                <th scope="col" className="text-left font-normal">
                  #
                </th>
                <th scope="col" className="text-left font-normal">
                  Point
                </th>
                <th scope="col" className="text-right font-normal">
                  x
                </th>
                <th scope="col" className="text-right font-normal">
                  y
                </th>
                <th scope="col" className="text-right font-normal">
                  z
                </th>
              </tr>
            </thead>
            <tbody className="text-ink-2">
              {hand.tracked.observation.landmarks.map((point, index) => (
                <tr key={index}>
                  <td className="text-ink-3">{index}</td>
                  <td className="truncate">{LANDMARK_NAMES[index]}</td>
                  <td className="text-right">{point.x.toFixed(3)}</td>
                  <td className="text-right">{point.y.toFixed(3)}</td>
                  <td className="text-right">{point.z.toFixed(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </InspectorSection>
  );
}
