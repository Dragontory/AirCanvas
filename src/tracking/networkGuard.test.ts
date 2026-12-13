import { describe, expect, it, vi } from 'vitest';
import { BLOCKED_REQUEST_MESSAGE, isAllowedUrl, restrictFetchToOrigin } from './networkGuard';

const ORIGIN = 'http://localhost:5173';

describe('isAllowedUrl', () => {
  it.each([
    ['/models/hand_landmarker.task', true],
    ['http://localhost:5173/mediapipe/vision_wasm_module_internal.wasm', true],
    ['blob:http://localhost:5173/0b8c2f1e-1111-2222-3333-444455556666', true],
    ['data:application/octet-stream;base64,AAAA', true],
    ['https://odml.pa.googleapis.com/v1/log', false],
    ['http://localhost:5174/other-port', false],
    ['https://localhost:5173/other-scheme', false],
    ['//cdn.example.com/x.js', false],
  ])('%s → %s', (url, allowed) => {
    expect(isAllowedUrl(url, ORIGIN)).toBe(allowed);
  });
});

describe('restrictFetchToOrigin', () => {
  function setup() {
    const original = vi.fn(() => Promise.resolve(new Response('ok')));
    const scope = { fetch: original as unknown as typeof fetch };
    const blocked: string[] = [];
    const restore = restrictFetchToOrigin(scope, ORIGIN, (url) => blocked.push(url));
    return { scope, original, blocked, restore };
  }

  it('passes same-origin requests through untouched', async () => {
    const { scope, original } = setup();
    const init = { method: 'GET' };
    await scope.fetch('/models/hand_landmarker.task', init);
    expect(original).toHaveBeenCalledWith('/models/hand_landmarker.task', init);
  });

  it('refuses other origins before any request is made, reporting without the query', async () => {
    const { scope, original, blocked } = setup();
    await expect(
      scope.fetch(
        new Request('https://odml.pa.googleapis.com/v1/log?key=secret', { method: 'POST' }),
      ),
    ).rejects.toThrow(new TypeError(BLOCKED_REQUEST_MESSAGE));
    await expect(scope.fetch(new URL('https://example.com/a'))).rejects.toThrow(TypeError);
    expect(original).not.toHaveBeenCalled();
    expect(blocked).toEqual(['https://odml.pa.googleapis.com/v1/log', 'https://example.com/a']);
  });

  it('can be removed again', async () => {
    const { scope, original, restore } = setup();
    restore();
    await scope.fetch('https://example.com/');
    expect(original).toHaveBeenCalledOnce();
  });
});
