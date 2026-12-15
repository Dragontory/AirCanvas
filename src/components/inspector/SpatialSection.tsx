import { Maximize, RotateCcw } from 'lucide-react';
import { useSpatialEngine, useSpatialSnapshot } from '../../app/spatialContext';
import { DEPTH_STEP, formatDepth, MAX_DEPTH } from '../../spatial/drawingPlane';
import { matchingPreset, VIEW_PRESET_LABELS, type ViewPreset } from '../../spatial/orbitView';
import { spatialStore, useSpatialStore } from '../../spatial/spatialStore';
import { cx } from '../../utils/cx';
import { Button } from '../ui/Button';
import { Slider } from '../ui/Slider';
import { Switch } from '../ui/Switch';
import { Field } from './Field';
import { InspectorSection } from './InspectorSection';

const PRESETS: readonly ViewPreset[] = [
  'front',
  'back',
  'left',
  'right',
  'top',
  'bottom',
  'perspective',
];

/** 3D mode settings: the camera, the drawing depth and what the scene shows. */
export function SpatialSection() {
  const spatial = useSpatialEngine();
  const { strokeCount } = useSpatialSnapshot();
  const depth = useSpatialStore((state) => state.depth);
  const preset = useSpatialStore((state) => matchingPreset(state.view));
  const showGrid = useSpatialStore((state) => state.showGrid);
  const showAxes = useSpatialStore((state) => state.showAxes);
  const showPlane = useSpatialStore((state) => state.showPlane);
  const turntable = useSpatialStore((state) => state.turntable);
  const store = spatialStore.getState();

  return (
    <>
      <InspectorSection title="Drawing depth">
        <Field label="Depth" value={formatDepth(depth)}>
          <Slider
            label="Drawing depth"
            min={-MAX_DEPTH}
            max={MAX_DEPTH}
            step={DEPTH_STEP}
            value={depth}
            valueText={`${formatDepth(depth)} units`}
            onChange={store.setDepth}
          />
        </Field>
        <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
          Strokes are drawn on a plane facing the camera, this far behind (+) or in front of (−) the
          centre of the view. Change it with Shift + scroll, PgUp / PgDn, or by pinching with your
          other hand and moving it up or down. The webcam does not measure how far away your hand
          is.
        </p>
      </InspectorSection>
      <InspectorSection title="View">
        <div role="group" aria-label="View presets" className="grid grid-cols-3 gap-1">
          {PRESETS.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={preset === value}
              onClick={() => {
                store.showPreset(value);
              }}
              className={cx(
                'h-7 rounded-md border text-[11px] transition-colors',
                value === 'perspective' && 'col-span-3',
                preset === value
                  ? 'border-accent/60 bg-accent/15 text-ink'
                  : 'border-line text-ink-2 hover:bg-hover hover:text-ink',
              )}
            >
              {VIEW_PRESET_LABELS[value]}
            </button>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-1">
          <Button
            className="justify-center"
            disabled={strokeCount === 0}
            onClick={() => {
              store.fitTo(spatial.bounds());
            }}
          >
            <Maximize size={13} aria-hidden="true" />
            Fit drawing
          </Button>
          <Button
            className="justify-center"
            onClick={() => {
              store.resetView();
            }}
          >
            <RotateCcw size={13} aria-hidden="true" />
            Reset view
          </Button>
        </div>
        <div className="mt-2">
          <Switch
            label="Turntable"
            description="Turns the scene slowly until you move it"
            checked={turntable}
            onChange={store.setTurntable}
          />
        </div>
      </InspectorSection>
      <InspectorSection title="Scene">
        <Switch label="Ground grid" checked={showGrid} onChange={store.setShowGrid} />
        <Switch label="Axes" checked={showAxes} onChange={store.setShowAxes} />
        <Switch
          label="Drawing plane"
          description="Shows the plane around the cursor"
          checked={showPlane}
          onChange={store.setShowPlane}
        />
      </InspectorSection>
    </>
  );
}
