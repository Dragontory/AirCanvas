import { Aperture, PencilLine, type LucideIcon } from 'lucide-react';
import { switchDrawingMode } from '../../app/drawingModeActions';
import { isApplePlatform } from '../../app/platform';
import { shortcutLabel } from '../../app/shortcuts';
import { useTrackingSession } from '../../app/trackingContext';
import { useEditorStore } from '../../state/editorStore';
import { DRAWING_MODES, DRAWING_MODE_LABELS, type DrawingMode } from '../../state/drawingMode';
import { cx } from '../../utils/cx';
import { Tooltip } from '../ui/Tooltip';

const apple = isApplePlatform();

const MODE_ICONS: Readonly<Record<DrawingMode, LucideIcon>> = {
  canvas: PencilLine,
  ar: Aperture,
};

const MODE_HINTS: Readonly<Record<DrawingMode, string>> = {
  canvas: 'Draw on an infinite canvas',
  ar: 'Draw over your camera image',
};

/** Canvas or AR: the top bar's drawing mode switch. */
export function DrawingModeSelector() {
  const tracking = useTrackingSession();
  const mode = useEditorStore((state) => state.mode);
  return (
    <div
      role="radiogroup"
      aria-label="Drawing mode"
      className="flex h-7 items-center rounded-lg border border-line bg-app p-0.5"
    >
      {DRAWING_MODES.map((value) => {
        const Icon = MODE_ICONS[value];
        const checked = mode === value;
        return (
          <Tooltip
            key={value}
            label={MODE_HINTS[value]}
            shortcut={shortcutLabel('toggle-ar', apple)}
          >
            <button
              type="button"
              role="radio"
              aria-checked={checked}
              onClick={() => {
                switchDrawingMode(value, tracking);
              }}
              className={cx(
                'flex h-6 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors',
                checked
                  ? 'bg-raised text-ink shadow-sm shadow-black/40'
                  : 'text-ink-3 hover:text-ink-2',
              )}
            >
              <Icon size={13} aria-hidden="true" />
              {DRAWING_MODE_LABELS[value]}
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}
