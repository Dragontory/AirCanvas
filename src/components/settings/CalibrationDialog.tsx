import { Check } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTrackingSession, useTrackingState } from '../../app/trackingContext';
import {
  CALIBRATION_STEPS,
  CalibrationRun,
  TEST_TARGET_RADIUS,
  TEST_TARGETS,
  type CalibrationResult,
  type CalibrationStepId,
  type CalibrationView,
} from '../../calibration/calibrationRun';
import { drawHandOverlay } from '../../render/handOverlay';
import { useSettingsStore } from '../../settings/settingsStore';
import { useEditorStore } from '../../state/editorStore';
import { viewStore } from '../../state/viewStore';
import { cx } from '../../utils/cx';
import { CameraVideo } from '../tracking/CameraPreview';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

/** What the status line says while the hand is doing the right thing. */
const STEP_PROGRESS: Readonly<Record<CalibrationStepId, string>> = {
  position: 'Hold it there…',
  'open-hand': 'Hold it there…',
  pinch: 'Hold the pinch…',
  release: 'Stay relaxed…',
  region: 'Keep tracing, slowly…',
  test: 'Point at the highlighted target.',
};

const STEP_COPY: Readonly<Record<CalibrationStepId, { title: string; instruction: string }>> = {
  position: {
    title: 'Position the camera',
    instruction:
      'Sit about an arm’s length from the camera and raise your drawing hand so it is clearly in the picture. Good, even light helps.',
  },
  'open-hand': {
    title: 'Show an open hand',
    instruction:
      'Hold up the hand you draw with, palm towards the camera and fingers spread, until the bar fills.',
  },
  pinch: {
    title: 'Pinch',
    instruction:
      'Touch the tips of your thumb and index finger together, as you would to draw, and hold.',
  },
  release: {
    title: 'Release the pinch',
    instruction: 'Now let go and relax your hand, the way you would between strokes.',
  },
  region: {
    title: 'Show your comfortable area',
    instruction:
      'Move your index finger slowly around the edges of the area you can reach without stretching. This area will map onto the whole canvas.',
  },
  test: {
    title: 'Try the cursor',
    instruction: 'Point at each target in turn and rest on it for a moment.',
  },
};

/** Fallback when the canvas has not been measured (e.g. the wizard opens in 3D first). */
const DEFAULT_VIEWPORT_ASPECT = 16 / 10;

function viewportAspect(): number {
  const { width, height } = viewStore.getState().viewport;
  return width > 0 && height > 0 ? width / height : DEFAULT_VIEWPORT_ASPECT;
}

/**
 * The calibration wizard: six short steps measured from the live hand, each skippable, with a
 * summary before anything is changed. Hand gestures do not act on the canvas while it is open.
 */
