import { useSampled, useTrackingSession, useTrackingState } from '../../app/trackingContext';
import { GESTURE_LABELS } from '../../gestures/gestures';
import { FINGER_NAMES } from '../../hands/landmarks';
import { handColor } from '../../render/handOverlay';
import type { AnalyzedHand } from '../../tracking/handTrackingSession';
import { InspectorSection } from '../inspector/InspectorSection';
import { handednessLabel, palmOrientation } from './format';

const FINGER_LETTERS = { thumb: 'T', index: 'I', middle: 'M', ring: 'R', pinky: 'P' } as const;
const FINGER_LABELS = {
  thumb: 'Thumb',
  index: 'Index',
  middle: 'Middle',
  ring: 'Ring',
  pinky: 'Pinky',
} as const;

type HandRole = 'Drawing' | 'Modifier' | null;

function HandCard({ hand, role }: { hand: AnalyzedHand; role: HandRole }) {
  const { tracked, analysis } = hand;
  const label = `Hand ${tracked.id}, ${handednessLabel(tracked.handedness)}`;
  return (
    <article aria-label={label} className="rounded-lg border border-line px-2.5 py-2 text-[11px]">
      <header className="mb-1.5 flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="size-2 rounded-full"
          style={{ backgroundColor: handColor(tracked.id) }}
        />
        <span className="font-medium text-ink">
          #{tracked.id} {handednessLabel(tracked.handedness)}
        </span>
        <span className="text-ink-3 tabular-nums">
          {Math.round(tracked.observation.handednessScore * 100)}%
        </span>
      </header>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        {role !== null && (
          <>
            <dt className="text-ink-3">Role</dt>
            <dd className="text-right text-ink-2">{role}</dd>
          </>
        )}
        <dt className="text-ink-3">Gesture</dt>
        <dd className="text-right text-ink-2">
          {hand.gesture === 'none' ? '—' : GESTURE_LABELS[hand.gesture]}
        </dd>
        <dt className="text-ink-3">Palm</dt>
        <dd className="text-right text-ink-2 tabular-nums">
          {palmOrientation(analysis)} ({analysis.palmFacing.toFixed(2)})
        </dd>
        <dt className="text-ink-3">Pinch</dt>
        <dd className="text-right text-ink-2 tabular-nums">
          {analysis.pinchRatio.toFixed(2)} × palm · {Math.round(analysis.pinchDistance * 1000)} mm
        </dd>
      </dl>
      <div className="mt-1.5 grid grid-cols-5 gap-1.5" aria-label="Finger extension">
        {FINGER_NAMES.map((finger) => {
          const extension = analysis.fingers[finger].extension;
          return (
            <div
              key={finger}
              role="meter"
              aria-label={`${FINGER_LABELS[finger]} extension`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(extension * 100)}
              className="flex flex-col items-center gap-0.5"
            >
              <span className="relative h-7 w-2 overflow-hidden rounded-sm bg-pressed">
                <span
                  className="absolute inset-x-0 bottom-0 rounded-sm"
                  style={{
                    height: `${Math.round(extension * 100)}%`,
                    backgroundColor: handColor(tracked.id),
                  }}
                />
              </span>
              <span
                className={
                  analysis.fingers[finger].extended ? 'text-ink-2' : 'text-ink-3 opacity-60'
                }
              >
                {FINGER_LETTERS[finger]}
              </span>
            </div>
          );
        })}
      </div>
    </article>
  );
}

export function HandsSection() {
  const session = useTrackingSession();
  const source = useTrackingState((state) => state.source);
  const frame = useSampled(() => session.frame.get(), 100);

  return (
    <InspectorSection title="Hands">
      {source === null ? (
        <p className="text-xs text-ink-3">
          Start the camera or play a recording to see tracked hands.
        </p>
      ) : frame === null || frame.hands.length === 0 ? (
        <p className="text-xs text-ink-3">No hands detected.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {frame.hands.map((hand) => (
            <HandCard
              key={hand.tracked.id}
              hand={hand}
              role={
                frame.control?.handId === hand.tracked.id
                  ? 'Drawing'
                  : frame.control?.secondary?.handId === hand.tracked.id
                    ? 'Modifier'
                    : null
              }
            />
          ))}
        </div>
      )}
    </InspectorSection>
  );
}
