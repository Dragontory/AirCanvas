import {
  Aperture,
  Box,
  CircleDot,
  CornerUpLeft,
  Frame,
  Layers,
  Maximize,
  Palette,
  PencilLine,
  Play,
  Plus,
  Redo2,
  Rotate3d,
  RotateCcw,
  Shapes,
  Snowflake,
  Trash2,
  Undo2,
  View,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from 'lucide-react';
import {
  itemPosition,
  MENU_GEOMETRY,
  menuItemSize,
  type MenuItem,
  type MenuState,
} from '../../input/radialMenu';
import { cx } from '../../utils/cx';
import { TOOL_ICONS } from '../toolIcons';

const ICONS: Readonly<Record<string, LucideIcon>> = {
  ...TOOL_ICONS,
  size: CircleDot,
  color: Palette,
  undo: Undo2,
  redo: Redo2,
  canvas: Frame,
  layers: Layers,
  'layer-add': Plus,
  tools: Shapes,
  'zoom-in': ZoomIn,
  'zoom-out': ZoomOut,
  fit: Maximize,
  reset: RotateCcw,
  clear: Trash2,
  freeze: Snowflake,
  resume: Play,
  'mode-ar': Aperture,
  'mode-canvas': PencilLine,
  'mode-3d': Box,
  scene: Box,
  view: View,
  turntable: Rotate3d,
};

interface RadialMenuProps {
  readonly state: MenuState;
  readonly onChoose: (index: number) => void;
  /** The centre: back one level, or close at the top level. */
  readonly onBack: () => void;
  /** Pressing outside the menu. */
  readonly onDismiss: () => void;
}

function ItemFace({ item }: { readonly item: MenuItem }) {
  if (item.dot !== undefined) {
    return (
      <span
        className="rounded-full bg-ink"
        style={{ width: item.dot, height: item.dot }}
        aria-hidden="true"
      />
    );
  }
  if (item.swatch !== undefined) {
    return (
      <span
        className="h-6 w-6 rounded-full border border-black/30 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.15)]"
        style={{ backgroundColor: item.swatch }}
        aria-hidden="true"
      />
    );
  }
  const Icon = item.icon === undefined ? undefined : ICONS[item.icon];
  return Icon === undefined ? (
    <span className="max-w-full truncate px-1 text-[11px]">{item.label}</span>
  ) : (
    <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
  );
}

/**
 * The radial gesture menu, centred where the open palm was held. Items are chosen by pointing
 * toward them (the highlighted one) and pinching, or by clicking. The centre goes back a level,
 * or closes the menu at the top level.
 */
export function RadialMenu({ state, onChoose, onBack, onDismiss }: RadialMenuProps) {
  const { center, items, path, target, level } = state;
  const size = menuItemSize(items.length);
  const disc = (MENU_GEOMETRY.radius + size / 2 + 10) * 2;
  const hub = MENU_GEOMETRY.innerRadius * 2 - 10;
  const nested = path.length > 0;
  const targeted = typeof target === 'number' ? items[target] : undefined;
  const caption =
    target === 'center'
      ? nested
        ? 'Back'
        : 'Close'
      : (targeted?.label ?? (nested ? path.join(' › ') : 'Menu'));

  return (
    <div className="absolute inset-0 z-20" data-testid="radial-menu-layer">
      {/* Pressing outside closes the menu; it also keeps the mouse from drawing meanwhile. */}
      <div className="absolute inset-0" onPointerDown={onDismiss} aria-hidden="true" />
      <div className="absolute h-0 w-0" style={{ left: center.x, top: center.y }}>
        <div
          key={level}
          role="menu"
          aria-label="Gesture menu"
          className="animate-menu-in absolute top-0 left-0 h-0 w-0"
        >
          <div
            className="absolute rounded-full border border-line-strong/70 bg-panel/80 shadow-2xl shadow-black/40 backdrop-blur-sm"
            style={{ width: disc, height: disc, left: -disc / 2, top: -disc / 2 }}
            aria-hidden="true"
          />
          <button
            type="button"
            role="menuitem"
            aria-label={nested ? 'Back' : 'Close menu'}
            data-targeted={target === 'center'}
            onClick={onBack}
            className={cx(
              'absolute flex items-center justify-center rounded-full border text-ink-2 transition-[transform,background-color,border-color] duration-100',
              target === 'center'
                ? 'scale-105 border-accent bg-accent-soft text-ink'
                : 'border-line-strong bg-raised hover:bg-hover',
            )}
            style={{ width: hub, height: hub, left: -hub / 2, top: -hub / 2 }}
          >
            {nested ? (
              <CornerUpLeft size={20} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <X size={20} strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
          {items.map((item, index) => {
            const offset = itemPosition({ x: 0, y: 0 }, index, items.length);
            const isTarget = target === index;
            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                aria-label={item.label}
                aria-haspopup={item.children === undefined ? undefined : 'menu'}
                aria-current={item.active === true ? 'true' : undefined}
                disabled={item.disabled === true}
                data-targeted={isTarget}
                title={item.label}
                onClick={() => {
                  onChoose(index);
                }}
                className={cx(
                  'absolute flex items-center justify-center rounded-full border text-ink transition-[transform,background-color,border-color] duration-100 disabled:opacity-35',
                  isTarget && item.disabled !== true
                    ? 'scale-110 border-accent bg-accent-soft shadow-lg shadow-black/30'
                    : item.active === true
                      ? 'border-accent/70 bg-raised'
                      : 'border-line-strong bg-raised hover:bg-hover',
                )}
                style={{
                  width: size,
                  height: size,
                  left: offset.x - size / 2,
                  top: offset.y - size / 2,
                }}
              >
                <ItemFace item={item} />
              </button>
            );
          })}
          <div
            className="absolute -translate-x-1/2 rounded-full bg-black/70 px-2.5 py-1 text-[12px] font-medium whitespace-nowrap text-white"
            style={{ top: disc / 2 + 6 }}
            aria-live="polite"
          >
            {caption}
          </div>
        </div>
      </div>
    </div>
  );
}
