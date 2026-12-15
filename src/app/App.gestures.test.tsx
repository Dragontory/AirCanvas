import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { HandObservation } from '../hands/landmarks';
import { resetEditorStore, useEditorStore } from '../state/editorStore';
import { resetViewStore } from '../state/viewStore';
import { fakeTrackingEnvironment, settle } from '../test/fakeTracking';
import { poseHand } from '../test/gestureFixtures';
import { HandTrackingSession } from '../tracking/handTrackingSession';
import { App } from './App';

type Environment = ReturnType<typeof fakeTrackingEnvironment>;

function setup() {
  const environment = fakeTrackingEnvironment();
  const session = new HandTrackingSession(environment.deps);
  const user = userEvent.setup();
  render(<App tracking={session} />);
  const status = screen.getByRole('contentinfo', { name: 'Status' });
  return { environment, session, user, status };
}

/** Sends camera frames through the fake tracker, each showing `hands(index)`. */
async function emitFrames(
  environment: Environment,
  count: number,
  hands: (index: number) => HandObservation[],
): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    environment.workers.at(-1)!.nextHands = hands(index);
    environment.frameSources.at(-1)?.emit(environment.advance(33));
    await settle();
  }
}

async function startCamera(context: ReturnType<typeof setup>) {
  const topBar = screen.getByRole('banner');
  await context.user.click(within(topBar).getByRole('button', { name: 'Start camera' }));
  await screen.findByRole('region', { name: 'Camera preview' });
}

async function openTrackingTab(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('tab', { name: 'Hand tracking' }));
  return screen.getByRole('tabpanel');
}

