import { useId, useState } from 'react';
import { arFrameBounds } from '../../ar/arFrame';
import { renderArComposite } from '../../ar/arExport';
import { captureArBackdrop } from '../../ar/arStore';
import { useProjectManager } from '../../app/projectContext';
import { useTrackingSession } from '../../app/trackingContext';
import { previewAspect } from '../tracking/previewGeometry';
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

export type ExportFormat =
  'png' | 'png-transparent' | 'svg' | 'project' | 'ar-composite' | 'ar-ink' | 'ar-svg';

interface FormatEntry {
  readonly value: ExportFormat;
  readonly label: string;
  readonly description: string;
  readonly extension: string;
}

const PROJECT_FORMAT_ENTRY: FormatEntry = {
  value: 'project',
  label: 'AirCanvas project',
  description: 'Editable layers and strokes. Import it later to keep drawing.',
  extension: PROJECT_FILE_EXTENSION,
};

/** AR mode exports cover the camera image's area (the AR frame). */
const AR_FORMATS: readonly FormatEntry[] = [
  {
    value: 'ar-composite',
    label: 'Camera and drawing',
    description:
      'PNG of what AR mode shows: the camera image (frozen, or the current frame) with your drawing over it.',
    extension: ' (camera).png',
  },
  {
    value: 'ar-ink',
    label: 'Drawing only',
    description: 'Transparent PNG of the ink over the camera area, without the camera image.',
    extension: ' (drawing).png',
  },
  {
    value: 'ar-svg',
    label: 'SVG vector',
    description: 'Scalable paths over the camera area, without the camera image.',
    extension: '.svg',
  },
  PROJECT_FORMAT_ENTRY,
];

const FORMATS: readonly FormatEntry[] = [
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
  PROJECT_FORMAT_ENTRY,
];

const SCALE_OPTIONS = EXPORT_SCALES.map((scale) => ({
  value: String(scale) as `${ExportScale}`,
  label: `${scale}×`,
}));

/** Downloads the drawing as an image or a project file. Hidden layers are never exported. */
export function ExportDialog() {
  const manager = useProjectManager();
  const tracking = useTrackingSession();
  const closeDialog = useEditorStore((state) => state.closeDialog);
  const ar = useEditorStore((state) => state.mode === 'ar');
  const opacity = useEditorStore((state) => state.arVideoOpacity);
  const [format, setFormat] = useState<ExportFormat>(ar ? 'ar-composite' : 'png');
  const [scale, setScale] = useState<ExportScale>(ar ? 1 : 2);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Read once: whether there is a camera image to put in the composite.
  const [hasCameraImage] = useState(() => captureArBackdrop() !== null);
  const groupId = useId();

  const formats = ar ? AR_FORMATS : FORMATS;
  const scene = manager.scene();
  const frame = ar ? arFrameBounds(previewAspect(tracking.store.getState())) : null;
  const inkBounds = exportBounds(scene);
  const bounds = frame ?? inkBounds;
  const isImage = format !== 'project';
  const isRaster =
    format === 'png' ||
    format === 'png-transparent' ||
    format === 'ar-composite' ||
    format === 'ar-ink';
  const size = bounds === null ? null : rasterSize(bounds, scale);
  const chosen = formats.find((entry) => entry.value === format) ?? formats[0]!;
  const fileName = projectFileName(scene.name, chosen.extension);
  // The composite always has something to show (at least the camera area).
  const nothingVisible = isImage && format !== 'ar-composite' && inkBounds === null;

  const runExport = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      if (format === 'project') {
        downloadText(manager.exportJson(), fileName, 'application/json');
      } else if (format === 'svg' || format === 'ar-svg') {
        const svg = renderSvg(
          scene,
          frame === null ? { transparent: false } : { transparent: true, bounds: frame },
        );
        if (svg !== null) {
          downloadText(svg, fileName, 'image/svg+xml');
        }
      } else if (format === 'ar-composite' || format === 'ar-ink') {
        const area = frame ?? arFrameBounds(previewAspect(tracking.store.getState()));
        const canvas =
          format === 'ar-composite'
            ? renderArComposite(scene, {
                frame: area,
                scale,
                backdrop: captureArBackdrop(),
                mirror: tracking.store.getState().preferences.mirror,
                opacity,
              })
            : renderRaster(scene, { scale, transparent: true, bounds: area });
        if (canvas !== null) {
          downloadBlob(await canvasToBlob(canvas), fileName);
          canvas.width = 0;
          canvas.height = 0;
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
        {formats.map((entry) => (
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

      {format === 'ar-composite' && !hasCameraImage && (
        <p role="status" className="mt-4 text-xs text-ink-2">
          There is no camera image right now, so the background will be black. Start the camera or
          freeze an image first to include it.
        </p>
      )}
      {ar && format !== 'project' && (
        <p className="mt-4 text-xs leading-relaxed text-ink-3">
          AR exports cover the camera image’s area. Ink drawn outside it is left out.
        </p>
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
