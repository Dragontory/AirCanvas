import type { DrawingDocument } from './document';
import type { Command } from './history';
import type { Stroke } from './types';

/** Adds a finished stroke to the top of the paint order. */
export class AddStrokeCommand implements Command {
  readonly label: string;
  readonly stroke: Stroke;

  constructor(stroke: Stroke) {
    this.stroke = stroke;
    this.label = stroke.brush === 'eraser' ? 'Erase' : 'Draw stroke';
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
