import { AddStrokeCommand, ClearCanvasCommand } from './commands';
import { DrawingDocument } from './document';
import { CommandHistory, DEFAULT_HISTORY_LIMIT } from './history';
import { createId } from './ids';
import { DEFAULT_MIN_POINT_DISTANCE, StrokeBuilder } from './strokeBuilder';
import { DEFAULT_LAYER_ID, type Stroke, type StrokePoint, type StrokeStyle } from './types';

/**
 * Immutable summary of engine state for the UI. A new object is created only when a field
 * changes, which makes it directly usable with React's `useSyncExternalStore`.
 */
export interface EngineSnapshot {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undoLabel: string | null;
  readonly redoLabel: string | null;
  readonly strokeCount: number;
  readonly pointCount: number;
  readonly isDrawing: boolean;
}

/** Read-only view of the stroke currently being drawn. */
export interface ActiveStroke {
  readonly style: StrokeStyle;
  readonly points: readonly StrokePoint[];
}

export interface DrawingEngineOptions {
  readonly createId?: () => string;
  readonly layerId?: string;
  readonly minPointDistance?: number;
  readonly historyLimit?: number;
}

/**
 * Facade over the document, the command history and the in-progress stroke.
 *
 * Input sources (pointer today, hand tracking later) call `beginStroke` / `addPoint` /
 * `endStroke`; they never mutate the document directly. Two notification channels are kept
 * separate on purpose:
 *
 * - `subscribe` fires on discrete changes (commit, undo, begin/end). React listens here.
 * - `onLiveStrokeChange` fires for every accepted sample. Only the canvas renderer listens here,
 *   so high-frequency input never causes React re-renders.
 */
export class DrawingEngine {
  readonly document = new DrawingDocument();
  readonly history: CommandHistory;

  private builder: StrokeBuilder | null = null;
  private snapshot: EngineSnapshot;
  private readonly snapshotListeners = new Set<() => void>();
  private readonly liveListeners = new Set<() => void>();
  private readonly generateId: () => string;
  private readonly layerId: string;
  private readonly minPointDistance: number;
  /** While > 0, snapshot refreshes are deferred so subscribers only see consistent end states. */
  private batchDepth = 0;

  constructor(options: DrawingEngineOptions = {}) {
    this.generateId = options.createId ?? createId;
    this.layerId = options.layerId ?? DEFAULT_LAYER_ID;
    this.minPointDistance = options.minPointDistance ?? DEFAULT_MIN_POINT_DISTANCE;
    this.history = new CommandHistory(this.document, options.historyLimit ?? DEFAULT_HISTORY_LIMIT);
    this.snapshot = this.computeSnapshot();
    this.document.subscribe(() => this.refreshSnapshot());
    this.history.subscribe(() => this.refreshSnapshot());
  }

  get activeStroke(): ActiveStroke | null {
    return this.builder;
  }

  get isDrawing(): boolean {
    return this.builder !== null;
  }

  /**
   * Starts a stroke. If another stroke is somehow still open (e.g. a lost pointer-up event),
   * it is committed first so input is never silently discarded.
   */
  beginStroke(style: StrokeStyle, firstPoint: StrokePoint, startedAt: number): void {
    this.batched(() => {
      if (this.builder !== null) {
        this.endStroke();
      }
      this.builder = new StrokeBuilder(style, startedAt, this.minPointDistance);
      this.builder.add(firstPoint);
      this.emitLive();
    });
  }

  /** Appends a sample to the active stroke. Returns false if there is none or it was decimated. */
  addPoint(point: StrokePoint): boolean {
    if (this.builder === null) {
      return false;
    }
    const accepted = this.builder.add(point);
    if (accepted) {
      this.emitLive();
    }
    return accepted;
  }

  /** Commits the active stroke as an undoable command and returns it. */
  endStroke(): Stroke | null {
    const builder = this.builder;
    if (builder === null) {
      return null;
    }
    return this.batched(() => {
      this.builder = null;
      const stroke = builder.build(this.generateId(), this.layerId);
      this.history.execute(new AddStrokeCommand(stroke));
      this.emitLive();
      return stroke;
    });
  }

  /** Discards the active stroke without recording anything. */
  cancelStroke(): void {
    if (this.builder === null) {
      return;
    }
    this.batched(() => {
      this.builder = null;
      this.emitLive();
    });
  }

  /** Undoes the last edit. An in-progress stroke is committed first, so it can be redone. */
  undo(): boolean {
    return this.batched(() => {
      this.endStroke();
      return this.history.undo() !== null;
    });
  }

  redo(): boolean {
    return this.batched(() => {
      this.endStroke();
      return this.history.redo() !== null;
    });
  }

  /** Removes all strokes as a single undoable edit. Returns false if there was nothing to clear. */
  clear(): boolean {
    return this.batched(() => {
      this.endStroke();
      if (this.document.strokeCount === 0) {
        return false;
      }
      this.history.execute(new ClearCanvasCommand());
      return true;
    });
  }

  subscribe = (listener: () => void): (() => void) => {
    this.snapshotListeners.add(listener);
    return () => {
      this.snapshotListeners.delete(listener);
    };
  };

  getSnapshot = (): EngineSnapshot => this.snapshot;

  onLiveStrokeChange(listener: () => void): () => void {
    this.liveListeners.add(listener);
    return () => {
      this.liveListeners.delete(listener);
    };
  }

  /**
   * Runs an operation that may touch both the document and the history, publishing one snapshot
   * at the end. Without this, committing a stroke would briefly expose an inconsistent snapshot
   * (stroke counted, but `canUndo` still false) between the document and history notifications.
   */
  private batched<T>(operation: () => T): T {
    this.batchDepth += 1;
    try {
      return operation();
    } finally {
      this.batchDepth -= 1;
      this.refreshSnapshot();
    }
  }

  private emitLive(): void {
    for (const listener of this.liveListeners) {
      listener();
    }
  }

  private computeSnapshot(): EngineSnapshot {
    return {
      canUndo: this.history.canUndo,
      canRedo: this.history.canRedo,
      undoLabel: this.history.undoLabel,
      redoLabel: this.history.redoLabel,
      strokeCount: this.document.strokeCount,
      pointCount: this.document.pointCount,
      isDrawing: this.builder !== null,
    };
  }

  private refreshSnapshot(): void {
    if (this.batchDepth > 0) {
      return;
    }
    const next = this.computeSnapshot();
    const previous = this.snapshot;
    const unchanged = (Object.keys(next) as (keyof EngineSnapshot)[]).every(
      (key) => next[key] === previous[key],
    );
    if (unchanged) {
      return;
    }
    this.snapshot = next;
    for (const listener of this.snapshotListeners) {
      listener();
    }
  }
}
