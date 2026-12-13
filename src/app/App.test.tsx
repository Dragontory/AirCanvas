import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetEditorStore, useEditorStore } from '../state/editorStore';
import { App } from './App';

function drawStroke(canvas: HTMLElement, from = 10, to = 120): void {
  const base = { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 };
  fireEvent.pointerDown(canvas, { ...base, clientX: from, clientY: from });
  for (let position = from + 10; position <= to; position += 10) {
    fireEvent.pointerMove(canvas, { ...base, clientX: position, clientY: from + position / 2 });
  }
  fireEvent.pointerUp(canvas, { ...base, clientX: to, clientY: to });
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
    expect(useEditorStore.getState().brushSettings.eraser.size).toBeGreaterThan(28);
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
    expect(within(dialog).getByText('Decrease brush size')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));

    await user.click(screen.getByRole('button', { name: 'Hide side panel' }));
    expect(screen.queryByRole('complementary', { name: 'Inspector' })).not.toBeInTheDocument();
  });
});
