import { CameraSection } from './CameraSection';
import { GesturesSection } from './GesturesSection';
import { HandsSection } from './HandsSection';
import { LandmarksSection } from './LandmarksSection';
import { PerformanceSection } from './PerformanceSection';
import { RecordingSection } from './RecordingSection';
import { SmoothingSection } from './SmoothingSection';
import { TrackerSection } from './TrackerSection';

/**
 * The side panel's "Hand tracking" tab: camera, tracker, gestures, hands, smoothing, readouts,
 * recording.
 */
export function TrackingPanel() {
  return (
    <>
      <CameraSection />
      <TrackerSection />
      <GesturesSection />
      <HandsSection />
      <SmoothingSection />
      <PerformanceSection />
      <LandmarksSection />
      <RecordingSection />
    </>
  );
}
