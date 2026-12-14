import { CircleCheck, TriangleAlert, X } from 'lucide-react';
import { useEffect } from 'react';
import { useProjectManager, useProjectState } from '../../app/projectContext';
import { cx } from '../../utils/cx';

export const INFO_TOAST_MS = 5000;
const MAX_DETAILS = 8;

/**
 * Reports project events: restored and imported drawings (dismissed automatically) and problems
 * such as rejected imports, which stay until dismissed and list what was wrong.
 */
export function ProjectToast() {
  const manager = useProjectManager();
  const notice = useProjectState((state) => state.notice);

  useEffect(() => {
    if (notice?.kind !== 'info') {
      return;
    }
    const timer = setTimeout(() => {
      manager.dismissNotice();
    }, INFO_TOAST_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [manager, notice]);

  if (notice === null) {
    return null;
  }
  const error = notice.kind === 'error';
  const Icon = error ? TriangleAlert : CircleCheck;
  const hidden = notice.details.length - MAX_DETAILS;
  return (
    <div
      role={error ? 'alert' : 'status'}
      className={cx(
        'pointer-events-auto fixed bottom-12 left-1/2 z-[90] flex w-[min(460px,calc(100vw-32px))] -translate-x-1/2 animate-fade-in gap-3 rounded-xl border bg-raised p-3.5 shadow-2xl shadow-black/50',
        error ? 'border-danger/50' : 'border-line-strong',
      )}
    >
      <Icon
        size={18}
        aria-hidden="true"
        className={cx('mt-px shrink-0', error ? 'text-danger-strong' : 'text-accent-strong')}
      />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium text-ink">{notice.title}</p>
        {notice.details.length > 0 && (
          <ul className="mt-1 max-h-48 space-y-0.5 overflow-y-auto text-[12px] leading-snug text-ink-2">
            {notice.details.slice(0, MAX_DETAILS).map((detail) => (
              <li key={detail} className="break-words">
                {detail}
              </li>
            ))}
            {hidden > 0 && <li className="text-ink-3">…and {hidden} more</li>}
          </ul>
        )}
      </div>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => {
          manager.dismissNotice();
        }}
        className="-mt-1 -mr-1 flex size-7 shrink-0 items-center justify-center rounded-md text-ink-3 hover:bg-hover hover:text-ink"
      >
        <X size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
