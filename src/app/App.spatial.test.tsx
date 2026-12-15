import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetArStore } from '../ar/arStore';
import type { ProjectFile } from '../project/projectFormat';
import { MemoryProjectStorage } from '../project/projectStorage';
import type { SpatialCursor, SpatialRendererFactory } from '../spatial/spatialRendering';
import { resetSpatialStore, spatialStore } from '../spatial/spatialStore';
import { resetEditorStore, useEditorStore } from '../state/editorStore';
import { resetViewStore } from '../state/viewStore';
import { fakeTrackingEnvironment } from '../test/fakeTracking';
import { HandTrackingSession } from '../tracking/handTrackingSession';
import { App } from './App';

/** jsdom has no WebGL: the 3D viewport gets a renderer that records what it is asked to do. */
function fakeRenderer() {
  const calls = { cursors: [] as (SpatialCursor | null)[], snapshots: 0, disposed: 0, sizes: 0 };
  const factory: SpatialRendererFactory = () =>
    Promise.resolve({
      resize: () => {
        calls.sizes += 1;
      },
      setCursor: (cursor) => {
        calls.cursors.push(cursor);
      },
      snapshot: () => {
        calls.snapshots += 1;
        return Promise.resolve(new Blob(['png'], { type: 'image/png' }));
      },
      dispose: () => {
        calls.disposed += 1;
      },
    });
  return { factory, calls };
}

function setup(
  factory: SpatialRendererFactory = fakeRenderer().factory,
  storage = null as MemoryProjectStorage | null,
) {
  const environment = fakeTrackingEnvironment();
  const session = new HandTrackingSession(environment.deps);
  const user = userEvent.setup();
  render(<App tracking={session} storage={storage} spatialRenderer={factory} />);
  const status = screen.getByRole('contentinfo', { name: 'Status' });
  const modes = screen.getByRole('radiogroup', { name: 'Drawing mode' });
  return { user, status, modes };
}

async function open3d(user: ReturnType<typeof userEvent.setup>, modes: HTMLElement) {
  await user.click(within(modes).getByRole('radio', { name: /3D/ }));
  const canvas = await screen.findByLabelText('3D drawing');
  await waitFor(() => {
    expect(screen.queryByText('Loading 3D…')).not.toBeInTheDocument();
  });
  return canvas;
}

function drag(target: HTMLElement, from: [number, number], to: [number, number], button = 0) {
  const base = { pointerId: 1, pointerType: 'mouse', isPrimary: true, button };
  fireEvent.pointerDown(target, {
    ...base,
    buttons: 1 << button,
    clientX: from[0],
    clientY: from[1],
  });
  for (let step = 1; step <= 4; step += 1) {
    fireEvent.pointerMove(target, {
      ...base,
      buttons: 1 << button,
      clientX: from[0] + ((to[0] - from[0]) * step) / 4,
      clientY: from[1] + ((to[1] - from[1]) * step) / 4,
    });
  }
  fireEvent.pointerUp(target, { ...base, clientX: to[0], clientY: to[1] });
}

