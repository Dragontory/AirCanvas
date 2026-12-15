import type { HistoryRunObserver, HistoryStepKind } from './history';
import {
  DrawingDocument,
  type DocumentChange,
  type DocumentContents,
  type IndexedStroke,
} from './document';
import { translateStroke } from './geometry';
import type { Layer, ShapeDescriptor, Stroke } from './types';

/**
 * The edit timeline: every change to the document, in order, with the time it happened and what
 * caused it (drawing, an undo, a layer edit…). A replay rebuilds the drawing from the timeline's
 * start by applying the changes one by one, so erasing, undoing, clearing and layer changes play
 * back exactly as they happened. See `docs/replay.md`.
 *
 * Changes are recorded at the document level (insert, remove, update, layers), not as commands:
 * every path that edits the document is captured by construction, and replaying needs no
 * knowledge of commands. Strokes are referenced, not copied, so the timeline costs little memory
 * beyond strokes the undo history keeps anyway.
 */

export type TimelineCauseKind = HistoryStepKind;

/** Why a change happened: an edit, or the undo or redo of one (with the edit's label). */
export interface TimelineCause {
  readonly kind: TimelineCauseKind;
  readonly label: string;
}

export type TimelineOp =
  /** A stroke added at a position in the paint order (drawn, or put back by undo/redo). */
  | { readonly kind: 'add'; readonly stroke: Stroke; readonly index: number }
  /** Strokes put back at their positions (undoing a deletion). */
  | { readonly kind: 'restore'; readonly entries: readonly IndexedStroke[] }
  | { readonly kind: 'remove'; readonly ids: readonly string[] }
  /** Strokes translated by (dx, dy) world units. */
  | {
      readonly kind: 'move';
      readonly ids: readonly string[];
      readonly dx: number;
      readonly dy: number;
    }
  /** Strokes replaced by new versions with the same ids (e.g. converted to a shape). */
  | { readonly kind: 'replace'; readonly strokes: readonly Stroke[] }
  /** The new layer list (added, deleted, reordered, renamed, hidden, locked, opacity). */
  | { readonly kind: 'layers'; readonly layers: readonly Layer[] };

export interface TimelineEvent {
  /** Wall-clock time in milliseconds since the Unix epoch. */
  readonly time: number;
  readonly cause: TimelineCause;
  readonly op: TimelineOp;
}

export interface Timeline {
  /**
   * The document when recording began: empty for a new drawing, or what was opened when the
   * drawing had no timeline (saved before timelines existed).
   */
  readonly start: DocumentContents;
  readonly events: readonly TimelineEvent[];
}

/** Beyond this many events the oldest tenth is folded into the start (bounded memory). */
export const MAX_TIMELINE_EVENTS = 100_000;

/** Changes made outside any command (should not happen; kept rather than lost). */
const UNKNOWN_CAUSE: TimelineCause = { kind: 'do', label: 'Edit' };

export interface TimelineRecorderOptions {
  /** Wall clock (defaults to `Date.now`). */
  readonly now?: () => number;
  readonly maxEvents?: number;
}

/** Records the changes of one document. Owned by `DrawingEngine`. */
export class TimelineRecorder implements HistoryRunObserver {
  private startContents: DocumentContents;
  private eventList: TimelineEvent[] = [];
  /** The document's strokes as last seen, to tell a move from other updates. */
  private readonly current = new Map<string, Stroke>();
  private readonly causes: TimelineCause[] = [];
  private suspended = 0;
  private lastTime = -Infinity;
  private readonly now: () => number;
  private readonly maxEvents: number;

  constructor(document: DrawingDocument, options: TimelineRecorderOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.maxEvents = Math.max(10, options.maxEvents ?? MAX_TIMELINE_EVENTS);
    this.startContents = { layers: document.layers, strokes: document.strokes };
    this.mirror(document.strokes);
    document.subscribe(this.handleChange);
  }

  /** The recording so far. The event list is a copy: later edits do not change it. */
  get timeline(): Timeline {
    return { start: this.startContents, events: this.eventList.slice() };
  }

  get eventCount(): number {
    return this.eventList.length;
  }

  /** Attributes the document changes made by `action` to `cause` (innermost cause wins). */
  record<T>(cause: TimelineCause, action: () => T): T {
    this.causes.push(cause);
    try {
      return action();
    } finally {
      this.causes.pop();
    }
  }

  begin(kind: HistoryStepKind, label: string): void {
    this.causes.push({ kind, label });
  }

  end(): void {
    this.causes.pop();
  }

  /** Runs `action` without recording its changes (loading a document). */
  suspend(action: () => void): void {
    this.suspended += 1;
    try {
      action();
    } finally {
      this.suspended -= 1;
    }
  }

  /** Starts a new recording from `start` (a new or opened drawing). */
  reset(start: DocumentContents): void {
    this.startContents = start;
    this.eventList = [];
    this.lastTime = -Infinity;
    this.mirror(start.strokes);
  }

