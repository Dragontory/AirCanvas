import { useRef, useState, type ChangeEvent, type FocusEvent, type KeyboardEvent } from 'react';

/**
 * Text-field behaviour for values that should only change on commit: edits are held as a local
 * draft, Enter or blur commits, Escape reverts.
 */
export function useDraftInput(value: string, onCommit: (draft: string) => void) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);

  return {
    value: draft ?? value,
    onFocus: (event: FocusEvent<HTMLInputElement>) => {
      setDraft(value);
      event.currentTarget.select();
    },
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      setDraft(event.target.value);
    },
    onBlur: () => {
      if (!cancelled.current && draft !== null && draft !== value) {
        onCommit(draft);
      }
      cancelled.current = false;
      setDraft(null);
    },
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter') {
        event.currentTarget.blur();
      } else if (event.key === 'Escape') {
        cancelled.current = true;
        event.currentTarget.blur();
      }
    },
  };
}
