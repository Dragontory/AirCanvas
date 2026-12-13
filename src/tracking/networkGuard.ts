/**
 * Keeps a worker's `fetch` on its own origin.
 *
 * MediaPipe Tasks fetches the model and WASM runtime (served locally by AirCanvas). It also sends
 * usage metrics about the API (not camera frames) to Google once a minute; see the privacy notice
 * in the `@mediapipe/tasks-vision` README. AirCanvas promises that nothing leaves the machine,
 * so any request to another origin is refused before it is made. MediaPipe's metrics logger
 * treats a refused request like a network failure and stops trying. Each refusal is
 * reported, so the app can show what was blocked.
 *
 * The dev and preview servers also send `Content-Security-Policy: connect-src 'self'`, which
 * the browser enforces. This guard covers static hosting where that header is not set.
 */
export interface FetchScope {
  fetch: typeof fetch;
}

export const BLOCKED_REQUEST_MESSAGE =
  'Blocked by AirCanvas: network access outside this origin is disabled';

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
}

/** True when `url` may be fetched from a context on `origin`. */
export function isAllowedUrl(url: string, origin: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url, origin);
  } catch {
    return false;
  }
  // data: has an opaque origin but never touches the network; blob: URLs carry their creator's
  // origin, which URL.origin reports, so the origin comparison covers them.
  return parsed.protocol === 'data:' || parsed.origin === origin;
}

/** Wraps `scope.fetch`. Returns a function that restores the original. */
export function restrictFetchToOrigin(
  scope: FetchScope,
  origin: string,
  onBlocked: (url: string) => void,
): () => void {
  const original = scope.fetch;
  const guarded: typeof fetch = (input, init) => {
    const url = requestUrl(input);
    if (!isAllowedUrl(url, origin)) {
      let reported = url;
      try {
        // Report where it was going, without any query string.
        const parsed = new URL(url, origin);
        reported = `${parsed.origin}${parsed.pathname}`;
      } catch {
        // Unparseable URLs are reported verbatim.
      }
      onBlocked(reported);
      return Promise.reject(new TypeError(BLOCKED_REQUEST_MESSAGE));
    }
    return original.call(scope, input, init);
  };
  scope.fetch = guarded;
  return () => {
    scope.fetch = original;
  };
}
