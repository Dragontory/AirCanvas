import { describe, expect, it } from 'vitest';
import { formatRelativeTime } from './relativeTime';

const NOW = new Date('2026-12-14T12:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

describe('formatRelativeTime', () => {
  it('describes recent times in words', () => {
    expect(formatRelativeTime(ago(10_000), NOW)).toBe('just now');
    expect(formatRelativeTime(ago(5 * 60_000), NOW)).toBe('5 min ago');
    expect(formatRelativeTime(ago(3 * 3_600_000), NOW)).toBe('3 h ago');
    expect(formatRelativeTime(ago(26 * 3_600_000), NOW)).toBe('yesterday');
    expect(formatRelativeTime(ago(4 * 86_400_000), NOW)).toBe('4 days ago');
  });

  it('falls back to a date for older times and ignores invalid input', () => {
    expect(formatRelativeTime(ago(40 * 86_400_000), NOW)).toMatch(/2026/);
    expect(formatRelativeTime('not a date', NOW)).toBe('');
  });
});
