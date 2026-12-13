import { afterEach, describe, expect, it, vi } from 'vitest';
import { createId } from './ids';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('createId', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('produces unique v4 UUIDs', () => {
    const ids = new Set(Array.from({ length: 200 }, createId));
    expect(ids.size).toBe(200);
    for (const id of ids) {
      expect(id).toMatch(UUID_V4);
    }
  });

  it('falls back to getRandomValues outside secure contexts', () => {
    const realCrypto = globalThis.crypto;
    const insecureCrypto = {
      getRandomValues: (array: Uint8Array<ArrayBuffer>) => realCrypto.getRandomValues(array),
    };
    vi.stubGlobal('crypto', insecureCrypto);
    expect(createId()).toMatch(UUID_V4);
  });
});
