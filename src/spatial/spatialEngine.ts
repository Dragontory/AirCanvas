import { createId } from '../engine/ids';
import { CommandHistory, DEFAULT_HISTORY_LIMIT } from '../engine/history';
import { distance3 } from '../math/vec3';
import type { Bounds3 } from './orbitView';
import {
  AddSpatialStrokeCommand,
  DeleteSpatialStrokesCommand,
  SpatialDocument,
} from './spatialDocument';
import { sceneBounds } from './spatialGeometry';
import type { SpatialPoint, SpatialStroke, SpatialStyle } from './types';

/** Samples closer than this to the previous one add nothing to a tube (world units). */
export const MIN_SAMPLE_SPACING = 0.002;

/** What React needs about the 3D scene; reference-stable between discrete changes. */
export interface SpatialSnapshot {
  readonly strokeCount: number;
  readonly pointCount: number;
  readonly isDrawing: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undoLabel: string | null;
  readonly redoLabel: string | null;
}

interface LiveStroke {
  readonly id: string;
  readonly style: SpatialStyle;
  readonly startedAt: number;
  readonly points: SpatialPoint[];
}

export interface SpatialEngineOptions {
  readonly createId?: () => string;
  readonly historyLimit?: number;
}

/**
 * The 3D scene's editing facade, the counterpart of `DrawingEngine` for spatial drawing. It
 * owns the document, the undo history, the stroke being drawn and the strokes marked by the
 * eraser. Like the 2D engine it has two channels: `subscribe`/`getSnapshot` for discrete
 * changes (React), and `onLiveChange` for the stroke in progress and eraser marks (renderer).
 */
export class SpatialEngine {
  readonly document = new SpatialDocument();
  readonly history: CommandHistory<SpatialDocument>;

  private readonly newId: () => string;
  private live: LiveStroke | null = null;
  private marked: ReadonlySet<string> | null = null;
  private snapshot: SpatialSnapshot | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly liveListeners = new Set<() => void>();

  constructor(options: SpatialEngineOptions = {}) {
    this.newId = options.createId ?? createId;
    this.history = new CommandHistory(this.document, options.historyLimit ?? DEFAULT_HISTORY_LIMIT);
  }

  get strokes(): readonly SpatialStroke[] {
    return this.document.strokes;
  }

  get isDrawing(): boolean {
    return this.live !== null;
  }

  /** The stroke being drawn, as it would be committed now. */
  get liveStroke(): SpatialStroke | null {
    const live = this.live;
    return live === null
      ? null
      : { id: live.id, startedAt: live.startedAt, ...live.style, points: live.points };
  }

  /** Strokes the eraser has marked in the current erase gesture (null when not erasing). */
  get erasing(): ReadonlySet<string> | null {
    return this.marked;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): SpatialSnapshot => {
    this.snapshot ??= {
      strokeCount: this.document.strokeCount,
      pointCount: this.document.pointCount,
      isDrawing: this.live !== null,
      canUndo: this.history.canUndo,
      canRedo: this.history.canRedo,
      undoLabel: this.history.undoLabel,
      redoLabel: this.history.redoLabel,
    };
    return this.snapshot;
  };

  onLiveChange(listener: () => void): () => void {
    this.liveListeners.add(listener);
    return () => {
      this.liveListeners.delete(listener);
    };
  }

  beginStroke(style: SpatialStyle, point: SpatialPoint, startedAt: number): void {
    this.endErase(false);
    if (this.live !== null) {
      this.endStroke();
    }
    this.live = { id: this.newId(), style, startedAt, points: [point] };
    this.changed();
    this.liveChanged();
  }

  addPoint(point: SpatialPoint): void {
    const live = this.live;
    if (live === null) {
      return;
    }
    const last = live.points[live.points.length - 1]!;
    if (distance3(last, point) < MIN_SAMPLE_SPACING) {
      return;
    }
    live.points.push({ ...point, t: Math.max(point.t, last.t) });
    this.liveChanged();
  }

  /** Commits the stroke being drawn (one undo step). */
  endStroke(): SpatialStroke | null {
    const stroke = this.liveStroke;
    if (stroke === null) {
      return null;
    }
    this.live = null;
    const committed: SpatialStroke = { ...stroke, points: [...stroke.points] };
    this.history.execute(new AddSpatialStrokeCommand(committed));
    this.changed();
    this.liveChanged();
    return committed;
  }

  cancelStroke(): void {
    if (this.live !== null) {
      this.live = null;
      this.changed();
      this.liveChanged();
    }
  }

  /** Starts an erase gesture; strokes are only removed when it ends. */
  beginErase(): void {
    this.cancelStroke();
    this.marked = new Set();
    this.liveChanged();
  }

  /** Marks strokes for deletion in the current erase gesture. */
  markErase(ids: readonly string[]): void {
    const marked = this.marked;
    if (marked === null) {
      return;
    }
    const fresh = ids.filter((id) => !marked.has(id));
    if (fresh.length > 0) {
      this.marked = new Set([...marked, ...fresh]);
      this.liveChanged();
    }
  }

  /** Ends the erase gesture: deletes the marked strokes (one undo step) unless cancelled. */
  endErase(commit = true): number {
    const marked = this.marked;
    if (marked === null) {
      return 0;
    }
    this.marked = null;
    const ids = commit
      ? this.strokes.filter((stroke) => marked.has(stroke.id)).map((s) => s.id)
      : [];
    if (ids.length > 0) {
      this.history.execute(
        new DeleteSpatialStrokesCommand(
          ids,
          ids.length === 1 ? 'Erase 3D stroke' : 'Erase 3D strokes',
        ),
      );
      this.changed();
    }
    this.liveChanged();
    return ids.length;
  }

  canClear(): boolean {
    return this.document.strokeCount > 0;
  }

  /** Removes every stroke (one undo step). */
  clear(): void {
    if (!this.canClear()) {
      return;
    }
    this.cancelStroke();
    this.endErase(false);
    this.history.execute(
      new DeleteSpatialStrokesCommand(
        this.strokes.map((stroke) => stroke.id),
        'Clear 3D scene',
      ),
    );
    this.changed();
  }

  undo(): void {
    if (this.live !== null || this.marked !== null) {
      return;
    }
    if (this.history.undo() !== null) {
      this.changed();
    }
  }

  redo(): void {
    if (this.live !== null || this.marked !== null) {
      return;
    }
    if (this.history.redo() !== null) {
      this.changed();
    }
  }

  /** Replaces the scene (opening a drawing) and forgets the history. */
  load(strokes: readonly SpatialStroke[]): void {
    this.live = null;
    this.marked = null;
    this.document.replaceAll(strokes);
    this.history.reset();
    this.changed();
    this.liveChanged();
  }

  /** The scene's bounds including tube radii, or null when it is empty. */
  bounds(): Bounds3 | null {
    return sceneBounds(this.strokes);
  }

  private changed(): void {
    this.snapshot = null;
    for (const listener of this.listeners) {
      listener();
    }
  }

  private liveChanged(): void {
    for (const listener of this.liveListeners) {
      listener();
    }
  }
}
