import { useId, useState } from 'react';
import { useProjectManager } from '../../app/projectContext';
import { useSpatialEngine } from '../../app/spatialContext';
import { downloadBlob, downloadText } from '../../project/download';
import { PROJECT_FILE_EXTENSION, projectFileName } from '../../project/projectFormat';
import { activeSpatialRenderer } from '../../spatial/spatialRendering';
import { useSpatialStore } from '../../spatial/spatialStore';
import { useLiveValue } from '../../hooks/useLiveValue';
import { useEditorStore } from '../../state/editorStore';
import { cx } from '../../utils/cx';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { SegmentedControl } from '../ui/SegmentedControl';

export type SpatialExportFormat = 'glb' | 'view-png' | 'view-png-transparent' | 'project';

interface FormatEntry {
  readonly value: SpatialExportFormat;
  readonly label: string;
  readonly description: string;
  readonly extension: string;
}

const FORMATS: readonly FormatEntry[] = [
  {
    value: 'glb',
    label: 'GLB 3D model',
    description:
      'The strokes as tube meshes, for Blender, three.js and other glTF viewers. One scene unit is 10 cm.',
    extension: '.glb',
  },
  {
    value: 'view-png',
    label: 'PNG of the view',
    description: 'What the 3D view shows from the current angle, with grid and axes if shown.',
    extension: ' (3D view).png',
  },
  {
    value: 'view-png-transparent',
    label: 'Transparent PNG of the view',
    description: 'Only the strokes from the current angle, without background, grid or axes.',
    extension: ' (3D view, transparent).png',
  },
  {
    value: 'project',
    label: 'AirCanvas project',
    description: 'The 3D scene, camera and depth with the 2D drawing. Import it to keep drawing.',
    extension: PROJECT_FILE_EXTENSION,
  },
];

/** Images of the view are a multiple of the viewport size; WebGL limits rule out 4×. */
const VIEW_SCALES = [1, 2] as const;
type ViewScale = (typeof VIEW_SCALES)[number];
const SCALE_OPTIONS = VIEW_SCALES.map((scale) => ({
  value: String(scale) as `${ViewScale}`,
  label: `${scale}×`,
}));

/** Exports of 3D mode: a GLB model, a picture of the view, or the project. */
export function SpatialExportDialog() {
  const manager = useProjectManager();
  const spatial = useSpatialEngine();
  const closeDialog = useEditorStore((state) => state.closeDialog);
  const viewport = useSpatialStore((state) => state.viewport);
  const renderer = useLiveValue(activeSpatialRenderer);
  const [format, setFormat] = useState<SpatialExportFormat>('glb');
  const [scale, setScale] = useState<ViewScale>(2);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const groupId = useId();

  const name = manager.scene().name;
  const chosen = FORMATS.find((entry) => entry.value === format) ?? FORMATS[0]!;
  const fileName = projectFileName(name, chosen.extension);
  const isView = format === 'view-png' || format === 'view-png-transparent';
  const empty = spatial.strokes.length === 0;
  const nothingToExport = format !== 'project' && empty;
  const noRenderer = isView && renderer === null;

  const runExport = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      if (format === 'project') {
        downloadText(manager.exportJson(), fileName, 'application/json');
      } else if (format === 'glb') {
        // The exporter needs Three.js: loaded only when a model is exported.
        const { exportGlb } = await import('../../spatial/three/exportGlb');
        const buffer = await exportGlb(spatial.strokes, name);
        downloadBlob(new Blob([buffer], { type: 'model/gltf-binary' }), fileName);
      } else {
        const blob = await renderer?.snapshot({
          scale,
          transparent: format === 'view-png-transparent',
        });
        if (blob === null || blob === undefined) {
          throw new Error('the 3D view could not be captured');
        }
        downloadBlob(blob, fileName);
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
        Export 3D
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

      {isView && (
        <div className="mt-4 flex items-center gap-3">
          <span className="text-xs text-ink-2">Resolution</span>
          <div className="w-24">
            <SegmentedControl
              label="Resolution"
              options={SCALE_OPTIONS}
              value={String(scale) as `${ViewScale}`}
              onChange={(value) => {
                setScale(Number(value) as ViewScale);
              }}
            />
          </div>
          <span className="text-xs text-ink-3 tabular-nums">
            {Math.round(viewport.width * scale)} × {Math.round(viewport.height * scale)} px
          </span>
        </div>
      )}

      <p className="mt-4 truncate text-xs text-ink-3">
        File: <span className="text-ink-2">{fileName}</span>
      </p>
      {nothingToExport && (
        <p role="status" className="mt-2 text-xs text-danger-strong">
          Nothing to export. Draw something in 3D first.
        </p>
      )}
      {noRenderer && !nothingToExport && (
        <p role="status" className="mt-2 text-xs text-danger-strong">
          The 3D view is not available (it needs WebGL), so it cannot be captured.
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
          disabled={busy || nothingToExport || noRenderer}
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
