import { boundsIntersect, boundsOfPoints, expandBounds, type Bounds } from '../math/bounds';
import type { Vec2 } from '../math/vec2';
import {
  AddLayerCommand,
  AddStrokeCommand,
  ClearCanvasCommand,
  DeleteLayerCommand,
  DeleteStrokesCommand,
  EditLayerCommand,
  MoveLayerCommand,
  MoveStrokesCommand,
  ReplaceStrokeCommand,
} from './commands';
import { DrawingDocument, type DocumentChange, type DocumentContents } from './document';
import {
  contentBounds,
  findTopmostStrokeAt,
  hitTestStroke,
  isSelectable,
  strokeBounds,
} from './geometry';
import { CommandHistory, DEFAULT_HISTORY_LIMIT } from './history';
import { TimelineRecorder, type Timeline } from './timeline';
import { createId } from './ids';
import { isDegenerateShape, ShapeBuilder, shapeOutline } from './shapes';
import { DEFAULT_MIN_POINT_DISTANCE, StrokeBuilder } from './strokeBuilder';
import {
  createLayer,
  DEFAULT_LAYER,
  MAX_LAYER_NAME_LENGTH,
  MAX_LAYERS,
  type Layer,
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
  /** Layers in stacking order (bottom first). The array changes identity on every change. */
  readonly layers: readonly Layer[];
  readonly activeLayerId: string;
}

