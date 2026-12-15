import { useMemo } from 'react';
import { MIN_OPACITY, sizeToSliderValue, sliderValueToSize } from '../../engine/brushes';
import { selectCanvasBackground, useEditorStore } from '../../state/editorStore';
import { isShapeTool, presetForTool, type EraserMode, type StyledToolId } from '../../state/tools';
import { clampSpatialWidth, SPATIAL_UNITS_PER_SIZE } from '../../spatial/types';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Slider } from '../ui/Slider';
import { Field } from './Field';
import { InspectorSection } from './InspectorSection';
import { ToolPreview } from './ToolPreview';

const ERASER_MODES = [
  { value: 'pixel', label: 'Pixel' },
  { value: 'stroke', label: 'Stroke' },
] as const;

const ERASER_HINTS: Readonly<Record<EraserMode, string>> = {
  pixel: 'Erases the ink it passes over.',
  stroke: 'Deletes every whole stroke it touches.',
};

/** Size, opacity and preview for a brush or shape tool. */
export function ToolSection({ tool }: { tool: StyledToolId }) {
  const color = useEditorStore((state) => state.color);
  const { size, opacity } = useEditorStore((state) => state.toolSettings[tool]);
  const eraserMode = useEditorStore((state) => state.eraserMode);
  const backgroundPreset = useEditorStore((state) => state.backgroundPreset);
  const customBackground = useEditorStore((state) => state.customBackground);
  const grid = useEditorStore((state) => state.grid);
  const setToolSize = useEditorStore((state) => state.setToolSize);
  const setToolOpacity = useEditorStore((state) => state.setToolOpacity);
  const setEraserMode = useEditorStore((state) => state.setEraserMode);
  const spatial = useEditorStore((state) => state.mode === '3d');

  const preset = presetForTool(tool);
  const isEraser = tool === 'eraser';
  const opacityLabel = isEraser ? 'Strength' : 'Opacity';
  const percent = Math.round(opacity * 100);
  const style = useMemo(
    () => ({
      brush: isShapeTool(tool) ? ('pen' as const) : tool,
      color,
      width: size,
      opacity,
    }),
    [tool, color, size, opacity],
  );
  const background = useMemo(
    () => selectCanvasBackground({ backgroundPreset, customBackground, grid }),
    [backgroundPreset, customBackground, grid],
  );

  if (spatial && isEraser) {
    return (
      <InspectorSection title="Eraser">
        <p className="text-[11px] leading-relaxed text-ink-3">
          In 3D the eraser removes whole strokes: drag across them, or point at them with two
          fingers.
        </p>
      </InspectorSection>
    );
  }
  // In 3D the size is the tube's diameter in scene units.
  const diameter = clampSpatialWidth(size * SPATIAL_UNITS_PER_SIZE).toFixed(3);

  return (
    <InspectorSection title={isShapeTool(tool) ? 'Shape' : spatial ? 'Tube' : 'Brush'}>
      {!spatial && <ToolPreview tool={tool} style={style} background={background} />}
      {isEraser && (
        <Field label="Mode">
          <SegmentedControl
            label="Eraser mode"
            options={ERASER_MODES}
            value={eraserMode}
            onChange={setEraserMode}
          />
          <p className="mt-1.5 text-[11px] text-ink-3">{ERASER_HINTS[eraserMode]}</p>
        </Field>
      )}
      <Field
        label={isShapeTool(tool) ? 'Stroke width' : 'Size'}
        value={spatial ? `⌀ ${diameter}` : `${size} px`}
      >
        <Slider
          label="Size"
          min={0}
          max={1}
          step={0.001}
          value={sizeToSliderValue(preset, size)}
          valueText={spatial ? `diameter ${diameter} units` : `${size} pixels`}
          onChange={(value) => {
            setToolSize(sliderValueToSize(preset, value));
          }}
        />
      </Field>
      {!(isEraser && eraserMode === 'stroke') && (
        <Field label={opacityLabel} value={`${percent}%`}>
          <Slider
            label={opacityLabel}
            min={MIN_OPACITY}
            max={1}
            step={0.01}
            value={opacity}
            valueText={`${percent} percent`}
            onChange={setToolOpacity}
          />
        </Field>
      )}
      {isShapeTool(tool) && (
        <p className="mt-3 text-[11px] leading-relaxed text-ink-3">
          Hold <span className="text-ink-2">Shift</span> to constrain,{' '}
          <span className="text-ink-2">Alt</span> to draw from the centre.
        </p>
      )}
    </InspectorSection>
  );
}
