import type { GridStyle } from '../../render/background';
import { BACKGROUND_COLORS, useEditorStore, type BackgroundPreset } from '../../state/editorStore';
import { cx } from '../../utils/cx';
import { ColorWell } from '../ui/ColorWell';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Field } from './Field';
import { InspectorSection } from './InspectorSection';

const GRID_OPTIONS = [
  { value: 'dots', label: 'Dots' },
  { value: 'lines', label: 'Lines' },
  { value: 'none', label: 'None' },
] as const satisfies readonly { value: GridStyle; label: string }[];

const PRESETS: readonly { value: Exclude<BackgroundPreset, 'custom'>; label: string }[] = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'transparent', label: 'Transparent' },
];

export function CanvasSection() {
  const backgroundPreset = useEditorStore((state) => state.backgroundPreset);
  const customBackground = useEditorStore((state) => state.customBackground);
  const grid = useEditorStore((state) => state.grid);
  const setBackgroundPreset = useEditorStore((state) => state.setBackgroundPreset);
  const setCustomBackground = useEditorStore((state) => state.setCustomBackground);
  const setGrid = useEditorStore((state) => state.setGrid);

  return (
    <InspectorSection title="Canvas">
      <Field label="Background">
        <div role="group" aria-label="Background" className="flex items-center gap-1.5">
          {PRESETS.map((preset) => (
            <button
              key={preset.value}
              type="button"
              aria-label={`${preset.label} background`}
              aria-pressed={backgroundPreset === preset.value}
              title={preset.label}
              onClick={() => {
                setBackgroundPreset(preset.value);
              }}
              style={
                preset.value === 'transparent'
                  ? undefined
                  : { backgroundColor: BACKGROUND_COLORS[preset.value] }
              }
              className={cx(
                'h-7 flex-1 rounded-md ring-1 ring-white/15 ring-inset transition-transform duration-100 hover:scale-105',
                preset.value === 'transparent' && 'checkerboard',
                backgroundPreset === preset.value && 'outline-2 outline-offset-2 outline-accent',
              )}
            />
          ))}
          {/* Clicking the swatch selects the custom background and opens the colour picker. */}
          <span
            onClick={() => {
              setBackgroundPreset('custom');
            }}
            className={cx(
              'flex-1 rounded-md',
              backgroundPreset === 'custom' && 'outline-2 outline-offset-2 outline-accent',
            )}
          >
            <ColorWell
              color={customBackground}
              label="Custom background color"
              onChange={setCustomBackground}
              className="block h-7 w-full rounded-md"
            />
          </span>
        </div>
      </Field>
      <Field label="Grid">
        <SegmentedControl label="Grid" options={GRID_OPTIONS} value={grid} onChange={setGrid} />
      </Field>
    </InspectorSection>
  );
}
