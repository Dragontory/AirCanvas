import type { Stroke } from './types';

/**
 * Describes a mutation of the document so observers (renderers, statistics) can update
 * incrementally instead of re-reading the whole stroke list.
 */
export type DocumentChange =
  | { readonly kind: 'insert'; readonly stroke: Stroke; readonly index: number }
  | { readonly kind: 'remove'; readonly stroke: Stroke; readonly index: number }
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
    if (this.byId.has(stroke.id)) {
      throw new Error(`Stroke ${stroke.id} is already in the document`);
    }
    if (!Number.isInteger(index) || index < 0 || index > this.strokeList.length) {
      throw new RangeError(`Insert index ${index} is out of bounds`);
    }
    this.strokeList.splice(index, 0, stroke);
    this.byId.set(stroke.id, stroke);
    this.totalPoints += stroke.points.length;
    this.emit({ kind: 'insert', stroke, index });
  }

  /** Removes a stroke and reports where it was, so the removal can be reverted exactly. */
  removeStroke(id: string): { stroke: Stroke; index: number } {
    const stroke = this.byId.get(id);
    if (stroke === undefined) {
      throw new Error(`Stroke ${id} is not in the document`);
    }
    const index = this.strokeList.indexOf(stroke);
    this.strokeList.splice(index, 1);
    this.byId.delete(id);
    this.totalPoints -= stroke.points.length;
    this.emit({ kind: 'remove', stroke, index });
    return { stroke, index };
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

  private emit(change: DocumentChange): void {
    for (const listener of this.listeners) {
      listener(change);
    }
  }
}
