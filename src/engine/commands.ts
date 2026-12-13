import type { DrawingDocument, IndexedStroke } from './document';
import { translateStroke } from './geometry';
import type { Command } from './history';
import type { Stroke } from './types';

/** Adds a finished stroke to the top of the paint order. */
export class AddStrokeCommand implements Command {
  readonly label: string;
  readonly stroke: Stroke;

  constructor(stroke: Stroke) {
    this.stroke = stroke;
    this.label =
      stroke.brush === 'eraser'
        ? 'Erase'
        : stroke.shape === undefined
          ? 'Draw stroke'
          : 'Draw shape';
  }

  apply(document: DrawingDocument): void {
    document.insertStroke(this.stroke);
  }

  revert(document: DrawingDocument): void {
    document.removeStroke(this.stroke.id);
  }
}

/** Removes every stroke; reverting restores them in their original paint order. */
export class ClearCanvasCommand implements Command {
  readonly label = 'Clear canvas';
  private removed: readonly Stroke[] = [];

  apply(document: DrawingDocument): void {
    this.removed = [...document.strokes];
    document.replaceAll([]);
  }

  revert(document: DrawingDocument): void {
    document.replaceAll(this.removed);
  }
}

/** Deletes specific strokes; reverting puts each back at its original index. */
export class DeleteStrokesCommand implements Command {
  readonly label: string;
  private readonly ids: readonly string[];
  private removed: readonly IndexedStroke[] = [];

  constructor(ids: Iterable<string>, label = 'Delete') {
    this.ids = [...ids];
    this.label = label;
  }

  apply(document: DrawingDocument): void {
    this.removed = document.removeStrokes(this.ids);
  }

  revert(document: DrawingDocument): void {
    document.insertStrokes(this.removed);
  }
}

/**
 * Translates strokes by (dx, dy) in world units. The originals are kept so the move reverts
 * exactly: undo restores the original objects instead of applying the opposite offset, which
 * would accumulate floating-point error over repeated undo/redo cycles.
 */
export class MoveStrokesCommand implements Command {
  readonly label = 'Move';
  readonly dx: number;
  readonly dy: number;
  private readonly ids: readonly string[];
  private originals: readonly Stroke[] = [];

  constructor(ids: Iterable<string>, dx: number, dy: number) {
    this.ids = [...ids];
    this.dx = dx;
    this.dy = dy;
  }

  apply(document: DrawingDocument): void {
    this.originals = this.ids.map((id) => {
      const stroke = document.getStroke(id);
      if (stroke === undefined) {
        throw new Error(`Stroke ${id} is not in the document`);
      }
      return stroke;
    });
    document.updateStrokes(
      this.originals.map((stroke) => translateStroke(stroke, this.dx, this.dy)),
    );
  }

  revert(document: DrawingDocument): void {
    document.updateStrokes(this.originals);
  }
}
