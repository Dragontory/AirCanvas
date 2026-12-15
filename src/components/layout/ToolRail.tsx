import { Trash2 } from 'lucide-react';
import { Fragment } from 'react';
import { useModeHistory } from '../../app/modeHistory';
import { isSpatialTool } from '../../spatial/spatialSessions';
import { isApplePlatform } from '../../app/platform';
import { shortcutLabel } from '../../app/shortcuts';
import { useEditorStore } from '../../state/editorStore';
import { TOOL_GROUPS, TOOL_LABELS, toolUsesColor } from '../../state/tools';
import { TOOL_ICONS, toolShortcutId } from '../toolIcons';
import { ColorWell } from '../ui/ColorWell';
import { IconButton } from '../ui/IconButton';
import { Tooltip } from '../ui/Tooltip';

const apple = isApplePlatform();

function Divider() {
  return <div className="my-1 h-px w-6 shrink-0 bg-line" aria-hidden="true" />;
}

export function ToolRail() {
  const tool = useEditorStore((state) => state.tool);
  const color = useEditorStore((state) => state.color);
  const selectTool = useEditorStore((state) => state.selectTool);
  const setColor = useEditorStore((state) => state.setColor);
  const showDialog = useEditorStore((state) => state.showDialog);
  const { strokeCount, spatial } = useModeHistory();
  // 3D mode has only the pen, marker, eraser and hand (orbit).
  const groups = spatial
    ? TOOL_GROUPS.map((group) => group.filter(isSpatialTool)).filter((group) => group.length > 0)
    : TOOL_GROUPS;

  return (
    <nav
      aria-label="Tools"
      className="flex w-12 shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-r border-line bg-panel py-2"
    >
      {groups.map((group, groupIndex) => (
        <Fragment key={group.join('-')}>
          {groupIndex > 0 && <Divider />}
          {group.map((id) => (
            <IconButton
              key={id}
              icon={TOOL_ICONS[id]}
              label={spatial && id === 'hand' ? 'Orbit' : TOOL_LABELS[id]}
              shortcut={shortcutLabel(toolShortcutId(id), apple)}
              tooltipSide="right"
              active={tool === id}
              onClick={() => {
                selectTool(id);
              }}
            />
          ))}
        </Fragment>
      ))}

      <Divider />

      <Tooltip label="Ink color" side="right">
        <ColorWell
          color={color}
          label="Ink color"
          onChange={setColor}
          className={toolUsesColor(tool) ? 'size-6 rounded-full' : 'size-6 rounded-full opacity-60'}
        />
      </Tooltip>

      <div className="min-h-2 flex-1" />

      <IconButton
        icon={Trash2}
        label={spatial ? 'Clear 3D scene' : 'Clear canvas'}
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
