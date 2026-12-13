import { boundsIntersect, boundsOfPoints, expandBounds } from '../math/bounds';
import type { Vec2 } from '../math/vec2';
import {
  AddStrokeCommand,
  ClearCanvasCommand,
  DeleteStrokesCommand,
  MoveStrokesCommand,
} from './commands';
import { DrawingDocument, type DocumentChange } from './document';
import { hitTestStroke, isSelectable, strokeBounds } from './geometry';
import { CommandHistory, DEFAULT_HISTORY_LIMIT } from './history';
import { createId } from './ids';
import { isDegenerateShape, ShapeBuilder } from './shapes';
import { DEFAULT_MIN_POINT_DISTANCE, StrokeBuilder } from './strokeBuilder';
import {
  DEFAULT_LAYER_ID,
  type ShapeDescriptor,
  type Stroke,
  type StrokePoint,
  type StrokeStyle,
} from './types';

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
  readonly selectionCount: number;
}

/** Read-only view of the stroke currently being drawn (freehand or shape). */
export interface ActiveStroke {
  readonly style: StrokeStyle;
  readonly points: readonly StrokePoint[];
  readonly shape?: ShapeDescriptor;
}

/**
 * An edit in progress that is previewed but not yet in the document:
 * - `move`: selected strokes dragged by (dx, dy) world units;
 * - `erase`: strokes touched by the stroke eraser, pending deletion.
 * The renderer excludes these strokes from its cache and draws them on top each frame.
 */
export type TransientEdit =
  | {
      readonly kind: 'move';
      readonly ids: ReadonlySet<string>;
      readonly dx: number;
      readonly dy: number;
    }
  | { readonly kind: 'erase'; readonly ids: ReadonlySet<string> };

export interface DrawingEngineOptions {
  readonly createId?: () => string;
  readonly layerId?: string;
  readonly minPointDistance?: number;
  readonly historyLimit?: number;
}

const EMPTY_SELECTION: ReadonlySet<string> = new Set();

/**
 * Facade over the document, the command history, the in-progress stroke, the selection and
 * transient edits.
 *
 * Input sources (pointer today, hand tracking later) call this API; they never mutate the
 * document directly. Two notification channels are kept separate on purpose:
 *
 * - `subscribe` fires on discrete changes (commit, undo, selection). React listens here.
 * - `onLiveChange` fires for every accepted sample and every preview update. Only the canvas
 *   renderer listens here, so high-frequency input never causes React re-renders.
 */
export class DrawingEngine {
  readonly document = new DrawingDocument();
  readonly history: CommandHistory;

