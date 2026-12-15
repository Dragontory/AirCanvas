import { HandFist, ThumbsUp } from 'lucide-react';
import type { HoldKind } from '../../gestures/coordinator';
import type { HandPrompt } from '../../input/handInput';
import { Button } from '../ui/Button';

interface HandPromptCardProps {
  readonly prompt: HandPrompt;
  /** A confirm or cancel gesture being held, for the button fill. */
  readonly hold: { readonly kind: HoldKind; readonly progress: number } | null;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  /** The question asked (the 3D scene says so). */
  readonly title?: string;
}

function HoldFill({ progress }: { readonly progress: number }) {
  return (
    <span
      className="absolute inset-y-0 left-0 bg-white/25"
      style={{ width: `${Math.round(progress * 100)}%` }}
      aria-hidden="true"
    />
  );
}

/**
 * The clear-canvas confirmation for hand control. Not a modal dialog: it must stay answerable by
 * gesture (thumbs up clears, a fist cancels) as well as by mouse, and the canvas stays visible.
 */
export function HandPromptCard({
  prompt,
  hold,
  onConfirm,
  onCancel,
  title = 'Clear the canvas?',
}: HandPromptCardProps) {
  if (prompt.kind === 'nothing-to-clear') {
    return (
      <div className="pointer-events-none absolute inset-x-0 top-4 z-20 flex justify-center">
        <p
          role="status"
          className="animate-fade-in rounded-full bg-black/75 px-3 py-1.5 text-[12px] text-white"
        >
          Nothing to clear
        </p>
      </div>
    );
  }
  return (
    <div className="pointer-events-none absolute inset-x-0 top-4 z-20 flex justify-center">
      <section
        role="alertdialog"
        aria-labelledby="hand-prompt-title"
        aria-describedby="hand-prompt-description"
        className="pointer-events-auto w-[300px] animate-dialog-in rounded-xl border border-line-strong bg-panel/95 p-4 shadow-2xl shadow-black/40 backdrop-blur"
      >
        <h2 id="hand-prompt-title" className="text-[14px] font-semibold text-ink">
          {title}
        </h2>
        <p id="hand-prompt-description" className="mt-1 text-[12px] leading-relaxed text-ink-2">
          Hold a thumbs up to clear, or make a fist to cancel. You can undo this.
        </p>
        <div className="mt-3 flex justify-end gap-2">
          <Button onClick={onCancel} className="relative overflow-hidden">
            {hold?.kind === 'cancel' && <HoldFill progress={hold.progress} />}
            <HandFist size={14} strokeWidth={2} aria-hidden="true" />
            Cancel
          </Button>
          <Button variant="danger" onClick={onConfirm} className="relative overflow-hidden">
            {hold?.kind === 'confirm' && <HoldFill progress={hold.progress} />}
            <ThumbsUp size={14} strokeWidth={2} aria-hidden="true" />
            Clear
          </Button>
        </div>
      </section>
    </div>
  );
}
