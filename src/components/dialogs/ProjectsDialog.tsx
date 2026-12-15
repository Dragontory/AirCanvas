import { FilePlus, ImageOff, Sparkles, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useProjectManager, useProjectState } from '../../app/projectContext';
import { PROJECT_FILE_EXTENSION } from '../../project/projectFormat';
import type { ProjectSummary } from '../../project/projectStorage';
import { useEditorStore } from '../../state/editorStore';
import { cx } from '../../utils/cx';
import { formatRelativeTime } from '../../utils/relativeTime';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { Modal } from '../ui/Modal';

function ProjectRow({ summary, current }: { summary: ProjectSummary; current: boolean }) {
  const manager = useProjectManager();
  const closeDialog = useEditorStore((state) => state.closeDialog);
  const [confirming, setConfirming] = useState(false);
  const details = [
    formatRelativeTime(summary.modifiedAt),
    `${summary.strokeCount} ${summary.strokeCount === 1 ? 'stroke' : 'strokes'}`,
    `${summary.layerCount} ${summary.layerCount === 1 ? 'layer' : 'layers'}`,
  ].join(' · ');

  return (
    <li
      className={cx(
        'flex items-center gap-3 rounded-lg p-1.5 pr-2 transition-colors',
        current ? 'bg-accent-soft' : 'hover:bg-hover',
      )}
    >
      <button
        type="button"
        aria-label={`Open ${summary.name}, edited ${details}`}
        aria-current={current ? 'true' : undefined}
        onClick={() => {
          closeDialog();
          void manager.open(summary.id);
        }}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span className="flex h-12 w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-md bg-app ring-1 ring-line">
          {summary.thumbnail === null ? (
            <ImageOff size={16} className="text-ink-3" aria-hidden="true" />
          ) : (
            <img src={summary.thumbnail} alt="" className="size-full object-contain" />
          )}
        </span>
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            <span className="truncate text-[13px] font-medium text-ink">{summary.name}</span>
            {current && (
              <span className="shrink-0 rounded bg-accent-soft px-1.5 py-px text-[10px] font-semibold tracking-wide text-accent-strong uppercase">
                Open
              </span>
            )}
          </span>
          <span className="block truncate text-[11px] text-ink-3">{details}</span>
        </span>
      </button>
      {confirming ? (
        <span className="flex shrink-0 items-center gap-1.5">
          <Button
            variant="danger"
            className="h-7 px-2.5 text-xs"
            autoFocus
            onClick={() => {
              setConfirming(false);
              void manager.deleteProject(summary.id);
            }}
          >
            Delete
          </Button>
          <Button
            className="h-7 px-2.5 text-xs"
            onClick={() => {
              setConfirming(false);
            }}
          >
            Keep
          </Button>
        </span>
      ) : (
        <IconButton
          icon={Trash2}
          label={`Delete ${summary.name}`}
          size="sm"
          tooltipSide="left"
          className="hover:text-danger"
          onClick={() => {
            setConfirming(true);
          }}
        />
      )}
    </li>
  );
}

/** Lists the drawings stored in this browser; starts new ones and imports project files. */
export function ProjectsDialog() {
  const manager = useProjectManager();
  const closeDialog = useEditorStore((state) => state.closeDialog);
  const recent = useProjectState((state) => state.recent);
  const projectId = useProjectState((state) => state.projectId);
  const unavailable = useProjectState((state) => state.status === 'unavailable');
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void manager.refreshRecent();
  }, [manager]);

  return (
    <Modal titleId="projects-title" onClose={closeDialog} className="flex w-[480px] flex-col p-5">
      <h2 id="projects-title" className="text-[15px] font-semibold text-ink">
        Drawings
      </h2>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
        {unavailable
          ? 'This browser does not offer local storage here, so drawings cannot be kept. Export a project file to keep your work.'
          : 'Drawings are saved automatically in this browser on this computer. Export a project file to back one up or move it elsewhere.'}
      </p>

      <div className="mt-4 flex gap-2">
        <Button
          variant="primary"
          autoFocus
          onClick={() => {
            closeDialog();
            void manager.newProject();
          }}
        >
          <FilePlus size={15} aria-hidden="true" />
          New drawing
        </Button>
        <Button
          onClick={() => {
            fileInput.current?.click();
          }}
        >
          <Upload size={15} aria-hidden="true" />
          Import project file…
        </Button>
        <Button
          onClick={() => {
            closeDialog();
            void manager.openExample();
          }}
        >
          <Sparkles size={15} aria-hidden="true" />
          Open example
        </Button>
        <input
          ref={fileInput}
          type="file"
          accept={`${PROJECT_FILE_EXTENSION},.json,application/json`}
          aria-label="Project file to import"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file !== undefined) {
              closeDialog();
              void manager.importFile(file);
            }
          }}
        />
      </div>

      <h3 className="mt-5 text-[11px] font-semibold tracking-[0.06em] text-ink-3 uppercase">
        Recent
      </h3>
      {recent.length === 0 ? (
        <p className="mt-2 rounded-lg border border-dashed border-line px-4 py-6 text-center text-[13px] text-ink-3">
          Nothing saved yet. Your drawings will appear here.
        </p>
      ) : (
        <ul aria-label="Recent drawings" className="mt-1.5 -mx-1.5 max-h-[50vh] overflow-y-auto">
          {recent.map((summary) => (
            <ProjectRow key={summary.id} summary={summary} current={summary.id === projectId} />
          ))}
        </ul>
      )}

      <div className="mt-5 flex justify-end">
        <Button onClick={closeDialog}>Close</Button>
      </div>
    </Modal>
  );
}
