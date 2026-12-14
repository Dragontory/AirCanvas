import { Check, TriangleAlert } from 'lucide-react';
import { useProjectManager, useProjectState } from '../../app/projectContext';
import { shortcutLabel } from '../../app/shortcuts';
import { isApplePlatform } from '../../app/platform';

const apple = isApplePlatform();

/** Where the open drawing stands with local storage, next to its name. */
export function SaveStatus() {
  const manager = useProjectManager();
  const status = useProjectState((state) => state.status);
  const error = useProjectState((state) => state.error);

  if (status === 'new') {
    return null;
  }
  if (status === 'error') {
    return (
      <span role="status" className="flex items-center gap-1.5 text-xs text-danger-strong">
        <TriangleAlert size={13} aria-hidden="true" />
        <span title={error ?? undefined}>Not saved</span>
        <button
          type="button"
          onClick={() => {
            void manager.save({ forceThumbnail: true });
          }}
          className="rounded px-1 font-medium underline-offset-2 hover:underline"
        >
          Retry
        </button>
      </span>
    );
  }
  if (status === 'unavailable') {
    return (
      <span
        className="flex items-center gap-1.5 text-xs text-ink-3"
        title="This browser offers no local storage here. Export a project file to keep your work."
      >
        <TriangleAlert size={13} aria-hidden="true" />
        Not stored
      </span>
    );
  }
  const saved = status === 'saved';
  return (
    <span
      className="flex items-center gap-1 text-xs text-ink-3"
      title={`Saved automatically in this browser (${shortcutLabel('save', apple) ?? ''} saves now)`}
    >
      {saved && <Check size={13} aria-hidden="true" />}
      {saved ? 'Saved' : 'Saving…'}
    </span>
  );
}
