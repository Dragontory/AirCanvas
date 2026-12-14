import { useId, useState } from 'react';
import { useProjectManager } from '../../app/projectContext';
import { downloadBlob, downloadText } from '../../project/download';
import {
  canvasToBlob,
  EXPORT_SCALES,
  rasterSize,
  renderRaster,
  type ExportScale,
} from '../../project/exportRaster';
import { exportBounds } from '../../project/exportScene';
import { renderSvg } from '../../project/exportSvg';
import { PROJECT_FILE_EXTENSION, projectFileName } from '../../project/projectFormat';
import { useEditorStore } from '../../state/editorStore';
import { cx } from '../../utils/cx';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { SegmentedControl } from '../ui/SegmentedControl';

export type ExportFormat = 'png' | 'png-transparent' | 'svg' | 'project';

const FORMATS: readonly {
  readonly value: ExportFormat;
  readonly label: string;
  readonly description: string;
  readonly extension: string;
}[] = [
  {
    value: 'png',
    label: 'PNG image',
    description: 'The drawing on its canvas background.',
    extension: '.png',
  },
  {
    value: 'png-transparent',
    label: 'Transparent PNG',
    description: 'Ink only, with a transparent background.',
    extension: ' (transparent).png',
  },
  {
    value: 'svg',
    label: 'SVG vector',
    description:
      'Scalable paths with one group per layer. Pencil grain is exported as flat colour.',
    extension: '.svg',
  },
  {
    value: 'project',
    label: 'AirCanvas project',
    description: 'Editable layers and strokes. Import it later to keep drawing.',
    extension: PROJECT_FILE_EXTENSION,
  },
];

const SCALE_OPTIONS = EXPORT_SCALES.map((scale) => ({
  value: String(scale) as `${ExportScale}`,
  label: `${scale}×`,
}));

/** Downloads the drawing as an image or a project file. Hidden layers are never exported. */
export function ExportDialog() {
  const manager = useProjectManager();
  const closeDialog = useEditorStore((state) => state.closeDialog);
  const [format, setFormat] = useState<ExportFormat>('png');
  const [scale, setScale] = useState<ExportScale>(2);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const groupId = useId();

  const scene = manager.scene();
  const bounds = exportBounds(scene);
  const isImage = format !== 'project';
  const isRaster = format === 'png' || format === 'png-transparent';
  const size = bounds === null ? null : rasterSize(bounds, scale);
  const chosen = FORMATS.find((entry) => entry.value === format)!;
  const fileName = projectFileName(scene.name, chosen.extension);
  const nothingVisible = isImage && bounds === null;

  const runExport = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      if (format === 'project') {
        downloadText(manager.exportJson(), fileName, 'application/json');
      } else if (format === 'svg') {
        const svg = renderSvg(scene, { transparent: false });
        if (svg !== null) {
          downloadText(svg, fileName, 'image/svg+xml');
        }
      } else {
        const canvas = renderRaster(scene, { scale, transparent: format === 'png-transparent' });
        if (canvas !== null) {
          downloadBlob(await canvasToBlob(canvas), fileName);
          canvas.width = 0;
          canvas.height = 0;
        }
      }
      closeDialog();
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : String(exportError));
      setBusy(false);
    }
  };

  return (
    <Modal titleId="export-title" onClose={closeDialog} className="w-[420px] p-5">
      <h2 id="export-title" className="text-[15px] font-semibold text-ink">
        Export
      </h2>
      <div role="radiogroup" aria-labelledby="export-title" className="mt-3 flex flex-col gap-1.5">
        {FORMATS.map((entry) => (
          <label
            key={entry.value}
            className={cx(
              'flex cursor-pointer gap-3 rounded-lg border px-3 py-2.5 transition-colors',
              entry.value === format
                ? 'border-accent bg-accent-soft'
                : 'border-line hover:border-line-strong',
            )}
          >
            <input
              type="radio"
              name={groupId}
              value={entry.value}
              checked={entry.value === format}
              onChange={() => {
                setFormat(entry.value);
              }}
              className="mt-0.5 accent-[var(--color-accent)]"
            />
            <span>
              <span className="block text-[13px] font-medium text-ink">{entry.label}</span>
              <span className="block text-[12px] leading-snug text-ink-3">{entry.description}</span>
            </span>
          </label>
        ))}
      </div>

      {isRaster && (
        <div className="mt-4 flex items-center gap-3">
          <span className="text-xs text-ink-2">Resolution</span>
          <div className="w-36">
            <SegmentedControl
              label="Resolution"
              options={SCALE_OPTIONS}
              value={String(scale) as `${ExportScale}`}
              onChange={(value) => {
                setScale(Number(value) as ExportScale);
              }}
            />
          </div>
          {size !== null && (
            <span className="text-xs text-ink-3 tabular-nums">
              {size.width} × {size.height} px
              {size.scale < scale && ' (reduced to the browser’s limit)'}
            </span>
          )}
        </div>
      )}

      <p className="mt-4 truncate text-xs text-ink-3">
        File: <span className="text-ink-2">{fileName}</span>
      </p>
      {nothingVisible && (
        <p role="status" className="mt-2 text-xs text-danger-strong">
          Nothing visible to export. Draw something, or show hidden layers.
        </p>
      )}
      {error !== null && (
        <p role="alert" className="mt-2 text-xs text-danger-strong">
          Export failed: {error}
        </p>
      )}

      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={closeDialog}>Cancel</Button>
        <Button
          variant="primary"
          autoFocus
          disabled={busy || nothingVisible}
          onClick={() => {
            void runExport();
          }}
        >
          {busy ? 'Exporting…' : 'Export'}
        </Button>
      </div>
    </Modal>
  );
}