export function CalibrationDialog() {
  const session = useTrackingSession();
  const closeDialog = useEditorStore((state) => state.closeDialog);
  const markOffered = useSettingsStore((state) => state.markCalibrationOffered);
  const setCalibration = useSettingsStore((state) => state.setCalibration);
  const camera = useTrackingState((state) => state.camera);
  const stream = useTrackingState((state) => state.stream);
  const source = useTrackingState((state) => state.source);
  const mirror = useTrackingState((state) => state.preferences.mirror);
  const [aspect] = useState(viewportAspect);
  const [run, setRun] = useState(
    () =>
      new CalibrationRun({
        mirror,
        region: session.store.getState().preferences.gestures.region,
        viewportAspect: aspect,
      }),
  );
  const [view, setView] = useState<CalibrationView>(() => run.view());
  // A playing landmark recording works too (no image, only the tracked hand): handy for
  // development and for checking the wizard without a camera.
  const live =
    (source === 'camera' && camera.status === 'live' && stream !== null) || source === 'playback';

  useEffect(() => {
    markOffered();
  }, [markOffered]);

  // Feed every analysed frame to the run, timed by the frames' own clock (as gestures are).
  useEffect(() => {
    let last = 0;
    return session.frame.subscribe((frame) => {
      last = frame?.timestamp ?? last;
      setView(run.update(frame, last));
    });
  }, [session, run]);

  const close = () => {
    closeDialog();
  };
  const restart = () => {
    const next = new CalibrationRun({
      mirror,
      region: session.store.getState().preferences.gestures.region,
      viewportAspect: aspect,
    });
    setRun(next);
    setView(next.view());
  };
  const skipStep = () => {
    run.skip();
    setView(run.view());
  };
  const apply = (result: CalibrationResult) => {
    const patch = {
      ...(result.hand === null ? {} : { dominantHand: result.hand }),
      ...(result.pinchThreshold === null ? {} : { pinchThreshold: result.pinchThreshold }),
    };
    if (Object.keys(patch).length > 0) {
      session.setGestureSettings(patch);
    }
    if (result.region !== null) {
      session.setInteractionRegion(result.region);
    }
    setCalibration({
      completedAt: new Date().toISOString(),
      hand: result.hand,
      closedRatio: result.closedRatio,
      openRatio: result.releasedRatio ?? result.openRatio,
      pinchThreshold: result.pinchThreshold,
      regionSet: result.region !== null,
    });
    closeDialog();
  };

  const stepIndex =
    view.step === 'finished' ? CALIBRATION_STEPS.length : CALIBRATION_STEPS.indexOf(view.step);

  return (
    <Modal
      titleId="calibration-title"
      onClose={close}
      className="flex w-[560px] max-w-full flex-col p-5"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="calibration-title" className="text-[15px] font-semibold text-ink">
          Calibrate hand tracking
        </h2>
        <span className="text-[12px] text-ink-3" aria-live="polite">
          {view.step === 'finished'
            ? 'Summary'
            : `Step ${stepIndex + 1} of ${CALIBRATION_STEPS.length}`}
        </span>
      </div>
      <ol aria-label="Steps" className="mt-3 flex gap-1">
        {CALIBRATION_STEPS.map((step, index) => (
          <li
            key={step}
            aria-current={index === stepIndex ? 'step' : undefined}
            className={cx(
              'h-1 flex-1 rounded-full',
              index < stepIndex ? 'bg-accent' : index === stepIndex ? 'bg-accent/50' : 'bg-raised',
            )}
          >
            <span className="sr-only">{STEP_COPY[step].title}</span>
          </li>
        ))}
      </ol>

      {view.step === 'finished' ? (
        <Summary
          result={view.result}
          onApply={() => {
            apply(view.result);
          }}
          onRestart={restart}
          onDiscard={close}
        />
      ) : (
        <>
          <h3 className="mt-4 text-[14px] font-medium text-ink">{STEP_COPY[view.step].title}</h3>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
            {STEP_COPY[view.step].instruction}
          </p>

          <div className="mt-3 flex justify-center">
            {!live ? (
              <CameraNeeded
                status={camera.status}
                error={camera.error}
                onStart={() => {
                  void session.startCamera();
                }}
              />
            ) : view.step === 'test' ? (
              <TestPad view={view} aspect={aspect} />
            ) : (
              <CalibrationCamera
                stream={stream}
                mirror={mirror}
                view={view}
                imageAspect={
                  camera.settings !== null && camera.settings.height > 0
                    ? camera.settings.width / camera.settings.height
                    : 16 / 9
                }
              />
            )}
          </div>

          <div className="mt-3 min-h-10" aria-live="polite">
            {view.notice !== null && (
              <p className="text-[12px] font-medium text-ink">{view.notice}</p>
            )}
            {view.done ? (
              <p className="flex items-center gap-1.5 text-[13px] font-medium text-accent-strong">
                <Check size={15} aria-hidden="true" /> Got it
              </p>
            ) : (
              live && (
                <p className="text-[12px] text-ink-2">
                  {view.hint ??
                    (!view.handVisible
                      ? 'Waiting for your hand…'
                      : view.step === 'test' && view.cursor !== null && !insidePad(view.cursor)
                        ? 'Your finger is outside the drawing region: move it towards the targets.'
                        : STEP_PROGRESS[view.step])}
                </p>
              )
            )}
          </div>
          <div
            role="progressbar"
            aria-label={`${STEP_COPY[view.step].title} progress`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(view.progress * 100)}
            className="mt-1 h-1.5 overflow-hidden rounded-full bg-raised"
          >
            <div className="h-full bg-accent" style={{ width: `${view.progress * 100}%` }} />
          </div>

          <div className="mt-5 flex items-center justify-between gap-2">
            <Button onClick={close}>Skip calibration</Button>
            <Button onClick={skipStep}>Skip this step</Button>
          </div>
        </>
      )}
    </Modal>
  );
}

function CameraNeeded({
  status,
  error,
  onStart,
}: {
  status: string;
  error: { title: string; message: string } | null;
  onStart: () => void;
}) {
  return (
    <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-line px-6 text-center">
      {error !== null ? (
        <>
          <p className="text-[13px] font-medium text-ink">{error.title}</p>
          <p className="text-[12px] leading-snug text-ink-2">{error.message}</p>
          <Button className="mt-1" onClick={onStart}>
            Try again
          </Button>
        </>
      ) : status === 'starting' ? (
        <p className="text-[13px] text-ink-2">Starting the camera…</p>
      ) : (
        <>
          <p className="text-[13px] text-ink-2">
            Calibration needs the camera. Video stays on this computer.
          </p>
          <Button variant="primary" className="mt-1" onClick={onStart}>
            Start camera
          </Button>
        </>
      )}
    </div>
  );
}

