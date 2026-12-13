import type { BrushKind } from '../engine/types';

export type ShortcutAction =
  | { readonly type: 'select-tool'; readonly tool: BrushKind }
  | { readonly type: 'brush-size'; readonly direction: 1 | -1 }
  | { readonly type: 'undo' }
  | { readonly type: 'redo' }
  | { readonly type: 'clear-canvas' }
  | { readonly type: 'cancel-stroke' }
  | { readonly type: 'toggle-fullscreen' }
  | { readonly type: 'toggle-inspector' }
  | { readonly type: 'show-shortcuts' };

/**
 * A key combination. `key` is compared case-insensitively against `KeyboardEvent.key`.
 * `mod` means Ctrl on Windows/Linux and ⌘ on macOS (either is accepted on any platform).
 */
export interface KeyChord {
  readonly key: string;
  readonly mod?: boolean;
  readonly shift?: boolean;
  /** For symbols such as `?` whose Shift state depends on the keyboard layout. */
  readonly anyShift?: boolean;
}

export type ShortcutGroup = 'Tools' | 'Edit' | 'View';

export interface ShortcutBinding {
  readonly id: string;
  readonly action: ShortcutAction;
  readonly chords: readonly KeyChord[];
  readonly description: string;
  readonly group: ShortcutGroup;
  /** Whether holding the key down (auto-repeat) should trigger the action repeatedly. */
  readonly repeatable?: boolean;
}

/** Single source of truth for keyboard shortcuts: used for dispatch, tooltips and the help dialog. */
export const SHORTCUT_BINDINGS: readonly ShortcutBinding[] = [
  {
    id: 'tool-pen',
    action: { type: 'select-tool', tool: 'pen' },
    chords: [{ key: 'p' }],
    description: 'Pen',
    group: 'Tools',
  },
  {
    id: 'tool-marker',
    action: { type: 'select-tool', tool: 'marker' },
    chords: [{ key: 'm' }],
    description: 'Marker',
    group: 'Tools',
  },
  {
    id: 'tool-highlighter',
    action: { type: 'select-tool', tool: 'highlighter' },
    chords: [{ key: 'i' }],
    description: 'Highlighter',
    group: 'Tools',
  },
  {
    id: 'tool-eraser',
    action: { type: 'select-tool', tool: 'eraser' },
    chords: [{ key: 'e' }],
    description: 'Eraser',
    group: 'Tools',
  },
  {
    id: 'size-down',
    action: { type: 'brush-size', direction: -1 },
    chords: [{ key: '[' }],
    description: 'Decrease brush size',
    group: 'Tools',
    repeatable: true,
  },
  {
    id: 'size-up',
    action: { type: 'brush-size', direction: 1 },
    chords: [{ key: ']' }],
    description: 'Increase brush size',
    group: 'Tools',
    repeatable: true,
  },
  {
    id: 'undo',
    action: { type: 'undo' },
    chords: [{ key: 'z', mod: true }],
    description: 'Undo',
    group: 'Edit',
    repeatable: true,
  },
  {
    id: 'redo',
    action: { type: 'redo' },
    chords: [
      { key: 'z', mod: true, shift: true },
      { key: 'y', mod: true },
    ],
    description: 'Redo',
    group: 'Edit',
    repeatable: true,
  },
  {
    id: 'clear-canvas',
    action: { type: 'clear-canvas' },
    chords: [
      { key: 'delete', mod: true },
      { key: 'backspace', mod: true },
    ],
    description: 'Clear canvas',
    group: 'Edit',
  },
  {
    id: 'cancel-stroke',
    action: { type: 'cancel-stroke' },
    chords: [{ key: 'escape' }],
    description: 'Cancel the stroke being drawn',
    group: 'Edit',
  },
  {
    id: 'toggle-fullscreen',
    action: { type: 'toggle-fullscreen' },
    chords: [{ key: 'f' }],
    description: 'Toggle fullscreen',
    group: 'View',
  },
  {
    id: 'toggle-inspector',
    action: { type: 'toggle-inspector' },
    chords: [{ key: '\\', mod: true }],
    description: 'Toggle side panel',
    group: 'View',
  },
  {
    id: 'show-shortcuts',
    action: { type: 'show-shortcuts' },
    chords: [{ key: '?', anyShift: true }],
    description: 'Keyboard shortcuts',
    group: 'View',
  },
];

/** The fields of `KeyboardEvent` that shortcut matching depends on. */
export interface KeyInput {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly repeat?: boolean;
}

export function chordMatches(chord: KeyChord, input: KeyInput): boolean {
  if (input.altKey || input.key.toLowerCase() !== chord.key) {
    return false;
  }
  if ((input.ctrlKey || input.metaKey) !== (chord.mod ?? false)) {
    return false;
  }
  return chord.anyShift === true || input.shiftKey === (chord.shift ?? false);
}

/** Resolves a key event to an action, or `null` if it is not a shortcut. */
export function resolveShortcut(input: KeyInput): ShortcutAction | null {
  for (const binding of SHORTCUT_BINDINGS) {
    if (binding.chords.some((chord) => chordMatches(chord, input))) {
      return input.repeat === true && binding.repeatable !== true ? null : binding.action;
    }
  }
  return null;
}

const KEY_LABELS: Readonly<Record<string, { mac: string; other: string }>> = {
  delete: { mac: 'Del', other: 'Del' },
  backspace: { mac: '⌫', other: 'Backspace' },
  escape: { mac: 'Esc', other: 'Esc' },
};

/** Human-readable key labels for a chord, e.g. `['Ctrl', 'Shift', 'Z']` or `['⌘', '⇧', 'Z']`. */
export function formatChord(chord: KeyChord, apple: boolean): string[] {
  const parts: string[] = [];
  if (chord.mod === true) {
    parts.push(apple ? '⌘' : 'Ctrl');
  }
  if (chord.shift === true) {
    parts.push(apple ? '⇧' : 'Shift');
  }
  const label = KEY_LABELS[chord.key];
  parts.push(label === undefined ? chord.key.toUpperCase() : apple ? label.mac : label.other);
  return parts;
}

/** Compact label for the first chord of a binding, for tooltips (e.g. `Ctrl+Z`). */
export function shortcutLabel(bindingId: string, apple: boolean): string | undefined {
  const chord = SHORTCUT_BINDINGS.find((binding) => binding.id === bindingId)?.chords[0];
  if (chord === undefined) {
    return undefined;
  }
  return formatChord(chord, apple).join(apple ? '' : '+');
}
