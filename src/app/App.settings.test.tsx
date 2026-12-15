import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { KeyValueStorage } from '../settings/attachSettings';
import { SETTINGS_KEY } from '../settings/settingsPersistence';
import { resetSettingsStore, useSettingsStore } from '../settings/settingsStore';
import { resetEditorStore, useEditorStore } from '../state/editorStore';
import { resetViewStore } from '../state/viewStore';
import { fakeTrackingEnvironment, settle } from '../test/fakeTracking';
import { HandTrackingSession } from '../tracking/handTrackingSession';
import { App } from './App';

class MemoryStorage implements KeyValueStorage {
  readonly items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
}

function setup(settingsStorage: KeyValueStorage = new MemoryStorage()) {
  const environment = fakeTrackingEnvironment();
  const session = new HandTrackingSession(environment.deps);
  const user = userEvent.setup();
  const view = render(<App tracking={session} storage={null} settingsStorage={settingsStorage} />);
  return { environment, session, user, settingsStorage, ...view };
}

async function openSettings(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Settings' }));
  return screen.getByRole('dialog', { name: 'Settings' });
}

describe('settings', () => {
  beforeEach(() => {
    resetEditorStore();
    resetViewStore();
  });

  it('changes the theme and keeps settings for the next session', async () => {
    const storage = new MemoryStorage();
    const first = setup(storage);
    const dialog = await openSettings(first.user);
    await first.user.click(within(dialog).getByRole('button', { name: 'Light' }));
    expect(document.documentElement.dataset.theme).toBe('light');

    await first.user.click(within(dialog).getByRole('tab', { name: 'Hands & gestures' }));
    await first.user.click(within(dialog).getByRole('button', { name: 'Left' }));
    await first.user.click(within(dialog).getByRole('tab', { name: 'Camera & tracking' }));
    await first.user.click(within(dialog).getByRole('button', { name: 'High' }));
    await first.user.click(within(dialog).getByRole('switch', { name: /Show hand landmarks/ }));
    expect(first.session.store.getState().preferences).toMatchObject({
      sensitivity: 'high',
      showLandmarks: false,
      gestures: expect.objectContaining({ dominantHand: 'left' }) as unknown,
    });
    first.unmount(); // saves
    expect(storage.getItem(SETTINGS_KEY)).toContain('"theme":"light"');

    // A new session (as after a reload) starts with the saved settings.
    resetSettingsStore();
    delete document.documentElement.dataset.theme;
    const second = setup(storage);
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(second.session.store.getState().preferences).toMatchObject({
      sensitivity: 'high',
      showLandmarks: false,
      gestures: expect.objectContaining({ dominantHand: 'left' }) as unknown,
    });
  });

  it('opens with Ctrl+, and moves between sections with the arrow keys', async () => {
    const { user } = setup();
    await user.keyboard('{Control>},{/Control}');
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    const general = within(dialog).getByRole('tab', { name: 'General' });
    general.focus();
    await user.keyboard('{ArrowDown}');
    expect(within(dialog).getByRole('tab', { name: 'Camera & tracking' })).toHaveFocus();
    expect(within(dialog).getByRole('tab', { name: 'Camera & tracking' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(dialog).getByRole('button', { name: 'Start camera' })).toBeInTheDocument();
    await user.keyboard('{End}');
    expect(within(dialog).getByRole('tab', { name: 'Keyboard' })).toHaveFocus();
  });

  it('can switch single-key shortcuts off (WCAG 2.1.4) while modified ones keep working', async () => {
    const { user } = setup();
    await user.keyboard('m');
    expect(useEditorStore.getState().tool).toBe('marker');

    const dialog = await openSettings(user);
    await user.click(within(dialog).getByRole('tab', { name: 'Keyboard' }));
    await user.click(within(dialog).getByRole('switch', { name: /Single-key shortcuts/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Close settings' }));

    await user.keyboard('p');
    expect(useEditorStore.getState().tool).toBe('marker');
    await user.keyboard('?');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.keyboard('{Control>},{/Control}');
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
  });

  it('shows the performance panel with defined, measured values', async () => {
    const { user } = setup();
    expect(screen.queryByRole('complementary', { name: 'Performance' })).not.toBeInTheDocument();
    const dialog = await openSettings(user);
    await user.click(within(dialog).getByRole('switch', { name: /Performance panel/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Close settings' }));
    const panel = screen.getByRole('complementary', { name: 'Performance' });
    // Nothing measured yet: no camera, an idle canvas, an empty drawing.
    const tracking = within(panel).getByRole('region', { name: 'Tracking' });
    expect(within(tracking).getByText('Camera').nextElementSibling).toHaveTextContent('—');
    const canvas = within(panel).getByRole('region', { name: 'Canvas' });
    expect(within(canvas).getByText('Strokes').nextElementSibling).toHaveTextContent('0');
    // Every metric explains how it is measured.
    await user.click(within(panel).getByRole('button', { name: 'How each value is measured' }));
    expect(within(panel).getByText(/Not end-to-end/)).toBeInTheDocument();
    // Collapsing leaves a summary line; the choice is a saved setting.
    await user.click(within(panel).getByRole('button', { name: /Performance/, expanded: true }));
    expect(within(panel).queryByRole('region', { name: 'Tracking' })).not.toBeInTheDocument();
    expect(useSettingsStore.getState().performancePanelExpanded).toBe(false);
    // Shift+P hides and shows it.
    await user.keyboard('{Shift>}P{/Shift}');
    expect(screen.queryByRole('complementary', { name: 'Performance' })).not.toBeInTheDocument();
    await user.keyboard('{Shift>}P{/Shift}');
    expect(screen.getByRole('complementary', { name: 'Performance' })).toBeInTheDocument();
  });

  it('opens the rendering benchmark, which leaves the drawing alone', async () => {
    const { user } = setup();
    act(() => {
      useSettingsStore.getState().setPerformanceOverlay(true);
    });
    const panel = screen.getByRole('complementary', { name: 'Performance' });
    await user.click(within(panel).getByRole('button', { name: 'Rendering benchmark…' }));
    const dialog = screen.getByRole('dialog', { name: 'Rendering benchmark' });
    expect(within(dialog).getByText(/your drawing is not touched/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Run benchmark' })).toBeEnabled();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Rendering benchmark' })).not.toBeInTheDocument();
  });

  it('resets settings after confirmation, keeping the camera choice', async () => {
    const { user, session } = setup();
    act(() => {
      session.selectDevice('cam-2');
      session.setSensitivity('low');
      useSettingsStore.getState().setTheme('light');
    });
    const dialog = await openSettings(user);
    await user.click(within(dialog).getByRole('button', { name: 'Reset to defaults…' }));
    await user.click(within(dialog).getByRole('button', { name: 'Reset settings' }));
    expect(useSettingsStore.getState().theme).toBe('dark');
    expect(session.store.getState().preferences.sensitivity).toBe('medium');
    expect(session.store.getState().preferences.deviceId).toBe('cam-2');
  });
});

describe('calibration', () => {
  beforeEach(() => {
    resetEditorStore();
    resetViewStore();
  });

  it('is offered once when the camera first goes live', async () => {
    const { user, session } = setup();
    expect(screen.queryByRole('region', { name: 'Calibration' })).not.toBeInTheDocument();
    await act(async () => {
      await session.startCamera();
      await settle();
    });
    const offer = screen.getByRole('region', { name: 'Calibration' });
    await user.click(within(offer).getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('region', { name: 'Calibration' })).not.toBeInTheDocument();
    expect(useSettingsStore.getState().calibrationOffered).toBe(true);
  });

  it('can be started from the offer, and skipped step by step to a summary', async () => {
    const { user, session } = setup();
    await act(async () => {
      await session.startCamera();
      await settle();
    });
    await user.click(screen.getByRole('button', { name: 'Calibrate' }));
    const dialog = screen.getByRole('dialog', { name: 'Calibrate hand tracking' });
    expect(
      within(dialog).getByRole('heading', { name: 'Position the camera' }),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Live camera image')).toBeInTheDocument();
    for (let step = 0; step < 6; step += 1) {
      await user.click(within(dialog).getByRole('button', { name: 'Skip this step' }));
    }
    expect(within(dialog).getByText(/Every step was skipped/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks for the camera when it is off, and is repeatable from Settings', async () => {
    const { user } = setup();
    const settings = await openSettings(user);
    await user.click(within(settings).getByRole('tab', { name: 'Calibration' }));
    expect(within(settings).getByText('Never')).toBeInTheDocument();
    await user.click(within(settings).getByRole('button', { name: 'Calibrate…' }));
    const dialog = screen.getByRole('dialog', { name: 'Calibrate hand tracking' });
    expect(within(dialog).getByText(/Calibration needs the camera/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Start camera' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Skip calibration' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('explains a blocked camera instead of failing', async () => {
    const { user, environment } = setup();
    environment.mediaDevices.failWith = 'NotAllowedError';
    useEditorStore.getState().showDialog('calibration');
    const dialog = await screen.findByRole('dialog', { name: 'Calibrate hand tracking' });
    await user.click(within(dialog).getByRole('button', { name: 'Start camera' }));
    await act(async () => {
      await settle();
    });
    expect(within(dialog).getByText('Camera access is blocked')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
