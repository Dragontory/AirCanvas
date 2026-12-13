import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_DRAWING_NAME,
  MAX_DRAWING_NAME_LENGTH,
  MAX_RECENT_COLORS,
  pushRecentColor,
  resetEditorStore,
  sanitizeDrawingName,
  selectStrokeStyle,
  useEditorStore,
} from './editorStore';

const store = () => useEditorStore.getState();

describe('editor store', () => {
  beforeEach(() => {
    resetEditorStore();
  });

  it('remembers size and opacity separately for each brush', () => {
    store().setBrushSize(20);
    store().selectTool('eraser');
    store().setBrushSize(80);
    store().setBrushOpacity(0.5);
    store().selectTool('pen');
    expect(store().brushSettings.pen).toEqual({ size: 20, opacity: 1 });
    expect(store().brushSettings.eraser).toEqual({ size: 80, opacity: 0.5 });
  });

  it('clamps sizes to the active brush range', () => {
    store().setBrushSize(10_000);
    expect(store().brushSettings.pen.size).toBe(48);
    store().stepBrushSize(-1);
    expect(store().brushSettings.pen.size).toBeLessThan(48);
  });

  it('accepts only valid colours and normalises them', () => {
    store().setColor('#ABC');
    expect(store().color).toBe('#aabbcc');
    store().setColor('not a colour');
    expect(store().color).toBe('#aabbcc');
  });

  it('derives the stroke style from the active tool', () => {
    store().selectTool('highlighter');
    store().setColor('#ff0000');
    expect(selectStrokeStyle(store())).toEqual({
      brush: 'highlighter',
      color: '#ff0000',
      width: 26,
      opacity: 0.35,
    });
  });

  it('tracks dialog visibility and the inspector toggle', () => {
    store().showDialog('shortcuts');
    expect(store().openDialog).toBe('shortcuts');
    store().closeDialog();
    expect(store().openDialog).toBeNull();
    store().toggleInspector();
    expect(store().inspectorOpen).toBe(false);
  });
});

describe('pushRecentColor', () => {
  it('moves a reused colour to the front without duplicating it', () => {
    expect(pushRecentColor(['#111111', '#222222'], '#222222')).toEqual(['#222222', '#111111']);
  });

  it('returns the same array when the colour is already most recent', () => {
    const recent = ['#111111'];
    expect(pushRecentColor(recent, '#111111')).toBe(recent);
  });

  it('caps the list length', () => {
    let recent: readonly string[] = [];
    for (let index = 0; index < 20; index += 1) {
      recent = pushRecentColor(recent, `#0000${index.toString(16).padStart(2, '0')}`);
    }
    expect(recent).toHaveLength(MAX_RECENT_COLORS);
    expect(recent[0]).toBe('#000013');
  });
});

describe('sanitizeDrawingName', () => {
  it('collapses whitespace and trims', () => {
    expect(sanitizeDrawingName('  My \n  sketch\t ')).toBe('My sketch');
  });

  it('falls back to the default for blank names', () => {
    expect(sanitizeDrawingName('   ')).toBe(DEFAULT_DRAWING_NAME);
  });

  it('caps the length', () => {
    expect(sanitizeDrawingName('x'.repeat(200))).toHaveLength(MAX_DRAWING_NAME_LENGTH);
  });
});
