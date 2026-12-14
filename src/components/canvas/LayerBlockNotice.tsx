import { EyeOff, Lock } from 'lucide-react';
import { useEngine, useEngineSnapshot } from '../../app/engineContext';
import { useEditorStore } from '../../state/editorStore';
import { isStyledTool } from '../../state/tools';

/**
 * Explains why a drawing tool does nothing on a locked or hidden layer, with a one-click fix.
 * Shown only while a drawing tool is selected.
 */
export function LayerBlockNotice() {
  const engine = useEngine();
  const { layers, activeLayerId } = useEngineSnapshot();
  const tool = useEditorStore((state) => state.tool);
  const layer = layers.find((entry) => entry.id === activeLayerId);
  if (!isStyledTool(tool) || layer === undefined || (layer.visible && !layer.locked)) {
    return null;
  }
  const locked = layer.locked;
  const Icon = locked ? Lock : EyeOff;
  return (
    <div
      role="status"
      className="absolute top-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line-strong bg-raised/95 py-1 pr-1 pl-3 text-xs text-ink-2 shadow-lg shadow-black/40"
    >
      <Icon size={13} aria-hidden="true" className="text-accent-strong" />
      <span>
        <span className="font-medium text-ink">{layer.name}</span>{' '}
        {locked ? 'is locked, so drawing is off.' : 'is hidden, so drawing is off.'}
      </span>
      <button
        type="button"
        onClick={() => {
          if (locked) {
            engine.setLayerLocked(layer.id, false);
          } else {
            engine.setLayerVisible(layer.id, true);
          }
        }}
        className="h-6 rounded-full bg-accent-soft px-2.5 font-medium text-accent-strong hover:bg-accent hover:text-app"
      >
        {locked ? 'Unlock' : 'Show'}
      </button>
    </div>
  );
}
