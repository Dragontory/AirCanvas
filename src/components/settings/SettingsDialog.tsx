import { X } from 'lucide-react';
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTrackingSession, useTrackingState } from '../../app/trackingContext';
import { DEFAULT_TRACKING_PREFERENCES } from '../../tracking/handTrackingSession';
import {
  DEFAULT_APP_SETTINGS,
  useSettingsStore,
  type ThemePreference,
} from '../../settings/settingsStore';
import { DEFAULT_EDITOR_PREFERENCES, useEditorStore } from '../../state/editorStore';
import { cx } from '../../utils/cx';
import { formatRelativeTime } from '../../utils/relativeTime';
import { InspectorSection } from '../inspector/InspectorSection';
import { CameraSection } from '../tracking/CameraSection';
import { GesturesSection } from '../tracking/GesturesSection';
import { SmoothingSection } from '../tracking/SmoothingSection';
import { TrackerSection } from '../tracking/TrackerSection';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { Modal } from '../ui/Modal';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Switch } from '../ui/Switch';
import { ShowLandmarksSwitch } from './settingControls';

type TabId = 'general' | 'camera' | 'hands' | 'calibration' | 'keyboard';

const TABS: readonly { id: TabId; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'camera', label: 'Camera & tracking' },
  { id: 'hands', label: 'Hands & gestures' },
  { id: 'calibration', label: 'Calibration' },
  { id: 'keyboard', label: 'Keyboard' },
];

const THEME_OPTIONS: readonly { value: ThemePreference; label: string }[] = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'system', label: 'System' },
];

/**
 * Settings, in one place. The camera and gesture tabs show the same sections as the side panel's
 * Hand tracking tab (one implementation, always in step). Everything here is saved in this
 * browser and restored next time.
 */
