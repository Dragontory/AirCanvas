import { ChevronDown } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { cx } from '../../utils/cx';

interface InspectorSectionProps {
  readonly title: string;
  readonly children: ReactNode;
  readonly defaultOpen?: boolean;
}

/** Collapsible inspector section with a disclosure button (WAI-ARIA disclosure pattern). */
export function InspectorSection({ title, children, defaultOpen = true }: InspectorSectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();

  return (
    <section className="border-b border-line">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => {
            setOpen((value) => !value);
          }}
          className="flex h-9 w-full items-center justify-between px-4 text-[11px] font-semibold tracking-[0.06em] text-ink-3 uppercase transition-colors hover:text-ink-2"
        >
          {title}
          <ChevronDown
            size={14}
            aria-hidden="true"
            className={cx('transition-transform duration-150', !open && '-rotate-90')}
          />
        </button>
      </h2>
      {open && (
        <div id={contentId} className="px-4 pb-4">
          {children}
        </div>
      )}
    </section>
  );
}
