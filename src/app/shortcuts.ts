import type { ViewPreset } from '../spatial/orbitView';
import type { ToolId } from '../state/tools';

export type ShortcutAction =
  | { readonly type: 'select-tool'; readonly tool: ToolId }
  | { readonly type: 'hold-hand' }
  | { readonly type: 'brush-size'; readonly direction: 1 | -1 }
  | { readonly type: 'undo' }
  | { readonly type: 'redo' }
  | { readonly type: 'clear-canvas' }
  | { readonly type: 'cancel' }
  | { readonly type: 'delete-selection' }
  | { readonly type: 'select-all' }
  | { readonly type: 'nudge'; readonly dx: number; readonly dy: number }
  | { readonly type: 'zoom'; readonly direction: 1 | -1 }
  | { readonly type: 'reset-view' }
  | { readonly type: 'fit-view' }
  | { readonly type: 'rotate-view'; readonly direction: 1 | -1 }
  | { readonly type: 'toggle-fullscreen' }
  | { readonly type: 'toggle-inspector' }
  | { readonly type: 'show-shortcuts' }
  | { readonly type: 'toggle-camera' }
  | { readonly type: 'toggle-ar' }
  | { readonly type: 'toggle-ar-freeze' }
  | { readonly type: 'toggle-3d' }
  | { readonly type: 'spatial-depth'; readonly direction: 1 | -1 }
  | { readonly type: 'spatial-preset'; readonly preset: ViewPreset }
  | { readonly type: 'toggle-turntable' }
  | { readonly type: 'toggle-gesture-guide' }
  | { readonly type: 'save' }
  | { readonly type: 'show-projects' }
  | { readonly type: 'show-export' }
  | { readonly type: 'show-replay' }
  | { readonly type: 'show-settings' }
  | { readonly type: 'toggle-performance-panel' };

/**
 * A key combination. `key` is compared case-insensitively against `KeyboardEvent.key`.
 * `mod` means Ctrl on Windows/Linux and ⌘ on macOS (either is accepted on any platform).
 */
export interface KeyChord {
  readonly key: string;
  /**
   * Physical key (`KeyboardEvent.code`), matched instead of `key` when present. Needed for
   * Shift + digit, whose `key` is a layout-dependent symbol (`!` on US layouts).
   */
  readonly code?: string;
  readonly mod?: boolean;
  readonly shift?: boolean;
  /** For symbols such as `?` whose Shift state depends on the keyboard layout. */
  readonly anyShift?: boolean;
}

export type ShortcutGroup = 'File' | 'Tools' | 'Edit' | 'View' | 'Camera' | '3D';

/** The fields of `KeyboardEvent` that shortcut matching depends on. */
export interface KeyInput {
  readonly key: string;
  readonly code?: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly repeat?: boolean;
}

export interface ShortcutBinding {
  readonly id: string;
  /** A fixed action, or one derived from the key event (e.g. arrow direction and Shift). */
  readonly action: ShortcutAction | ((input: KeyInput) => ShortcutAction);
  readonly chords: readonly KeyChord[];
  readonly description: string;
  readonly group: ShortcutGroup;
  /** Whether holding the key down (auto-repeat) should trigger the action repeatedly. */
  readonly repeatable?: boolean;
}

const NUDGE_DIRECTIONS: Readonly<Record<string, readonly [number, number]>> = {
  arrowleft: [-1, 0],
  arrowright: [1, 0],
  arrowup: [0, -1],
  arrowdown: [0, 1],
};

/** Arrow keys move the selection 1 unit, or 10 with Shift. */
function nudgeAction(input: KeyInput): ShortcutAction {
  const [x, y] = NUDGE_DIRECTIONS[input.key.toLowerCase()] ?? [0, 0];
  const step = input.shiftKey ? 10 : 1;
  return { type: 'nudge', dx: x * step, dy: y * step };
}

function toolBinding(tool: ToolId, key: string, description: string): ShortcutBinding {
  return {
    id: `tool-${tool}`,
    action: { type: 'select-tool', tool },
    chords: [{ key }],
    description,
    group: 'Tools',
  };
}

function presetBinding(preset: ViewPreset, key: string): ShortcutBinding {
  const names: Readonly<Partial<Record<ViewPreset, string>>> = {
    front: 'front',
    right: 'right side',
    top: 'top',
    perspective: 'three-quarter angle',
  };
  return {
    id: `view-${preset}`,
    action: { type: 'spatial-preset', preset },
    // By physical key, so layouts whose digits need Shift (AZERTY) work; numpad as in 3D apps.
    chords: [
      { key, code: `Digit${key}` },
      { key, code: `Numpad${key}` },
    ],
    description: `View from the ${names[preset] ?? preset}`,
    group: '3D',
  };
}