export function SettingsDialog() {
  const closeDialog = useEditorStore((state) => state.closeDialog);
  const [tab, setTab] = useState<TabId>('general');
  const tabRefs = useRef(new Map<TabId, HTMLButtonElement>());
  const baseId = useId();

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = TABS.findIndex((entry) => entry.id === tab);
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    const target =
      event.key === 'Home'
        ? TABS[0]
        : event.key === 'End'
          ? TABS.at(-1)
          : step !== 0
            ? TABS[(index + step + TABS.length) % TABS.length]
            : undefined;
    if (target !== undefined) {
      event.preventDefault();
      setTab(target.id);
      tabRefs.current.get(target.id)?.focus();
    }
  };

  return (
    <Modal
      titleId="settings-title"
      onClose={closeDialog}
      className="flex h-[min(640px,85vh)] w-[720px] max-w-full flex-col"
    >
      <div className="flex items-center justify-between border-b border-line py-2 pr-2 pl-5">
        <h2 id="settings-title" className="text-[14px] font-semibold text-ink">
          Settings
        </h2>
        <IconButton icon={X} label="Close settings" size="sm" onClick={closeDialog} />
      </div>
      <div className="flex min-h-0 flex-1">
        <div
          role="tablist"
          aria-orientation="vertical"
          aria-label="Settings sections"
          className="flex w-44 shrink-0 flex-col gap-0.5 border-r border-line p-2"
        >
          {TABS.map((entry) => (
            <button
              key={entry.id}
              ref={(element) => {
                if (element === null) {
                  tabRefs.current.delete(entry.id);
                } else {
                  tabRefs.current.set(entry.id, element);
                }
              }}
              type="button"
              role="tab"
              id={`${baseId}-tab-${entry.id}`}
              aria-selected={tab === entry.id}
              aria-controls={`${baseId}-panel`}
              tabIndex={tab === entry.id ? 0 : -1}
              onKeyDown={onTabKey}
              onClick={() => {
                setTab(entry.id);
              }}
              className={cx(
                'h-8 rounded-lg px-3 text-left text-[13px] transition-colors',
                tab === entry.id
                  ? 'bg-accent-soft font-medium text-ink'
                  : 'text-ink-2 hover:bg-hover hover:text-ink',
              )}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <div
          role="tabpanel"
          id={`${baseId}-panel`}
          aria-labelledby={`${baseId}-tab-${tab}`}
          tabIndex={0}
          className="min-w-0 flex-1 overflow-y-auto"
        >
          {tab === 'general' && <GeneralPanel />}
          {tab === 'camera' && (
            <>
              <CameraSection />
              <TrackerSection />
              <InspectorSection title="Hand landmarks">
                <ShowLandmarksSwitch />
              </InspectorSection>
            </>
          )}
          {tab === 'hands' && (
            <>
              <GesturesSection />
              <SmoothingSection />
            </>
          )}
          {tab === 'calibration' && <CalibrationPanel />}
          {tab === 'keyboard' && <KeyboardPanel />}
        </div>
      </div>
      <p className="border-t border-line px-5 py-2.5 text-[11px] text-ink-3">
        Settings are saved in this browser on this computer.
      </p>
    </Modal>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-4">
      <h3 className="mb-3 text-[11px] font-semibold tracking-[0.06em] text-ink-3 uppercase">
        {title}
      </h3>
      {children}
    </section>
  );
}

function GeneralPanel() {
  const session = useTrackingSession();
  const theme = useSettingsStore((state) => state.theme);
  const setTheme = useSettingsStore((state) => state.setTheme);
  const overlay = useSettingsStore((state) => state.performanceOverlay);
  const setOverlay = useSettingsStore((state) => state.setPerformanceOverlay);
  const showDialog = useEditorStore((state) => state.showDialog);
  const [confirmReset, setConfirmReset] = useState(false);

  const reset = () => {
    const { calibrationOffered } = useSettingsStore.getState();
    useSettingsStore.setState({ ...DEFAULT_APP_SETTINGS, calibrationOffered });
    // The camera choice is kept: resetting should not switch cameras under the user.
    const { deviceId } = session.store.getState().preferences;
    session.restorePreferences({ ...DEFAULT_TRACKING_PREFERENCES, deviceId });
    useEditorStore.setState(DEFAULT_EDITOR_PREFERENCES);
    setConfirmReset(false);
  };

  return (
    <>
      <Panel title="Appearance">
        <div className="flex items-center justify-between gap-4">
          <span className="text-xs text-ink-2">Theme</span>
          <div className="w-60">
            <SegmentedControl
              label="Theme"
              options={THEME_OPTIONS}
              value={theme}
              onChange={setTheme}
            />
          </div>
        </div>
        <p className="mt-1.5 text-[11px] leading-snug text-ink-3">
          System follows your computer’s light or dark setting. A drawing’s own background is part
          of the drawing and does not change.
        </p>
      </Panel>
      <Panel title="Diagnostics">
        <Switch
          label="Performance panel"
          description="Measured frame rates, timings and counts over the canvas (Shift+P)"
          checked={overlay}
          onChange={setOverlay}
        />
        <div className="mt-3 flex items-center gap-3">
          <Button
            onClick={() => {
              showDialog('benchmark');
            }}
          >
            Rendering benchmark…
          </Button>
          <span className="text-[11px] leading-snug text-ink-3">
            Measures how fast this browser draws fixed scenes. Your drawing is not touched.
          </span>
        </div>
      </Panel>
      <Panel title="Reset">
        {confirmReset ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-ink-2">
              Reset every setting (except the camera choice) to its default?
            </span>
            <Button variant="danger" onClick={reset}>
              Reset settings
            </Button>
            <Button
              onClick={() => {
                setConfirmReset(false);
              }}
            >
              Cancel
            </Button>
          </div>
        ) : (
          <Button
            onClick={() => {
              setConfirmReset(true);
            }}
          >
            Reset to defaults…
          </Button>
        )}
        <p className="mt-1.5 text-[11px] text-ink-3">Drawings are not affected.</p>
      </Panel>
    </>
  );
}

function CalibrationPanel() {
  const calibration = useSettingsStore((state) => state.calibration);
  const showDialog = useEditorStore((state) => state.showDialog);
  const gestures = useTrackingState((state) => state.preferences.gestures);
  return (
    <Panel title="Calibration">
      <p className="text-[13px] leading-relaxed text-ink-2">
        A one-minute guided check of your camera position, your pinch and the area you can reach
        comfortably. It sets the drawing hand, the pinch threshold and the drawing region; you can
        skip any step and run it again whenever your setup changes.
      </p>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[12px]">
        <dt className="text-ink-3">Last calibrated</dt>
        <dd className="text-ink-2">
          {calibration === null ? 'Never' : formatRelativeTime(calibration.completedAt)}
        </dd>
        <dt className="text-ink-3">Drawing hand</dt>
        <dd className="text-ink-2">{gestures.dominantHand === 'right' ? 'Right' : 'Left'}</dd>
        <dt className="text-ink-3">Pinch threshold</dt>
        <dd className="text-ink-2 tabular-nums">{gestures.pinchThreshold.toFixed(2)}</dd>
        <dt className="text-ink-3">Region reach</dt>
        <dd className="text-ink-2 tabular-nums">{Math.round(gestures.region.reach * 100)}%</dd>
      </dl>
      <Button
        variant="primary"
        className="mt-4"
        onClick={() => {
          showDialog('calibration');
        }}
      >
        {calibration === null ? 'Calibrate…' : 'Calibrate again…'}
      </Button>
    </Panel>
  );
}

function KeyboardPanel() {
  const characterKeys = useSettingsStore((state) => state.characterKeyShortcuts);
  const setCharacterKeys = useSettingsStore((state) => state.setCharacterKeyShortcuts);
  const showDialog = useEditorStore((state) => state.showDialog);
  return (
    <Panel title="Keyboard">
      <Switch
        label="Single-key shortcuts"
        description="Letters, digits and symbols without Ctrl or ⌘ (P for pen, ? for help…). Turn off if you use speech input."
        checked={characterKeys}
        onChange={setCharacterKeys}
      />
      <p className="mt-2 text-[11px] leading-snug text-ink-3">
        Shortcuts with Ctrl or ⌘, Space, the arrow keys, Delete and Esc always work.
      </p>
      <Button
        className="mt-3"
        onClick={() => {
          showDialog('shortcuts');
        }}
      >
        Show all shortcuts…
      </Button>
    </Panel>
  );
}
