import {
  cameraError,
  cameraSupportError,
  classifyCameraError,
  type CameraError,
} from './cameraErrors';
import { videoConstraints, type CameraResolutionId } from './resolutions';

/** The parts of `MediaDevices` the manager uses (a fake implements this in tests). */
export interface MediaDevicesLike {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  enumerateDevices(): Promise<MediaDeviceInfo[]>;
  addEventListener(type: 'devicechange', listener: () => void): void;
  removeEventListener(type: 'devicechange', listener: () => void): void;
}

export interface CameraEnvironment {
  readonly mediaDevices: MediaDevicesLike | undefined;
  readonly isSecureContext: boolean;
}

export interface CameraDevice {
  readonly deviceId: string;
  /** Empty until camera permission has been granted (browser privacy rule). */
  readonly label: string;
}

export type CameraStatus = 'off' | 'starting' | 'live' | 'error';

export interface CameraSettings {
  readonly width: number;
  readonly height: number;
  readonly frameRate: number | null;
  readonly deviceId: string | null;
  readonly label: string;
}

export interface CameraState {
  readonly status: CameraStatus;
  readonly error: CameraError | null;
  readonly devices: readonly CameraDevice[];
  readonly settings: CameraSettings | null;
  readonly stream: MediaStream | null;
  /** True when the requested camera was unavailable and the default one was used instead. */
  readonly usedFallbackDevice: boolean;
}

export const INITIAL_CAMERA_STATE: CameraState = {
  status: 'off',
  error: null,
  devices: [],
  settings: null,
  stream: null,
  usedFallbackDevice: false,
};

export interface CameraRequest {
  /** null = the browser's default (front-facing) camera. */
  readonly deviceId: string | null;
  readonly resolution: CameraResolutionId;
}

function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => {
    track.stop();
  });
}

function isMissingDevice(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  return name === 'OverconstrainedError' || name === 'NotFoundError';
}

/**
 * Owns the webcam: permission, device list, start/stop, resolution and disconnects.
 *
 * Start requests can overlap (the user switches cameras while one is opening). Each start bumps
 * a generation counter; a stream that arrives for an outdated request is stopped immediately,
 * so the camera is never left on by a superseded request.
 */
export class CameraManager {
  private readonly environment: CameraEnvironment;
  private readonly onChange: (state: CameraState) => void;
  private current: CameraState = INITIAL_CAMERA_STATE;
  private generation = 0;
  private endedCleanup: (() => void) | null = null;
  private readonly handleDeviceChange = () => {
    void this.refreshDevices();
  };

  constructor(environment: CameraEnvironment, onChange: (state: CameraState) => void = () => {}) {
    this.environment = environment;
    this.onChange = onChange;
    environment.mediaDevices?.addEventListener('devicechange', this.handleDeviceChange);
  }

  get state(): CameraState {
    return this.current;
  }

  private update(patch: Partial<CameraState>): void {
    this.current = { ...this.current, ...patch };
    this.onChange(this.current);
  }

  async refreshDevices(): Promise<void> {
    const mediaDevices = this.environment.mediaDevices;
    if (mediaDevices === undefined) {
      return;
    }
    try {
      const all = await mediaDevices.enumerateDevices();
      const devices = all
        .filter((device) => device.kind === 'videoinput')
        .map((device) => ({ deviceId: device.deviceId, label: device.label }));
      this.update({ devices });
    } catch {
      // Enumeration is best-effort; the camera can still start with the default device.
    }
  }

  /** Opens the camera. Resolves true when it is live, false on error or when superseded. */
  async start(request: CameraRequest): Promise<boolean> {
    const unsupported = cameraSupportError(this.environment);
    const mediaDevices = this.environment.mediaDevices;
    if (unsupported !== null || mediaDevices === undefined) {
      this.update({ status: 'error', error: unsupported ?? cameraError('unsupported') });
      return false;
    }

    this.generation += 1;
    const generation = this.generation;
    // Many Windows camera drivers allow one open stream, so close the old one first.
    this.releaseStream();
    this.update({ status: 'starting', error: null, settings: null, stream: null });

    let stream: MediaStream;
    let usedFallbackDevice = false;
    try {
      stream = await mediaDevices.getUserMedia({
        audio: false,
        video: videoConstraints(request.deviceId, request.resolution),
      });
    } catch (error) {
      if (request.deviceId !== null && isMissingDevice(error) && generation === this.generation) {
        // The chosen camera vanished (unplugged, renamed id): use the default one instead.
        try {
          stream = await mediaDevices.getUserMedia({
            audio: false,
            video: videoConstraints(null, request.resolution),
          });
          usedFallbackDevice = true;
        } catch (fallbackError) {
          return this.fail(generation, fallbackError);
        }
      } else {
        return this.fail(generation, error);
      }
    }

    if (generation !== this.generation) {
      stopStream(stream);
      return false;
    }

    const track = stream.getVideoTracks()[0];
    if (track === undefined) {
      stopStream(stream);
      return this.fail(generation, new DOMException('No video track', 'NotFoundError'));
    }
    const settings = track.getSettings();
    const onEnded = () => {
      if (generation === this.generation) {
        this.releaseStream();
        this.update({ status: 'error', error: cameraError('disconnected'), stream: null });
      }
    };
    track.addEventListener('ended', onEnded);
    this.endedCleanup = () => {
      track.removeEventListener('ended', onEnded);
    };

    this.update({
      status: 'live',
      error: null,
      stream,
      usedFallbackDevice,
      settings: {
        width: settings.width ?? 0,
        height: settings.height ?? 0,
        frameRate: settings.frameRate ?? null,
        deviceId: settings.deviceId ?? null,
        label: track.label,
      },
    });
    // Labels become available once permission is granted.
    await this.refreshDevices();
    return generation === this.generation;
  }

  /** Turns the camera off (the browser's camera indicator goes out). */
  stop(): void {
    this.generation += 1;
    this.releaseStream();
    this.update({ status: 'off', error: null, stream: null, settings: null });
  }

  dispose(): void {
    this.stop();
    this.environment.mediaDevices?.removeEventListener('devicechange', this.handleDeviceChange);
  }

  private fail(generation: number, error: unknown): false {
    if (generation === this.generation) {
      this.update({ status: 'error', error: classifyCameraError(error), stream: null });
    }
    return false;
  }

  private releaseStream(): void {
    this.endedCleanup?.();
    this.endedCleanup = null;
    stopStream(this.current.stream);
  }
}
