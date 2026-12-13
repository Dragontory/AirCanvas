import { CanvasSection } from '../inspector/CanvasSection';
import { ColorSection } from '../inspector/ColorSection';
import { NavigationSection } from '../inspector/NavigationSection';
import { SelectionSection } from '../inspector/SelectionSection';
import { ToolSection } from '../inspector/ToolSection';
import { useEditorStore } from '../../state/editorStore';
import { isStyledTool, toolUsesColor } from '../../state/tools';

/** The side panel's "Properties" tab: settings for the active tool and the canvas. */
export function PropertiesPanel() {
  const tool = useEditorStore((state) => state.tool);
  return (
    <>
      {isStyledTool(tool) && <ToolSection tool={tool} />}
      {tool === 'select' && <SelectionSection />}
      {tool === 'hand' && <NavigationSection />}
      {toolUsesColor(tool) && <ColorSection />}
      <CanvasSection />
    </>
  );
}
