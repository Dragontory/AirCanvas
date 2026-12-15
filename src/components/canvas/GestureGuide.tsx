import { Hand, X } from 'lucide-react';
import { useTrackingState } from '../../app/trackingContext';
import { useEditorStore } from '../../state/editorStore';
import { Kbd } from '../ui/Kbd';

interface GuideEntry {
  readonly gesture: string;
  readonly how: string;
  readonly action: string;
}

const ENTRIES: readonly GuideEntry[] = [
  { gesture: 'Point', how: 'Index finger up', action: 'Move the cursor' },
  {
    gesture: 'Pinch',
    how: 'Thumb and index together',
    action: 'Draw, or press with the current tool',
  },
  { gesture: 'Two fingers', how: 'Index and middle up, hold', action: 'Erase' },
  { gesture: 'Fist', how: 'Close your hand, hold', action: 'Grab and pan the canvas' },
  {
    gesture: 'Open palm',
    how: 'Hold still',
    action: 'Open the menu: point at an item and pinch',
  },
  { gesture: 'Thumbs up', how: 'Hold', action: 'Accept a suggested shape' },
];

const TWO_HAND_ENTRIES: readonly GuideEntry[] = [
  { gesture: 'Pinch both', how: 'Move, spread, twist', action: 'Pan, zoom and rotate' },
  { gesture: 'Other hand', how: 'Pinch, move up or down', action: 'Brush size' },
  { gesture: 'Both palms', how: 'Hold, then thumbs up', action: 'Clear the canvas' },
];

/** In 3D the same gestures act on the scene. */
const SPATIAL_ENTRIES: readonly GuideEntry[] = [
  { gesture: 'Point', how: 'Index finger up', action: 'Move the cursor on the drawing plane' },
  { gesture: 'Pinch', how: 'Thumb and index together', action: 'Draw on the drawing plane' },
  { gesture: 'Two fingers', how: 'Index and middle up, hold', action: 'Erase whole strokes' },
  { gesture: 'Fist', how: 'Close your hand, hold', action: 'Grab and orbit the scene' },
  {
    gesture: 'Open palm',
    how: 'Hold still',
    action: 'Open the menu: views, turntable and more',
  },
];

const SPATIAL_TWO_HAND_ENTRIES: readonly GuideEntry[] = [
  { gesture: 'Pinch both', how: 'Move, spread, twist', action: 'Pan, zoom and turn the scene' },
  { gesture: 'Other hand', how: 'Pinch, move up or down', action: 'Drawing depth' },
  { gesture: 'Both palms', how: 'Hold, then thumbs up', action: 'Clear the 3D scene' },
];

function GuideList({ entries }: { readonly entries: readonly GuideEntry[] }) {
  return (
    <dl className="flex flex-col gap-1.5">
      {entries.map((entry) => (
        <div key={entry.gesture} className="grid grid-cols-[84px_1fr] gap-x-2">
          <dt className="font-medium text-ink">{entry.gesture}</dt>
          <dd className="text-ink-2">
            {entry.action}
            <span className="block text-[10px] text-ink-3">{entry.how}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * A compact, non-modal reference card for the gestures. It floats over the canvas instead of
 * opening as a dialog, because a dialog would block the canvas and could not be closed by hand.
 */
export function GestureGuide() {
  const open = useEditorStore((state) => state.gestureGuideOpen);
  const close = useEditorStore((state) => state.closeGestureGuide);
  const enabled = useTrackingState((state) => state.preferences.gestures.enabled);
  const spatial = useEditorStore((state) => state.mode === '3d');
  if (!open) {
    return null;
  }
  return (
    <section
      aria-label="Gesture guide"
      className="pointer-events-auto absolute bottom-3 left-3 z-10 w-[272px] rounded-xl border border-line-strong bg-panel/95 p-3 text-[11px] shadow-xl shadow-black/40 backdrop-blur"
    >
      <header className="mb-2 flex items-center gap-1.5">
        <Hand size={13} strokeWidth={2} className="text-accent-strong" aria-hidden="true" />
        <h2 className="flex-1 text-xs font-semibold text-ink">
          {spatial ? 'Gestures in 3D' : 'Gestures'}
        </h2>
        <button
          type="button"
          aria-label="Close gesture guide"
          className="flex size-5 items-center justify-center rounded text-ink-3 hover:bg-hover hover:text-ink"
          onClick={close}
        >
          <X size={12} strokeWidth={2} aria-hidden="true" />
        </button>
      </header>
      {!enabled && (
        <p className="mb-2 rounded-md bg-pressed px-2 py-1 text-ink-2">
          Hand control is off. Turn it on in the Gestures section of Hand tracking.
        </p>
      )}
      <GuideList entries={spatial ? SPATIAL_ENTRIES : ENTRIES} />
      <h3 className="mt-2.5 mb-1.5 border-t border-line pt-2 text-[10px] font-semibold tracking-wide text-ink-3 uppercase">
        Two hands
      </h3>
      <GuideList entries={spatial ? SPATIAL_TWO_HAND_ENTRIES : TWO_HAND_ENTRIES} />
      <p className="mt-2 border-t border-line pt-2 text-[10px] leading-snug text-ink-3">
        Losing the hand for more than half a second ends the stroke: open your fingers, then pinch
        again. In the menu, the centre goes back or closes it.
      </p>
      <p className="mt-1.5 text-[10px] text-ink-3">
        <Kbd>G</Kbd> shows or hides this guide.
      </p>
    </section>
  );
}