describe('hands-free drawing', () => {
  beforeEach(() => {
    resetEditorStore();
    resetViewStore();
  });

  it('does not draw while the calibration wizard uses the hands', async () => {
    const context = setup();
    const { environment, status } = context;
    await startCamera(context);
    act(() => {
      useEditorStore.getState().showDialog('calibration');
    });
    const dialog = screen.getByRole('dialog', { name: 'Calibrate hand tracking' });
    await emitFrames(environment, 6, () => [poseHand('point')]);
    await emitFrames(environment, 15, (index) => [
      poseHand('pinch', { wrist: { x: 0.56 - index * 0.008, y: 0.8 } }),
    ]);
    await emitFrames(environment, 30, () => [poseHand('point', { wrist: { x: 0.44, y: 0.8 } })]);
    // The wizard saw the hand: the camera-position step completed and the next one began…
    expect(
      await within(dialog).findByRole('heading', { name: 'Show an open hand' }),
    ).toBeInTheDocument();
    // …and the canvas did not draw.
    expect(within(status).getByText('0 strokes')).toBeInTheDocument();
  });

  it('draws a stroke with a pinch and shows the gesture state in the status bar', async () => {
    const context = setup();
    const { environment, status } = context;
    await startCamera(context);
    expect(within(status).getByText('0 strokes')).toBeInTheDocument();

    await emitFrames(environment, 6, () => [poseHand('point')]);
    expect(await within(status).findByLabelText('Gesture: Hovering · Point')).toBeInTheDocument();

    await emitFrames(environment, 15, (index) => [
      poseHand('pinch', { wrist: { x: 0.56 - index * 0.008, y: 0.8 } }),
    ]);
    expect(await within(status).findByLabelText('Gesture: Drawing · Pinch')).toBeInTheDocument();

    await emitFrames(environment, 6, () => [poseHand('point', { wrist: { x: 0.44, y: 0.8 } })]);
    expect(within(status).getByText('1 stroke')).toBeInTheDocument();
  });

  it('sets sensitivity and the interaction region in the Gestures section', async () => {
    const context = setup();
    const { session, user, environment } = context;
    const panel = await openTrackingTab(user);
    const control = within(panel).getByRole('switch', { name: /Hand control/ });
    expect(control).toBeChecked();
    expect(within(panel).getByRole('button', { name: 'Centre on my hand' })).toBeDisabled();

    fireEvent.change(within(panel).getByRole('slider', { name: 'Pinch threshold' }), {
      target: { value: '0.45' },
    });
    fireEvent.change(within(panel).getByRole('slider', { name: 'Erase hold time' }), {
      target: { value: '400' },
    });
    fireEvent.change(within(panel).getByRole('slider', { name: 'Interaction region size' }), {
      target: { value: '0.5' },
    });
    expect(session.store.getState().preferences.gestures).toMatchObject({
      pinchThreshold: 0.45,
      eraseHoldMs: 400,
      region: { reach: 0.5, centerX: 0.5, centerY: 0.5 },
    });

    await startCamera(context);
    await emitFrames(environment, 3, () => [poseHand('open-palm', { wrist: { x: 0.3, y: 0.7 } })]);
    expect(await within(panel).findByLabelText('Gesture readout')).toHaveTextContent(
      /Hovering.*Open palm.*on < 0\.45, off > 0\.63/,
    );
    await user.click(within(panel).getByRole('button', { name: 'Centre on my hand' }));
    expect(session.store.getState().preferences.gestures.region.centerX).toBeGreaterThan(0.6);
    await user.click(within(panel).getByRole('button', { name: 'Reset' }));
    expect(session.store.getState().preferences.gestures.region.centerX).toBe(0.5);

    await user.click(control);
    expect(session.store.getState().preferences.gestures.enabled).toBe(false);
    expect(within(panel).queryByRole('slider', { name: 'Pinch threshold' })).toBeNull();
  });

  it('opens and closes the gesture guide from the top bar, the G key and its close button', async () => {
    const { user, session } = setup();
    expect(screen.queryByRole('region', { name: 'Gesture guide' })).toBeNull();

    const toggle = screen.getByRole('button', { name: 'Gesture guide' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);
    const guide = screen.getByRole('region', { name: 'Gesture guide' });
    expect(within(guide).getByText('Pinch')).toBeInTheDocument();
    expect(within(guide).getByText('Grab and pan the canvas')).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-pressed', 'true');

    await user.click(within(guide).getByRole('button', { name: 'Close gesture guide' }));
    expect(screen.queryByRole('region', { name: 'Gesture guide' })).toBeNull();

    await user.keyboard('g');
    expect(useEditorStore.getState().gestureGuideOpen).toBe(true);
    session.setGestureSettings({ enabled: false });
    expect(await screen.findByText(/Hand control is off/)).toBeInTheDocument();
    await user.keyboard('g');
    expect(screen.queryByRole('region', { name: 'Gesture guide' })).toBeNull();
  });

  it('shows each hand’s gesture on its card', async () => {
    const context = setup();
    await startCamera(context);
    await emitFrames(context.environment, 3, () => [poseHand('fist')]);
    const panel = await openTrackingTab(context.user);
    const card = await within(panel).findByRole('article', { name: 'Hand 1, Right' });
    expect(within(card).getByText('Fist')).toBeInTheDocument();
  });

  it('opens the gesture menu with a held open palm; items work with the mouse too', async () => {
    const context = setup();
    const { environment, user, status } = context;
    await startCamera(context);
    await emitFrames(environment, 30, () => [poseHand('open-palm')]);
    const menu = await screen.findByRole('menu', { name: 'Gesture menu' });
    expect(await within(status).findByLabelText('Gesture: Menu · Open palm')).toBeInTheDocument();
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.getAttribute('aria-label')),
    ).toEqual(['Close menu', 'Pen', 'Colour', 'Redo', 'Size', 'Canvas', 'Tools', 'Undo', 'Eraser']);
    expect(within(menu).getByRole('menuitem', { name: 'Undo' })).toBeDisabled();

    await user.click(within(menu).getByRole('menuitem', { name: 'Eraser' }));
    expect(useEditorStore.getState().tool).toBe('eraser');
    expect(screen.queryByRole('menu')).toBeNull();

    // The palm must drop before it opens the menu again.
    await emitFrames(environment, 3, () => [poseHand('point')]);
    await emitFrames(environment, 30, () => [poseHand('open-palm')]);
    await user.click(
      within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Colour' }),
    );
    const colours = screen.getByRole('menu');
    expect(within(colours).getByRole('menuitem', { name: 'Back' })).toBeInTheDocument();
    await user.click(within(colours).getByRole('menuitem', { name: 'Coral' }));
    expect(useEditorStore.getState()).toMatchObject({ tool: 'pen', color: '#f26b5b' });

    await emitFrames(environment, 3, () => [poseHand('point')]);
    await emitFrames(environment, 30, () => [poseHand('open-palm')]);
    await screen.findByRole('menu');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('asks before clearing with two open palms, and answers by mouse', async () => {
    const context = setup();
    const { environment, user, status } = context;
    await startCamera(context);
    await emitFrames(environment, 6, () => [poseHand('point')]);
    await emitFrames(environment, 15, (index) => [
      poseHand('pinch', { wrist: { x: 0.56 - index * 0.008, y: 0.8 } }),
    ]);
    await emitFrames(environment, 6, () => [poseHand('point', { wrist: { x: 0.44, y: 0.8 } })]);
    expect(within(status).getByText('1 stroke')).toBeInTheDocument();

    const palms = () => [
      poseHand('open-palm', { handedness: 'left', wrist: { x: 0.65, y: 0.8 } }),
      poseHand('open-palm', { wrist: { x: 0.35, y: 0.8 } }),
    ];
    await emitFrames(environment, 40, palms);
    const prompt = await screen.findByRole('alertdialog', { name: 'Clear the canvas?' });
    expect(screen.queryByRole('menu')).toBeNull();
    await user.click(within(prompt).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(within(status).getByText('1 stroke')).toBeInTheDocument();

    await emitFrames(environment, 3, () => [poseHand('point')]);
    await emitFrames(environment, 40, palms);
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Clear' }),
    );
    expect(within(status).getByText('0 strokes')).toBeInTheDocument();
  });

  it('sets the drawing hand, two-hand rotation and menu hold in the Gestures section', async () => {
    const { session, user } = setup();
    const panel = await openTrackingTab(user);
    const hands = within(panel).getByRole('group', { name: 'Drawing hand' });
    expect(within(hands).getByRole('button', { name: 'Right' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(within(hands).getByRole('button', { name: 'Left' }));
    await user.click(within(panel).getByRole('switch', { name: /Rotate with two hands/ }));
    fireEvent.change(within(panel).getByRole('slider', { name: 'Menu hold time' }), {
      target: { value: '1000' },
    });
    expect(session.store.getState().preferences.gestures).toMatchObject({
      dominantHand: 'left',
      twoHandRotation: false,
      menuHoldMs: 1000,
    });
  });
});
