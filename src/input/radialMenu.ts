import type { Size } from '../gestures/interactionRegion';
import { clamp } from '../math/scalar';
import { createLiveValue, type LiveValue } from '../state/liveValue';
import type { Vec2 } from '../math/vec2';

/** One entry of the radial menu. Built fresh whenever a level is shown, so it reflects state. */
export interface MenuItem {
  readonly id: string;
  readonly label: string;
  /** Icon key, resolved by the UI. */
  readonly icon?: string;
  /** A colour swatch instead of an icon. */
  readonly swatch?: string;
  /** A brush-size preview dot (screen px) instead of an icon. */
  readonly dot?: number;
  /** The current tool, colour or size. */
  readonly active?: boolean;
  readonly disabled?: boolean;
  /** Choosing the item opens these items as a nested level. */
  readonly children?: () => readonly MenuItem[];
  /** Keep the menu open after choosing (repeatable actions such as undo or zoom). */
  readonly keepOpen?: boolean;
}

/** What the menu offers and how choices are carried out (provided by the app). */
export interface MenuSource {
  root(): readonly MenuItem[];
  activate(id: string): void;
}

/** The targeted part of the menu: an item index, the centre (cancel/back), or nothing. */
export type MenuTarget = number | 'center' | null;

export type MenuCloseReason = 'chosen' | 'cancelled' | 'dismissed' | 'timeout';

export interface MenuState {
  /** Centre in viewport pixels. */
  readonly center: Vec2;
  readonly items: readonly MenuItem[];
  /** Labels of the opened nested levels, outermost first. */
  readonly path: readonly string[];
  readonly target: MenuTarget;
  /** Increments on every level change (the UI re-runs its opening animation). */
  readonly level: number;
}

export const MENU_GEOMETRY = {
  /** Item ring radius. */
  radius: 112,
  /** Item button diameter. */
  itemSize: 58,
  /** Closer to the centre than this targets the centre (cancel or back). */
  innerRadius: 46,
  /** Further than `farFactor × radius` targets nothing (the hand wandered off). */
  farFactor: 2.6,
  /** Hysteresis band at sector and centre boundaries. */
  hysteresisAngle: (7 * Math.PI) / 180,
  hysteresisDistance: 8,
  /** Space kept between the menu (including labels) and the viewport edges. */
  extent: 172,
} as const;

/** The angle of item `index` of `count`: the first at the top, then clockwise. */
export function itemAngle(index: number, count: number): number {
  return -Math.PI / 2 + (index * Math.PI * 2) / count;
}

export function itemPosition(center: Vec2, index: number, count: number): Vec2 {
  const angle = itemAngle(index, count);
  return {
    x: center.x + MENU_GEOMETRY.radius * Math.cos(angle),
    y: center.y + MENU_GEOMETRY.radius * Math.sin(angle),
  };
}

/** Moves the centre so the whole menu stays inside the viewport (or centres it if too small). */
export function clampMenuCenter(point: Vec2, viewport: Size): Vec2 {
  const margin = MENU_GEOMETRY.extent;
  const axis = (value: number, length: number) =>
    length <= margin * 2 ? length / 2 : clamp(value, margin, length - margin);
  return { x: axis(point.x, viewport.width), y: axis(point.y, viewport.height) };
}

function angleBetween(a: number, b: number): number {
  const turn = Math.PI * 2;
  const d = (((a - b) % turn) + turn) % turn;
  return Math.min(d, turn - d);
}

/**
 * The menu part the cursor targets. Items are chosen by direction, not by touching them, so
 * small hand movements are enough. Boundaries have hysteresis: the previous target is kept until
 * the cursor is clearly inside another one, so jitter at a boundary does not flicker.
 */
export function targetAt(
  center: Vec2,
  cursor: Vec2,
  count: number,
  previous: MenuTarget,
): MenuTarget {
  const { innerRadius, radius, farFactor, hysteresisAngle, hysteresisDistance } = MENU_GEOMETRY;
  const dx = cursor.x - center.x;
  const dy = cursor.y - center.y;
  const distance = Math.hypot(dx, dy);
  const inner = previous === 'center' ? innerRadius + hysteresisDistance : innerRadius;
  if (distance < inner) {
    return 'center';
  }
  const far = radius * farFactor + (previous === null ? -hysteresisDistance : hysteresisDistance);
  if (distance > far || count === 0) {
    return null;
  }
  const angle = Math.atan2(dy, dx);
  const sector = (Math.PI * 2) / count;
  if (typeof previous === 'number' && previous < count) {
    if (angleBetween(angle, itemAngle(previous, count)) < sector / 2 + hysteresisAngle) {
      return previous;
    }
  }
  const index = Math.round((angle + Math.PI / 2) / sector);
  return ((index % count) + count) % count;
}

