import { Trash2 } from 'lucide-react';
import { useEngineSnapshot } from '../../app/engineContext';
import { isApplePlatform } from '../../app/platform';
import { shortcutLabel } from '../../app/shortcuts';
import { BRUSH_ORDER, BRUSH_PRESETS } from '../../engine/brushes';
import { useEditorStore } from '../../state/editorStore';
import { TOOL_ICONS, TOOL_SHORTCUT_IDS } from '../toolIcons';
import { ColorWell } from '../ui/ColorWell';
import { IconButton } from '../ui/IconButton';
import { Tooltip } from '../ui/Tooltip';

const apple = isApplePlatform();

export function ToolRail() {
  const tool = useEditorStore((state) => state.tool);
  const color = useEditorStore((state) => state.color);
  const selectTool = useEditorStore((state) => state.selectTool);
  const setColor = useEditorStore((state) => state.setColor);
  const showDialog = useEditorStore((state) => state.showDialog);
  const { strokeCount } = useEngineSnapshot();

  return (
    <nav
      aria-label="Tools"
      className="flex w-12 shrink-0 flex-col items-center gap-1 border-r border-line bg-panel py-2"
    >
      {BRUSH_ORDER.map((kind) => (
        <IconButton
          key={kind}
          icon={TOOL_ICONS[kind]}
          label={BRUSH_PRESETS[kind].label}
          shortcut={shortcutLabel(TOOL_SHORTCUT_IDS[kind], apple)}
          tooltipSide="right"
          active={tool === kind}
          onClick={() => {
            selectTool(kind);
          }}
        />
      ))}

      <div className="my-1.5 h-px w-6 bg-line" aria-hidden="true" />

      <Tooltip label="Brush color" side="right">
        <ColorWell
          color={color}
          label="Brush color"
          onChange={setColor}
          className="size-6 rounded-full"
        />
      </Tooltip>

      <div className="flex-1" />

      <IconButton
        icon={Trash2}
        label="Clear canvas"
        shortcut={shortcutLabel('clear-canvas', apple)}
        tooltipSide="right"
        disabled={strokeCount === 0}
        onClick={() => {
          showDialog('clear-canvas');
        }}
      />
    </nav>
  );
}
