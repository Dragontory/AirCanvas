import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseLandmarkRecording } from '../hands/recording';
import { resetEditorStore } from '../state/editorStore';
import { resetViewStore } from '../state/viewStore';
import { fakeTrackingEnvironment, settle } from '../test/fakeTracking';
import victory from '../test/fixtures/landmarks/victory.json';
import { HandTrackingSession } from '../tracking/handTrackingSession';
import { App } from './App';

type Environment = ReturnType<typeof fakeTrackingEnvironment>;

function setup(configure: (environment: Environment) => void = () => {}) {
  const environment = fakeTrackingEnvironment();
  configure(environment);
  const session = new HandTrackingSession(environment.deps);
  const user = userEvent.setup();
  render(<App tracking={session} />);
  const status = screen.getByRole('contentinfo', { name: 'Status' });
  return { environment, session, user, status };
}

/** Sends camera frames through the fake tracker. */
async function emitFrames(environment: Environment, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    environment.frameSources.at(-1)?.emit(environment.advance(33));
    await settle();
  }
}

function trackingStatus(status: HTMLElement): HTMLElement {
  return within(status).getByRole('button', { name: /^Hand tracking:/ });
}

async function openTrackingTab(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('tab', { name: 'Hand tracking' }));
  return screen.getByRole('tabpanel');
}

