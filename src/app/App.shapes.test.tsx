import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetEditorStore, useEditorStore } from '../state/editorStore';
import { resetViewStore } from '../state/viewStore';
import { App } from './App';

/** A hand-drawn-looking circle (slight overshoot) with the mouse. */
function drawCircle(canvas: HTMLElement, cx = 300, cy = 260, radius = 100): void {
  const base = { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 };
  const at = (index: number) => {
    const angle = (index / 48) * 2 * Math.PI;
    return { clientX: cx + radius * Math.cos(angle), clientY: cy + radius * Math.sin(angle) };
  };
  fireEvent.pointerDown(canvas, { ...base, ...at(0) });
  for (let index = 1; index <= 50; index += 1) {
    fireEvent.pointerMove(canvas, { ...base, ...at(index) });
  }
  fireEvent.pointerUp(canvas, { ...base, ...at(50) });
}

function setup() {
  const user = userEvent.setup();
  render(<App />);
  const canvas = screen.getByLabelText('Drawing canvas');
  const status = screen.getByRole('contentinfo', { name: 'Status' });
  return { user, canvas, status };
}

const chip = () => screen.queryByRole('status', { name: 'Circle recognised' });

describe('smart shapes', () => {
  beforeEach(() => {
    resetEditorStore();
    resetViewStore();
  });

  it('is off by default: a circle stays freehand with no suggestion', () => {
    const { canvas, status } = setup();
    drawCircle(canvas);
    expect(within(status).getByText('1 stroke')).toBeInTheDocument();
    expect(chip()).not.toBeInTheDocument();
  });

  it('suggests a circle and converts it with Enter, as one undoable step', async () => {
    const { user, canvas } = setup();
    await user.click(screen.getByRole('switch', { name: 'Suggest shapes' }));
    expect(useEditorStore.getState().smartShapes).toBe(true);
    expect(screen.getByRole('group', { name: 'Shape sensitivity' })).toBeInTheDocument();

    drawCircle(canvas);
    expect(chip()).toBeInTheDocument();
    expect(screen.getByText(/Looks like a/)).toHaveTextContent('Looks like a circle');

    // The switch still has focus from the mouse click; Enter goes to the suggestion.
    await user.keyboard('{Enter}');
    expect(chip()).not.toBeInTheDocument();
    expect(useEditorStore.getState().smartShapes).toBe(true);
    expect(screen.getByRole('button', { name: 'Undo convert to circle' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Undo convert to circle' }));
    expect(screen.getByRole('button', { name: 'Undo draw stroke' })).toBeEnabled();
  });

  it('keeps the freehand stroke with Escape, Keep, or by drawing on', async () => {
    const { user, canvas, status } = setup();
    await user.click(screen.getByRole('switch', { name: 'Suggest shapes' }));

    drawCircle(canvas);
    await user.keyboard('{Escape}');
    expect(chip()).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undo draw stroke' })).toBeEnabled();

    drawCircle(canvas, 500, 300, 80);
    await user.click(screen.getByRole('button', { name: /^Keep/ }));
    expect(chip()).not.toBeInTheDocument();

    drawCircle(canvas, 200, 200, 80);
    expect(chip()).toBeInTheDocument();
    const base = { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 };
    act(() => {
      fireEvent.pointerDown(canvas, { ...base, clientX: 10, clientY: 10 });
    });
    expect(chip()).not.toBeInTheDocument();
    fireEvent.pointerUp(canvas, { ...base, clientX: 10, clientY: 10 });
    expect(within(status).getByText('4 strokes')).toBeInTheDocument();
  });

  it('converts with the Convert button and withdraws the suggestion when switched off', async () => {
    const { user, canvas } = setup();
    await user.click(screen.getByRole('switch', { name: 'Suggest shapes' }));
    drawCircle(canvas);
    await user.click(screen.getByRole('button', { name: /^Convert/ }));
    expect(screen.getByRole('button', { name: 'Undo convert to circle' })).toBeEnabled();

    drawCircle(canvas, 520, 300, 80);
    expect(chip()).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Suggest shapes' }));
    expect(chip()).not.toBeInTheDocument();
  });
});
