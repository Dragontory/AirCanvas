import { describe, expect, it } from 'vitest';
import {
  formatChord,
  resolveShortcut,
  SHORTCUT_BINDINGS,
  shortcutLabel,
  type KeyInput,
} from './shortcuts';

function key(value: string, modifiers: Partial<KeyInput> = {}): KeyInput {
  return {
    key: value,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...modifiers,
  };
}

describe('resolveShortcut', () => {
  it('maps single letters to tools, case-insensitively', () => {
    expect(resolveShortcut(key('p'))).toEqual({ type: 'select-tool', tool: 'pen' });
    expect(resolveShortcut(key('E'))).toEqual({ type: 'select-tool', tool: 'eraser' });
  });

  it('distinguishes undo from redo by Shift, with Ctrl or ⌘', () => {
    expect(resolveShortcut(key('z', { ctrlKey: true }))).toEqual({ type: 'undo' });
    expect(resolveShortcut(key('z', { metaKey: true }))).toEqual({ type: 'undo' });
    expect(resolveShortcut(key('Z', { ctrlKey: true, shiftKey: true }))).toEqual({ type: 'redo' });
    expect(resolveShortcut(key('y', { ctrlKey: true }))).toEqual({ type: 'redo' });
  });

  it('does not fire single-key shortcuts when a modifier is held', () => {
    expect(resolveShortcut(key('p', { ctrlKey: true }))).toBeNull();
    expect(resolveShortcut(key('p', { altKey: true }))).toBeNull();
    expect(resolveShortcut(key('p', { shiftKey: true }))).toBeNull();
  });

  it('accepts "?" regardless of the Shift state the layout needs', () => {
    expect(resolveShortcut(key('?', { shiftKey: true }))).toEqual({ type: 'show-shortcuts' });
    expect(resolveShortcut(key('?'))).toEqual({ type: 'show-shortcuts' });
  });

  it('honours auto-repeat only for repeatable actions', () => {
    expect(resolveShortcut(key('z', { ctrlKey: true, repeat: true }))).toEqual({ type: 'undo' });
    expect(resolveShortcut(key(']', { repeat: true }))).toEqual({
      type: 'brush-size',
      direction: 1,
    });
    expect(resolveShortcut(key('f', { repeat: true }))).toBeNull();
  });

  it('returns null for unbound keys', () => {
    expect(resolveShortcut(key('q'))).toBeNull();
  });

  it('has no conflicting chords', () => {
    const seen = new Set<string>();
    for (const binding of SHORTCUT_BINDINGS) {
      for (const chord of binding.chords) {
        const signature = `${chord.mod === true}-${chord.shift === true}-${chord.key}`;
        expect(seen.has(signature), signature).toBe(false);
        seen.add(signature);
      }
    }
  });
});

describe('formatting', () => {
  it('uses platform-appropriate modifier names', () => {
    expect(formatChord({ key: 'z', mod: true, shift: true }, false)).toEqual([
      'Ctrl',
      'Shift',
      'Z',
    ]);
    expect(formatChord({ key: 'z', mod: true, shift: true }, true)).toEqual(['⌘', '⇧', 'Z']);
  });

  it('builds compact tooltip labels', () => {
    expect(shortcutLabel('undo', false)).toBe('Ctrl+Z');
    expect(shortcutLabel('undo', true)).toBe('⌘Z');
    expect(shortcutLabel('missing', false)).toBeUndefined();
  });
});
