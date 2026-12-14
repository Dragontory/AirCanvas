import { Shapes, ThumbsUp } from 'lucide-react';
import type { ShapeSuggestion } from '../../recognition/shapeSuggestions';
import { Kbd } from '../ui/Kbd';

interface ShapeSuggestionChipProps {
  readonly suggestion: ShapeSuggestion;
  /** Hand control is on: mention that a thumbs up converts too. */
  readonly handControl: boolean;
  readonly onAccept: () => void;
  readonly onDismiss: () => void;
}

/**
 * Offers to replace the stroke just drawn with the recognised shape, previewed on the canvas.
 * Nothing changes unless it is accepted; ignoring it keeps the freehand stroke.
 */
export function ShapeSuggestionChip({
  suggestion,
  handControl,
  onAccept,
  onDismiss,
}: ShapeSuggestionChipProps) {
  const { label } = suggestion.recognition;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center">
      <div
        role="status"
        aria-label={`${label} recognised`}
        className="pointer-events-auto flex animate-fade-in items-center gap-2 rounded-full border border-line-strong bg-raised/95 py-1 pr-1 pl-3 text-xs text-ink-2 shadow-lg shadow-black/40"
      >
        <Shapes size={13} aria-hidden="true" className="text-accent-strong" />
        <span>
          Looks like a <span className="font-medium text-ink">{label.toLowerCase()}</span>
        </span>
        <button
          type="button"
          onClick={onAccept}
          className="flex h-6 items-center gap-1.5 rounded-full bg-accent-soft px-2.5 font-medium text-accent-strong hover:bg-accent hover:text-app"
        >
          Convert
          <Kbd className="h-4 border-accent/40 bg-transparent text-current">Enter</Kbd>
          {handControl && <ThumbsUp size={12} aria-label="or thumbs up" />}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="flex h-6 items-center gap-1.5 rounded-full px-2.5 font-medium text-ink-2 hover:bg-hover hover:text-ink"
        >
          Keep
          <Kbd className="h-4">Esc</Kbd>
        </button>
      </div>
    </div>
  );
}
