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
    expect(resolveShortcut(key('e', { ctrlKey: true }))).toBeNull();
    expect(resolveShortcut(key('e', { altKey: true }))).toBeNull();
    expect(resolveShortcut(key('e', { shiftKey: true }))).toBeNull();
    // Shift+P is its own shortcut (the performance panel), not the pen.
    expect(resolveShortcut(key('p', { shiftKey: true }))).toEqual({
      type: 'toggle-performance-panel',
    });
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

  it('maps every tool to a letter', () => {
    const tools = Object.fromEntries(
      [...'vhpnmielro'].map((letter) => [letter, resolveShortcut(key(letter))]),
    );
    expect(tools).toEqual({
      v: { type: 'select-tool', tool: 'select' },
      h: { type: 'select-tool', tool: 'hand' },
      p: { type: 'select-tool', tool: 'pen' },
      n: { type: 'select-tool', tool: 'pencil' },
      m: { type: 'select-tool', tool: 'marker' },
      i: { type: 'select-tool', tool: 'highlighter' },
      e: { type: 'select-tool', tool: 'eraser' },
      l: { type: 'select-tool', tool: 'line' },
      r: { type: 'select-tool', tool: 'rectangle' },
      o: { type: 'select-tool', tool: 'ellipse' },
    });
  });

  it('holds the hand tool on Space, without auto-repeat', () => {
    expect(resolveShortcut(key(' '))).toEqual({ type: 'hold-hand' });
    expect(resolveShortcut(key(' ', { repeat: true }))).toBeNull();
  });

  it('matches Shift + 1 by physical key, whatever symbol the layout produces', () => {
    expect(resolveShortcut(key('!', { shiftKey: true, code: 'Digit1' }))).toEqual({
      type: 'fit-view',
    });
    // Without Shift, the digit is a 3D view preset (it does nothing in 2D).
    expect(resolveShortcut(key('1', { code: 'Digit1' }))).toEqual({
      type: 'spatial-preset',
      preset: 'front',
    });
  });

  it('maps 3D shortcuts by physical key, including the numpad', () => {
    expect(resolveShortcut(key('&', { code: 'Digit1' }))).toEqual({
      type: 'spatial-preset',
      preset: 'front',
    });
    expect(resolveShortcut(key('7', { code: 'Numpad7' }))).toEqual({
      type: 'spatial-preset',
      preset: 'top',
    });
    expect(resolveShortcut(key('d'))).toEqual({ type: 'toggle-3d' });
    expect(resolveShortcut(key('t'))).toEqual({ type: 'toggle-turntable' });
    expect(resolveShortcut(key('PageUp'))).toEqual({ type: 'spatial-depth', direction: 1 });
    expect(resolveShortcut(key('PageDown', { repeat: true }))).toEqual({
      type: 'spatial-depth',
      direction: -1,
    });
  });

  it('zooms with Ctrl/⌘ and = + - _, and resets with 0', () => {
    expect(resolveShortcut(key('=', { ctrlKey: true }))).toEqual({ type: 'zoom', direction: 1 });
    expect(resolveShortcut(key('+', { ctrlKey: true, shiftKey: true }))).toEqual({
      type: 'zoom',
      direction: 1,
    });
    expect(resolveShortcut(key('-', { metaKey: true }))).toEqual({ type: 'zoom', direction: -1 });
    expect(resolveShortcut(key('0', { ctrlKey: true }))).toEqual({ type: 'reset-view' });
    expect(resolveShortcut(key('.'))).toEqual({ type: 'rotate-view', direction: 1 });
    expect(resolveShortcut(key(','))).toEqual({ type: 'rotate-view', direction: -1 });
  });

  it('nudges by 1, or 10 with Shift, and repeats while held', () => {
    expect(resolveShortcut(key('ArrowLeft'))).toEqual({ type: 'nudge', dx: -1, dy: 0 });
    expect(resolveShortcut(key('ArrowDown', { shiftKey: true, repeat: true }))).toEqual({
      type: 'nudge',
      dx: 0,
      dy: 10,
    });
  });

  it('separates deleting the selection from clearing the canvas', () => {
    expect(resolveShortcut(key('Delete'))).toEqual({ type: 'delete-selection' });
    expect(resolveShortcut(key('Backspace'))).toEqual({ type: 'delete-selection' });
    expect(resolveShortcut(key('Delete', { ctrlKey: true }))).toEqual({ type: 'clear-canvas' });
    expect(resolveShortcut(key('a', { ctrlKey: true }))).toEqual({ type: 'select-all' });
    expect(resolveShortcut(key('Escape'))).toEqual({ type: 'cancel' });
  });

  it('switches to AR with A and freezes with Shift + F, leaving F for fullscreen', () => {
    expect(resolveShortcut(key('a'))).toEqual({ type: 'toggle-ar' });
    expect(resolveShortcut(key('F', { shiftKey: true }))).toEqual({ type: 'toggle-ar-freeze' });
    expect(resolveShortcut(key('f'))).toEqual({ type: 'toggle-fullscreen' });
    expect(resolveShortcut(key('a', { ctrlKey: true }))).toEqual({ type: 'select-all' });
  });

  it('returns null for unbound keys', () => {
    expect(resolveShortcut(key('q'))).toBeNull();
  });

  it('has no conflicting chords', () => {
    const seen = new Set<string>();
    for (const binding of SHORTCUT_BINDINGS) {
      for (const chord of binding.chords) {
        const signature = `${chord.mod === true}-${chord.shift === true}-${chord.code ?? chord.key}`;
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

  it('names special keys', () => {
    expect(formatChord({ key: ' ' }, false)).toEqual(['Space']);
    expect(formatChord({ key: 'arrowup' }, true)).toEqual(['↑']);
    expect(formatChord({ key: '1', code: 'Digit1', shift: true }, false)).toEqual(['Shift', '1']);
  });

  it('builds compact tooltip labels', () => {
    expect(shortcutLabel('undo', false)).toBe('Ctrl+Z');
    expect(shortcutLabel('undo', true)).toBe('⌘Z');
    expect(shortcutLabel('missing', false)).toBeUndefined();
  });
});
