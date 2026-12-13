import { useDraftInput } from '../../hooks/useDraftInput';
import { useEditorStore } from '../../state/editorStore';
import { DEFAULT_PALETTE } from '../../state/palette';
import { ColorWell } from '../ui/ColorWell';
import { InspectorSection } from './InspectorSection';
import { Swatch } from './Swatch';

function HexField({ color, onCommit }: { color: string; onCommit: (value: string) => void }) {
  const inputProps = useDraftInput(color.slice(1).toUpperCase(), onCommit);
  return (
    <label className="flex h-7 min-w-0 flex-1 items-center rounded-md border border-line bg-app px-2 transition-colors focus-within:border-accent">
      <span className="text-xs text-ink-3" aria-hidden="true">
        #
      </span>
      <input
        {...inputProps}
        aria-label="Hex color"
        spellCheck={false}
        maxLength={7}
        className="w-full min-w-0 bg-transparent px-1 font-mono text-xs text-ink uppercase outline-none"
      />
    </label>
  );
}

export function ColorSection() {
  const color = useEditorStore((state) => state.color);
  const recentColors = useEditorStore((state) => state.recentColors);
  const setColor = useEditorStore((state) => state.setColor);

  return (
    <InspectorSection title="Color">
      <div className="grid grid-cols-6 gap-1.5">
        {DEFAULT_PALETTE.map((swatch) => (
          <Swatch
            key={swatch.hex}
            color={swatch.hex}
            name={swatch.name}
            selected={swatch.hex === color}
            onSelect={setColor}
            className="aspect-square"
          />
        ))}
      </div>

      <div className="mt-3 flex items-center gap-2">
        <ColorWell
          color={color}
          label="Custom color"
          onChange={setColor}
          className="size-7 rounded-md"
        />
        <HexField color={color} onCommit={setColor} />
      </div>

      {recentColors.length > 0 && (
        <div className="mt-3">
          <div className="mb-1.5 text-[11px] text-ink-3">Recent</div>
          <div className="flex flex-wrap gap-1.5">
            {recentColors.map((recent) => (
              <Swatch
                key={recent}
                color={recent}
                name={`Recent color ${recent.toUpperCase()}`}
                selected={recent === color}
                onSelect={setColor}
                className="size-5"
              />
            ))}
          </div>
        </div>
      )}
    </InspectorSection>
  );
}
