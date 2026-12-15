import { DEFAULT_LAYER, type Layer, type Stroke } from './types';

/** A stroke together with its position in the paint order. */
export interface IndexedStroke {
  readonly stroke: Stroke;
  readonly index: number;
}

/** A layer together with its position in the stacking order. */
export interface IndexedLayer {
  readonly layer: Layer;
  readonly index: number;
}

/**
 * Describes a mutation of the document so observers (renderers, statistics) can update
 * incrementally instead of re-reading the whole stroke list.
 */
export type DocumentChange =
  | { readonly kind: 'insert'; readonly stroke: Stroke; readonly index: number }
  | { readonly kind: 'remove'; readonly stroke: Stroke; readonly index: number }
  | { readonly kind: 'insert-many'; readonly entries: readonly IndexedStroke[] }
  | { readonly kind: 'remove-many'; readonly entries: readonly IndexedStroke[] }
  | { readonly kind: 'update'; readonly strokes: readonly Stroke[] }
  | { readonly kind: 'replace-all'; readonly strokes: readonly Stroke[] }
  /** The layer list or a layer's properties changed (strokes unchanged). */
  | { readonly kind: 'layers'; readonly layers: readonly Layer[] };

export type DocumentListener = (change: DocumentChange) => void;

/** The whole content of a document: what is saved, loaded and exported. */
export interface DocumentContents {
  readonly layers: readonly Layer[];
  readonly strokes: readonly Stroke[];
}

/**
 * Ordered collections of layers and strokes.
 *
 * - Layer order is stacking order: index 0 is the bottom layer.
 * - Stroke order is paint order within each layer: later strokes are drawn on top (and later
 *   eraser strokes only affect what lies beneath them in the same layer). Strokes of different
 *   layers share one list, which also records the order in which they were made.
 *
 * Both arrays are replaced (never mutated in place) when they change, so observers can compare
 * them by reference.
 *
 * The document is deliberately "dumb": it performs mutations and reports them. Undoable editing
 * goes through `CommandHistory`; the engine changes layer visibility and locking directly
 * because those are not part of the undo history.
 */
export class DrawingDocument {
  private strokeList: readonly Stroke[] = [];
  private layerList: readonly Layer[] = [DEFAULT_LAYER];
  private readonly byId = new Map<string, Stroke>();
  private totalPoints = 0;
  private changeCount = 0;
  private readonly listeners = new Set<DocumentListener>();

  get strokes(): readonly Stroke[] {
    return this.strokeList;
  }

  get layers(): readonly Layer[] {
    return this.layerList;
  }

  get strokeCount(): number {
    return this.strokeList.length;
  }

  /** Total number of stored samples across all strokes. Maintained incrementally, O(1). */
  get pointCount(): number {
    return this.totalPoints;
  }

  /** Increments on every change; lets observers cache derived data cheaply. */
  get version(): number {
    return this.changeCount;
  }

  getStroke(id: string): Stroke | undefined {
    return this.byId.get(id);
  }

  getLayer(id: string): Layer | undefined {
    return this.layerList.find((layer) => layer.id === id);
  }

  layerIndex(id: string): number {
    return this.layerList.findIndex((layer) => layer.id === id);
  }

  /** Strokes of one layer, in paint order. */
  strokesInLayer(layerId: string): Stroke[] {
    return this.strokeList.filter((stroke) => stroke.layerId === layerId);
  }

  // ---------------------------------------------------------------------------------------------
  // Strokes
  // ---------------------------------------------------------------------------------------------

  /** Inserts a stroke at `index` (defaults to the top of the paint order). */
  insertStroke(stroke: Stroke, index: number = this.strokeList.length): void {
    this.checkNewStroke(stroke);
    if (!Number.isInteger(index) || index < 0 || index > this.strokeList.length) {
      throw new RangeError(`Insert index ${index} is out of bounds`);
    }
    this.strokeList = this.strokeList.toSpliced(index, 0, stroke);
    this.byId.set(stroke.id, stroke);
    this.totalPoints += stroke.points.length;
    this.emit({ kind: 'insert', stroke, index });
  }

