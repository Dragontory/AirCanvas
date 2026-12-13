/**
 * Generates a RFC 4122 version-4 UUID.
 *
 * `crypto.randomUUID` only exists in secure contexts (HTTPS or localhost). When the dev server
 * is opened through a LAN address it is unavailable, so we fall back to building the UUID from
 * `crypto.getRandomValues`, which is available everywhere.
 */
export function createId(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  // Set the version (4) and variant (10xx) bits as required by RFC 4122 §4.4.
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
