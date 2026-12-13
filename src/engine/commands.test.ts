import { describe, expect, it } from 'vitest';
import { makeStroke } from '../test/fixtures';
import { DeleteStrokesCommand, MoveStrokesCommand } from './commands';
import { DrawingDocument } from './document';
import { CommandHistory } from './history';

function setup(count = 5) {
  const document = new DrawingDocument();
  const strokes = Array.from({ length: count }, () => makeStroke());
  document.replaceAll(strokes);
  return { document, strokes, history: new CommandHistory(document, 100) };
}

describe('DeleteStrokesCommand', () => {
  it('restores non-contiguous strokes at their original indices', () => {
    const { document, strokes, history } = setup();
    history.execute(new DeleteStrokesCommand([strokes[3]!.id, strokes[0]!.id]));
    expect(document.strokes).toEqual([strokes[1], strokes[2], strokes[4]]);
    history.undo();
    expect(document.strokes).toEqual(strokes);
    history.redo();
    expect(document.strokes).toEqual([strokes[1], strokes[2], strokes[4]]);
  });
});

describe('MoveStrokesCommand', () => {
  it('translates strokes and restores the original objects on undo', () => {
    const { document, strokes, history } = setup(2);
    history.execute(new MoveStrokesCommand([strokes[1]!.id], 0.1, -0.3));
    const moved = document.getStroke(strokes[1]!.id)!;
    expect(moved.points[0]).toMatchObject({
      x: strokes[1]!.points[0]!.x + 0.1,
      y: strokes[1]!.points[0]!.y - 0.3,
    });
    expect(document.strokes[0]).toBe(strokes[0]);
    history.undo();
    expect(document.strokes).toEqual(strokes);
    expect(document.getStroke(strokes[1]!.id)).toBe(strokes[1]);
  });

  it('does not accumulate floating-point error over repeated undo and redo', () => {
    const { document, strokes, history } = setup(1);
    history.execute(new MoveStrokesCommand([strokes[0]!.id], 0.1, 0.2));
    const afterMove = document.getStroke(strokes[0]!.id);
    for (let cycle = 0; cycle < 1000; cycle += 1) {
      history.undo();
      history.redo();
    }
    expect(document.getStroke(strokes[0]!.id)).toEqual(afterMove);
    history.undo();
    expect(document.getStroke(strokes[0]!.id)).toBe(strokes[0]);
  });
});