  /** Removes a stroke and reports where it was, so the removal can be reverted exactly. */
  removeStroke(id: string): IndexedStroke {
    const stroke = this.byId.get(id);
    if (stroke === undefined) {
      throw new Error(`Stroke ${id} is not in the document`);
    }
    const index = this.strokeList.indexOf(stroke);
    this.strokeList = this.strokeList.toSpliced(index, 1);
    this.byId.delete(id);
    this.totalPoints -= stroke.points.length;
    this.emit({ kind: 'remove', stroke, index });
    return { stroke, index };
  }

  /**
   * Re-inserts strokes at their recorded indices, which refer to positions in the resulting list
   * (as returned by {@link removeStrokes}), so the exact original order is restored. O(n + k).
   */
  insertStrokes(entries: readonly IndexedStroke[]): void {
    const sorted = [...entries].sort((a, b) => a.index - b.index);
    const total = this.strokeList.length + sorted.length;
    sorted.forEach((entry, position) => {
      this.checkNewStroke(entry.stroke);
      const previous = sorted[position - 1];
      if (
        !Number.isInteger(entry.index) ||
        entry.index < 0 ||
        entry.index >= total ||
        (previous !== undefined && previous.index === entry.index)
      ) {
        throw new RangeError(`Insert index ${entry.index} is out of bounds`);
      }
    });
    // Merge the existing list with the entries in one pass.
    const merged: Stroke[] = [];
    let next = 0;
    for (const existing of this.strokeList) {
      while (sorted[next]?.index === merged.length) {
        merged.push(sorted[next]!.stroke);
        next += 1;
      }
      merged.push(existing);
    }
    while (next < sorted.length) {
      merged.push(sorted[next]!.stroke);
      next += 1;
    }
    for (const { stroke } of sorted) {
      this.byId.set(stroke.id, stroke);
      this.totalPoints += stroke.points.length;
    }
    this.strokeList = merged;
    this.emit({ kind: 'insert-many', entries: sorted });
  }

  /** Removes several strokes in one change; returns them in ascending original-index order. O(n). */
  removeStrokes(ids: Iterable<string>): IndexedStroke[] {
    const wanted = new Set(ids);
    for (const id of wanted) {
      if (!this.byId.has(id)) {
        throw new Error(`Stroke ${id} is not in the document`);
      }
    }
    const removed: IndexedStroke[] = [];
    const kept: Stroke[] = [];
    this.strokeList.forEach((stroke, index) => {
      if (wanted.has(stroke.id)) {
        removed.push({ stroke, index });
      } else {
        kept.push(stroke);
      }
    });
    for (const { stroke } of removed) {
      this.byId.delete(stroke.id);
      this.totalPoints -= stroke.points.length;
    }
    this.strokeList = kept;
    this.emit({ kind: 'remove-many', entries: removed });
    return removed;
  }

  /** Replaces strokes in place (matched by id), preserving paint order and their layers. */
  updateStrokes(replacements: readonly Stroke[]): void {
    const positions = new Map(this.strokeList.map((stroke, index) => [stroke.id, index]));
    const next = [...this.strokeList];
    for (const replacement of replacements) {
      const index = positions.get(replacement.id);
      const current = index === undefined ? undefined : next[index];
      if (index === undefined || current === undefined) {
        throw new Error(`Stroke ${replacement.id} is not in the document`);
      }
      this.checkLayer(replacement);
      next[index] = replacement;
      this.byId.set(replacement.id, replacement);
      this.totalPoints += replacement.points.length - current.points.length;
    }
    this.strokeList = next;
    this.emit({ kind: 'update', strokes: replacements });
  }

  /** Replaces the entire stroke list (layers unchanged) in a single change notification. */
  replaceAll(strokes: readonly Stroke[]): void {
    this.replaceContents({ layers: this.layerList, strokes });
  }

