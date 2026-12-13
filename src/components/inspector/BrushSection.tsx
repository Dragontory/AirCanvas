import type { ReactNode } from 'react';
import {
  BRUSH_PRESETS,
  brushSizeToSliderValue,
  MIN_OPACITY,
  sliderValueToBrushSize,
} from '../../engine/brushes';
import type { BrushKind } from '../../engine/types';
import { BRUSH_RENDER_STYLES } from '../../render/brushRenderStyles';
import { useEditorStore } from '../../state/editorStore';
import { Slider } from '../ui/Slider';
import { InspectorSection } from './InspectorSection';

const PREVIEW_PATH = 'M 18 42 C 52 6, 82 6, 104 32 S 154 60, 186 22';
/** The preview box is 64 units tall; wider strokes are capped so the shape stays legible. */
const MAX_PREVIEW_WIDTH = 40;

function BrushPreview({
  brush,
  color,
  size,
  opacity,
}: {
  brush: BrushKind;
  color: string;
  size: number;
  opacity: number;
}) {
  const render = BRUSH_RENDER_STYLES[brush];
  return (
    <svg
      viewBox="0 0 204 64"
      role="img"
      aria-label={`${BRUSH_PRESETS[brush].label} preview`}
      className="mb-3 h-16 w-full rounded-lg border border-line canvas-surface"
    >
      <path
        d={PREVIEW_PATH}
        fill="none"
        stroke={render.erases ? 'var(--color-ink-3)' : color}
        strokeOpacity={render.erases ? 0.6 : opacity}
        strokeWidth={Math.min(size, MAX_PREVIEW_WIDTH)}
        strokeLinecap={render.lineCap}
        strokeLinejoin={render.lineJoin}
      />
    </svg>
  );
}

function Field({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  return (
    <div className="mt-2.5">
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="text-ink-2">{label}</span>
        <span className="text-ink-3 tabular-nums">{value}</span>
      </div>
      {children}
    </div>
  );
}

export function BrushSection() {
  const tool = useEditorStore((state) => state.tool);
  const color = useEditorStore((state) => state.color);
  const { size, opacity } = useEditorStore((state) => state.brushSettings[state.tool]);
  const setBrushSize = useEditorStore((state) => state.setBrushSize);
  const setBrushOpacity = useEditorStore((state) => state.setBrushOpacity);
  const opacityLabel = tool === 'eraser' ? 'Strength' : 'Opacity';
  const percent = Math.round(opacity * 100);

  return (
    <InspectorSection title="Brush">
      <BrushPreview brush={tool} color={color} size={size} opacity={opacity} />
      <Field label="Size" value={`${size} px`}>
        <Slider
          label="Brush size"
          min={0}
          max={1}
          step={0.001}
          value={brushSizeToSliderValue(tool, size)}
          valueText={`${size} pixels`}
          onChange={(value) => {
            setBrushSize(sliderValueToBrushSize(tool, value));
          }}
        />
      </Field>
      <Field label={opacityLabel} value={`${percent}%`}>
        <Slider
          label={opacityLabel}
          min={MIN_OPACITY}
          max={1}
          step={0.01}
          value={opacity}
          valueText={`${percent} percent`}
          onChange={setBrushOpacity}
        />
      </Field>
    </InspectorSection>
  );
}
