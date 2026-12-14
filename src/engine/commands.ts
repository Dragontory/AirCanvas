import type { DrawingDocument, IndexedStroke } from './document';
import { translateStroke } from './geometry';
import type { Command } from './history';
import type { Layer, Stroke } from './types';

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
 * Removes every stroke on unlocked layers (locked layers are protected from all edits);
 * reverting puts each stroke back at its original index. Redo removes the same strokes again,
 * even if layers were locked or unlocked in between.
 */
export class ClearCanvasCommand implements Command {
  readonly label = 'Clear canvas';
  private ids: readonly string[] | null = null;
  private removed: readonly IndexedStroke[] = [];

  apply(document: DrawingDocument): void {
    if (this.ids === null) {
      const locked = new Set(
        document.layers.filter((layer) => layer.locked).map((layer) => layer.id),
      );
      this.ids = document.strokes
        .filter((stroke) => !locked.has(stroke.layerId))
        .map((stroke) => stroke.id);
    }
    const ids = this.ids;
    this.removed =
      ids.length === document.strokeCount && ids.length > 0
        ? clearAll(document)
        : document.removeStrokes(ids);
  }

  revert(document: DrawingDocument): void {
    document.insertStrokes(this.removed);
  }
}

/** Fast path for clearing everything: one replace-all change instead of a per-stroke removal. */
function clearAll(document: DrawingDocument): IndexedStroke[] {
  const removed = document.strokes.map((stroke, index) => ({ stroke, index }));
  document.replaceAll([]);
  return removed;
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

/**
 * Replaces one stroke with another of the same id: a freehand stroke with the shape it was
 * recognised as. Reverting restores the original object, samples and all.
 */
export class ReplaceStrokeCommand implements Command {
  readonly label: string;
  readonly original: Stroke;
  readonly replacement: Stroke;

  constructor(original: Stroke, replacement: Stroke, label: string) {
    if (original.id !== replacement.id) {
      throw new Error('A replacement stroke must keep the original id');
    }
    this.original = original;
    this.replacement = replacement;
    this.label = label;
  }

  apply(document: DrawingDocument): void {
    document.updateStrokes([this.replacement]);
  }

  revert(document: DrawingDocument): void {
    document.updateStrokes([this.original]);
  }
}

/** Adds a layer at a position in the stacking order. */
export class AddLayerCommand implements Command {
  readonly label = 'Add layer';
  readonly layer: Layer;
  private readonly index: number;

  constructor(layer: Layer, index: number) {
    this.layer = layer;
    this.index = index;
  }

  apply(document: DrawingDocument): void {
    document.insertLayer(this.layer, this.index);
  }

  revert(document: DrawingDocument): void {
    document.removeLayer(this.layer.id);
  }
}

/** Deletes a layer and its strokes; reverting restores both exactly. */
export class DeleteLayerCommand implements Command {
  readonly label = 'Delete layer';
  private readonly layerId: string;
  private removedStrokes: readonly IndexedStroke[] = [];
  private removedLayer: { layer: Layer; index: number } | null = null;

  constructor(layerId: string) {
    this.layerId = layerId;
  }

  apply(document: DrawingDocument): void {
    const ids = document.strokesInLayer(this.layerId).map((stroke) => stroke.id);
    this.removedStrokes = ids.length === 0 ? [] : document.removeStrokes(ids);
    this.removedLayer = document.removeLayer(this.layerId);
  }

  revert(document: DrawingDocument): void {
    if (this.removedLayer !== null) {
      document.insertLayer(this.removedLayer.layer, this.removedLayer.index);
    }
    if (this.removedStrokes.length > 0) {
      document.insertStrokes(this.removedStrokes);
    }
  }
}

/** The layer properties that are part of the undo history. */
export type LayerEdit = Partial<Pick<Layer, 'name' | 'opacity'>>;

/** Opacity changes of one layer this close together undo as one step (a slider drag). */
export const LAYER_EDIT_MERGE_MS = 1000;

/**
 * Changes a layer's name or opacity. Reverting restores only the edited properties, so changes
 * made outside the history (visibility, locking) are left alone. Opacity changes of the same
 * layer less than {@link LAYER_EDIT_MERGE_MS} apart merge into one undo step, so dragging the
 * opacity slider through fifty values is undone with one Undo.
 */
export class EditLayerCommand implements Command {
  readonly label: string;
  readonly layerId: string;
  private edit: LayerEdit;
  private before: LayerEdit = {};
  private time: number;

  constructor(layerId: string, edit: LayerEdit, time: number = performance.now()) {
    this.layerId = layerId;
    this.edit = edit;
    this.time = time;
    this.label = edit.name === undefined ? 'Layer opacity' : 'Rename layer';
  }

  apply(document: DrawingDocument): void {
    const layer = requireLayer(document, this.layerId);
    this.before = {
      ...(this.edit.name === undefined ? {} : { name: layer.name }),
      ...(this.edit.opacity === undefined ? {} : { opacity: layer.opacity }),
    };
    document.updateLayer({ ...layer, ...this.edit });
  }

  revert(document: DrawingDocument): void {
    document.updateLayer({ ...requireLayer(document, this.layerId), ...this.before });
  }

  merge(next: Command): boolean {
    if (
      !(next instanceof EditLayerCommand) ||
      next.layerId !== this.layerId ||
      this.edit.name !== undefined ||
      next.edit.name !== undefined ||
      next.time - this.time > LAYER_EDIT_MERGE_MS
    ) {
      return false;
    }
    this.edit = next.edit;
    this.time = next.time;
    return true;
  }
}

/** Moves a layer to another position in the stacking order. */
export class MoveLayerCommand implements Command {
  readonly label = 'Move layer';
  private readonly layerId: string;
  private readonly to: number;
  private from = 0;

  constructor(layerId: string, to: number) {
    this.layerId = layerId;
    this.to = to;
  }

  apply(document: DrawingDocument): void {
    this.from = document.layerIndex(this.layerId);
    document.moveLayer(this.layerId, this.to);
  }

  revert(document: DrawingDocument): void {
    document.moveLayer(this.layerId, this.from);
  }
}

function requireLayer(document: DrawingDocument, id: string): Layer {
  const layer = document.getLayer(id);
  if (layer === undefined) {
    throw new Error(`Layer ${id} is not in the document`);
  }
  return layer;
}
