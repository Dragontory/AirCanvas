import { describe, expect, it } from 'vitest';
import {
  clampMenuCenter,
  itemPosition,
  MENU_GEOMETRY,
  MENU_IDLE_TIMEOUT_MS,
  menuItemSize,
  RadialMenuController,
  targetAt,
  type MenuCloseReason,
  type MenuItem,
} from './radialMenu';

const VIEWPORT = { width: 1280, height: 720 };
const CENTER = { x: 400, y: 300 };

/** A point at `distance` from the centre, `degrees` clockwise from straight up. */
function toward(degrees: number, distance: number = MENU_GEOMETRY.radius) {
  const angle = ((degrees - 90) * Math.PI) / 180;
  return { x: CENTER.x + distance * Math.cos(angle), y: CENTER.y + distance * Math.sin(angle) };
}

describe('radial menu geometry', () => {
  it('lays items out clockwise from the top', () => {
    const top = itemPosition(CENTER, 0, 4);
    const right = itemPosition(CENTER, 1, 4);
    expect(top.x).toBeCloseTo(CENTER.x, 9);
    expect(top.y).toBeCloseTo(CENTER.y - MENU_GEOMETRY.radius, 9);
    expect(right.x).toBeCloseTo(CENTER.x + MENU_GEOMETRY.radius, 9);
  });

  it('keeps the whole menu on screen', () => {
    expect(clampMenuCenter({ x: 5, y: 710 }, VIEWPORT)).toEqual({
      x: MENU_GEOMETRY.extent,
      y: VIEWPORT.height - MENU_GEOMETRY.extent,
    });
    expect(clampMenuCenter(CENTER, VIEWPORT)).toEqual(CENTER);
    // A viewport smaller than the menu centres it.
    expect(clampMenuCenter({ x: 10, y: 10 }, { width: 200, height: 300 })).toEqual({
      x: 100,
      y: 150,
    });
  });

  it('shrinks items when many share the ring', () => {
    expect(menuItemSize(8)).toBe(MENU_GEOMETRY.itemSize);
    expect(menuItemSize(12)).toBeLessThan(MENU_GEOMETRY.itemSize);
    expect(menuItemSize(12) * 12).toBeLessThan(2 * Math.PI * MENU_GEOMETRY.radius);
  });

  it('targets by direction, the centre near the middle, and nothing far away', () => {
    expect(targetAt(CENTER, toward(0), 8, null)).toBe(0);
    expect(targetAt(CENTER, toward(90, 60), 8, null)).toBe(2);
    expect(targetAt(CENTER, toward(170), 8, null)).toBe(4);
    expect(targetAt(CENTER, toward(-45), 8, null)).toBe(7);
    expect(targetAt(CENTER, toward(30, 20), 8, null)).toBe('center');
    expect(targetAt(CENTER, toward(30, 400), 8, null)).toBeNull();
  });

  it('keeps the current target across a jittery boundary (hysteresis)', () => {
    // 22.5° is the boundary between item 0 and item 1 of 8.
    expect(targetAt(CENTER, toward(24), 8, null)).toBe(1);
    expect(targetAt(CENTER, toward(24), 8, 0)).toBe(0);
    expect(targetAt(CENTER, toward(21), 8, 1)).toBe(1);
    // Well past the band, the target changes.
    expect(targetAt(CENTER, toward(35), 8, 0)).toBe(1);
    // The centre is sticky too.
    expect(targetAt(CENTER, toward(0, MENU_GEOMETRY.innerRadius + 4), 8, 'center')).toBe('center');
    expect(targetAt(CENTER, toward(0, MENU_GEOMETRY.innerRadius + 4), 8, null)).toBe(0);
  });
});

function menu(items: () => readonly MenuItem[]) {
  const activated: string[] = [];
  const closed: MenuCloseReason[] = [];
  const controller = new RadialMenuController(
    {
      root: items,
      activate: (id) => {
        activated.push(id);
      },
    },
    (reason) => {
      closed.push(reason);
    },
  );
  controller.open(CENTER, VIEWPORT, 0);
  return { controller, activated, closed };
}

const ROOT: readonly MenuItem[] = [
  { id: 'pen', label: 'Pen' },
  { id: 'undo', label: 'Undo', keepOpen: true },
  {
    id: 'color',
    label: 'Colour',
    children: () => [
      { id: 'red', label: 'Red' },
      { id: 'blue', label: 'Blue' },
    ],
  },
  { id: 'redo', label: 'Redo', disabled: true },
];

describe('RadialMenuController', () => {
  it('opens on the cursor, targeting the centre', () => {
    const { controller } = menu(() => ROOT);
    expect(controller.state.get()).toMatchObject({ center: CENTER, target: 'center', path: [] });
  });

  it('chooses what was targeted when the pinch started, not where the pinch ended', () => {
    const { controller, activated, closed } = menu(() => ROOT);
    controller.point(toward(0), 100);
    controller.point(toward(0), 133);
    // Closing the fingers drags the fingertip toward the next item.
    controller.point(toward(80), 166);
    controller.choose(133, 200);
    expect(activated).toEqual(['pen']);
    expect(closed).toEqual(['chosen']);
    expect(controller.isOpen).toBe(false);
  });

  it('stays open for repeatable actions, and ignores disabled items', () => {
    const { controller, activated } = menu(() => ROOT);
    controller.point(toward(90), 100);
    controller.choose(100, 120);
    controller.choose(100, 140);
    expect(activated).toEqual(['undo', 'undo']);
    controller.point(toward(270), 200);
    controller.choose(200, 220);
    expect(activated).toEqual(['undo', 'undo']);
    expect(controller.isOpen).toBe(true);
  });

  it('opens nested levels; the centre goes back, then closes', () => {
    const { controller, activated, closed } = menu(() => ROOT);
    const level = controller.state.get()!.level;
    controller.chooseIndex(2);
    expect(controller.state.get()).toMatchObject({ path: ['Colour'], target: 'center' });
    expect(controller.state.get()!.items.map((item) => item.id)).toEqual(['red', 'blue']);
    expect(controller.state.get()!.level).toBeGreaterThan(level);
    controller.back();
    expect(controller.state.get()!.path).toEqual([]);
    controller.back();
    expect(closed).toEqual(['cancelled']);
    expect(activated).toEqual([]);
  });

  it('closes by itself after a while without interaction', () => {
    const { controller, closed } = menu(() => ROOT);
    controller.point(toward(0), 1000);
    controller.point(toward(0), MENU_IDLE_TIMEOUT_MS);
    expect(controller.isOpen).toBe(true);
    controller.point(toward(0), MENU_IDLE_TIMEOUT_MS + 1100);
    expect(closed).toEqual(['timeout']);
  });

  it('rebuilds items after an action, so enabled states stay current', () => {
    let canRedo = false;
    const { controller } = menu(() => [
      { id: 'undo', label: 'Undo', keepOpen: true },
      { id: 'redo', label: 'Redo', keepOpen: true, disabled: !canRedo },
    ]);
    canRedo = true;
    controller.chooseIndex(0);
    expect(controller.state.get()!.items[1]!.disabled).toBe(false);
  });
});