interface Level {
  readonly label: string | null;
  readonly items: () => readonly MenuItem[];
}

/** Menus close by themselves after this long without the target changing. */
export const MENU_IDLE_TIMEOUT_MS = 12_000;
/** Target history kept to choose what was targeted when a pinch started. */
const HISTORY_MS = 600;

/**
 * The radial menu's state machine: open at a point, follow the cursor, choose (by gesture or
 * click), descend into nested levels and back, close. Rendering is up to the UI, which reads
 * `state`.
 */
export class RadialMenuController {
  readonly state: LiveValue<MenuState | null> = createLiveValue<MenuState | null>(null);

  private readonly source: MenuSource;
  private readonly onClose: (reason: MenuCloseReason) => void;
  private levels: Level[] = [];
  private history: { time: number; target: MenuTarget }[] = [];
  private lastActivity = 0;
  private levelCount = 0;

  constructor(source: MenuSource, onClose: (reason: MenuCloseReason) => void) {
    this.source = source;
    this.onClose = onClose;
  }

  get isOpen(): boolean {
    return this.state.get() !== null;
  }

  open(at: Vec2, viewport: Size, time: number): void {
    this.levels = [{ label: null, items: () => this.source.root() }];
    this.history = [];
    this.lastActivity = time;
    this.show(clampMenuCenter(at, viewport), 'center');
  }

  /** Follows the cursor (viewport px), or notes that the hand is not visible. */
  point(cursor: Vec2 | null, time: number): void {
    const state = this.state.get();
    if (state === null) {
      return;
    }
    if (time - this.lastActivity > MENU_IDLE_TIMEOUT_MS) {
      this.close('timeout');
      return;
    }
    if (cursor === null) {
      return;
    }
    const target = targetAt(state.center, cursor, state.items.length, state.target);
    this.history.push({ time, target });
    while (this.history.length > 0 && time - this.history[0]!.time > HISTORY_MS) {
      this.history.shift();
    }
    if (target !== state.target) {
      this.lastActivity = time;
      this.state.set({ ...state, target });
    }
  }

  /**
   * Chooses what was targeted at `since` (when the pinch started: closing the fingers moves the
   * fingertip, so the target at the end of the pinch may differ).
   */
  choose(since: number, time: number): void {
    const state = this.state.get();
    if (state === null) {
      return;
    }
    const earlier = [...this.history].reverse().find((entry) => entry.time <= since);
    this.lastActivity = time;
    this.activate(earlier?.target ?? state.target);
  }

  /** Chooses an item directly (mouse or touch). */
  chooseIndex(index: number): void {
    this.activate(index);
  }

  /** The centre: back one level, or cancel at the top level. */
  back(): void {
    this.activate('center');
  }

  close(reason: MenuCloseReason): void {
    if (this.state.get() === null) {
      return;
    }
    this.levels = [];
    this.history = [];
    this.state.set(null);
    this.onClose(reason);
  }

  private activate(target: MenuTarget): void {
    const state = this.state.get();
    if (state === null || target === null) {
      return;
    }
    if (target === 'center') {
      if (this.levels.length > 1) {
        this.levels.pop();
        this.show(state.center, 'center');
      } else {
        this.close('cancelled');
      }
      return;
    }
    const item = state.items[target];
    if (item === undefined || item.disabled === true) {
      return;
    }
    if (item.children !== undefined) {
      this.levels.push({ label: item.label, items: item.children });
      this.show(state.center, 'center');
      return;
    }
    this.source.activate(item.id);
    if (item.keepOpen === true) {
      // Rebuild the level: the action may have changed what is enabled or active.
      this.state.set({ ...state, items: this.currentItems() });
    } else {
      this.close('chosen');
    }
  }

  private currentItems(): readonly MenuItem[] {
    return this.levels.at(-1)?.items() ?? [];
  }

  private show(center: Vec2, target: MenuTarget): void {
    this.levelCount += 1;
    this.history = [];
    this.state.set({
      center,
      items: this.currentItems(),
      path: this.levels.flatMap((level) => (level.label === null ? [] : [level.label])),
      target,
      level: this.levelCount,
    });
  }
}

/** Item button diameter for a level with `count` items (smaller when many share the ring). */
export function menuItemSize(count: number): number {
  const fit = (0.86 * 2 * Math.PI * MENU_GEOMETRY.radius) / Math.max(count, 1);
  return Math.min(MENU_GEOMETRY.itemSize, Math.floor(fit));
}
