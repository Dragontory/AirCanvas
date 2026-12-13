import { beforeEach, describe, expect, it } from 'vitest';
import {
  BACKGROUND_COLORS,
  DEFAULT_DRAWING_NAME,
  MAX_DRAWING_NAME_LENGTH,
  MAX_RECENT_COLORS,
  pushRecentColor,
  resetEditorStore,
  sanitizeDrawingName,
  selectCanvasBackground,
  selectEffectiveTool,
  selectStrokeStyle,
  useEditorStore,
} from './editorStore';

const store = () => useEditorStore.getState();

describe('editor store', () => {
  beforeEach(() => {
    resetEditorStore();
  });

  it('remembers size and opacity separately for each tool', () => {
    store().setToolSize(20);
    store().selectTool('eraser');
    store().setToolSize(80);
    store().setToolOpacity(0.5);
    store().selectTool('rectangle');
    store().setToolSize(9);
    store().selectTool('pen');
    expect(store().toolSettings.pen).toEqual({ size: 20, opacity: 1 });
    expect(store().toolSettings.eraser).toEqual({ size: 80, opacity: 0.5 });
    expect(store().toolSettings.rectangle.size).toBe(9);
    expect(store().toolSettings.ellipse.size).toBe(4);
  });

  it('clamps sizes to the active tool range', () => {
    store().setToolSize(10_000);
    expect(store().toolSettings.pen.size).toBe(48);
    store().stepToolSize(-1);
    expect(store().toolSettings.pen.size).toBeLessThan(48);
  });

  it('ignores size changes for tools without stroke settings', () => {
    store().selectTool('select');
    const before = store().toolSettings;
    store().setToolSize(30);
    store().stepToolSize(1);
    expect(store().toolSettings).toBe(before);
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

  it('draws shapes with the pen brush and the shape tool settings', () => {
    store().selectTool('ellipse');
    store().setToolSize(7);
    expect(selectStrokeStyle(store())).toMatchObject({ brush: 'pen', width: 7, opacity: 1 });
  });

  it('has no stroke style for the select and hand tools', () => {
    store().selectTool('select');
    expect(selectStrokeStyle(store())).toBeNull();
    store().selectTool('hand');
    expect(selectStrokeStyle(store())).toBeNull();
  });

  it('overrides the tool with the hand while Space is held', () => {
    store().selectTool('marker');
    store().setPanOverride(true);
    expect(selectEffectiveTool(store())).toBe('hand');
    expect(store().tool).toBe('marker');
    store().setPanOverride(false);
    expect(selectEffectiveTool(store())).toBe('marker');
  });

  it('derives the canvas background from the preset and grid', () => {
    expect(selectCanvasBackground(store())).toEqual({
      color: BACKGROUND_COLORS.dark,
      grid: 'dots',
    });
    store().setBackgroundPreset('transparent');
    store().setGrid('lines');
    expect(selectCanvasBackground(store())).toEqual({ color: null, grid: 'lines' });
  });

  it('selects the custom background when a valid colour is picked', () => {
    store().setCustomBackground('#123456');
    expect(store().backgroundPreset).toBe('custom');
    expect(selectCanvasBackground(store()).color).toBe('#123456');
    store().setBackgroundPreset('light');
    store().setCustomBackground('nope');
    expect(store().backgroundPreset).toBe('light');
  });

  it('tracks dialog visibility and the inspector toggle', () => {
    store().setPanOverride(true);
    store().showDialog('shortcuts');
    expect(store().openDialog).toBe('shortcuts');
    expect(store().panOverride).toBe(false);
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
