import type { ReactNode } from 'react';
import { cx } from '../../utils/cx';

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cx(
        'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-line-strong bg-app px-1 font-sans text-[10px] font-medium text-ink-2',
        className,
      )}
    >
      {children}
    </kbd>
  );
}
