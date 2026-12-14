import { ArrowDown, ArrowUp, Eye, EyeOff, Lock, LockOpen, Plus, Trash2 } from 'lucide-react';
import { useRef } from 'react';
import { useEngine, useEngineSnapshot } from '../../app/engineContext';
import type { DrawingEngine } from '../../engine/drawingEngine';
import { MAX_LAYER_NAME_LENGTH, MAX_LAYERS, type Layer } from '../../engine/types';
import { useDraftInput } from '../../hooks/useDraftInput';
import { cx } from '../../utils/cx';
import { Field } from '../inspector/Field';
import { IconButton } from '../ui/IconButton';
import { Slider } from '../ui/Slider';

function strokeCounts(engine: DrawingEngine): Map<string, number> {
  const counts = new Map<string, number>();
  for (const stroke of engine.document.strokes) {
    counts.set(stroke.layerId, (counts.get(stroke.layerId) ?? 0) + 1);
  }
  return counts;
}

function LayerRow({
  layer,
  active,
  strokes,
  onActivate,
  onRename,
}: {
  layer: Layer;
  active: boolean;
  strokes: number;
  onActivate: () => void;
  onRename: () => void;
}) {
  const engine = useEngine();
  return (
    <li
      className={cx(
        'group flex h-9 items-center gap-1 rounded-lg pr-1 pl-1 transition-colors',
        active ? 'bg-accent-soft' : 'hover:bg-hover',
      )}
    >
      <IconButton
        icon={layer.visible ? Eye : EyeOff}
        label={layer.visible ? `Hide ${layer.name}` : `Show ${layer.name}`}
        size="xs"
        tooltipSide="right"
        className={layer.visible ? undefined : 'text-ink-3'}
        onClick={() => {
          engine.setLayerVisible(layer.id, !layer.visible);
        }}
      />
      <button
        type="button"
        aria-current={active ? 'true' : undefined}
        aria-label={`${layer.name}, ${strokes} ${strokes === 1 ? 'stroke' : 'strokes'}${layer.locked ? ', locked' : ''}${layer.visible ? '' : ', hidden'}`}
        title="Click to draw on this layer · double-click to rename"
        onClick={onActivate}
        onDoubleClick={onRename}
        className={cx(
          'flex h-full min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-left text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-accent',
          active ? 'font-medium text-ink' : 'text-ink-2',
          !layer.visible && 'opacity-55',
        )}
      >
        <span className="min-w-0 flex-1 truncate">{layer.name}</span>
        {layer.opacity < 1 && (
          <span className="text-[11px] text-ink-3 tabular-nums">
            {Math.round(layer.opacity * 100)}%
          </span>
        )}
        <span className="w-7 text-right text-[11px] text-ink-3 tabular-nums">{strokes}</span>
      </button>
      <IconButton
        icon={layer.locked ? Lock : LockOpen}
        label={layer.locked ? `Unlock ${layer.name}` : `Lock ${layer.name}`}
        size="xs"
        tooltipSide="left"
        className={layer.locked ? 'text-accent-strong!' : 'opacity-60 group-hover:opacity-100'}
        onClick={() => {
          engine.setLayerLocked(layer.id, !layer.locked);
        }}
      />
    </li>
  );
}

function LayerNameField({ layer }: { layer: Layer }) {
  const engine = useEngine();
  const inputProps = useDraftInput(layer.name, (name) => {
    engine.renameLayer(layer.id, name);
  });
  return (
    <input
      {...inputProps}
      id="active-layer-name"
      aria-label="Layer name"
      spellCheck={false}
      maxLength={MAX_LAYER_NAME_LENGTH}
      className="h-8 w-full rounded-lg border border-line bg-app px-2.5 text-[13px] text-ink outline-none focus:border-accent"
    />
  );
}

/**
 * The layer stack (top layer first, as in most editors) and the active layer's properties.
 * Visibility and locking are toggled per row; everything else applies to the active layer.
 */
export function LayersPanel() {
  const engine = useEngine();
  const { layers, activeLayerId } = useEngineSnapshot();
  const nameRef = useRef<HTMLDivElement>(null);
  // One pass over the strokes; the panel only re-renders on discrete engine changes.
  const counts = strokeCounts(engine);

  const activeIndex = layers.findIndex((layer) => layer.id === activeLayerId);
  const active = layers[activeIndex] ?? layers[0]!;
  const focusName = () => {
    nameRef.current?.querySelector('input')?.focus();
  };

  return (
    <section aria-labelledby="layers-heading" className="px-3 py-3">
      <div className="flex items-center justify-between pr-1 pl-1">
        <h2
          id="layers-heading"
          className="text-[11px] font-semibold tracking-[0.06em] text-ink-3 uppercase"
        >
          Layers
          <span className="ml-1.5 font-normal tracking-normal normal-case tabular-nums">
            {layers.length}/{MAX_LAYERS}
          </span>
        </h2>
        <IconButton
          icon={Plus}
          label="New layer"
          size="sm"
          tooltipSide="left"
          disabled={layers.length >= MAX_LAYERS}
          onClick={() => {
            engine.addLayer();
          }}
        />
      </div>

      <ul aria-label="Layers, top first" className="mt-1.5 flex flex-col gap-0.5">
        {[...layers].reverse().map((layer) => (
          <LayerRow
            key={layer.id}
            layer={layer}
            active={layer.id === active.id}
            strokes={counts.get(layer.id) ?? 0}
            onActivate={() => {
              engine.setActiveLayer(layer.id);
            }}
            onRename={() => {
              engine.setActiveLayer(layer.id);
              // The name field re-renders for the new layer before it is focused.
              requestAnimationFrame(focusName);
            }}
          />
        ))}
      </ul>

      <div className="mt-4 border-t border-line px-1 pt-3">
        <Field label="Name">
          <div ref={nameRef}>
            <LayerNameField key={active.id} layer={active} />
          </div>
        </Field>
        <Field label="Opacity" value={`${Math.round(active.opacity * 100)}%`}>
          <Slider
            label="Layer opacity"
            value={Math.round(active.opacity * 100)}
            min={0}
            max={100}
            step={1}
            valueText={`${Math.round(active.opacity * 100)} percent`}
            onChange={(value) => {
              engine.setLayerOpacity(active.id, value / 100);
            }}
          />
        </Field>
        <div className="mt-3 flex items-center gap-1">
          <IconButton
            icon={ArrowUp}
            label="Move layer up"
            size="sm"
            disabled={activeIndex >= layers.length - 1}
            onClick={() => {
              engine.moveLayer(active.id, activeIndex + 1);
            }}
          />
          <IconButton
            icon={ArrowDown}
            label="Move layer down"
            size="sm"
            disabled={activeIndex <= 0}
            onClick={() => {
              engine.moveLayer(active.id, activeIndex - 1);
            }}
          />
          <div className="flex-1" />
          <IconButton
            icon={Trash2}
            label={
              active.locked
                ? 'Unlock the layer to delete it'
                : layers.length <= 1
                  ? 'The only layer cannot be deleted'
                  : `Delete ${active.name} (undoable)`
            }
            size="sm"
            tooltipSide="left"
            className="hover:text-danger"
            disabled={active.locked || layers.length <= 1}
            onClick={() => {
              engine.deleteLayer(active.id);
            }}
          />
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-ink-3">
          New strokes go on the highlighted layer. Erasers only affect the layer they are drawn on.
          Locked and hidden layers cannot be drawn on, selected or erased.
        </p>
      </div>
    </section>
  );
}
