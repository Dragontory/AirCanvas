import type { Stroke } from './types';

/** A stroke together with its position in the paint order. */
export interface IndexedStroke {
  readonly stroke: Stroke;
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
  | { readonly kind: 'replace-all'; readonly strokes: readonly Stroke[] };

export type DocumentListener = (change: DocumentChange) => void;

/**
 * Ordered collection of strokes. Array order is paint order: later strokes are drawn on top
 * (and later eraser strokes only affect what lies beneath them).
 *
 * The document is deliberately "dumb": it performs mutations and reports them. Undoable editing
 * goes through `CommandHistory`, which is the only intended caller of the mutating methods.
 */
export class DrawingDocument {
  private strokeList: Stroke[] = [];
  private readonly byId = new Map<string, Stroke>();
  private totalPoints = 0;
  private readonly listeners = new Set<DocumentListener>();

  get strokes(): readonly Stroke[] {
    return this.strokeList;
  }

  get strokeCount(): number {
    return this.strokeList.length;
  }

  /** Total number of stored samples across all strokes. Maintained incrementally, O(1). */
  get pointCount(): number {
    return this.totalPoints;
  }

  getStroke(id: string): Stroke | undefined {
    return this.byId.get(id);
  }

  /** Inserts a stroke at `index` (defaults to the top of the paint order). */
  insertStroke(stroke: Stroke, index: number = this.strokeList.length): void {
    this.insertWithoutNotify(stroke, index);
    this.emit({ kind: 'insert', stroke, index });
  }

  /** Removes a stroke and reports where it was, so the removal can be reverted exactly. */
  removeStroke(id: string): IndexedStroke {
    const entry = this.removeWithoutNotify(id);
    this.emit({ kind: 'remove', ...entry });
    return entry;
  }

  /**
   * Re-inserts strokes at their recorded indices. Entries are applied in ascending index order,
   * which restores the exact original order when they came from {@link removeStrokes}.
   */
  insertStrokes(entries: readonly IndexedStroke[]): void {
    const sorted = [...entries].sort((a, b) => a.index - b.index);
    for (const entry of sorted) {
      this.insertWithoutNotify(entry.stroke, entry.index);
    }
    this.emit({ kind: 'insert-many', entries: sorted });
  }

  /** Removes several strokes in one change; returns them in ascending original-index order. */
  removeStrokes(ids: Iterable<string>): IndexedStroke[] {
    const indexed = [...new Set(ids)].map((id) => {
      const stroke = this.byId.get(id);
      if (stroke === undefined) {
        throw new Error(`Stroke ${id} is not in the document`);
      }
      return { stroke, index: this.strokeList.indexOf(stroke) };
    });
    indexed.sort((a, b) => a.index - b.index);
    // Remove from the highest index down so earlier indices stay valid.
    for (let position = indexed.length - 1; position >= 0; position -= 1) {
      this.removeWithoutNotify(indexed[position]!.stroke.id);
    }
    this.emit({ kind: 'remove-many', entries: indexed });
    return indexed;
  }

  /** Replaces strokes in place (matched by id), preserving paint order. */
  updateStrokes(replacements: readonly Stroke[]): void {
    for (const replacement of replacements) {
      const current = this.byId.get(replacement.id);
      if (current === undefined) {
        throw new Error(`Stroke ${replacement.id} is not in the document`);
      }
      this.strokeList[this.strokeList.indexOf(current)] = replacement;
      this.byId.set(replacement.id, replacement);
      this.totalPoints += replacement.points.length - current.points.length;
    }
    this.emit({ kind: 'update', strokes: replacements });
  }

  /** Replaces the entire stroke list in a single change notification. */
  replaceAll(strokes: readonly Stroke[]): void {
    const byId = new Map<string, Stroke>();
    let totalPoints = 0;
    for (const stroke of strokes) {
      if (byId.has(stroke.id)) {
        throw new Error(`Duplicate stroke id ${stroke.id}`);
      }
      byId.set(stroke.id, stroke);
      totalPoints += stroke.points.length;
    }
    this.strokeList = [...strokes];
    this.byId.clear();
    for (const [id, stroke] of byId) {
      this.byId.set(id, stroke);
    }
    this.totalPoints = totalPoints;
    this.emit({ kind: 'replace-all', strokes: this.strokeList });
  }

  subscribe(listener: DocumentListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private insertWithoutNotify(stroke: Stroke, index: number): void {
    if (this.byId.has(stroke.id)) {
      throw new Error(`Stroke ${stroke.id} is already in the document`);
    }
    if (!Number.isInteger(index) || index < 0 || index > this.strokeList.length) {
      throw new RangeError(`Insert index ${index} is out of bounds`);
    }
    this.strokeList.splice(index, 0, stroke);
    this.byId.set(stroke.id, stroke);
    this.totalPoints += stroke.points.length;
  }

  private removeWithoutNotify(id: string): IndexedStroke {
    const stroke = this.byId.get(id);
    if (stroke === undefined) {
      throw new Error(`Stroke ${id} is not in the document`);
    }
    const index = this.strokeList.indexOf(stroke);
    this.strokeList.splice(index, 1);
    this.byId.delete(id);
    this.totalPoints -= stroke.points.length;
    return { stroke, index };
  }

  private emit(change: DocumentChange): void {
    for (const listener of this.listeners) {
      listener(change);
    }
  }
}
