import { describe, expect, it } from 'vitest';
import { FakeMediaDevices } from '../test/fakeMedia';
import { cameraSupportError, classifyCameraError } from './cameraErrors';
import { CameraManager, type CameraState } from './cameraManager';
import { videoConstraints } from './resolutions';

describe('classifyCameraError', () => {
  it.each([
    ['NotAllowedError', 'permission-denied'],
    ['SecurityError', 'permission-denied'],
    ['NotFoundError', 'not-found'],
    ['OverconstrainedError', 'not-found'],
    ['NotReadableError', 'in-use'],
    ['AbortError', 'in-use'],
    ['WeirdError', 'unknown'],
  ])('%s → %s', (name, kind) => {
    const error = classifyCameraError(new DOMException('details here', name));
    expect(error.kind).toBe(kind);
    expect(error.detail).toBe(`${name}: details here`);
    expect(error.title.length).toBeGreaterThan(0);
  });

  it('mentions Windows privacy settings for blocked access and other apps for a busy camera', () => {
    expect(classifyCameraError(new DOMException('', 'NotAllowedError')).message).toContain(
      'Privacy & security',
    );
    expect(classifyCameraError(new DOMException('', 'NotReadableError')).message).toContain(
      'Teams',
    );
  });

  it('handles values that are not errors', () => {
    expect(classifyCameraError('nope')).toMatchObject({ kind: 'unknown', detail: 'nope' });
    expect(classifyCameraError(undefined)).toMatchObject({ kind: 'unknown', detail: null });
  });
});

describe('cameraSupportError', () => {
  it('requires a secure context and getUserMedia', () => {
    expect(cameraSupportError({ isSecureContext: false, mediaDevices: {} })?.kind).toBe(
      'insecure-context',
    );
    expect(cameraSupportError({ isSecureContext: true, mediaDevices: undefined })?.kind).toBe(
      'unsupported',
    );
    expect(
      cameraSupportError({ isSecureContext: true, mediaDevices: new FakeMediaDevices() }),
    ).toBeNull();
  });
});

describe('videoConstraints', () => {
  it('asks for an ideal size and frame rate, and an exact device when one is chosen', () => {
    expect(videoConstraints(null, '720p')).toEqual({
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30 },
      facingMode: 'user',
    });
    expect(videoConstraints('cam-2', '480p')).toMatchObject({
      width: { ideal: 640 },
      deviceId: { exact: 'cam-2' },
    });
  });
});

function setup(devices = new FakeMediaDevices()) {
  const states: CameraState[] = [];
  const manager = new CameraManager({ mediaDevices: devices, isSecureContext: true }, (state) =>
    states.push(state),
  );
  return { manager, devices, states };
}

describe('CameraManager', () => {
  it('starts the camera, reads back its settings and unlocks device labels', async () => {
    const { manager, devices, states } = setup();
    expect(await manager.start({ deviceId: null, resolution: '720p' })).toBe(true);
    expect(states[0]!.status).toBe('starting');
    expect(manager.state).toMatchObject({
      status: 'live',
      settings: {
        width: 1280,
        height: 720,
        frameRate: 30,
        deviceId: 'cam-1',
        label: 'Integrated Webcam',
      },
      devices: [{ deviceId: 'cam-1', label: 'Integrated Webcam' }],
    });
    expect(devices.requests[0]!.audio).toBe(false);
  });

  it('stops every track when turned off', async () => {
    const { manager, devices } = setup();
    await manager.start({ deviceId: null, resolution: '480p' });
    manager.stop();
    expect(devices.streams[0]!.track.stopped).toBe(true);
    expect(manager.state.status).toBe('off');
    expect(manager.state.stream).toBeNull();
  });

  it('reports a denied permission', async () => {
    const devices = new FakeMediaDevices();
    devices.permissionGranted = false;
    const { manager } = setup(devices);
    expect(await manager.start({ deviceId: null, resolution: '720p' })).toBe(false);
    expect(manager.state).toMatchObject({ status: 'error', error: { kind: 'permission-denied' } });
  });

  it('reports a camera that is busy in another app', async () => {
    const devices = new FakeMediaDevices();
    devices.failWith = 'NotReadableError';
    const { manager } = setup(devices);
    await manager.start({ deviceId: null, resolution: '720p' });
    expect(manager.state.error?.kind).toBe('in-use');
  });

  it('closes the old stream before opening another camera', async () => {
    const devices = new FakeMediaDevices([
      { deviceId: 'cam-1', label: 'Integrated' },
      { deviceId: 'cam-2', label: 'USB' },
    ]);
    const { manager } = setup(devices);
    await manager.start({ deviceId: 'cam-1', resolution: '720p' });
    await manager.start({ deviceId: 'cam-2', resolution: '720p' });
    expect(devices.streams[0]!.track.stopped).toBe(true);
    expect(devices.streams[0]!.track.listenerCount).toBe(0);
    expect(manager.state.settings?.label).toBe('USB');
  });

  it('falls back to the default camera when the chosen one is gone', async () => {
    const { manager } = setup();
    expect(await manager.start({ deviceId: 'unplugged', resolution: '720p' })).toBe(true);
    expect(manager.state).toMatchObject({
      status: 'live',
      usedFallbackDevice: true,
      settings: { deviceId: 'cam-1' },
    });
  });

  it('stops a stream that arrives for a superseded request', async () => {
    const devices = new FakeMediaDevices();
    devices.hold = true;
    const { manager } = setup(devices);
    const first = manager.start({ deviceId: null, resolution: '720p' });
    manager.stop();
    devices.release();
    expect(await first).toBe(false);
    expect(devices.streams[0]!.track.stopped).toBe(true);
    expect(manager.state.status).toBe('off');
  });

  it('reports a disconnect when the track ends', async () => {
    const { manager, devices } = setup();
    await manager.start({ deviceId: null, resolution: '720p' });
    devices.streams[0]!.track.end();
    expect(manager.state).toMatchObject({ status: 'error', error: { kind: 'disconnected' } });
    expect(manager.state.stream).toBeNull();
  });

  it('ignores the ended event of a stream it already replaced', async () => {
    const { manager, devices } = setup();
    await manager.start({ deviceId: null, resolution: '720p' });
    const old = devices.streams[0]!.track;
    await manager.start({ deviceId: null, resolution: '480p' });
    old.end();
    expect(manager.state.status).toBe('live');
  });

  it('refreshes the device list on devicechange and unsubscribes on dispose', async () => {
    const { manager, devices } = setup();
    devices.cameras = [...devices.cameras, { deviceId: 'cam-2', label: 'USB' }];
    devices.fireDeviceChange();
    await Promise.resolve();
    await Promise.resolve();
    expect(manager.state.devices.map((device) => device.deviceId)).toEqual(['cam-1', 'cam-2']);
    manager.dispose();
    expect(devices.deviceChangeListeners).toBe(0);
  });

  it('refuses to start in an insecure context', async () => {
    const manager = new CameraManager({
      mediaDevices: new FakeMediaDevices(),
      isSecureContext: false,
    });
    expect(await manager.start({ deviceId: null, resolution: '720p' })).toBe(false);
    expect(manager.state.error?.kind).toBe('insecure-context');
  });
});