/** Why new strokes cannot go on the active layer right now. */
export type DrawBlock = 'locked' | 'hidden';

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
  readonly minPointDistance?: number;
  readonly historyLimit?: number;
  /** Wall clock for the edit timeline (defaults to `Date.now`). */
  readonly now?: () => number;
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
  /** Every change to the document, with times and causes, for replay (`engine/timeline.ts`). */
  readonly timeline: TimelineRecorder;

  private active: StrokeBuilder | ShapeBuilder | null = null;
  /** A stroke shown as if being drawn, without a builder (replay). */
  private preview: ActiveStroke | null = null;
  private selected: ReadonlySet<string> = EMPTY_SELECTION;
  private transientEdit: TransientEdit | null = null;
  private suppression = 0;
  private snapshot: EngineSnapshot;
  private readonly snapshotListeners = new Set<() => void>();
  private readonly liveListeners = new Set<() => void>();
  private readonly generateId: () => string;
  private currentLayerId = DEFAULT_LAYER.id;
  /** Stacking index of the active layer when last seen, to pick a neighbour if it disappears. */
  private currentLayerIndex = 0;
  /** Layer the in-progress stroke will be committed to. */
  private strokeLayerId = DEFAULT_LAYER.id;
  private editableCache: { version: number; strokes: readonly Stroke[] } | null = null;
  private readonly minPointDistance: number;
  /** While > 0, snapshot refreshes are deferred so subscribers only see consistent end states. */
  private batchDepth = 0;

  constructor(options: DrawingEngineOptions = {}) {
    this.generateId = options.createId ?? createId;
    this.minPointDistance = options.minPointDistance ?? DEFAULT_MIN_POINT_DISTANCE;
    this.history = new CommandHistory(this.document, options.historyLimit ?? DEFAULT_HISTORY_LIMIT);
    this.timeline = new TimelineRecorder(
      this.document,
      options.now === undefined ? {} : { now: options.now },
    );
    this.history.setRunObserver(this.timeline);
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
    return this.active ?? this.preview;
  }

  /**
   * Shows `stroke` as the stroke being drawn on the active layer, without recording anything
   * (replay draws strokes sample by sample this way). Null removes it.
   */
  setPreviewStroke(stroke: ActiveStroke | null): void {
    if (stroke === this.preview) {
      return;
    }
    this.preview = stroke;
    this.emitLive();
  }

  get isDrawing(): boolean {
    return this.active !== null;
  }

  /**
   * Starts a freehand stroke on the active layer. If another stroke is somehow still open (e.g.
   * a lost pointer-up event), it is committed first so input is never silently discarded.
   * Returns false, and starts nothing, while the active layer is locked or hidden.
   */
  beginStroke(style: StrokeStyle, firstPoint: StrokePoint, startedAt: number): boolean {
    return this.batched(() => {
      this.endStroke();
      this.cancelTransient();
      if (this.drawBlock !== null) {
        return false;
      }
      const builder = new StrokeBuilder(style, startedAt, this.minPointDistance);
      builder.add(firstPoint);
      this.active = builder;
      this.strokeLayerId = this.currentLayerId;
      this.emitLive();
      return true;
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
  beginShape(style: StrokeStyle, shape: ShapeDescriptor, startedAt: number): boolean {
    return this.batched(() => {
      this.endStroke();
      this.cancelTransient();
      if (this.drawBlock !== null) {
        return false;
      }
      this.active = new ShapeBuilder(style, shape, startedAt);
      this.strokeLayerId = this.currentLayerId;
      this.emitLive();
      return true;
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
      const stroke = active.build(this.generateId(), this.strokeLayerId);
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

  /** Whether {@link clear} would remove anything (strokes on unlocked layers). */
  canClear(): boolean {
    return this.document.strokes.some((stroke) => !this.isLockedLayer(stroke.layerId));
  }

  /**
   * Removes all strokes on unlocked layers as a single undoable edit. Returns false if there was
   * nothing to clear.
   */
  clear(): boolean {
    return this.batched(() => {
      this.finishInteractions();
      if (!this.canClear()) {
        return false;
      }
      this.history.execute(new ClearCanvasCommand());
      return true;
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Layers
  // ---------------------------------------------------------------------------------------------

  get layers(): readonly Layer[] {
    return this.document.layers;
  }

  get activeLayerId(): string {
    return this.currentLayerId;
  }

  get activeLayer(): Layer {
    return this.document.getLayer(this.currentLayerId) ?? this.document.layers[0]!;
  }

  /** Why the active layer cannot take new strokes, or `null` if it can. */
  get drawBlock(): DrawBlock | null {
    const layer = this.activeLayer;
    return layer.locked ? 'locked' : !layer.visible ? 'hidden' : null;
  }

  /** Visible and unlocked layers accept selection, erasing and moving. */
  isEditableLayer(id: string): boolean {
    const layer = this.document.getLayer(id);
    return layer !== undefined && layer.visible && !layer.locked;
  }

  /** Strokes that can be selected, moved or stroke-erased, in paint order. Cached per change. */
  editableStrokes(): readonly Stroke[] {
    const version = this.document.version;
    if (this.editableCache?.version !== version) {
      const editable = new Set(
        this.document.layers.filter((layer) => layer.visible && !layer.locked).map((l) => l.id),
      );
      this.editableCache = {
        version,
        strokes: this.document.strokes.filter(
          (stroke) => isSelectable(stroke) && editable.has(stroke.layerId),
        ),
      };
    }
    return this.editableCache.strokes;
  }

  /** Bounds of the ink on visible layers (eraser cuts excluded), or `null` if there is none. */
  visibleBounds(): Bounds | null {
    const hidden = new Set(this.document.layers.filter((l) => !l.visible).map((l) => l.id));
    return contentBounds(
      hidden.size === 0
        ? this.document.strokes
        : this.document.strokes.filter((stroke) => !hidden.has(stroke.layerId)),
    );
  }

  /** The topmost editable stroke within `tolerance` world units of `point`. */
  strokeAt(point: Vec2, tolerance: number): Stroke | null {
    return findTopmostStrokeAt(this.editableStrokes(), point, tolerance);
  }

  /** Makes a layer the target for new strokes. Commits an in-progress stroke first. */
  setActiveLayer(id: string): boolean {
    if (this.document.getLayer(id) === undefined) {
      return false;
    }
    if (id === this.currentLayerId) {
      return true;
    }
    this.batched(() => {
      this.endStroke();
      this.currentLayerId = id;
      this.currentLayerIndex = this.document.layerIndex(id);
      this.emitLive();
    });
    return true;
  }

  /** A default name that is not in use: "Layer N" with N one more than the highest so far. */
  nextLayerName(): string {
    let highest = 0;
    for (const layer of this.document.layers) {
      const match = /^Layer (\d+)$/.exec(layer.name);
      highest = Math.max(highest, match === null ? 0 : Number(match[1]));
    }
    return `Layer ${Math.max(highest, this.document.layers.length) + 1}`;
  }

  /**
   * Adds a layer directly above the active one and makes it active (undoable). Returns the new
   * layer, or null when the document already has {@link MAX_LAYERS} layers.
   */
  addLayer(name?: string): Layer | null {
    if (this.document.layers.length >= MAX_LAYERS) {
      return null;
    }
    return this.batched(() => {
      this.finishInteractions();
      const layer = createLayer(
        `layer-${this.generateId()}`,
        sanitizeLayerName(name ?? '') ?? this.nextLayerName(),
      );
      const index = this.document.layerIndex(this.currentLayerId) + 1;
      this.history.execute(new AddLayerCommand(layer, index));
      this.setActiveLayer(layer.id);
      return layer;
    });
  }

  /**
   * Deletes a layer and its strokes (undoable). The last remaining layer and locked layers
   * cannot be deleted. The layer below becomes active if the active layer was deleted.
   */
  deleteLayer(id: string = this.currentLayerId): boolean {
    const layer = this.document.getLayer(id);
    if (layer === undefined || layer.locked || this.document.layers.length <= 1) {
      return false;
    }
    this.batched(() => {
      this.finishInteractions();
      this.history.execute(new DeleteLayerCommand(id));
    });
    return true;
  }

  /** Renames a layer (undoable). Whitespace is collapsed; an empty name is rejected. */
  renameLayer(id: string, name: string): boolean {
    const layer = this.document.getLayer(id);
    const cleaned = sanitizeLayerName(name);
    if (layer === undefined || cleaned === null) {
      return false;
    }
    if (cleaned !== layer.name) {
      this.batched(() => {
        this.history.execute(new EditLayerCommand(id, { name: cleaned }));
      });
    }
    return true;
  }

  /** Sets a layer's opacity (undoable; a slider drag undoes as one step). */
  setLayerOpacity(id: string, opacity: number): boolean {
    const layer = this.document.getLayer(id);
    if (layer === undefined || !Number.isFinite(opacity)) {
      return false;
    }
    const clamped = Math.min(1, Math.max(0, opacity));
    if (clamped !== layer.opacity) {
      this.batched(() => {
        this.history.execute(new EditLayerCommand(id, { opacity: clamped }));
      });
    }
    return true;
  }

  /** Moves a layer to `index` in the stacking order, 0 being the bottom (undoable). */
  moveLayer(id: string, index: number): boolean {
    const from = this.document.layerIndex(id);
    if (from < 0 || !Number.isInteger(index) || index < 0 || index >= this.layers.length) {
      return false;
    }
    if (index !== from) {
      this.batched(() => {
        this.finishInteractions();
        this.history.execute(new MoveLayerCommand(id, index));
      });
    }
    return true;
  }

  /**
   * Shows or hides a layer. Visibility and locking are view state rather than edits, so they are
   * not recorded in the undo history (they are saved with the project).
   */
  setLayerVisible(id: string, visible: boolean): boolean {
    return this.updateLayerState(id, { visible });
  }

  /** Locks or unlocks a layer: locked layers cannot be drawn on, erased, selected or deleted. */
  setLayerLocked(id: string, locked: boolean): boolean {
    return this.updateLayerState(id, { locked });
  }

  // ---------------------------------------------------------------------------------------------
  // Whole-document operations
  // ---------------------------------------------------------------------------------------------

  /**
   * Replaces the document (opening a project). The undo history is forgotten: undoing past a
   * load would mix two drawings. The edit timeline continues `timeline` when given (a drawing
   * saved with one), otherwise it starts again from `contents`.
   */
  loadContents(contents: DocumentContents, activeLayerId?: string, timeline?: Timeline): void {
    this.batched(() => {
      this.cancelStroke();
      this.cancelTransient();
      this.selected = EMPTY_SELECTION;
      this.timeline.suspend(() => {
        this.document.replaceContents(contents);
      });
      if (timeline === undefined) {
        this.timeline.reset({ layers: this.document.layers, strokes: this.document.strokes });
      } else {
        this.timeline.load(timeline, this.contents);
      }
      const active =
        activeLayerId !== undefined && this.document.getLayer(activeLayerId) !== undefined
          ? activeLayerId
          : this.document.layers.at(-1)!.id;
      this.currentLayerId = active;
      this.currentLayerIndex = this.document.layerIndex(active);
      this.history.reset();
      this.emitLive();
    });
  }

  /** Starts an empty document with a single default layer. */
  resetDocument(): void {
    this.loadContents({ layers: [DEFAULT_LAYER], strokes: [] }, DEFAULT_LAYER.id);
  }

  /** The document's layers and strokes (for saving and exporting). */
  get contents(): DocumentContents {
    return { layers: this.document.layers, strokes: this.document.strokes };
  }

  // ---------------------------------------------------------------------------------------------
  // Selection
  // ---------------------------------------------------------------------------------------------

  get selection(): ReadonlySet<string> {
    return this.selected;
  }

  /**
   * Replaces the selection. Unknown ids, eraser strokes and strokes on hidden or locked layers
   * are ignored.
   */
  setSelection(ids: Iterable<string>): void {
    const next = new Set<string>();
    for (const id of ids) {
      const stroke = this.document.getStroke(id);
      if (stroke !== undefined && this.isEditable(stroke)) {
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

  /** Selects every editable stroke (on visible, unlocked layers). */
  selectAll(): void {
    this.setSelection(this.editableStrokes().map((stroke) => stroke.id));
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

  /**
   * Replaces a freehand stroke with an exact shape (shape recognition), keeping its id, layer,
   * style and start time; the outline takes the stroke's duration as its timestamp. One undoable
   * step, labelled e.g. "Convert to circle". Refused (false) while a stroke or a move is in
   * progress, for erasers and shapes, for strokes on locked or hidden layers, and for strokes
   * that no longer exist.
   */
  convertToShape(id: string, shape: ShapeDescriptor, label: string): boolean {
    return this.batched(() => {
      const stroke = this.document.getStroke(id);
      if (
        stroke === undefined ||
        stroke.shape !== undefined ||
        stroke.brush === 'eraser' ||
        this.isDrawing ||
        this.transientEdit !== null ||
        !this.isEditableLayer(stroke.layerId) ||
        isDegenerateShape(shape)
      ) {
        return false;
      }
      const duration = stroke.points[stroke.points.length - 1]?.t ?? 0;
      const replacement: Stroke = {
        ...stroke,
        points: shapeOutline(shape).map(({ x, y }) => ({ x, y, t: duration, pressure: 0.5 })),
        shape,
      };
      this.history.execute(
        new ReplaceStrokeCommand(stroke, replacement, `Convert to ${label.toLowerCase()}`),
      );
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
        this.isEditable(stroke) &&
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
    if (change.kind === 'layers' || change.kind === 'replace-all') {
      this.ensureActiveLayer();
    }
    if (
      change.kind === 'remove' ||
      change.kind === 'remove-many' ||
      change.kind === 'replace-all' ||
      change.kind === 'layers'
    ) {
      // Strokes removed by undo, delete or clear, or whose layer was hidden or locked, can no
      // longer be selected.
      const remaining = [...this.selected].filter((id) => {
        const stroke = this.document.getStroke(id);
        return stroke !== undefined && this.isEditable(stroke);
      });
      if (remaining.length !== this.selected.size) {
        this.selected = remaining.length === 0 ? EMPTY_SELECTION : new Set(remaining);
        const edit = this.transientEdit;
        if (edit !== null && [...edit.ids].some((id) => !this.selected.has(id))) {
          this.setTransient(null, true);
        }
        this.emitLive();
      }
    }
    this.refreshSnapshot();
  };

  /** Keeps the active layer valid when layers are removed (delete, undo of add, load). */
  private ensureActiveLayer(): void {
    const layers = this.document.layers;
    const index = this.document.layerIndex(this.currentLayerId);
    if (index >= 0) {
      this.currentLayerIndex = index;
      return;
    }
    // The layer below the removed one takes over; the bottom layer if it was the bottom.
    const fallback = layers[Math.max(0, Math.min(this.currentLayerIndex - 1, layers.length - 1))];
    this.currentLayerId = fallback?.id ?? DEFAULT_LAYER.id;
    this.currentLayerIndex = Math.max(0, layers.indexOf(fallback!));
    this.emitLive();
  }

  private isLockedLayer(id: string): boolean {
    return this.document.getLayer(id)?.locked ?? false;
  }

  private isEditable(stroke: Stroke): boolean {
    return isSelectable(stroke) && this.isEditableLayer(stroke.layerId);
  }

  private updateLayerState(
    id: string,
    change: Partial<Pick<Layer, 'visible' | 'locked'>>,
  ): boolean {
    const layer = this.document.getLayer(id);
    if (layer === undefined) {
      return false;
    }
    if (
      (change.visible ?? layer.visible) !== layer.visible ||
      (change.locked ?? layer.locked) !== layer.locked
    ) {
      this.batched(() => {
        if (id === this.strokeLayerId) {
          this.endStroke();
        }
        const label =
          change.visible !== undefined && change.visible !== layer.visible
            ? change.visible
              ? 'Show layer'
              : 'Hide layer'
            : change.locked === true
              ? 'Lock layer'
              : 'Unlock layer';
        this.timeline.record({ kind: 'do', label }, () => {
          this.document.updateLayer({ ...layer, ...change });
        });
      });
    }
    return true;
  }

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
      layers: this.document.layers,
      activeLayerId: this.currentLayerId,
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

/** Collapses whitespace and caps the length; returns null for an empty name. */
export function sanitizeLayerName(name: string): string | null {
  const cleaned = name.replace(/\s+/g, ' ').trim().slice(0, MAX_LAYER_NAME_LENGTH).trim();
  return cleaned.length > 0 ? cleaned : null;
}
