import type { ReactNode } from 'react';
import { cx } from '../../utils/cx';
import { Kbd } from './Kbd';

export type TooltipSide = 'top' | 'top-end' | 'right' | 'bottom' | 'bottom-end' | 'left';

const SIDE_CLASSES: Record<TooltipSide, string> = {
  top: 'bottom-full left-1/2 mb-2 -translate-x-1/2',
  'top-end': 'bottom-full right-0 mb-2',
  right: 'left-full top-1/2 ml-2.5 -translate-y-1/2',
  bottom: 'top-full left-1/2 mt-2 -translate-x-1/2',
  'bottom-end': 'top-full right-0 mt-2',
  left: 'right-full top-1/2 mr-2.5 -translate-y-1/2',
};

interface TooltipProps {
  readonly label: string;
  readonly shortcut?: string | undefined;
  readonly side?: TooltipSide;
  readonly children: ReactNode;
}

/**
 * CSS-only tooltip shown after a short hover delay, or immediately on keyboard focus.
 * It is `aria-hidden` because the wrapped control already carries the same text as its label.
 */
export function Tooltip({ label, shortcut, side = 'bottom', children }: TooltipProps) {
  return (
    <span className="group/tooltip relative inline-flex">
      {children}
      <span
        aria-hidden="true"
        className={cx(
          'pointer-events-none absolute z-50 flex items-center gap-2 rounded-md border border-line-strong bg-raised px-2 py-1 text-[11px] font-medium whitespace-nowrap text-ink opacity-0 shadow-lg shadow-black/40 transition-opacity duration-100',
          'group-hover/tooltip:opacity-100 group-hover/tooltip:delay-500 group-has-[:focus-visible]/tooltip:opacity-100',
          SIDE_CLASSES[side],
        )}
      >
        {label}
        {shortcut !== undefined && <Kbd>{shortcut}</Kbd>}
      </span>
    </span>
  );
}
