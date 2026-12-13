import { cx } from '../../utils/cx';

export interface SegmentOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

interface SegmentedControlProps<T extends string> {
  /** Accessible name of the group. */
  readonly label: string;
  readonly options: readonly SegmentOption<T>[];
  readonly value: T;
  readonly onChange: (value: T) => void;
}

/** A row of mutually exclusive toggle buttons (exposed as a labelled group of pressed buttons). */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex rounded-lg border border-line bg-app p-0.5"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => {
            onChange(option.value);
          }}
          className={cx(
            'h-6 flex-1 rounded-md text-xs font-medium transition-colors duration-100',
            option.value === value
              ? 'bg-raised text-ink shadow-sm shadow-black/40'
              : 'text-ink-3 hover:text-ink-2',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
