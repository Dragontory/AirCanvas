import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

async function setup(storage: MemoryProjectStorage | null = new MemoryProjectStorage()) {
  const user = userEvent.setup();
  const view = render(<App storage={storage} />);
  const canvas = screen.getByLabelText('Drawing canvas');
  const status = screen.getByRole('contentinfo', { name: 'Status' });
  // Let the (asynchronous) restore of the last drawing finish.
  await act(async () => {
    await Promise.resolve();
  });
  return { user, canvas, status, storage, ...view };
}

async function openLayers(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('tab', { name: 'Layers' }));
  return screen.getByRole('list', { name: 'Layers, top first' });
}

describe('layers, projects and export', () => {
  beforeEach(() => {
    resetEditorStore();
    resetViewStore();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('Layers panel', () => {
    it('adds, renames, reorders and deletes layers with the mouse', async () => {
      const { user } = await setup();
      const list = await openLayers(user);
      expect(within(list).getAllByRole('listitem')).toHaveLength(1);

      await user.click(screen.getByRole('button', { name: 'New layer' }));
      // Each row's select button is named "<layer>, <n> strokes".
      const names = () =>
        within(list)
          .getAllByRole('button', { name: /strokes?$/ })
          .map((button) => button.getAttribute('aria-label')!.split(',')[0]);
      expect(names()).toEqual(['Layer 2', 'Layer 1']);
      expect(within(list).getByRole('button', { current: true })).toHaveTextContent('Layer 2');

      const name = screen.getByRole('textbox', { name: 'Layer name' });
      await user.clear(name);
      await user.type(name, 'Ink{Enter}');
      expect(names()).toEqual(['Ink', 'Layer 1']);

      await user.click(screen.getByRole('button', { name: 'Move layer down' }));
      expect(names()).toEqual(['Layer 1', 'Ink']);
      await user.click(screen.getByRole('button', { name: 'Undo move layer' }));
      expect(names()).toEqual(['Ink', 'Layer 1']);

      await user.click(screen.getByRole('button', { name: 'Delete Ink (undoable)' }));
      expect(names()).toEqual(['Layer 1']);
      expect(
        screen.getByRole('button', { name: 'The only layer cannot be deleted' }),
      ).toBeDisabled();
    });

    it('puts new strokes on the active layer and counts them', async () => {
      const { user, canvas } = await setup();
      const list = await openLayers(user);
      drawStroke(canvas);
      await user.click(screen.getByRole('button', { name: 'New layer' }));
      drawStroke(canvas, 30, 90);
      drawStroke(canvas, 40, 100);
      expect(within(list).getByRole('button', { name: 'Layer 2, 2 strokes' })).toBeInTheDocument();
      expect(within(list).getByRole('button', { name: 'Layer 1, 1 stroke' })).toBeInTheDocument();
    });

    it('explains why drawing is off on a locked layer and fixes it in one click', async () => {
      const { user, canvas, status } = await setup();
      await openLayers(user);
      await user.click(screen.getByRole('button', { name: 'Lock Layer 1' }));
      drawStroke(canvas);
      expect(within(status).getByText('0 strokes')).toBeInTheDocument();
      expect(screen.getByText(/is locked, so drawing is off/)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Unlock' }));
      drawStroke(canvas);
      expect(within(status).getByText('1 stroke')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Hide Layer 1' }));
      expect(screen.getByText(/is hidden, so drawing is off/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Show' }));
      expect(screen.queryByText(/so drawing is off/)).not.toBeInTheDocument();
    });

    it('changes the active layer opacity with the slider as one undo step', async () => {
      const { user } = await setup();
      await openLayers(user);
      const slider = screen.getByRole('slider', { name: 'Layer opacity' });
      fireEvent.change(slider, { target: { value: '70' } });
      fireEvent.change(slider, { target: { value: '40' } });
      expect(slider).toHaveValue('40');
      await user.click(screen.getByRole('button', { name: 'Undo layer opacity' }));
      expect(slider).toHaveValue('100');
    });
  });

  describe('projects', () => {
    it('autosaves, shows the status, and lists the drawing', async () => {
      const { user, canvas, storage } = await setup();
      drawStroke(canvas);
      expect(await screen.findByText('Saved', {}, { timeout: 3000 })).toBeInTheDocument();
      expect(storage!.saves).toBe(1);

      await user.keyboard('{Control>}o{/Control}');
      const dialog = screen.getByRole('dialog', { name: 'Drawings' });
      const recent = await within(dialog).findByRole('list', { name: 'Recent drawings' });
      expect(
        within(recent).getByRole('button', { name: /^Open Untitled drawing/ }),
      ).toHaveAttribute('aria-current', 'true');
    });

    it('restores the last drawing after a reload', async () => {
      const storage = new MemoryProjectStorage();
      const first = await setup(storage);
      drawStroke(first.canvas);
      await screen.findByText('Saved', {}, { timeout: 3000 });
      first.unmount();

      resetEditorStore();
      const second = await setup(storage);
      await waitFor(() => {
        expect(within(second.status).getByText('1 stroke')).toBeInTheDocument();
      });
      expect(await screen.findByText('Restored “Untitled drawing”')).toBeInTheDocument();
    });

    it('starts a new drawing and opens the previous one again', async () => {
      const { user, canvas, status } = await setup();
      drawStroke(canvas);
      await user.click(screen.getByRole('button', { name: 'Drawings' }));
      await user.click(screen.getByRole('button', { name: 'New drawing' }));
      await waitFor(() => {
        expect(within(status).getByText('0 strokes')).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: 'Drawings' }));
      await user.click(await screen.findByRole('button', { name: /^Open Untitled drawing/ }));
      await waitFor(() => {
        expect(within(status).getByText('1 stroke')).toBeInTheDocument();
      });
    });

    it('deletes a drawing after confirmation', async () => {
      const { user, canvas, storage } = await setup();
      drawStroke(canvas);
      await screen.findByText('Saved', {}, { timeout: 3000 });
      await user.click(screen.getByRole('button', { name: 'Drawings' }));
      await user.click(await screen.findByRole('button', { name: 'Delete Untitled drawing' }));
      await user.click(screen.getByRole('button', { name: 'Delete' }));
      await waitFor(() => {
        expect(storage!.summaries.size).toBe(0);
      });
      expect(screen.getByText('Nothing saved yet. Your drawings will appear here.')).toBeVisible();
    });

    it('reports a rejected import with the problems found', async () => {
      const { user } = await setup();
      await user.click(screen.getByRole('button', { name: 'Drawings' }));
      const file = new File(['{"format":"aircanvas/project","version":99}'], 'future.json');
      await user.upload(screen.getByLabelText('Project file to import'), file);
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Could not import future.json');
      expect(alert).toHaveTextContent(/newer version of AirCanvas/);
      await user.click(within(alert).getByRole('button', { name: 'Dismiss' }));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('says when this browser cannot store drawings', async () => {
      await setup(null);
      expect(screen.getByText('Not stored')).toBeInTheDocument();
    });
  });

  describe('export', () => {
    it('offers the formats and disables image export for an empty drawing', async () => {
      const { user } = await setup();
      await user.keyboard('{Control>}{Shift>}e{/Shift}{/Control}');
      const dialog = screen.getByRole('dialog', { name: 'Export' });
      expect(
        within(dialog)
          .getAllByRole('radio')
          .map((radio) => radio.getAttribute('value')),
      ).toEqual(['png', 'png-transparent', 'svg', 'project']);
      expect(within(dialog).getByText(/Nothing visible to export/)).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'Export' })).toBeDisabled();
      await user.click(within(dialog).getByRole('radio', { name: /AirCanvas project/ }));
      expect(within(dialog).getByRole('button', { name: 'Export' })).toBeEnabled();
      expect(within(dialog).getByText('Untitled drawing.aircanvas.json')).toBeInTheDocument();
    });

    it('downloads an SVG of the drawing', async () => {
      const created: Blob[] = [];
      vi.stubGlobal('URL', {
        ...URL,
        createObjectURL: (blob: Blob) => {
          created.push(blob);
          return 'blob:test';
        },
        revokeObjectURL: () => {},
      });
      const clicks = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      try {
        const { user, canvas } = await setup();
        useEditorStore.getState().renameDrawing('Harbour');
        drawStroke(canvas);
        await user.click(screen.getByRole('button', { name: 'Export' }));
        const dialog = screen.getByRole('dialog', { name: 'Export' });
        await user.click(within(dialog).getByRole('radio', { name: /SVG vector/ }));
        expect(within(dialog).getByText('Harbour.svg')).toBeInTheDocument();
        await user.click(within(dialog).getByRole('button', { name: 'Export' }));
        expect(clicks).toHaveBeenCalledTimes(1);
        expect(created[0]!.type).toBe('image/svg+xml');
        expect(await created[0]!.text()).toContain('<path d="M');
        expect(screen.queryByRole('dialog', { name: 'Export' })).not.toBeInTheDocument();
      } finally {
        clicks.mockRestore();
        vi.unstubAllGlobals();
      }
    });
  });
});