  /** Replaces layers and strokes together (loading a project). */
  replaceContents(contents: DocumentContents): void {
    const { layers, strokes } = contents;
    if (layers.length === 0) {
      throw new Error('A document needs at least one layer');
    }
    const layerIds = new Set<string>();
    for (const layer of layers) {
      if (layerIds.has(layer.id)) {
        throw new Error(`Duplicate layer id ${layer.id}`);
      }
      layerIds.add(layer.id);
    }
    const byId = new Map<string, Stroke>();
    let totalPoints = 0;
    for (const stroke of strokes) {
      if (byId.has(stroke.id)) {
        throw new Error(`Duplicate stroke id ${stroke.id}`);
      }
      if (!layerIds.has(stroke.layerId)) {
        throw new Error(`Stroke ${stroke.id} refers to missing layer ${stroke.layerId}`);
      }
      byId.set(stroke.id, stroke);
      totalPoints += stroke.points.length;
    }
    this.layerList = [...layers];
    this.strokeList = [...strokes];
    this.byId.clear();
    for (const [id, stroke] of byId) {
      this.byId.set(id, stroke);
    }
    this.totalPoints = totalPoints;
    this.emit({ kind: 'replace-all', strokes: this.strokeList });
  }

  // ---------------------------------------------------------------------------------------------
  // Layers
  // ---------------------------------------------------------------------------------------------

  /** Inserts a layer at `index` in the stacking order (defaults to the top). */
  insertLayer(layer: Layer, index: number = this.layerList.length): void {
    if (this.getLayer(layer.id) !== undefined) {
      throw new Error(`Layer ${layer.id} is already in the document`);
    }
    if (!Number.isInteger(index) || index < 0 || index > this.layerList.length) {
      throw new RangeError(`Layer index ${index} is out of bounds`);
    }
    this.setLayers(this.layerList.toSpliced(index, 0, layer));
  }

  /** Removes an empty layer (its strokes must be removed first); never the last one. */
  removeLayer(id: string): IndexedLayer {
    const index = this.layerIndex(id);
    const layer = this.layerList[index];
    if (layer === undefined) {
      throw new Error(`Layer ${id} is not in the document`);
    }
    if (this.layerList.length === 1) {
      throw new Error('The last layer cannot be removed');
    }
    if (this.strokeList.some((stroke) => stroke.layerId === id)) {
      throw new Error(`Layer ${id} still has strokes`);
    }
    this.setLayers(this.layerList.toSpliced(index, 1));
    return { layer, index };
  }

  /** Moves a layer to `index` in the stacking order. */
  moveLayer(id: string, index: number): void {
    const from = this.layerIndex(id);
    const layer = this.layerList[from];
    if (layer === undefined) {
      throw new Error(`Layer ${id} is not in the document`);
    }
    if (!Number.isInteger(index) || index < 0 || index >= this.layerList.length) {
      throw new RangeError(`Layer index ${index} is out of bounds`);
    }
    if (from !== index) {
      this.setLayers(this.layerList.toSpliced(from, 1).toSpliced(index, 0, layer));
    }
  }

  /** Replaces a layer's properties (matched by id). */
  updateLayer(layer: Layer): void {
    const index = this.layerIndex(layer.id);
    if (index < 0) {
      throw new Error(`Layer ${layer.id} is not in the document`);
    }
    this.setLayers(this.layerList.with(index, layer));
  }

  /**
   * Replaces the whole layer list (replaying a recorded layer change). Every stroke must still
   * have its layer, and ids must be unique.
   */
  replaceLayers(layers: readonly Layer[]): void {
    if (layers.length === 0) {
      throw new Error('A document needs at least one layer');
    }
    const ids = new Set(layers.map((layer) => layer.id));
    if (ids.size !== layers.length) {
      throw new Error('Duplicate layer id');
    }
    for (const stroke of this.strokeList) {
      if (!ids.has(stroke.layerId)) {
        throw new Error(`Stroke ${stroke.id} refers to missing layer ${stroke.layerId}`);
      }
    }
    this.setLayers([...layers]);
  }

  subscribe(listener: DocumentListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setLayers(layers: readonly Layer[]): void {
    this.layerList = layers;
    this.emit({ kind: 'layers', layers });
  }

  private checkNewStroke(stroke: Stroke): void {
    if (this.byId.has(stroke.id)) {
      throw new Error(`Stroke ${stroke.id} is already in the document`);
    }
    this.checkLayer(stroke);
  }

  private checkLayer(stroke: Stroke): void {
    if (this.getLayer(stroke.layerId) === undefined) {
      throw new Error(`Stroke ${stroke.id} refers to missing layer ${stroke.layerId}`);
    }
  }

  private emit(change: DocumentChange): void {
    this.changeCount += 1;
    for (const listener of this.listeners) {
      listener(change);
    }
  }
}
