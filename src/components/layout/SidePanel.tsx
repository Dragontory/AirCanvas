import { useId, useRef, type KeyboardEvent } from 'react';
import { useEditorStore, type SidePanelTab } from '../../state/editorStore';
import { cx } from '../../utils/cx';
import { LayersPanel } from '../layers/LayersPanel';
import { TrackingPanel } from '../tracking/TrackingPanel';
import { PropertiesPanel } from './PropertiesPanel';

const TABS: readonly { readonly id: SidePanelTab; readonly label: string }[] = [
  { id: 'properties', label: 'Properties' },
  { id: 'layers', label: 'Layers' },
  { id: 'tracking', label: 'Hand tracking' },
];

/** Right-hand panel with two tabs (WAI-ARIA tabs pattern: arrow keys move between tabs). */
export function SidePanel() {
  const spatial = useEditorStore((state) => state.mode === '3d');
  // The 3D scene has no layers: its Layers tab is hidden (and shows Properties if it was open).
  const tabs = spatial ? TABS.filter((entry) => entry.id !== 'layers') : TABS;
  const chosen = useEditorStore((state) => state.sidePanelTab);
  const tab = spatial && chosen === 'layers' ? 'properties' : chosen;
  const showTab = useEditorStore((state) => state.showSidePanelTab);
  const baseId = useId();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };
    let next: number | null = null;
    if (event.key in offsets) {
      next = (index + (offsets[event.key] ?? 0) + tabs.length) % tabs.length;
    } else if (event.key === 'Home') {
      next = 0;
    } else if (event.key === 'End') {
      next = tabs.length - 1;
    }
    const target = next === null ? undefined : tabs[next];
    if (next !== null && target !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      showTab(target.id);
      tabRefs.current[next]?.focus();
    }
  };

  return (
    <aside
      aria-label="Inspector"
      className="flex w-[264px] shrink-0 flex-col border-l border-line bg-panel"
    >
      <div
        role="tablist"
        aria-label="Side panel"
        className="flex h-10 shrink-0 items-end gap-3 border-b border-line px-4"
      >
        {tabs.map((entry, index) => {
          const selected = entry.id === tab;
          return (
            <button
              key={entry.id}
              ref={(element) => {
                tabRefs.current[index] = element;
              }}
              type="button"
              role="tab"
              id={`${baseId}-${entry.id}-tab`}
              aria-selected={selected}
              aria-controls={`${baseId}-${entry.id}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => {
                showTab(entry.id);
              }}
              onKeyDown={(event) => {
                onKeyDown(event, index);
              }}
              className={cx(
                '-mb-px h-9 border-b-2 text-xs font-medium transition-colors',
                selected
                  ? 'border-accent text-ink'
                  : 'border-transparent text-ink-3 hover:text-ink-2',
              )}
            >
              {entry.label}
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id={`${baseId}-${tab}-panel`}
        aria-labelledby={`${baseId}-${tab}-tab`}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {tab === 'properties' ? (
          <PropertiesPanel />
        ) : tab === 'layers' ? (
          <LayersPanel />
        ) : (
          <TrackingPanel />
        )}
      </div>
    </aside>
  );
}
