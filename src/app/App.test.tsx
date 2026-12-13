import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetEditorStore, useEditorStore } from '../state/editorStore';
import { resetViewStore, viewStore } from '../state/viewStore';
import { App } from './App';

function drawStroke(canvas: HTMLElement, from = 10, to = 120): void {
  const base = { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 };
  fireEvent.pointerDown(canvas, { ...base, clientX: from, clientY: from });
  for (let position = from + 10; position <= to; position += 10) {
    fireEvent.pointerMove(canvas, { ...base, clientX: position, clientY: from + position / 2 });
  }
  fireEvent.pointerUp(canvas, { ...base, clientX: to, clientY: to });
}

function click(canvas: HTMLElement, x: number, y: number, init: object = {}): void {
  const base = { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, ...init };
  fireEvent.pointerDown(canvas, { ...base, clientX: x, clientY: y });
  fireEvent.pointerUp(canvas, { ...base, clientX: x, clientY: y });
}

function dragOn(canvas: HTMLElement, from: [number, number], to: [number, number]): void {
  const base = { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 };
  fireEvent.pointerDown(canvas, { ...base, clientX: from[0], clientY: from[1] });
  fireEvent.pointerMove(canvas, { ...base, clientX: to[0], clientY: to[1] });
  fireEvent.pointerUp(canvas, { ...base, clientX: to[0], clientY: to[1] });
}

function setup() {
  const user = userEvent.setup();
  render(<App />);
  const canvas = screen.getByLabelText('Drawing canvas');
  const status = screen.getByRole('contentinfo', { name: 'Status' });
  return { user, canvas, status };
}

