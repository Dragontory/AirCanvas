import { CameraSection } from './CameraSection';
import { HandsSection } from './HandsSection';
import { LandmarksSection } from './LandmarksSection';
import { PerformanceSection } from './PerformanceSection';
import { RecordingSection } from './RecordingSection';
import { TrackerSection } from './TrackerSection';

/** The side panel's "Hand tracking" tab: camera, tracker, live readouts and recording. */
export function TrackingPanel() {
  return (
    <>
      <CameraSection />
      <TrackerSection />
      <HandsSection />
      <PerformanceSection />
      <LandmarksSection />
      <RecordingSection />
    </>
  );
}
