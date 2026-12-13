import { BrushSection } from '../inspector/BrushSection';
import { ColorSection } from '../inspector/ColorSection';

export function Inspector() {
  return (
    <aside
      aria-label="Inspector"
      className="flex w-[248px] shrink-0 flex-col overflow-y-auto border-l border-line bg-panel"
    >
      <BrushSection />
      <ColorSection />
    </aside>
  );
}