describe('AirCanvas workspace', () => {
  beforeEach(() => {
    resetEditorStore();
    resetViewStore();
  });

  it('launches straight into a drawing workspace', () => {
    setup();
    expect(screen.getByRole('navigation', { name: 'Tools' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Inspector' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pen' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    expect(screen.getByText('Draw with your mouse, pen, or touch')).toBeInTheDocument();
  });

  it('draws with the pointer and supports undo and redo', async () => {
    const { user, canvas, status } = setup();
    drawStroke(canvas);
    expect(within(status).getByText('1 stroke')).toBeInTheDocument();
    expect(screen.queryByText('Draw with your mouse, pen, or touch')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Undo draw stroke' }));
    expect(within(status).getByText('0 strokes')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Redo draw stroke' }));
    expect(within(status).getByText('1 stroke')).toBeInTheDocument();
  });

  it('switches tools from the toolbar and the keyboard', async () => {
    const { user, status } = setup();
    await user.click(screen.getByRole('button', { name: 'Marker' }));
    expect(screen.getByRole('button', { name: 'Marker' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(status).getByText('14 px')).toBeInTheDocument();

    await user.keyboard('e');
    expect(screen.getByRole('button', { name: 'Eraser' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('slider', { name: 'Strength' })).toBeInTheDocument();

    await user.keyboard(']');
    expect(useEditorStore.getState().toolSettings.eraser.size).toBeGreaterThan(28);
  });

  it('undoes with Ctrl+Z', async () => {
    const { user, canvas, status } = setup();
    drawStroke(canvas);
    drawStroke(canvas, 200, 260);
    await user.keyboard('{Control>}z{/Control}');
    expect(within(status).getByText('1 stroke')).toBeInTheDocument();
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    expect(within(status).getByText('2 strokes')).toBeInTheDocument();
  });

  it('asks for confirmation before clearing, and the clear is undoable', async () => {
    const { user, canvas, status } = setup();
    drawStroke(canvas);
    await user.click(screen.getByRole('button', { name: 'Clear canvas' }));

    const dialog = screen.getByRole('dialog', { name: 'Clear canvas?' });
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(status).getByText('1 stroke')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear canvas' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Clear canvas' }),
    );
    expect(within(status).getByText('0 strokes')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Undo clear canvas' }));
    expect(within(status).getByText('1 stroke')).toBeInTheDocument();
  });

  it('disables clearing when the canvas is empty', () => {
    setup();
    expect(screen.getByRole('button', { name: 'Clear canvas' })).toBeDisabled();
  });

  it('renames the drawing, with Escape reverting the edit', async () => {
    const { user } = setup();
    const name = screen.getByRole('textbox', { name: 'Drawing name' });
    await user.click(name);
    await user.keyboard('{Control>}a{/Control}Harbor at dusk{Enter}');
    expect(name).toHaveValue('Harbor at dusk');

    await user.click(name);
    await user.keyboard('{Control>}a{/Control}Discard me{Escape}');
    expect(name).toHaveValue('Harbor at dusk');
  });

  it('does not trigger shortcuts while typing in a text field', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('textbox', { name: 'Drawing name' }));
    await user.keyboard('e');
    expect(useEditorStore.getState().tool).toBe('pen');
  });

  it('selects colours from the palette and the hex field, and records recent colours', async () => {
    const { user, canvas } = setup();
    await user.click(screen.getByRole('button', { name: 'Coral' }));
    expect(useEditorStore.getState().color).toBe('#f26b5b');

    const hex = screen.getByRole('textbox', { name: 'Hex color' });
    await user.click(hex);
    await user.keyboard('{Control>}a{/Control}336699{Enter}');
    expect(useEditorStore.getState().color).toBe('#336699');

    drawStroke(canvas);
    expect(screen.getByRole('button', { name: 'Recent color #336699' })).toBeInTheDocument();
  });

  it('opens the keyboard shortcut reference with "?" and hides the inspector', async () => {
    const { user } = setup();
    await user.keyboard('?');
    const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(dialog).toHaveFocus();
    expect(within(dialog).getByText('Decrease size')).toBeInTheDocument();
    expect(within(dialog).getByText('Hold to pan with any tool')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));

    await user.click(screen.getByRole('button', { name: 'Hide side panel' }));
    expect(screen.queryByRole('complementary', { name: 'Inspector' })).not.toBeInTheDocument();
  });

  it('groups navigation, brush and shape tools in the tool rail', async () => {
    const { user } = setup();
    const rail = screen.getByRole('navigation', { name: 'Tools' });
    for (const name of ['Select', 'Hand', 'Pencil', 'Line', 'Rectangle', 'Ellipse']) {
      expect(within(rail).getByRole('button', { name })).toBeInTheDocument();
    }
    await user.keyboard('n');
    expect(within(rail).getByRole('button', { name: 'Pencil' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.keyboard('r');
    expect(useEditorStore.getState().tool).toBe('rectangle');
    expect(screen.getByRole('img', { name: 'Rectangle preview' })).toBeInTheDocument();
  });

  it('draws a shape by dragging, as one undoable step', async () => {
    const { user, canvas, status } = setup();
    await user.keyboard('o');
    dragOn(canvas, [100, 100], [220, 180]);
    expect(within(status).getByText('1 stroke')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undo draw shape' })).toBeEnabled();
  });

  it('selects, deletes and restores strokes', async () => {
    const { user, canvas, status } = setup();
    drawStroke(canvas);
    drawStroke(canvas, 200, 300);
    await user.keyboard('v');
    click(canvas, 40, 30);
    expect(within(status).getByText('1 selected')).toBeInTheDocument();
    expect(screen.getByText('1 stroke selected')).toBeInTheDocument();

    await user.keyboard('{Delete}');
    expect(within(status).getByText('1 stroke')).toBeInTheDocument();
    await user.keyboard('{Control>}z{/Control}');
    expect(within(status).getByText('2 strokes')).toBeInTheDocument();

    await user.keyboard('{Control>}a{/Control}');
    expect(within(status).getByText('2 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(within(status).getByText('0 strokes')).toBeInTheDocument();
  });

  it('selects all with Ctrl+A from a drawing tool and clears the selection on tool change', async () => {
    const { user, canvas, status } = setup();
    drawStroke(canvas);
    await user.keyboard('{Control>}a{/Control}');
    expect(useEditorStore.getState().tool).toBe('select');
    expect(within(status).getByText('1 selected')).toBeInTheDocument();
    await user.keyboard('p');
    expect(within(status).queryByText('1 selected')).not.toBeInTheDocument();
  });

  it('zooms, rotates and resets the view from the status bar and keyboard', async () => {
    const { user, status } = setup();
    await user.click(within(status).getByRole('button', { name: 'Zoom in' }));
    expect(within(status).getByRole('button', { name: /^Zoom 141%/ })).toBeInTheDocument();
    await user.click(within(status).getByRole('button', { name: /^Zoom 141%/ }));
    expect(within(status).getByRole('button', { name: /^Zoom 100%/ })).toBeInTheDocument();

    await user.keyboard('..');
    const rotation = within(status).getByRole('button', { name: /^Rotation 30°/ });
    await user.click(rotation);
    expect(within(status).queryByRole('button', { name: /^Rotation/ })).not.toBeInTheDocument();

    await user.keyboard('{Control>}-{/Control}');
    expect(viewStore.getState().transform.scale).toBeCloseTo(Math.SQRT1_2);
    await user.keyboard('{Control>}0{/Control}');
    expect(viewStore.getState().transform).toEqual({ scale: 1, rotation: 0, tx: 0, ty: 0 });
  });

  it('zooms to fit the drawing', async () => {
    const { user, canvas, status } = setup();
    dragOn(canvas, [10, 10], [30, 30]);
    await user.click(within(status).getByRole('button', { name: 'Zoom to fit' }));
    expect(viewStore.getState().transform.scale).toBeGreaterThan(5);
  });

  it('pans temporarily while Space is held', async () => {
    const { user, canvas } = setup();
    const viewport = canvas.parentElement!;
    expect(viewport).toHaveAttribute('data-tool', 'pen');
    await user.keyboard('[Space>]');
    expect(viewport).toHaveAttribute('data-tool', 'hand');
    dragOn(canvas, [100, 100], [160, 120]);
    expect(viewStore.getState().transform).toMatchObject({ tx: 60, ty: 20 });
    await user.keyboard('[/Space]');
    expect(viewport).toHaveAttribute('data-tool', 'pen');
    expect(useEditorStore.getState().tool).toBe('pen');
  });

  it('changes the canvas background and grid', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Light background' }));
    expect(screen.getByRole('button', { name: 'Light background' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const grid = screen.getByRole('group', { name: 'Grid' });
    await user.click(within(grid).getByRole('button', { name: 'Lines' }));
    expect(useEditorStore.getState().grid).toBe('lines');
    await user.click(screen.getByLabelText('Custom background color'));
    expect(useEditorStore.getState().backgroundPreset).toBe('custom');
    await user.click(screen.getByRole('button', { name: 'Transparent background' }));
    expect(screen.getByLabelText('Drawing canvas').parentElement).toHaveClass('checkerboard');
  });

  it('switches the eraser between pixel and stroke modes', async () => {
    const { user, canvas, status } = setup();
    drawStroke(canvas);
    await user.keyboard('e');
    await user.click(screen.getByRole('button', { name: 'Stroke' }));
    expect(screen.queryByRole('slider', { name: 'Strength' })).not.toBeInTheDocument();
    drawStroke(canvas, 30, 60);
    expect(within(status).getByText('0 strokes')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undo erase strokes' })).toBeEnabled();
  });
});