  /** Continues a saved recording; `current` is the document it leads to. */
  load(timeline: Timeline, current: DocumentContents): void {
    this.startContents = timeline.start;
    this.eventList = [...timeline.events];
    this.lastTime = timeline.events.at(-1)?.time ?? -Infinity;
    this.mirror(current.strokes);
    this.compact();
  }

  private mirror(strokes: readonly Stroke[]): void {
    this.current.clear();
    for (const stroke of strokes) {
      this.current.set(stroke.id, stroke);
    }
  }

  private readonly handleChange = (change: DocumentChange): void => {
    if (this.suspended > 0) {
      if (change.kind === 'replace-all') {
        this.mirror(change.strokes);
      }
      return;
    }
    switch (change.kind) {
      case 'insert':
        this.current.set(change.stroke.id, change.stroke);
        this.push({ kind: 'add', stroke: change.stroke, index: change.index });
        break;
      case 'insert-many':
        for (const { stroke } of change.entries) {
          this.current.set(stroke.id, stroke);
        }
        this.push({ kind: 'restore', entries: change.entries });
        break;
      case 'remove':
        this.current.delete(change.stroke.id);
        this.push({ kind: 'remove', ids: [change.stroke.id] });
        break;
      case 'remove-many':
        for (const { stroke } of change.entries) {
          this.current.delete(stroke.id);
        }
        this.push({ kind: 'remove', ids: change.entries.map((entry) => entry.stroke.id) });
        break;
      case 'update': {
        const op = describeUpdate(change.strokes, this.current);
        for (const stroke of change.strokes) {
          this.current.set(stroke.id, stroke);
        }
        this.push(op);
        break;
      }
      case 'replace-all': {
        // Clearing everything replaces the list in one change: record it as removing the old
        // strokes and (when there are any) putting the new list in place.
        const removed = [...this.current.keys()];
        this.mirror(change.strokes);
        if (removed.length > 0) {
          this.push({ kind: 'remove', ids: removed });
        }
        if (change.strokes.length > 0) {
          this.push({
            kind: 'restore',
            entries: change.strokes.map((stroke, index) => ({ stroke, index })),
          });
        }
        break;
      }
      case 'layers':
        this.push({ kind: 'layers', layers: change.layers });
        break;
    }
  };

  private push(op: TimelineOp): void {
    // The wall clock can step backwards (clock adjustments); keep the timeline monotonic.
    const time = Math.max(this.now(), this.lastTime);
    this.lastTime = time;
    this.eventList.push({ time, cause: this.causes.at(-1) ?? UNKNOWN_CAUSE, op });
    if (this.eventList.length > this.maxEvents) {
      this.compact();
    }
  }

  /** Folds the oldest events into the start so the timeline stays within its limit. */
  private compact(): void {
    if (this.eventList.length <= this.maxEvents) {
      return;
    }
    const fold = this.eventList.length - Math.floor(this.maxEvents * 0.9);
    const document = new DrawingDocument();
    document.replaceContents(this.startContents);
    for (const event of this.eventList.slice(0, fold)) {
      applyTimelineOp(document, event.op);
    }
    this.startContents = { layers: document.layers, strokes: document.strokes };
    this.eventList = this.eventList.slice(fold);
  }
}

/**
 * An update is recorded as a move when every stroke is its previous version translated by the
 * same offset (exactly as `translateStroke` computes it), otherwise as replacements.
 */
function describeUpdate(
  strokes: readonly Stroke[],
  previous: ReadonlyMap<string, Stroke>,
): TimelineOp {
  const first = strokes[0];
  const before = first === undefined ? undefined : previous.get(first.id);
  const offset = before === undefined || first === undefined ? null : offsetOf(before, first);
  if (offset !== null) {
    const allMoved = strokes.every((stroke) => {
      const old = previous.get(stroke.id);
      return old !== undefined && strokesEqual(translateStroke(old, offset.dx, offset.dy), stroke);
    });
    if (allMoved) {
      return { kind: 'move', ids: strokes.map((stroke) => stroke.id), ...offset };
    }
  }
  return { kind: 'replace', strokes };
}

function offsetOf(before: Stroke, after: Stroke): { dx: number; dy: number } | null {
  const a = before.points[0];
  const b = after.points[0];
  return a === undefined || b === undefined ? null : { dx: b.x - a.x, dy: b.y - a.y };
}

function strokesEqual(a: Stroke, b: Stroke): boolean {
  if (
    a.id !== b.id ||
    a.layerId !== b.layerId ||
    a.brush !== b.brush ||
    a.color !== b.color ||
    a.width !== b.width ||
    a.opacity !== b.opacity ||
    a.startedAt !== b.startedAt ||
    a.points.length !== b.points.length ||
    JSON.stringify(a.shape) !== JSON.stringify(b.shape)
  ) {
    return false;
  }
  return a.points.every((point, index) => {
    const other = b.points[index]!;
    return (
      point.x === other.x &&
      point.y === other.y &&
      point.t === other.t &&
      point.pressure === other.pressure
    );
  });
}