/** Single source of truth for keyboard shortcuts: used for dispatch, tooltips and the help dialog. */
export const SHORTCUT_BINDINGS: readonly ShortcutBinding[] = [
  {
    id: 'save',
    action: { type: 'save' },
    chords: [{ key: 's', mod: true }],
    description: 'Save now (drawings also save automatically)',
    group: 'File',
  },
  {
    id: 'show-projects',
    action: { type: 'show-projects' },
    chords: [{ key: 'o', mod: true }],
    description: 'Open a drawing, start a new one or import',
    group: 'File',
  },
  {
    id: 'show-export',
    action: { type: 'show-export' },
    chords: [{ key: 'e', mod: true, shift: true }],
    description: 'Export PNG, SVG or project file',
    group: 'File',
  },
  {
    id: 'show-replay',
    action: { type: 'show-replay' },
    chords: [{ key: 'r', shift: true }],
    description: 'Replay how the drawing was made (2D)',
    group: 'File',
  },
  {
    id: 'show-settings',
    action: { type: 'show-settings' },
    chords: [{ key: ',', mod: true }],
    description: 'Settings',
    group: 'File',
  },
  toolBinding('select', 'v', 'Select'),
  toolBinding('hand', 'h', 'Hand (pan)'),
  {
    id: 'hold-hand',
    action: { type: 'hold-hand' },
    chords: [{ key: ' ' }],
    description: 'Hold to pan with any tool',
    group: 'Tools',
  },
  toolBinding('pen', 'p', 'Pen'),
  toolBinding('pencil', 'n', 'Pencil'),
  toolBinding('marker', 'm', 'Marker'),
  toolBinding('highlighter', 'i', 'Highlighter'),
  toolBinding('eraser', 'e', 'Eraser'),
  toolBinding('line', 'l', 'Line'),
  toolBinding('rectangle', 'r', 'Rectangle'),
  toolBinding('ellipse', 'o', 'Ellipse'),
  {
    id: 'size-down',
    action: { type: 'brush-size', direction: -1 },
    chords: [{ key: '[' }],
    description: 'Decrease size',
    group: 'Tools',
    repeatable: true,
  },
  {
    id: 'size-up',
    action: { type: 'brush-size', direction: 1 },
    chords: [{ key: ']' }],
    description: 'Increase size',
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
    id: 'select-all',
    action: { type: 'select-all' },
    chords: [{ key: 'a', mod: true }],
    description: 'Select all',
    group: 'Edit',
  },
  {
    id: 'delete-selection',
    action: { type: 'delete-selection' },
    chords: [{ key: 'delete' }, { key: 'backspace' }],
    description: 'Delete selection',
    group: 'Edit',
  },
  {
    id: 'nudge',
    action: nudgeAction,
    chords: [
      { key: 'arrowleft', anyShift: true },
      { key: 'arrowright', anyShift: true },
      { key: 'arrowup', anyShift: true },
      { key: 'arrowdown', anyShift: true },
    ],
    description: 'Nudge selection (Shift: 10 units)',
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
    id: 'cancel',
    action: { type: 'cancel' },
    chords: [{ key: 'escape' }],
    description: 'Cancel current action or deselect',
    group: 'Edit',
  },
  {
    id: 'zoom-in',
    action: { type: 'zoom', direction: 1 },
    chords: [
      { key: '=', mod: true, anyShift: true },
      { key: '+', mod: true, anyShift: true },
    ],
    description: 'Zoom in',
    group: 'View',
    repeatable: true,
  },
  {
    id: 'zoom-out',
    action: { type: 'zoom', direction: -1 },
    chords: [
      { key: '-', mod: true, anyShift: true },
      { key: '_', mod: true, anyShift: true },
    ],
    description: 'Zoom out',
    group: 'View',
    repeatable: true,
  },
  {
    id: 'reset-view',
    action: { type: 'reset-view' },
    chords: [{ key: '0', mod: true }],
    description: 'Reset view (100%, no rotation)',
    group: 'View',
  },
  {
    id: 'fit-view',
    action: { type: 'fit-view' },
    chords: [{ key: '1', code: 'Digit1', shift: true }],
    description: 'Zoom to fit drawing',
    group: 'View',
  },
  {
    id: 'rotate-left',
    action: { type: 'rotate-view', direction: -1 },
    chords: [{ key: ',' }],
    description: 'Rotate canvas 15° counter-clockwise',
    group: 'View',
    repeatable: true,
  },
  {
    id: 'rotate-right',
    action: { type: 'rotate-view', direction: 1 },
    chords: [{ key: '.' }],
    description: 'Rotate canvas 15° clockwise',
    group: 'View',
    repeatable: true,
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
  {
    id: 'toggle-camera',
    action: { type: 'toggle-camera' },
    chords: [{ key: 'c' }],
    description: 'Start or stop the camera',
    group: 'Camera',
  },
  {
    id: 'toggle-ar',
    action: { type: 'toggle-ar' },
    chords: [{ key: 'a' }],
    description: 'Switch between Canvas and AR mode',
    group: 'Camera',
  },
  {
    id: 'toggle-ar-freeze',
    action: { type: 'toggle-ar-freeze' },
    chords: [{ key: 'f', shift: true }],
    description: 'Freeze or resume the camera image (AR mode)',
    group: 'Camera',
  },
  {
    id: 'toggle-performance-panel',
    action: { type: 'toggle-performance-panel' },
    chords: [{ key: 'p', shift: true }],
    description: 'Show or hide the performance panel',
    group: 'View',
  },
  {
    id: 'toggle-gesture-guide',
    action: { type: 'toggle-gesture-guide' },
    chords: [{ key: 'g' }],
    description: 'Show or hide the gesture guide',
    group: 'Camera',
  },
  {
    id: 'toggle-3d',
    action: { type: 'toggle-3d' },
    chords: [{ key: 'd' }],
    description: 'Switch between Canvas and 3D mode',
    group: '3D',
  },
  {
    id: 'depth-farther',
    action: { type: 'spatial-depth', direction: 1 },
    chords: [{ key: 'pageup' }],
    description: 'Move the drawing plane farther away (also Shift + scroll)',
    group: '3D',
    repeatable: true,
  },
  {
    id: 'depth-nearer',
    action: { type: 'spatial-depth', direction: -1 },
    chords: [{ key: 'pagedown' }],
    description: 'Move the drawing plane nearer',
    group: '3D',
    repeatable: true,
  },
  presetBinding('front', '1'),
  presetBinding('right', '3'),
  presetBinding('top', '7'),
  presetBinding('perspective', '5'),
  {
    id: 'toggle-turntable',
    action: { type: 'toggle-turntable' },
    chords: [{ key: 't' }],
    description: 'Turn the scene slowly (turntable)',
    group: '3D',
  },
];

export function chordMatches(chord: KeyChord, input: KeyInput): boolean {
  if (input.altKey) {
    return false;
  }
  const keyMatches =
    chord.code !== undefined ? input.code === chord.code : input.key.toLowerCase() === chord.key;
  if (!keyMatches) {
    return false;
  }
  if ((input.ctrlKey || input.metaKey) !== (chord.mod ?? false)) {
    return false;
  }
  return chord.anyShift === true || input.shiftKey === (chord.shift ?? false);
}

/**
 * Whether a key press is a character-key shortcut in the sense of WCAG 2.1.4: a letter, digit,
 * punctuation or symbol (Shift allowed) without Ctrl, ⌘ or Alt. These can be switched off in
 * Settings; Space, arrows, Delete, Escape and modified shortcuts always work.
 */
export function isCharacterKey(input: KeyInput): boolean {
  return (
    !input.ctrlKey && !input.metaKey && !input.altKey && input.key.length === 1 && input.key !== ' '
  );
}

/** Whether a chord is a character-key shortcut (see {@link isCharacterKey}). */
export function isCharacterChord(chord: KeyChord): boolean {
  return chord.mod !== true && chord.key.length === 1 && chord.key !== ' ';
}

/** Resolves a key event to an action, or `null` if it is not a shortcut. */
export function resolveShortcut(input: KeyInput): ShortcutAction | null {
  for (const binding of SHORTCUT_BINDINGS) {
    if (binding.chords.some((chord) => chordMatches(chord, input))) {
      if (input.repeat === true && binding.repeatable !== true) {
        return null;
      }
      return typeof binding.action === 'function' ? binding.action(input) : binding.action;
    }
  }
  return null;
}

const KEY_LABELS: Readonly<Record<string, { mac: string; other: string }>> = {
  ' ': { mac: 'Space', other: 'Space' },
  delete: { mac: 'Del', other: 'Del' },
  backspace: { mac: '⌫', other: 'Backspace' },
  escape: { mac: 'Esc', other: 'Esc' },
  arrowleft: { mac: '←', other: '←' },
  arrowright: { mac: '→', other: '→' },
  arrowup: { mac: '↑', other: '↑' },
  arrowdown: { mac: '↓', other: '↓' },
  pageup: { mac: 'PgUp', other: 'PgUp' },
  pagedown: { mac: 'PgDn', other: 'PgDn' },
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
