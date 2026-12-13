/** Classifies `getUserMedia` failures into problems a user can act on. */

export type CameraErrorKind =
  | 'permission-denied'
  | 'not-found'
  | 'in-use'
  | 'disconnected'
  | 'insecure-context'
  | 'unsupported'
  | 'unknown';

export interface CameraError {
  readonly kind: CameraErrorKind;
  readonly title: string;
  /** What to do about it. */
  readonly message: string;
  /** The browser's own error name and message, for the debug panel. */
  readonly detail: string | null;
}

const COPY: Readonly<Record<CameraErrorKind, { title: string; message: string }>> = {
  'permission-denied': {
    title: 'Camera access is blocked',
    message:
      'Allow camera access for this site (camera icon in the address bar), then try again. ' +
      'On Windows, also check Settings → Privacy & security → Camera.',
  },
  'not-found': {
    title: 'No camera found',
    message: 'Connect a webcam or choose another camera, then try again.',
  },
  'in-use': {
    title: 'The camera is busy',
    message:
      'Another app may be using it (for example Teams, Zoom or the Windows Camera app). ' +
      'Close that app, then try again.',
  },
  disconnected: {
    title: 'Camera disconnected',
    message: 'The camera stopped sending video. Reconnect it, then start the camera again.',
  },
  'insecure-context': {
    title: 'Camera needs a secure page',
    message:
      'Browsers only allow cameras on secure pages. Open AirCanvas at http://localhost:5173 ' +
      '(not a network address), or serve it over HTTPS.',
  },
  unsupported: {
    title: 'Camera not supported',
    message: 'This browser does not provide camera access. Use a recent Chrome or Edge.',
  },
  unknown: {
    title: 'The camera could not start',
    message: 'Try again, or choose another camera.',
  },
};

export function cameraError(kind: CameraErrorKind, detail: string | null = null): CameraError {
  return { kind, ...COPY[kind], detail };
}

function errorName(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'name' in error) {
    return String(error.name);
  }
  return '';
}

function describe(error: unknown): string | null {
  if (
    error instanceof Error ||
    (typeof error === 'object' && error !== null && 'message' in error)
  ) {
    const { name, message } = error as { name?: unknown; message?: unknown };
    const text = [name, message].filter((part) => typeof part === 'string' && part !== '');
    return text.length > 0 ? text.join(': ') : null;
  }
  return typeof error === 'string' ? error : null;
}

export function classifyCameraError(error: unknown): CameraError {
  const detail = describe(error);
  switch (errorName(error)) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return cameraError('permission-denied', detail);
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return cameraError('not-found', detail);
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return cameraError('in-use', detail);
    default:
      return cameraError('unknown', detail);
  }
}

/** Returns why the camera cannot work in this environment at all, or null if it can. */
export function cameraSupportError(environment: {
  readonly isSecureContext: boolean;
  readonly mediaDevices: unknown;
}): CameraError | null {
  if (!environment.isSecureContext) {
    return cameraError('insecure-context');
  }
  const devices = environment.mediaDevices as { getUserMedia?: unknown } | undefined;
  if (devices === undefined || typeof devices.getUserMedia !== 'function') {
    return cameraError('unsupported');
  }
  return null;
}