describe('3D mode', () => {
  beforeEach(() => {
    resetEditorStore();
    resetViewStore();
    resetArStore();
    resetSpatialStore();
  });
  afterEach(() => {
    resetSpatialStore();
  });

  it('draws 3D strokes with the mouse, undoes them, and keeps them apart from the 2D drawing', async () => {
    const { user, status, modes } = setup();
    useEditorStore.getState().selectTool('pencil');
    const canvas = await open3d(user, modes);
    // Only the tools that exist in 3D; a 2D-only tool became the pen.
    const tools = screen.getByRole('navigation', { name: 'Tools' });
    expect(within(tools).queryByRole('button', { name: /Pencil/ })).not.toBeInTheDocument();
    expect(within(tools).getByRole('button', { name: /Orbit/ })).toBeInTheDocument();
    expect(useEditorStore.getState().tool).toBe('pen');
    expect(within(status).getByText('0 3D strokes')).toBeInTheDocument();

    drag(canvas, [300, 300], [500, 350]);
    expect(within(status).getByText('1 3D stroke')).toBeInTheDocument();
    drag(canvas, [300, 400], [500, 200]);
    expect(within(status).getByText('2 3D strokes')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Undo draw 3D stroke' }));
    expect(within(status).getByText('1 3D stroke')).toBeInTheDocument();

    await user.click(within(modes).getByRole('radio', { name: /Canvas/ }));
    expect(screen.queryByLabelText('3D drawing')).not.toBeInTheDocument();
    expect(within(status).getByText('0 strokes')).toBeInTheDocument();
  });

  it('orbits with the right button and erases whole strokes with the eraser', async () => {
    const { user, status, modes } = setup();
    const canvas = await open3d(user, modes);
    drag(canvas, [300, 300], [500, 300]);
    const azimuth = spatialStore.getState().view.azimuth;
    drag(canvas, [400, 300], [300, 300], 2);
    expect(spatialStore.getState().view.azimuth).not.toBeCloseTo(azimuth);
    expect(within(status).getByText('Custom view')).toBeInTheDocument();
    await user.click(within(status).getByRole('button', { name: 'Reset view' }));
    expect(within(status).getByText('Default view')).toBeInTheDocument();

    await user.keyboard('e');
    drag(canvas, [400, 250], [400, 350]);
    expect(within(status).getByText('0 3D strokes')).toBeInTheDocument();
  });

  it('moves the drawing plane and the camera from the keyboard and the properties panel', async () => {
    const { user, status, modes } = setup();
    await open3d(user, modes);
    expect(within(status).getByText('Depth 0.00')).toBeInTheDocument();
    await user.keyboard('{PageUp}{PageUp}');
    expect(within(status).getByText('Depth +0.50')).toBeInTheDocument();
    await user.keyboard('{PageDown}{PageDown}{PageDown}');
    expect(within(status).getByText('Depth −0.25')).toBeInTheDocument();

    await user.keyboard('1');
    expect(within(status).getByText('Front')).toBeInTheDocument();
    await user.keyboard('7');
    expect(within(status).getByText('Top')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Right' }));
    expect(within(status).getByText('Right')).toBeInTheDocument();

    await user.keyboard('t');
    expect(spatialStore.getState().turntable).toBe(true);
    expect(screen.getByRole('switch', { name: /Turntable/ })).toBeChecked();
    await user.click(screen.getByRole('switch', { name: /Ground grid/ }));
    expect(spatialStore.getState().showGrid).toBe(false);

    // Leaving 3D stops the turntable.
    await user.keyboard('d');
    expect(useEditorStore.getState().mode).toBe('canvas');
    expect(spatialStore.getState().turntable).toBe(false);
    await user.keyboard('d');
    expect(useEditorStore.getState().mode).toBe('3d');
  });

  it('clears only the 3D scene, after asking', async () => {
    const { user, status, modes } = setup();
    const canvas2d = screen.getByLabelText('Drawing canvas');
    drag(canvas2d, [100, 100], [200, 150]);
    const canvas = await open3d(user, modes);
    drag(canvas, [300, 300], [500, 350]);
    await user.click(screen.getByRole('button', { name: 'Clear 3D scene' }));
    const dialog = screen.getByRole('dialog', { name: 'Clear 3D scene?' });
    await user.click(within(dialog).getByRole('button', { name: 'Clear 3D scene' }));
    expect(within(status).getByText('0 3D strokes')).toBeInTheDocument();
    await user.click(within(modes).getByRole('radio', { name: /Canvas/ }));
    expect(within(status).getByText('1 stroke')).toBeInTheDocument();
  });

  it('shows a 3D cursor on the drawing plane under the mouse', async () => {
    const { factory, calls } = fakeRenderer();
    const { user, modes } = setup(factory);
    const canvas = await open3d(user, modes);
    fireEvent.pointerMove(canvas, {
      pointerId: 1,
      pointerType: 'mouse',
      clientX: 400,
      clientY: 300,
    });
    const cursor = calls.cursors.at(-1);
    expect(cursor?.mode).toBe('draw');
    // Depth 0 from the default camera: the plane through the target, facing the camera.
    expect(cursor?.point.z).toBeCloseTo(0, 6);
    fireEvent.pointerLeave(canvas, { pointerId: 1, pointerType: 'mouse' });
    expect(calls.cursors.at(-1)).toBeNull();
  });

  it('exports a GLB model and a PNG of the view', async () => {
    const created: Blob[] = [];
    // Only the object URL functions are replaced: the exporter still needs `new URL()`.
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: (blob: Blob) => {
        created.push(blob);
        return 'blob:test';
      },
    });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    const clicks = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      const { factory, calls } = fakeRenderer();
      const { user, modes } = setup(factory);
      const canvas = await open3d(user, modes);
      useEditorStore.getState().renameDrawing('Spiral');

      await user.click(screen.getByRole('button', { name: 'Export' }));
      let dialog = screen.getByRole('dialog', { name: 'Export 3D' });
      expect(within(dialog).getByText(/Nothing to export/)).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

      drag(canvas, [300, 300], [500, 350]);
      await user.click(screen.getByRole('button', { name: 'Export' }));
      dialog = screen.getByRole('dialog', { name: 'Export 3D' });
      expect(within(dialog).getByText('Spiral.glb')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Export' }));
      await waitFor(() => {
        expect(created).toHaveLength(1);
      });
      expect(created[0]!.type).toBe('model/gltf-binary');
      const header = new DataView(await created[0]!.arrayBuffer());
      expect(header.getUint32(0, true)).toBe(0x46546c67); // "glTF"

      await user.click(screen.getByRole('button', { name: 'Export' }));
      dialog = screen.getByRole('dialog', { name: 'Export 3D' });
      await user.click(within(dialog).getByRole('radio', { name: /Transparent PNG of the view/ }));
      expect(within(dialog).getByText('1600 × 1200 px')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Export' }));
      await waitFor(() => {
        expect(created).toHaveLength(2);
      });
      expect(calls.snapshots).toBe(1);
      expect(created[1]!.type).toBe('image/png');
      expect(clicks).toHaveBeenCalledTimes(2);
    } finally {
      clicks.mockRestore();
    }
  });

  it('explains when WebGL is missing and offers the way back', async () => {
    const failing: SpatialRendererFactory = () =>
      Promise.reject(new Error('Error creating WebGL context.'));
    const { user, modes } = setup(failing);
    await user.click(within(modes).getByRole('radio', { name: /3D/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/needs WebGL/);
    await user.click(screen.getByRole('button', { name: 'Back to Canvas' }));
    expect(useEditorStore.getState().mode).toBe('canvas');
  });

  it('saves the 3D scene with the drawing, with a thumbnail of the scene', async () => {
    // jsdom cannot encode images: the thumbnail canvas reports a fixed data URL.
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/webp;base64,3D');
    const storage = new MemoryProjectStorage();
    const { user, modes } = setup(fakeRenderer().factory, storage);
    const canvas = await open3d(user, modes);
    drag(canvas, [300, 300], [500, 350]);
    await user.keyboard('{Control>}s{/Control}');
    await waitFor(async () => {
      const [summary] = await storage.list();
      expect(summary).toBeDefined();
      const file = (await storage.load(summary!.id)) as ProjectFile;
      expect(file.version).toBe(4);
      expect(file.canvas.mode).toBe('3d');
      expect(file.spatial.strokes).toHaveLength(1);
      expect(file.strokes).toHaveLength(0);
      expect(summary!.thumbnail).toBe('data:image/webp;base64,3D');
    });
  });
});
