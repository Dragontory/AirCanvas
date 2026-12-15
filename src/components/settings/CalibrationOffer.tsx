import { useTrackingState } from '../../app/trackingContext';
import { useSettingsStore } from '../../settings/settingsStore';
import { useEditorStore } from '../../state/editorStore';
import { Button } from '../ui/Button';

/**
 * Offers the calibration wizard once, the first time the camera goes live. Not a dialog: it
 * does not interrupt, and either answer removes it for good (Settings → Calibration stays).
 */
export function CalibrationOffer() {
  const offered = useSettingsStore((state) => state.calibrationOffered);
  const markOffered = useSettingsStore((state) => state.markCalibrationOffered);
  const live = useTrackingState(
    (state) => state.source === 'camera' && state.camera.status === 'live',
  );
  const dialogOpen = useEditorStore((state) => state.openDialog !== null);
  const showDialog = useEditorStore((state) => state.showDialog);
  if (offered || !live || dialogOpen) {
    return null;
  }
  return (
    <section
      aria-label="Calibration"
      className="absolute top-3 left-1/2 z-20 w-[340px] -translate-x-1/2 animate-fade-in rounded-xl border border-line bg-panel/95 p-3 shadow-lg"
    >
      <p className="text-[13px] leading-snug text-ink-2">
        <span className="font-medium text-ink">First time with the camera?</span> A one-minute
        calibration fits gestures to your hand.
      </p>
      <div className="mt-2.5 flex justify-end gap-2">
        <Button
          variant="primary"
          onClick={() => {
            markOffered();
            showDialog('calibration');
          }}
        >
          Calibrate
        </Button>
        <Button onClick={markOffered}>Not now</Button>
      </div>
    </section>
  );
}
