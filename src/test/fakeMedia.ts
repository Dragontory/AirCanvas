import type { MediaDevicesLike } from '../camera/cameraManager';

/** Test doubles for the camera APIs jsdom lacks. */

export class FakeVideoTrack {
  readonly kind = 'video';
  readonly label: string;
  readonly settings: MediaTrackSettings;
  stopped = false;
  private readonly endedListeners = new Set<() => void>();

  constructor(label: string, settings: MediaTrackSettings) {
    this.label = label;
    this.settings = settings;
  }

  getSettings(): MediaTrackSettings {
    return this.settings;
  }

  stop(): void {
    this.stopped = true;
  }

  addEventListener(type: string, listener: () => void): void {
    if (type === 'ended') {
      this.endedListeners.add(listener);
    }
  }

  removeEventListener(type: string, listener: () => void): void {
    if (type === 'ended') {
      this.endedListeners.delete(listener);
    }
  }

  /** Simulates unplugging the camera. */
  end(): void {
    for (const listener of [...this.endedListeners]) {
      listener();
    }
  }

  get listenerCount(): number {
    return this.endedListeners.size;
  }
}

export class FakeMediaStream {
  readonly track: FakeVideoTrack;

  constructor(track: FakeVideoTrack) {
    this.track = track;
  }

  getVideoTracks(): FakeVideoTrack[] {
    return [this.track];
  }

  getTracks(): FakeVideoTrack[] {
    return [this.track];
  }
}

export interface FakeCamera {
  readonly deviceId: string;
  readonly label: string;
  readonly width?: number;
  readonly height?: number;
}

/**
 * Fake `navigator.mediaDevices`. Cameras can be added/removed, permission denied, devices made
 * busy, and `getUserMedia` calls held open to test races.
 */
export class FakeMediaDevices implements MediaDevicesLike {
  cameras: FakeCamera[];
  permissionGranted = true;
  /** When set, getUserMedia rejects with a DOMException of this name. */
  failWith: string | null = null;
  /** When true, getUserMedia waits until `release()` is called. */
  hold = false;
  readonly requests: MediaStreamConstraints[] = [];
  readonly streams: FakeMediaStream[] = [];
  private pending: (() => void)[] = [];
  private readonly listeners = new Set<() => void>();

  constructor(cameras: FakeCamera[] = [{ deviceId: 'cam-1', label: 'Integrated Webcam' }]) {
    this.cameras = cameras;
  }

  async getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream> {
    this.requests.push(constraints);
    if (this.hold) {
      await new Promise<void>((resolve) => this.pending.push(resolve));
    }
    if (!this.permissionGranted) {
      throw new DOMException('Permission denied', 'NotAllowedError');
    }
    if (this.failWith !== null) {
      throw new DOMException('Could not start video source', this.failWith);
    }
    const video = constraints.video as MediaTrackConstraints;
    const requested = (video.deviceId as { exact?: string } | undefined)?.exact;
    const camera =
      requested === undefined
        ? this.cameras[0]
        : this.cameras.find((candidate) => candidate.deviceId === requested);
    if (camera === undefined) {
      throw new DOMException(
        'Requested device not found',
        requested ? 'OverconstrainedError' : 'NotFoundError',
      );
    }
    const ideal = (value: ConstrainULong | undefined) =>
      typeof value === 'object' ? (value.ideal ?? 0) : (value ?? 0);
    const track = new FakeVideoTrack(camera.label, {
      deviceId: camera.deviceId,
      width: camera.width ?? ideal(video.width),
      height: camera.height ?? ideal(video.height),
      frameRate: 30,
    });
    const stream = new FakeMediaStream(track);
    this.streams.push(stream);
    return stream as unknown as MediaStream;
  }

  release(): void {
    const pending = this.pending;
    this.pending = [];
    pending.forEach((resolve) => {
      resolve();
    });
  }

  enumerateDevices(): Promise<MediaDeviceInfo[]> {
    return Promise.resolve(
      this.cameras.map(
        (camera) =>
          ({
            kind: 'videoinput',
            deviceId: camera.deviceId,
            // Browsers hide labels until permission has been granted at least once.
            label: this.streams.length > 0 ? camera.label : '',
            groupId: '',
          }) as MediaDeviceInfo,
      ),
    );
  }

  addEventListener(_type: 'devicechange', listener: () => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: 'devicechange', listener: () => void): void {
    this.listeners.delete(listener);
  }

  fireDeviceChange(): void {
    this.listeners.forEach((listener) => {
      listener();
    });
  }

  get deviceChangeListeners(): number {
    return this.listeners.size;
  }
}
