import type { Command } from '../engine/history';
import type { SpatialStroke } from './types';

/** What changed, for the renderer (which keeps one mesh per stroke). */
export type SpatialChange =
  | { readonly type: 'add'; readonly strokes: readonly SpatialStroke[] }
  | { readonly type: 'remove'; readonly ids: readonly string[] }
  | { readonly type: 'replace-all' };

/** A removed stroke and where it was, so it can be put back in the same place. */
export interface IndexedSpatialStroke {
  readonly stroke: SpatialStroke;
  readonly index: number;
}

/**
 * The 3D scene's strokes in creation order. Every edit emits exactly one change event; edits go
 * through commands so they can be undone (except `replaceAll`, used when a drawing is loaded).
 */
export class SpatialDocument {
  private list: SpatialStroke[] = [];
  private readonly listeners = new Set<(change: SpatialChange) => void>();
  private points = 0;

  get strokes(): readonly SpatialStroke[] {
    return this.list;
  }

  get strokeCount(): number {
    return this.list.length;
  }

  get pointCount(): number {
    return this.points;
  }

  has(id: string): boolean {
    return this.list.some((stroke) => stroke.id === id);
  }

  append(stroke: SpatialStroke): void {
    this.list = [...this.list, stroke];
    this.points += stroke.points.length;
    this.emit({ type: 'add', strokes: [stroke] });
  }

  /** Re-inserts removed strokes at their recorded indices (ascending, so each index is valid). */
  insert(entries: readonly IndexedSpatialStroke[]): void {
    if (entries.length === 0) {
      return;
    }
    const list = [...this.list];
    const sorted = [...entries].sort((a, b) => a.index - b.index);
    for (const { stroke, index } of sorted) {
      list.splice(Math.min(index, list.length), 0, stroke);
      this.points += stroke.points.length;
    }
    this.list = list;
    this.emit({ type: 'add', strokes: sorted.map((entry) => entry.stroke) });
  }

  /** Removes strokes by id, returning them with their indices (unknown ids are ignored). */
  remove(ids: readonly string[]): IndexedSpatialStroke[] {
    const wanted = new Set(ids);
    const removed: IndexedSpatialStroke[] = [];
    const kept: SpatialStroke[] = [];
    this.list.forEach((stroke, index) => {
      if (wanted.has(stroke.id)) {
        removed.push({ stroke, index });
        this.points -= stroke.points.length;
      } else {
        kept.push(stroke);
      }
    });
    if (removed.length > 0) {
      this.list = kept;
      this.emit({ type: 'remove', ids: removed.map((entry) => entry.stroke.id) });
    }
    return removed;
  }

  replaceAll(strokes: readonly SpatialStroke[]): void {
    this.list = [...strokes];
    this.points = strokes.reduce((sum, stroke) => sum + stroke.points.length, 0);
    this.emit({ type: 'replace-all' });
  }

  subscribe(listener: (change: SpatialChange) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(change: SpatialChange): void {
    for (const listener of this.listeners) {
      listener(change);
    }
  }
}

export class AddSpatialStrokeCommand implements Command<SpatialDocument> {
  readonly label = 'Draw 3D stroke';
  private readonly stroke: SpatialStroke;

  constructor(stroke: SpatialStroke) {
    this.stroke = stroke;
  }

  apply(document: SpatialDocument): void {
    document.append(this.stroke);
  }

  revert(document: SpatialDocument): void {
    document.remove([this.stroke.id]);
  }
}

/** Deletes strokes (erasing, clearing); undo puts the same objects back in their places. */
export class DeleteSpatialStrokesCommand implements Command<SpatialDocument> {
  readonly label: string;
  private readonly ids: readonly string[];
  private removed: IndexedSpatialStroke[] = [];

  constructor(ids: readonly string[], label: string) {
    this.ids = ids;
    this.label = label;
  }

  apply(document: SpatialDocument): void {
    this.removed = document.remove(this.ids);
  }

  revert(document: SpatialDocument): void {
    document.insert(this.removed);
  }
}
