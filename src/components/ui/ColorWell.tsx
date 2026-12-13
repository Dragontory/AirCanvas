import { cx } from '../../utils/cx';

interface ColorWellProps {
  readonly color: string;
  readonly label: string;
  readonly onChange: (color: string) => void;
  readonly className?: string;
}

/**
 * A colour swatch that opens the operating system's colour picker. The native input covers the
 * swatch invisibly so clicks reach it directly (more reliable than a visually hidden input).
 */
export function ColorWell({ color, label, onChange, className }: ColorWellProps) {
  return (
    <span
      className={cx(
        'relative inline-block shrink-0 overflow-hidden ring-1 ring-white/15 ring-inset transition-transform duration-100 hover:scale-105',
        className,
      )}
      style={{ backgroundColor: color }}
    >
      <input
        type="color"
        aria-label={label}
        value={color}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className="absolute inset-0 size-full cursor-pointer opacity-0"
      />
    </span>
  );
}
