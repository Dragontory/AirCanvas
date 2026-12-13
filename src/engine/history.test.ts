import { describe, expect, it } from 'vitest';
import { makeStroke } from '../test/fixtures';
import { AddStrokeCommand, ClearCanvasCommand } from './commands';
import { DrawingDocument } from './document';
import { CommandHistory } from './history';

function setup(limit?: number) {
  const document = new DrawingDocument();
  const history = new CommandHistory(document, limit);
  return { document, history };
}

describe('CommandHistory', () => {
  it('undoes and redoes stroke additions', () => {
    const { document, history } = setup();
    const stroke = makeStroke();
    history.execute(new AddStrokeCommand(stroke));
    expect(document.strokes).toEqual([stroke]);

    expect(history.undo()).not.toBeNull();
    expect(document.strokeCount).toBe(0);
    expect(history.canRedo).toBe(true);

    history.redo();
    expect(document.strokes).toEqual([stroke]);
    expect(history.canRedo).toBe(false);
  });

  it('returns null when there is nothing to undo or redo', () => {
    const { history } = setup();
    expect(history.undo()).toBeNull();
    expect(history.redo()).toBeNull();
  });

  it('discards the redo stack when a new command executes', () => {
    const { document, history } = setup();
    const [a, b, c] = [makeStroke(), makeStroke(), makeStroke()];
    history.execute(new AddStrokeCommand(a));
    history.execute(new AddStrokeCommand(b));
    history.undo();
    history.execute(new AddStrokeCommand(c));
    expect(history.canRedo).toBe(false);
    expect(document.strokes).toEqual([a, c]);
  });

  it('restores cleared strokes in their original order', () => {
    const { document, history } = setup();
    const strokes = [makeStroke(), makeStroke(), makeStroke()];
    for (const stroke of strokes) {
      history.execute(new AddStrokeCommand(stroke));
    }
    history.execute(new ClearCanvasCommand());
    expect(document.strokeCount).toBe(0);
    history.undo();
    expect(document.strokes).toEqual(strokes);
    history.redo();
    expect(document.strokeCount).toBe(0);
  });

  it('round-trips a long mixed sequence back to an empty document', () => {
    const { document, history } = setup();
    for (let index = 0; index < 50; index += 1) {
      history.execute(new AddStrokeCommand(makeStroke()));
      if (index % 10 === 9) {
        history.execute(new ClearCanvasCommand());
      }
    }
    while (history.canUndo) {
      history.undo();
    }
    expect(document.strokeCount).toBe(0);
    while (history.canRedo) {
      history.redo();
    }
    expect(document.strokeCount).toBe(0); // the last command was a clear
  });

  it('drops the oldest entries beyond the limit but keeps their effect', () => {
    const { document, history } = setup(3);
    for (let index = 0; index < 5; index += 1) {
      history.execute(new AddStrokeCommand(makeStroke()));
    }
    expect(history.undoDepth).toBe(3);
    while (history.canUndo) {
      history.undo();
    }
    expect(document.strokeCount).toBe(2);
  });

  it('exposes labels of the next undo and redo', () => {
    const { history } = setup();
    expect(history.undoLabel).toBeNull();
    history.execute(new AddStrokeCommand(makeStroke({ brush: 'eraser' })));
    expect(history.undoLabel).toBe('Erase');
    history.execute(new ClearCanvasCommand());
    expect(history.undoLabel).toBe('Clear canvas');
    history.undo();
    expect(history.redoLabel).toBe('Clear canvas');
  });

  it('rejects a non-positive limit', () => {
    expect(() => new CommandHistory(new DrawingDocument(), 0)).toThrow(RangeError);
  });
});
