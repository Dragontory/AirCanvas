import type { LucideIcon } from 'lucide-react';
import type { ButtonHTMLAttributes } from 'react';
import { cx } from '../../utils/cx';
import { Tooltip, type TooltipSide } from './Tooltip';

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  readonly icon: LucideIcon;
  /** Accessible name; also shown as the tooltip. */
  readonly label: string;
  readonly shortcut?: string | undefined;
  /** When defined, the button is a toggle and exposes `aria-pressed`. */
  readonly active?: boolean;
  readonly tooltipSide?: TooltipSide;
  readonly size?: 'xs' | 'sm' | 'md';
}

export function IconButton({
  icon: Icon,
  label,
  shortcut,
  active,
  tooltipSide = 'bottom',
  size = 'md',
  className,
  ...buttonProps
}: IconButtonProps) {
  return (
    <Tooltip label={label} shortcut={shortcut} side={tooltipSide}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        className={cx(
          'inline-flex items-center justify-center rounded-lg transition-colors duration-100',
          'disabled:pointer-events-none disabled:opacity-35',
          size === 'md' ? 'size-9' : size === 'sm' ? 'size-8' : 'size-6 rounded-md',
          active === true
            ? 'bg-accent-soft text-accent-strong'
            : 'text-ink-2 hover:bg-hover hover:text-ink active:bg-pressed',
          className,
        )}
        {...buttonProps}
      >
        <Icon
          size={size === 'md' ? 18 : size === 'sm' ? 16 : 14}
          strokeWidth={size === 'xs' ? 2 : 1.75}
          aria-hidden="true"
        />
      </button>
    </Tooltip>
  );
}