  private active: StrokeBuilder | ShapeBuilder | null = null;
  private selected: ReadonlySet<string> = EMPTY_SELECTION;
  private transientEdit: TransientEdit | null = null;
  private suppression = 0;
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
    this.document.subscribe(this.handleDocumentChange);
    this.history.subscribe(() => {
      this.refreshSnapshot();
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Drawing
  // ---------------------------------------------------------------------------------------------

  get activeStroke(): ActiveStroke | null {
    return this.active;
  }

  get isDrawing(): boolean {
    return this.active !== null;
  }

  /**
   * Starts a freehand stroke. If another stroke is somehow still open (e.g. a lost pointer-up
   * event), it is committed first so input is never silently discarded.
   */
  beginStroke(style: StrokeStyle, firstPoint: StrokePoint, startedAt: number): void {
    this.batched(() => {
      this.endStroke();
      this.cancelTransient();
      const builder = new StrokeBuilder(style, startedAt, this.minPointDistance);
      builder.add(firstPoint);
      this.active = builder;
      this.emitLive();
    });
  }

  /** Appends a sample to the active freehand stroke. Returns false if none or decimated. */
  addPoint(point: StrokePoint): boolean {
    if (!(this.active instanceof StrokeBuilder)) {
      return false;
    }
    const accepted = this.active.add(point);
    if (accepted) {
      this.emitLive();
    }
    return accepted;
  }

  /** Starts a shape stroke (line, rectangle, ellipse) described in world coordinates. */
  beginShape(style: StrokeStyle, shape: ShapeDescriptor, startedAt: number): void {
    this.batched(() => {
      this.endStroke();
      this.cancelTransient();
      this.active = new ShapeBuilder(style, shape, startedAt);
      this.emitLive();
    });
  }

  /** Updates the in-progress shape (e.g. as the drag continues). */
  updateShape(shape: ShapeDescriptor, elapsedMs: number): void {
    if (this.active instanceof ShapeBuilder) {
      this.active.update(shape, elapsedMs);
      this.emitLive();
    }
  }

  /**
   * Commits the active stroke as an undoable command and returns it. Shapes with no extent are
   * discarded instead (returns null).
   */
  endStroke(): Stroke | null {
    const active = this.active;
    if (active === null) {
      return null;
    }
    if (active instanceof ShapeBuilder && isDegenerateShape(active.shape)) {
      this.cancelStroke();
      return null;
    }
    return this.batched(() => {
      this.active = null;
      const stroke = active.build(this.generateId(), this.layerId);
      this.history.execute(new AddStrokeCommand(stroke));
      this.emitLive();
      return stroke;
    });
  }

  /** Discards the active stroke without recording anything. */
  cancelStroke(): void {
    if (this.active === null) {
      return;
    }
    this.batched(() => {
      this.active = null;
      this.emitLive();
    });
  }

  // ---------------------------------------------------------------------------------------------
  // History
  // ---------------------------------------------------------------------------------------------

  /** Undoes the last edit. An in-progress stroke is committed first, so it can be redone. */
  undo(): boolean {
    return this.batched(() => {
      this.finishInteractions();
      return this.history.undo() !== null;
    });
  }

  redo(): boolean {
    return this.batched(() => {
      this.finishInteractions();
      return this.history.redo() !== null;
    });
  }

  /** Removes all strokes as a single undoable edit. Returns false if there was nothing to clear. */
  clear(): boolean {
    return this.batched(() => {
      this.finishInteractions();
      if (this.document.strokeCount === 0) {
        return false;
      }
      this.history.execute(new ClearCanvasCommand());
      return true;
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Selection
  // ---------------------------------------------------------------------------------------------

  get selection(): ReadonlySet<string> {
    return this.selected;
  }

  /** Replaces the selection. Unknown ids and eraser strokes are ignored. */
  setSelection(ids: Iterable<string>): void {
    const next = new Set<string>();
    for (const id of ids) {
      const stroke = this.document.getStroke(id);
      if (stroke !== undefined && isSelectable(stroke)) {
        next.add(id);
      }
    }
    if (next.size === this.selected.size && [...next].every((id) => this.selected.has(id))) {
      return;
    }
    this.batched(() => {
      this.selected = next.size === 0 ? EMPTY_SELECTION : next;
      this.emitLive();
    });
  }

  clearSelection(): void {
    this.setSelection([]);
  }

  selectAll(): void {
    this.setSelection(this.document.strokes.map((stroke) => stroke.id));
  }

  /** Deletes the selected strokes as one undoable edit. */
  deleteSelection(): boolean {
    return this.batched(() => {
      this.finishInteractions();
      if (this.selected.size === 0) {
        return false;
      }
      this.history.execute(new DeleteStrokesCommand(this.selected));
      return true;
    });
  }

  /** Moves the selection by a fixed offset as one undoable edit (keyboard nudging). */
  nudgeSelection(dx: number, dy: number): boolean {
    return this.batched(() => {
      this.finishInteractions();
      if (this.selected.size === 0 || (dx === 0 && dy === 0)) {
        return false;
      }
      this.history.execute(new MoveStrokesCommand(this.selected, dx, dy));
      return true;
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Transient edits
  // ---------------------------------------------------------------------------------------------

  get transient(): TransientEdit | null {
    return this.transientEdit;
  }

  /**
   * Incremented whenever the set of strokes excluded from the renderer's cache changes, so the
   * renderer can tell a cheap preview update (move offset) from one that needs a cache rebuild.
   */
  get suppressionVersion(): number {
    return this.suppression;
  }

  isSuppressed(id: string): boolean {
    return this.transientEdit?.ids.has(id) ?? false;
  }

  /** Starts dragging the selection. Returns false if nothing is selected. */
  beginMove(): boolean {
    if (this.selected.size === 0) {
      return false;
    }
    this.batched(() => {
      this.endStroke();
      this.setTransient({ kind: 'move', ids: new Set(this.selected), dx: 0, dy: 0 }, true);
    });
    return true;
  }

  updateMove(dx: number, dy: number): void {
    const edit = this.transientEdit;
    if (edit?.kind === 'move') {
      this.setTransient({ ...edit, dx, dy }, false);
    }
  }

  /** Commits the drag as a `MoveStrokesCommand`. Returns true if anything moved. */
  endMove(): boolean {
    const edit = this.transientEdit;
    if (edit?.kind !== 'move') {
      return false;
    }
    return this.batched(() => {
      this.setTransient(null, true);
      if (edit.dx === 0 && edit.dy === 0) {
        return false;
      }
      this.history.execute(new MoveStrokesCommand(edit.ids, edit.dx, edit.dy));
      return true;
    });
  }

  /** Starts a stroke-eraser session (whole strokes are removed on commit). */
  beginStrokeErase(): void {
    this.batched(() => {
      this.endStroke();
      this.setTransient({ kind: 'erase', ids: new Set() }, true);
    });
  }

  /**
   * Marks every selectable stroke within `radius` of any of `points` for deletion.
   * Returns the number of newly marked strokes.
   */
  eraseStrokesNear(points: readonly Vec2[], radius: number): number {
    const edit = this.transientEdit;
    if (edit?.kind !== 'erase') {
      return 0;
    }
    const reach = boundsOfPoints(points);
    if (reach === null) {
      return 0;
    }
    // Cheap bounding-box rejection first: only strokes near the eraser path get exact tests.
    const searchBounds = expandBounds(reach, radius);
    const hit = new Set(edit.ids);
    for (const stroke of this.document.strokes) {
      if (
        !hit.has(stroke.id) &&
        isSelectable(stroke) &&
        boundsIntersect(strokeBounds(stroke), searchBounds) &&
        points.some((point) => hitTestStroke(stroke, point, radius))
      ) {
        hit.add(stroke.id);
      }
    }
    const added = hit.size - edit.ids.size;
    if (added > 0) {
      this.setTransient({ kind: 'erase', ids: hit }, true);
    }
    return added;
  }

  /** Deletes the strokes marked during the session as one undoable edit. */
  endStrokeErase(): boolean {
    const edit = this.transientEdit;
    if (edit?.kind !== 'erase') {
      return false;
    }
    return this.batched(() => {
      this.setTransient(null, true);
      if (edit.ids.size === 0) {
        return false;
      }
      this.history.execute(new DeleteStrokesCommand(edit.ids, 'Erase strokes'));
      return true;
    });
  }

  /** Abandons any move or stroke-erase preview without changing the document. */
  cancelTransient(): void {
    if (this.transientEdit !== null) {
      this.setTransient(null, true);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Subscriptions
  // ---------------------------------------------------------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.snapshotListeners.add(listener);
    return () => {
      this.snapshotListeners.delete(listener);
    };
  };

  getSnapshot = (): EngineSnapshot => this.snapshot;

  /** Fires on every visual change that is not (yet) a document change. */
  onLiveChange(listener: () => void): () => void {
    this.liveListeners.add(listener);
    return () => {
      this.liveListeners.delete(listener);
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------------------------

  private readonly handleDocumentChange = (change: DocumentChange): void => {
    if (
      (change.kind === 'remove' ||
        change.kind === 'remove-many' ||
        change.kind === 'replace-all') &&
      [...this.selected].some((id) => this.document.getStroke(id) === undefined)
    ) {
      // Strokes removed by undo, delete or clear can no longer be selected.
      const remaining = [...this.selected].filter(
        (id) => this.document.getStroke(id) !== undefined,
      );
      this.selected = remaining.length === 0 ? EMPTY_SELECTION : new Set(remaining);
      this.emitLive();
    }
    this.refreshSnapshot();
  };

  private setTransient(edit: TransientEdit | null, idsChanged: boolean): void {
    this.transientEdit = edit;
    if (idsChanged) {
      this.suppression += 1;
    }
    this.emitLive();
  }

  /** Commits an in-progress stroke and abandons previews before a history operation. */
  private finishInteractions(): void {
    this.endStroke();
    this.cancelTransient();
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
      isDrawing: this.active !== null,
      selectionCount: this.selected.size,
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
