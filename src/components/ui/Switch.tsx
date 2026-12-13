import { useId } from 'react';
import { cx } from '../../utils/cx';

interface SwitchProps {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  readonly description?: string;
}

/** A labelled on/off switch (`role="switch"`). */
export function Switch({ label, checked, onChange, disabled = false, description }: SwitchProps) {
  const labelId = useId();
  const descriptionId = useId();
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <span className="min-w-0">
        <span id={labelId} className="block text-xs text-ink-2">
          {label}
        </span>
        {description !== undefined && (
          <span id={descriptionId} className="block text-[11px] text-ink-3">
            {description}
          </span>
        )}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        aria-describedby={description === undefined ? undefined : descriptionId}
        disabled={disabled}
        onClick={() => {
          onChange(!checked);
        }}
        className={cx(
          'relative h-[18px] w-8 shrink-0 rounded-full transition-colors duration-150 disabled:opacity-40',
          checked ? 'bg-accent' : 'bg-pressed',
        )}
      >
        <span
          aria-hidden="true"
          className={cx(
            'absolute top-[3px] left-[3px] size-3 rounded-full bg-white shadow transition-transform duration-150',
            checked && 'translate-x-[14px]',
          )}
        />
      </button>
    </div>
  );
}