/** The camera image with the tracked hand and, in the region step, the traced area. */
function CalibrationCamera({
  stream,
  mirror,
  view,
  imageAspect,
}: {
  stream: MediaStream | null;
  mirror: boolean;
  view: CalibrationView;
  imageAspect: number;
}) {
  const session = useTrackingSession();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // The box has the image's shape, so the overlay lines up with the (uncropped) video.
  const width = 480;
  const height = Math.round(width / Math.min(Math.max(imageAspect, 1), 2.4));

  useEffect(() => {
    const context = canvasRef.current?.getContext('2d');
    if (context === null || context === undefined) {
      return;
    }
    const pixelRatio = window.devicePixelRatio || 1;
    drawHandOverlay(context, session.frame.get(), {
      width,
      height,
      pixelRatio,
      mirror,
      showLandmarkIds: false,
      showCursorTrails: false,
    });
    if (view.trace.length > 1) {
      context.strokeStyle = 'rgba(138, 143, 247, 0.9)';
      context.lineWidth = 2;
      context.beginPath();
      view.trace.forEach((point, index) => {
        const x = point.x * width;
        const y = point.y * height;
        if (index === 0) {
          context.moveTo(x, y);
        } else {
          context.lineTo(x, y);
        }
      });
      context.stroke();
    }
  }, [session, mirror, view, height]);

  return (
    <div className="relative overflow-hidden rounded-lg bg-black" style={{ width, height }}>
      {stream !== null && <CameraVideo stream={stream} mirror={mirror} />}
      <canvas
        ref={canvasRef}
        width={Math.round(width * (window.devicePixelRatio || 1))}
        height={Math.round(height * (window.devicePixelRatio || 1))}
        aria-hidden="true"
        className="absolute inset-0 size-full"
      />
    </div>
  );
}

function insidePad(point: { x: number; y: number }): boolean {
  return point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1;
}

/** A miniature canvas with targets; the hand's cursor moves over it as it would on the canvas. */
function TestPad({ view, aspect }: { view: CalibrationView; aspect: number }) {
  const width = 480;
  const height = Math.round(width / Math.min(Math.max(aspect, 1), 2.4));
  const next = view.targetsHit.indexOf(false);
  const hits = view.targetsHit.filter(Boolean).length;
  return (
    <div
      role="img"
      aria-label={`Cursor test: ${hits} of ${TEST_TARGETS.length} targets reached`}
      className="relative overflow-hidden rounded-lg border border-line bg-surface"
      style={{ width, height }}
    >
      {TEST_TARGETS.map((target, index) => (
        <span
          key={index}
          className={cx(
            'absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2',
            view.targetsHit[index] === true
              ? 'border-accent bg-accent text-app'
              : index === next
                ? 'border-accent bg-accent-soft'
                : 'border-line-strong',
          )}
          style={{
            left: target.x * width,
            top: target.y * height,
            width: TEST_TARGET_RADIUS * 2 * height,
            height: TEST_TARGET_RADIUS * 2 * height,
          }}
        >
          {view.targetsHit[index] === true && <Check size={14} aria-hidden="true" />}
        </span>
      ))}
      {view.cursor !== null && (
        // Outside the region the cursor waits at the edge, hollow, pointing the way back in.
        <span
          className={cx(
            'absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow',
            insidePad(view.cursor) ? 'border-white bg-accent' : 'border-accent bg-transparent',
          )}
          style={{
            left: Math.min(Math.max(view.cursor.x, 0), 1) * width,
            top: Math.min(Math.max(view.cursor.y, 0), 1) * height,
          }}
        />
      )}
    </div>
  );
}

function Summary({
  result,
  onApply,
  onRestart,
  onDiscard,
}: {
  result: CalibrationResult;
  onApply: () => void;
  onRestart: () => void;
  onDiscard: () => void;
}) {
  const skipped = 'Skipped (unchanged)';
  const rows: [string, string][] = [
    ['Drawing hand', result.hand === null ? skipped : result.hand === 'right' ? 'Right' : 'Left'],
    [
      'Pinch threshold',
      result.pinchThreshold === null
        ? skipped
        : `${result.pinchThreshold.toFixed(2)} palm sizes (pinched ${result.closedRatio?.toFixed(2) ?? '—'}, relaxed ${result.releasedRatio?.toFixed(2) ?? '—'})`,
    ],
    [
      'Drawing region',
      result.region === null
        ? skipped
        : `${Math.round(result.region.reach * 100)}% reach, centred at ${Math.round(result.region.centerX * 100)}%, ${Math.round(result.region.centerY * 100)}% of the picture`,
    ],
  ];
  const nothing = result.hand === null && result.pinchThreshold === null && result.region === null;
  return (
    <>
      <p className="mt-4 text-[13px] leading-relaxed text-ink-2">
        {nothing
          ? 'Every step was skipped, so there is nothing to save.'
          : 'Save to use these settings. You can change them later in Settings or the Gestures section, or calibrate again.'}
      </p>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]">
        {rows.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-ink-3">{term}</dt>
            <dd className="text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onRestart}>Start over</Button>
        <Button onClick={onDiscard}>{nothing ? 'Close' : 'Discard'}</Button>
        {!nothing && (
          <Button variant="primary" onClick={onApply}>
            Save calibration
          </Button>
        )}
      </div>
    </>
  );
}
