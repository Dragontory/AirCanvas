import { Trash2 } from 'lucide-react';
import { useEngine, useEngineSnapshot } from '../../app/engineContext';
import { Button } from '../ui/Button';
import { InspectorSection } from './InspectorSection';

export function SelectionSection() {
  const engine = useEngine();
  const { selectionCount, strokeCount } = useEngineSnapshot();

  return (
    <InspectorSection title="Selection">
      <p className="text-[13px] text-ink-2" aria-live="polite">
        {selectionCount === 0
          ? 'Nothing selected'
          : `${selectionCount.toLocaleString()} ${selectionCount === 1 ? 'stroke' : 'strokes'} selected`}
      </p>
      <div className="mt-3 flex gap-2">
        <Button
          className="flex-1"
          disabled={strokeCount === 0}
          onClick={() => {
            engine.selectAll();
          }}
        >
          Select all
        </Button>
        <Button
          className="flex-1 disabled:opacity-40"
          disabled={selectionCount === 0}
          onClick={() => {
            engine.deleteSelection();
          }}
        >
          <Trash2 size={14} aria-hidden="true" />
          Delete
        </Button>
      </div>
      <p className="mt-3 text-[11px] leading-relaxed text-ink-3">
        Click a stroke to select it and drag to move. Shift-click adds or removes; drag on empty
        canvas to select an area. Arrow keys nudge.
      </p>
    </InspectorSection>
  );
}
