import { useEffect, useRef } from 'react';
import { useEngineSnapshot } from '../../app/engineContext';
import { BRUSH_PRESETS } from '../../engine/brushes';
import type { Vec2 } from '../../math/vec2';
import { useEditorStore } from '../../state/editorStore';
import { pointerReadout } from '../../state/pointerReadout';
import { TOOL_ICONS } from '../toolIcons';

function formatPointer(position: Vec2 | null): string {
  return position === null
    ? 'x —  y —'
    : `x ${Math.round(position.x)}  y ${Math.round(position.y)}`;
}

/** Live pointer coordinates, written straight to the DOM to avoid a React render per move. */
function PointerReadout() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (element === null) {
      return;
    }
    const write = (position: Vec2 | null): void => {
      element.textContent = formatPointer(position);
    };
    write(pointerReadout.get());
    return pointerReadout.subscribe(write);
  }, []);
  return <span ref={ref} className="min-w-[96px] text-right whitespace-pre" />;
}

function plural(count: number, noun: string): string {
  return `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`;
}

export function StatusBar() {
  const tool = useEditorStore((state) => state.tool);
  const color = useEditorStore((state) => state.color);
  const { size, opacity } = useEditorStore((state) => state.brushSettings[state.tool]);
  const { strokeCount, pointCount } = useEngineSnapshot();
  const preset = BRUSH_PRESETS[tool];
  const ToolIcon = TOOL_ICONS[tool];

  return (
    <footer
      aria-label="Status"
      className="flex h-7 shrink-0 items-center gap-4 border-t border-line bg-panel px-3 text-[11px] text-ink-3 tabular-nums"
    >
      <span className="flex items-center gap-1.5 text-ink-2">
        <ToolIcon size={12} strokeWidth={2} aria-hidden="true" />
        {preset.label}
      </span>
      <span>{size} px</span>
      <span>{Math.round(opacity * 100)}%</span>
      {preset.paintsColor && (
        <span className="flex items-center gap-1.5">
          <span
            className="size-2.5 rounded-full ring-1 ring-white/20"
            style={{ backgroundColor: color }}
            aria-hidden="true"
          />
          {color.toUpperCase()}
        </span>
      )}
      <span className="h-3 w-px bg-line" aria-hidden="true" />
      <span>{plural(strokeCount, 'stroke')}</span>
      <span>{plural(pointCount, 'point')}</span>
      <div className="flex-1" />
      <PointerReadout />
    </footer>
  );
}
