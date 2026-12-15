import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import example from '../../public/examples/harbour-at-dusk.aircanvas.json?raw';
import { MemoryProjectStorage } from '../project/projectStorage';
import { resetEditorStore, useEditorStore } from '../state/editorStore';
import { resetViewStore } from '../state/viewStore';
import { App } from './App';

function drawStroke(canvas: HTMLElement, from = 10, to = 120): void {
  const base = { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 };
  fireEvent.pointerDown(canvas, { ...base, clientX: from, clientY: from });
  for (let position = from + 10; position <= to; position += 10) {
    fireEvent.pointerMove(canvas, { ...base, clientX: position, clientY: from + position / 2 });
  }
  fireEvent.pointerUp(canvas, { ...base, clientX: to, clientY: to });
}

async function setup() {
  const user = userEvent.setup();
  render(<App storage={new MemoryProjectStorage()} />);
  await act(async () => {
    await Promise.resolve();
  });
  return { user, canvas: screen.getByLabelText('Drawing canvas') };
}

describe('replay', () => {
  beforeEach(() => {
    resetEditorStore();
    resetViewStore();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('opens the bundled example from the Drawings dialog, ready to replay', async () => {
    const fetchMock = vi.fn((url: string) =>
      Promise.resolve(
        url === '/examples/harbour-at-dusk.aircanvas.json'
          ? new Response(example, { headers: { 'content-type': 'application/json' } })
          : new Response('missing', { status: 404, statusText: 'Not Found' }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Drawings' }));
    await user.click(screen.getByRole('button', { name: 'Open example' }));
    await waitFor(() => {
      expect(useEditorStore.getState().drawingName).toBe('Harbour at dusk (example)');
    });
    expect(fetchMock).toHaveBeenCalledWith('/examples/harbour-at-dusk.aircanvas.json');
    expect(await screen.findByText(/Watch how it was drawn/)).toBeInTheDocument();

    await user.keyboard('{Shift>}R{/Shift}');
    // A recorded history: no note about reconstruction.
    expect(screen.queryByText(/before edit history was kept/)).not.toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'Replay position' })).toBeEnabled();
  });

  it('reports a missing example file', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('', { status: 404, statusText: 'Not Found' }))),
    );
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Drawings' }));
    await user.click(screen.getByRole('button', { name: 'Open example' }));
    expect(await screen.findByText('Could not open the example drawing')).toBeInTheDocument();
    expect(screen.getByText(/answered 404 Not Found/)).toBeInTheDocument();
  });

  it('opens from the top bar in place of the editor and closes with Escape', async () => {
    const { user, canvas } = await setup();
    drawStroke(canvas);
    drawStroke(canvas, 30, 160);
    await user.click(screen.getByRole('button', { name: 'Undo draw stroke' }));
    expect(screen.getByText('1 stroke')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Replay drawing' }));
    expect(screen.getByRole('region', { name: 'Replay' })).toBeInTheDocument();
    // The editor (and with it hand and mouse input) is gone while the replay is shown.
    expect(screen.queryByLabelText('Drawing canvas')).not.toBeInTheDocument();
    const position = screen.getByRole('slider', { name: 'Replay position' });
    const toolbar = screen.getByRole('toolbar', { name: 'Playback' });
    expect(toolbar).toContainElement(screen.getByRole('button', { name: /^(Pause|Play)$/ }));

    // The scrubber's maximum is a whole number of steps, so its end is reachable.
    const max = Number(position.getAttribute('max'));
    expect(max % Number(position.getAttribute('step'))).toBe(0);
    // Scrubbing to the end and back changes nothing in the drawing.
    fireEvent.change(position, { target: { value: position.getAttribute('max') } });
    fireEvent.change(position, { target: { value: '0' } });
    await user.click(screen.getByRole('button', { name: '16×' }));
    expect(screen.getByRole('button', { name: '16×' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('switch', { name: 'Skip idle time' }));
    expect(screen.getByRole('switch', { name: 'Skip idle time' })).toHaveAttribute(
      'aria-checked',
      'false',
    );

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Replay' })).not.toBeInTheDocument();
    expect(screen.getByText('1 stroke')).toBeInTheDocument();
    // The undone stroke can still be redone: replay did not touch the history either.
    expect(screen.getByRole('button', { name: 'Redo draw stroke' })).toBeEnabled();
  });

  it('opens with Shift+R in 2D but not in 3D, and says when there is nothing to replay', async () => {
    const { user } = await setup();
    await user.keyboard('{Shift>}R{/Shift}');
    expect(screen.getByText(/Nothing to replay yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export video/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Close replay' }));
    expect(useEditorStore.getState().openDialog).toBeNull();

    act(() => {
      useEditorStore.getState().setMode('3d');
    });
    expect(screen.queryByRole('button', { name: 'Replay drawing' })).not.toBeInTheDocument();
    await user.keyboard('{Shift>}R{/Shift}');
    expect(useEditorStore.getState().openDialog).toBeNull();
  });

  it('explains that this browser cannot record video when MediaRecorder is missing', async () => {
    const { user, canvas } = await setup();
    drawStroke(canvas);
    await user.click(screen.getByRole('button', { name: 'Replay drawing' }));
    await user.click(screen.getByRole('button', { name: /Export video/ }));
    expect(screen.getByRole('dialog', { name: 'Export timelapse video' })).toBeInTheDocument();
    // jsdom has neither MediaRecorder nor canvas capture.
    expect(screen.getByText(/cannot record video from a canvas/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record video' })).not.toBeInTheDocument();
    // Escape closes the export dialog, not the replay.
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Replay' })).toBeInTheDocument();
  });
});
