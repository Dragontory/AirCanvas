import { CanvasSection } from '../inspector/CanvasSection';
import { ColorSection } from '../inspector/ColorSection';
import { NavigationSection } from '../inspector/NavigationSection';
import { SelectionSection } from '../inspector/SelectionSection';
import { ToolSection } from '../inspector/ToolSection';
import { useEditorStore } from '../../state/editorStore';
import { isStyledTool, toolUsesColor } from '../../state/tools';

export function Inspector() {
  const tool = useEditorStore((state) => state.tool);
  return (
    <aside
      aria-label="Inspector"
      className="flex w-[248px] shrink-0 flex-col overflow-y-auto border-l border-line bg-panel"
    >
      {isStyledTool(tool) && <ToolSection tool={tool} />}
      {tool === 'select' && <SelectionSection />}
      {tool === 'hand' && <NavigationSection />}
      {toolUsesColor(tool) && <ColorSection />}
      <CanvasSection />
    </aside>
  );
}
