import { ArSection } from '../inspector/ArSection';
import { CanvasSection } from '../inspector/CanvasSection';
import { ColorSection } from '../inspector/ColorSection';
import { NavigationSection } from '../inspector/NavigationSection';
import { SelectionSection } from '../inspector/SelectionSection';
import { SmartShapesSection } from '../inspector/SmartShapesSection';
import { SpatialSection } from '../inspector/SpatialSection';
import { ToolSection } from '../inspector/ToolSection';
import { useEditorStore } from '../../state/editorStore';
import { isStyledTool, toolUsesColor } from '../../state/tools';

/** The side panel's "Properties" tab: settings for the active tool and the canvas. */
export function PropertiesPanel() {
  const tool = useEditorStore((state) => state.tool);
  const mode = useEditorStore((state) => state.mode);
  const ar = mode === 'ar';
  if (mode === '3d') {
    // 3D has its own scene settings; smart shapes and the canvas background are 2D only.
    return (
      <>
        {isStyledTool(tool) && <ToolSection tool={tool} />}
        {toolUsesColor(tool) && <ColorSection />}
        <SpatialSection />
      </>
    );
  }
  return (
    <>
      {isStyledTool(tool) && <ToolSection tool={tool} />}
      {tool === 'select' && <SelectionSection />}
      {tool === 'hand' && !ar && <NavigationSection />}
      {toolUsesColor(tool) && <ColorSection />}
      {ar && <ArSection />}
      <SmartShapesSection />
      {!ar && <CanvasSection />}
    </>
  );
}