/** Applies one recorded change to a document (replay, verification, compaction). */
export function applyTimelineOp(document: DrawingDocument, op: TimelineOp): void {
  switch (op.kind) {
    case 'add':
      document.insertStroke(op.stroke, Math.min(op.index, document.strokeCount));
      break;
    case 'restore':
      document.insertStrokes(op.entries);
      break;
    case 'remove':
      document.removeStrokes(op.ids);
      break;
    case 'move':
      document.updateStrokes(
        op.ids.map((id) => {
          const stroke = document.getStroke(id);
          if (stroke === undefined) {
            throw new Error(`Stroke ${id} is not in the document`);
          }
          return translateStroke(stroke, op.dx, op.dy);
        }),
      );
      break;
    case 'replace':
      document.updateStrokes(op.strokes);
      break;
    case 'layers':
      document.replaceLayers(op.layers);
      break;
  }
}

/** The document after the first `count` events (all of them by default). Throws if one fails. */
export function timelineContents(
  timeline: Timeline,
  count = timeline.events.length,
): DocumentContents {
  const document = new DrawingDocument();
  document.replaceContents(timeline.start);
  for (const event of timeline.events.slice(0, count)) {
    applyTimelineOp(document, event.op);
  }
  return { layers: document.layers, strokes: document.strokes };
}

/**
 * Coordinates may differ by this much (world units) between a replayed and a saved drawing:
 * files round coordinates and move offsets to 1/100 unit, so a replayed move can land a
 * hundredth away from the saved result.
 */
export const TIMELINE_TOLERANCE = 0.5;

/**
 * Whether the timeline leads to `contents`: same layers, same strokes in the same order, same
 * styles, and coordinates within {@link TIMELINE_TOLERANCE}. A timeline that fails this (damaged
 * or edited file) is not used for replay. Returns the problem, or null when it matches.
 */
export function checkTimeline(timeline: Timeline, contents: DocumentContents): string | null {
  let replayed: DocumentContents;
  try {
    replayed = timelineContents(timeline);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  if (replayed.layers.length !== contents.layers.length) {
    return 'the layers differ';
  }
  for (const [index, layer] of replayed.layers.entries()) {
    const other = contents.layers[index]!;
    if (
      layer.id !== other.id ||
      layer.name !== other.name ||
      layer.visible !== other.visible ||
      layer.locked !== other.locked ||
      Math.abs(layer.opacity - other.opacity) > 0.01
    ) {
      return `layer ${other.id} differs`;
    }
  }
  if (replayed.strokes.length !== contents.strokes.length) {
    return `it leads to ${replayed.strokes.length} strokes instead of ${contents.strokes.length}`;
  }
  for (const [index, stroke] of replayed.strokes.entries()) {
    const other = contents.strokes[index]!;
    if (!strokesClose(stroke, other)) {
      return `stroke ${other.id} differs`;
    }
  }
  return null;
}

function strokesClose(a: Stroke, b: Stroke): boolean {
  if (
    a.id !== b.id ||
    a.layerId !== b.layerId ||
    a.brush !== b.brush ||
    a.color !== b.color ||
    a.points.length !== b.points.length ||
    Math.abs(a.width - b.width) > 0.01 ||
    Math.abs(a.opacity - b.opacity) > 0.01 ||
    (a.shape === undefined) !== (b.shape === undefined)
  ) {
    return false;
  }
  const close = (p: { x: number; y: number }, q: { x: number; y: number }) =>
    Math.abs(p.x - q.x) <= TIMELINE_TOLERANCE && Math.abs(p.y - q.y) <= TIMELINE_TOLERANCE;
  if (a.shape !== undefined && b.shape !== undefined && !shapesClose(a.shape, b.shape, close)) {
    return false;
  }
  return a.points.every((point, index) => close(point, b.points[index]!));
}

function shapesClose(
  a: ShapeDescriptor,
  b: ShapeDescriptor,
  close: (p: { x: number; y: number }, q: { x: number; y: number }) => boolean,
): boolean {
  if (a.kind === 'line' && b.kind === 'line') {
    return close(a.start, b.start) && close(a.end, b.end);
  }
  if (a.kind === 'polygon' && b.kind === 'polygon') {
    return a.points.length === b.points.length && a.points.every((p, i) => close(p, b.points[i]!));
  }
  if ((a.kind === 'rectangle' || a.kind === 'ellipse') && a.kind === b.kind) {
    return (
      close(a.center, b.center) &&
      Math.abs(a.halfWidth - b.halfWidth) <= TIMELINE_TOLERANCE &&
      Math.abs(a.halfHeight - b.halfHeight) <= TIMELINE_TOLERANCE &&
      Math.abs(a.rotation - b.rotation) <= 0.01
    );
  }
  return false;
}