describe('hand tracking UI', () => {
  beforeEach(() => {
    resetEditorStore();
    resetViewStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('starts the camera from the top bar and shows tracked hands', async () => {
    const { environment, user, status } = setup();
    expect(trackingStatus(status)).toHaveAccessibleName(/Camera off/);
    expect(screen.queryByRole('region', { name: 'Camera preview' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Start camera' }));
    const preview = await screen.findByRole('region', { name: 'Camera preview' });
    expect(within(preview).getByLabelText('Live camera image')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop camera' })).toBeInTheDocument();

    await emitFrames(environment, 3);
    await waitFor(() => {
      expect(trackingStatus(status)).toHaveAccessibleName(/Tracking · 1 hand/);
    });
    expect(await within(preview).findByText(/^1 hand/)).toBeInTheDocument();
  });

  it('toggles the camera with the C key', async () => {
    const { session, user } = setup();
    await user.keyboard('c');
    await settle();
    expect(session.store.getState().camera.status).toBe('live');
    await user.keyboard('c');
    expect(session.store.getState().camera.status).toBe('off');
  });

  it('shows camera details, hand cards and finger meters in the tracking panel', async () => {
    const { environment, user, status } = setup();
    await user.click(screen.getByRole('button', { name: 'Start camera' }));
    await emitFrames(environment, 2);
    await user.click(trackingStatus(status));
    const panel = screen.getByRole('tabpanel');
    expect(screen.getByRole('tab', { name: 'Hand tracking' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(panel).getByText(/1280 × 720/)).toBeInTheDocument();
    expect(within(panel).getByText('Ready · GPU (WebGL)')).toBeInTheDocument();

    const card = await within(panel).findByRole('article', { name: 'Hand 1, Right' });
    expect(within(card).getByText(/Palm to camera/)).toBeInTheDocument();
    expect(within(card).getByRole('meter', { name: 'Index extension' })).toHaveAttribute(
      'aria-valuenow',
      '100',
    );
  });

  it('explains a blocked camera and recovers when retried', async () => {
    const { environment, user, status } = setup((env) => {
      env.mediaDevices.permissionGranted = false;
    });
    await user.click(screen.getByRole('button', { name: 'Start camera' }));
    const preview = await screen.findByRole('region', { name: 'Camera preview' });
    expect(within(preview).getByRole('alert')).toHaveTextContent('Camera access is blocked');
    expect(trackingStatus(status)).toHaveAccessibleName(/Camera error/);

    environment.mediaDevices.permissionGranted = true;
    await user.click(within(preview).getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(within(preview).getByLabelText('Live camera image')).toBeInTheDocument();
    });
  });

  it('reports a missing model with a retry', async () => {
    const { session, user } = setup((env) => {
      const create = env.deps.createWorker;
      let first = true;
      env.deps.createWorker = () => {
        const worker = create();
        if (first) {
          worker.initError = 'The hand-tracking model is not installed.';
          first = false;
        }
        return worker;
      };
    });
    await user.click(screen.getByRole('button', { name: 'Start camera' }));
    const preview = await screen.findByRole('region', { name: 'Camera preview' });
    const alert = await within(preview).findByRole('alert');
    expect(alert).toHaveTextContent('The hand-tracking model is not installed.');
    await user.click(within(alert).getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(session.store.getState().tracker.status).toBe('ready');
    });
  });

  it('hides, re-shows and minimises the preview without stopping the camera', async () => {
    const { session, user } = setup();
    await user.click(screen.getByRole('button', { name: 'Start camera' }));
    const preview = await screen.findByRole('region', { name: 'Camera preview' });

    await user.click(within(preview).getByRole('button', { name: 'Minimize camera preview' }));
    expect(within(preview).queryByLabelText('Live camera image')).not.toBeInTheDocument();
    await user.click(within(preview).getByRole('button', { name: 'Expand camera preview' }));
    expect(within(preview).getByLabelText('Live camera image')).toBeInTheDocument();

    await user.click(within(preview).getByRole('button', { name: 'Hide camera preview' }));
    expect(screen.queryByRole('region', { name: 'Camera preview' })).not.toBeInTheDocument();
    expect(session.store.getState().camera.status).toBe('live');

    const panel = await openTrackingTab(user);
    await user.click(within(panel).getByRole('switch', { name: 'Show preview window' }));
    expect(screen.getByRole('region', { name: 'Camera preview' })).toBeInTheDocument();
  });

  it('moves the preview with the keyboard', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Start camera' }));
    const preview = await screen.findByRole('region', { name: 'Camera preview' });
    const before = preview.style.top;
    within(preview).getByRole('button', { name: 'Move camera preview' }).focus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(preview.style.top).not.toBe(before);
    expect(parseFloat(preview.style.top)).toBe(parseFloat(before) + 32);
  });

  it('records landmarks and saves them as JSON', async () => {
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:recording');
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const { environment, user } = setup();
    const panel = await openTrackingTab(user);
    expect(within(panel).getByRole('button', { name: 'Record landmarks' })).toBeDisabled();
    await user.click(within(panel).getByRole('button', { name: 'Start camera' }));
    await user.click(within(panel).getByRole('button', { name: 'Record landmarks' }));
    await emitFrames(environment, 4);
    await waitFor(() => {
      expect(within(panel).getByRole('status')).toHaveTextContent(/4 frames/);
    });
    await user.click(within(panel).getByRole('button', { name: 'Stop and save' }));

    expect(click).toHaveBeenCalledOnce();
    const blob = createObjectURL.mock.calls[0]![0];
    const recording = parseLandmarkRecording(await blob.text());
    expect(recording.frames).toHaveLength(4);
    expect(recording.frames[0]!.hands[0]!.landmarks).toHaveLength(63);
  });

  it('plays a recording file through the preview and panel', async () => {
    const { session, user, status } = setup();
    const panel = await openTrackingTab(user);
    const file = new File([JSON.stringify(victory)], 'victory.json', { type: 'application/json' });
    fireEvent.change(within(panel).getByLabelText('Recording file'), { target: { files: [file] } });

    await waitFor(() => {
      expect(session.store.getState().source).toBe('playback');
    });
    expect(within(panel).getByText('Playing victory.json')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Camera preview' })).toHaveTextContent(
      'Playback · victory.json',
    );
    const card = await within(panel).findByRole('article', { name: 'Hand 1, Right' });
    expect(within(card).getByRole('meter', { name: 'Middle extension' })).toHaveAttribute(
      'aria-valuenow',
      expect.stringMatching(/^(9\d|100)$/),
    );
    await waitFor(() => {
      expect(trackingStatus(status)).toHaveAccessibleName(/Playback · 1 hand/);
    });

    await user.click(within(panel).getByRole('button', { name: 'Stop playback' }));
    expect(session.store.getState().source).toBeNull();
  });

  it('rejects a file that is not a recording', async () => {
    const { user } = setup();
    const panel = await openTrackingTab(user);
    const file = new File(['{"hello": 1}'], 'notes.json', { type: 'application/json' });
    fireEvent.change(within(panel).getByLabelText('Recording file'), { target: { files: [file] } });
    expect(await within(panel).findByRole('alert')).toHaveTextContent(
      'Could not open the recording: Not an AirCanvas landmark recording.',
    );
  });

  it('chooses the cursor filter and its strength in the Smoothing section', async () => {
    const { session, user } = setup();
    const panel = await openTrackingTab(user);
    const filters = within(panel).getByRole('group', { name: 'Cursor filter' });
    expect(within(filters).getByRole('button', { name: 'One Euro' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(panel).getByText(/Min cutoff 0\.67 Hz/)).toBeInTheDocument();

    await user.click(within(filters).getByRole('button', { name: 'EMA' }));
    expect(session.store.getState().preferences.smoothing.kind).toBe('ema');
    expect(within(panel).getByText('Time constant 60.0 ms')).toBeInTheDocument();

    fireEvent.change(within(panel).getByRole('slider', { name: 'Smoothing strength' }), {
      target: { value: '1' },
    });
    expect(session.store.getState().preferences.smoothing).toEqual({ kind: 'ema', strength: 1 });
    expect(within(panel).getByText('Time constant 180 ms')).toBeInTheDocument();

    await user.click(within(filters).getByRole('button', { name: 'Off' }));
    expect(within(panel).queryByRole('slider', { name: 'Smoothing strength' })).toBeNull();
    expect(within(panel).getByText('Raw landmark positions')).toBeInTheDocument();

    const trails = within(panel).getByRole('switch', { name: /Show cursor trails/ });
    expect(trails).toBeChecked();
    await user.click(trails);
    expect(session.store.getState().preferences.showCursorTrails).toBe(false);
  });

  it('switches side-panel tabs with the arrow keys', async () => {
    const { user } = setup();
    const properties = screen.getByRole('tab', { name: 'Properties' });
    properties.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Layers' })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowRight}');
    const tracking = screen.getByRole('tab', { name: 'Hand tracking' });
    expect(tracking).toHaveAttribute('aria-selected', 'true');
    expect(tracking).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(properties).toHaveAttribute('aria-selected', 'true');
  });

  it('turns the camera off when the app unmounts', async () => {
    const environment = fakeTrackingEnvironment();
    const session = new HandTrackingSession(environment.deps);
    const user = userEvent.setup();
    const { unmount } = render(<App tracking={session} />);
    await user.click(screen.getByRole('button', { name: 'Start camera' }));
    await settle();
    unmount();
    expect(environment.mediaDevices.streams[0]!.track.stopped).toBe(true);
    expect(environment.workers[0]!.terminated).toBe(true);
  });
});
