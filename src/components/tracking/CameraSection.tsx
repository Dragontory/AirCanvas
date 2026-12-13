import { Video, VideoOff } from 'lucide-react';
import { useTrackingSession, useTrackingState } from '../../app/trackingContext';
import { CAMERA_RESOLUTION_IDS, CAMERA_RESOLUTIONS } from '../../camera/resolutions';
import { cx } from '../../utils/cx';
import { Field } from '../inspector/Field';
import { InspectorSection } from '../inspector/InspectorSection';
import { Button } from '../ui/Button';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Switch } from '../ui/Switch';

const STATUS_TEXT = {
  off: 'Off',
  starting: 'Starting…',
  live: 'Live',
  error: 'Error',
} as const;

export function CameraSection() {
  const session = useTrackingSession();
  const camera = useTrackingState((state) => state.camera);
  const preferences = useTrackingState((state) => state.preferences);
  const previewVisible = useTrackingState((state) => state.previewVisible);
  const active = camera.status === 'live' || camera.status === 'starting';
  const settings = camera.settings;

  return (
    <InspectorSection title="Camera">
      <div className="mb-2.5 flex items-center gap-2 text-xs">
        <span
          aria-hidden="true"
          className={cx(
            'size-1.5 rounded-full',
            camera.status === 'live'
              ? 'bg-emerald-400'
              : camera.status === 'error'
                ? 'bg-danger'
                : 'bg-ink-3',
          )}
        />
        <span className="text-ink-2">
          {STATUS_TEXT[camera.status]}
          {camera.status === 'live' && settings !== null && (
            <span className="text-ink-3 tabular-nums">
              {' '}
              · {settings.width} × {settings.height}
              {settings.frameRate !== null && ` · ${Math.round(settings.frameRate)} fps`}
            </span>
          )}
        </span>
      </div>

      <Button
        variant={active ? 'secondary' : 'primary'}
        className="w-full"
        onClick={() => {
          session.toggleCamera();
        }}
      >
        {active ? (
          <VideoOff size={15} aria-hidden="true" />
        ) : (
          <Video size={15} aria-hidden="true" />
        )}
        {active ? 'Stop camera' : 'Start camera'}
      </Button>

      {camera.status === 'error' && camera.error !== null && (
        <div role="alert" className="mt-2.5 rounded-lg bg-danger-soft px-3 py-2 text-xs">
          <p className="font-medium text-danger-strong">{camera.error.title}</p>
          <p className="mt-0.5 text-ink-2">{camera.error.message}</p>
          {camera.error.detail !== null && (
            <p className="mt-1 font-mono text-[10px] break-words text-ink-3">
              {camera.error.detail}
            </p>
          )}
        </div>
      )}
      {camera.status === 'live' && camera.usedFallbackDevice && (
        <p className="mt-2 text-[11px] text-ink-3">
          The selected camera was unavailable, so the default camera is in use.
        </p>
      )}

      <Field label="Device">
        <select
          aria-label="Camera device"
          value={preferences.deviceId ?? ''}
          onFocus={() => void session.refreshDevices()}
          onChange={(event) => {
            session.selectDevice(event.target.value === '' ? null : event.target.value);
          }}
          className="h-8 w-full rounded-lg border border-line bg-app px-2 text-xs text-ink"
        >
          <option value="">Default camera</option>
          {camera.devices.map((device, index) => (
            <option key={device.deviceId} value={device.deviceId}>
              {device.label === '' ? `Camera ${index + 1}` : device.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Resolution">
        <SegmentedControl
          label="Camera resolution"
          value={preferences.resolution}
          options={CAMERA_RESOLUTION_IDS.map((id) => ({
            value: id,
            label: CAMERA_RESOLUTIONS[id].label,
          }))}
          onChange={(resolution) => {
            session.setResolution(resolution);
          }}
        />
      </Field>
      <div className="mt-2">
        <Switch
          label="Mirror preview"
          description="Display only; tracking data is unchanged"
          checked={preferences.mirror}
          onChange={(mirror) => {
            session.setMirror(mirror);
          }}
        />
        <Switch
          label="Show preview window"
          checked={previewVisible}
          onChange={(visible) => {
            session.setPreviewVisible(visible);
          }}
        />
      </div>
    </InspectorSection>
  );
}
