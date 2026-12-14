import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetArStore } from '../ar/arStore';
import { resetEditorStore, useEditorStore } from '../state/editorStore';
import { resetViewStore, viewStore } from '../state/viewStore';
import { fakeTrackingEnvironment, settle } from '../test/fakeTracking';
import { HandTrackingSession } from '../tracking/handTrackingSession';
import { App } from './App';

function setup() {
  const environment = fakeTrackingEnvironment();
  const session = new HandTrackingSession(environment.deps);
  const user = userEvent.setup();
  render(<App tracking={session} />);
  const canvas = screen.getByLabelText('Drawing canvas');
  const status = screen.getByRole('contentinfo', { name: 'Status' });
  const modes = screen.getByRole('radiogroup', { name: 'Drawing mode' });
  return { environment, session, user, canvas, status, modes };
}

function drawStroke(canvas: HTMLElement): void {
  const base = { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 };
  fireEvent.pointerDown(canvas, { ...base, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(canvas, { ...base, clientX: 200, clientY: 150 });
  fireEvent.pointerUp(canvas, { ...base, clientX: 200, clientY: 150 });
}

describe('AR mode', () => {
  beforeEach(() => {
    resetEditorStore();
    resetViewStore();
    resetArStore();
  });
  afterEach(() => {
    resetArStore();
  });

  it('switches from the top bar: starts the camera and shows it behind the ink', async () => {
    const { session, user, status, modes } = setup();
    viewStore.getState().setTransform({ scale: 2, rotation: 0.5, tx: 30, ty: 40 });
    expect(within(modes).getByRole('radio', { name: /Canvas/ })).toBeChecked();

    await user.click(within(modes).getByRole('radio', { name: /AR/ }));
    await settle();
    expect(useEditorStore.getState().mode).toBe('ar');
    expect(session.store.getState().camera.status).toBe('live');
    const backdrop = screen.getByTestId('ar-backdrop');
    expect(within(backdrop).getByLabelText('Live camera image')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Live camera image' })).toBeInTheDocument();

    // The view is fixed onto the camera image; zoom controls give way to a note.
    expect(viewStore.getState().transform.rotation).toBe(0);
    expect(within(status).getByText('View fixed to the camera image')).toBeInTheDocument();
    expect(within(status).queryByRole('button', { name: 'Zoom in' })).not.toBeInTheDocument();

    // Properties: AR settings replace the canvas background and grid.
    expect(screen.getByRole('heading', { name: 'AR camera' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Grid' })).not.toBeInTheDocument();

    await user.click(within(modes).getByRole('radio', { name: /Canvas/ }));
    expect(viewStore.getState().transform).toEqual({ scale: 2, rotation: 0.5, tx: 30, ty: 40 });
    expect(screen.queryByTestId('ar-backdrop')).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Grid' })).toBeInTheDocument();
  });

  it('toggles with the A key and keeps the ink across modes', async () => {
    const { user, canvas, status } = setup();
    drawStroke(canvas);
    await user.keyboard('a');
    await settle();
    expect(useEditorStore.getState().mode).toBe('ar');
    drawStroke(canvas);
    expect(within(status).getByText('2 strokes')).toBeInTheDocument();
    await user.keyboard('a');
    expect(useEditorStore.getState().mode).toBe('canvas');
    expect(within(status).getByText('2 strokes')).toBeInTheDocument();
  });

  it('asks before starting the camera when a drawing is in AR mode with the camera off', async () => {
    useEditorStore.getState().setMode('ar');
    const { session, user } = setup();
    expect(session.store.getState().camera.status).toBe('off');
    const card = screen.getByRole('region', { name: 'The camera is off' });
    await user.click(within(card).getByRole('button', { name: 'Start camera' }));
    await settle();
    expect(session.store.getState().camera.status).toBe('live');
    expect(screen.queryByRole('region', { name: 'The camera is off' })).not.toBeInTheDocument();
  });

  it('sets the video opacity and the hand skeleton from the inspector', async () => {
    const { user, modes } = setup();
    await user.click(within(modes).getByRole('radio', { name: /AR/ }));
    await settle();
    fireEvent.change(screen.getByRole('slider', { name: 'Video opacity' }), {
      target: { value: '0.4' },
    });
    expect(useEditorStore.getState().arVideoOpacity).toBe(0.4);
    const video = screen.getByTestId('ar-video');
    expect(video.parentElement).toHaveStyle({ opacity: '0.4' });

    expect(screen.queryByTestId('ar-skeleton')).not.toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Show hand skeleton' }));
    expect(screen.getByTestId('ar-skeleton')).toBeInTheDocument();
  });

  it('offers camera and drawing-only exports in AR mode', async () => {
    const { user, canvas, modes } = setup();
    drawStroke(canvas);
    await user.click(within(modes).getByRole('radio', { name: /AR/ }));
    await settle();
    await user.click(screen.getByRole('button', { name: 'Export' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('radio', { name: /Camera and drawing/ })).toBeChecked();
    expect(within(dialog).getByRole('radio', { name: /Drawing only/ })).toBeInTheDocument();
    expect(within(dialog).queryByRole('radio', { name: /^PNG image/ })).not.toBeInTheDocument();
    // jsdom's video never has a frame, so the composite would have a black background.
    expect(within(dialog).getByText(/no camera image right now/)).toBeInTheDocument();
    expect(within(dialog).getByText('1280 × 720 px')).toBeInTheDocument();
  });
});
