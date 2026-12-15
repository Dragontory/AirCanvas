import type { DocumentContents, IndexedStroke } from '../engine/document';
import {
  checkTimeline,
  MAX_TIMELINE_EVENTS,
  type Timeline,
  type TimelineCause,
  type TimelineEvent,
  type TimelineOp,
} from '../engine/timeline';
import type { Layer, Stroke } from '../engine/types';

/**
 * The edit timeline in project files (format version 4). See `docs/project-format.md`.
 *
 * Strokes are not repeated: a reference is either the id of a stroke in the drawing's `strokes`
 * (when the timeline refers to that very version) or an index into the timeline's own `strokes`
 * list, which holds only versions that are no longer in the drawing (erased, undone, moved
 * since, or replaced by a shape).
 */

export type StrokeRef = string | number;

export interface ProjectFileTimelineEvent {
  /** Milliseconds since `origin`. */
  readonly t: number;
  /** `undo` or `redo`; absent for an ordinary edit. */
  readonly c?: 'undo' | 'redo';
  /** The edit's label ("Draw stroke", "Hide layer"…). */
  readonly l: string;
  readonly op: TimelineOp['kind'];
  readonly s?: StrokeRef | readonly StrokeRef[];
  readonly i?: number | readonly number[];
  readonly ids?: readonly string[];
  readonly dx?: number;
  readonly dy?: number;
  readonly layers?: readonly Layer[];
}

export interface ProjectFileTimeline {
  /** Wall-clock time (ms since the epoch) that event times count from. */
  readonly origin: number;
  readonly start: { readonly layers: readonly Layer[]; readonly strokes: readonly StrokeRef[] };
  readonly strokes: readonly unknown[];
  readonly events: readonly ProjectFileTimelineEvent[];
}

const round = (value: number, digits: number): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const encodeLayer = (layer: Layer): Layer => ({
  id: layer.id,
  name: layer.name,
  visible: layer.visible,
  locked: layer.locked,
  opacity: round(layer.opacity, 3),
});

/** Encodes a timeline against the drawing's final strokes (`finalStrokes`). */
export function encodeTimeline<S>(
  timeline: Timeline,
  finalStrokes: readonly Stroke[],
  encodeStroke: (stroke: Stroke) => S,
): ProjectFileTimeline {
  const refs = new Map<Stroke, StrokeRef>();
  for (const stroke of finalStrokes) {
    refs.set(stroke, stroke.id);
  }
  const archive: S[] = [];
  const ref = (stroke: Stroke): StrokeRef => {
    let found = refs.get(stroke);
    if (found === undefined) {
      found = archive.length;
      archive.push(encodeStroke(stroke));
      refs.set(stroke, found);
    }
    return found;
  };
  const origin = timeline.events[0]?.time ?? 0;
  const events = timeline.events.map((event): ProjectFileTimelineEvent => {
    const head = {
      t: Math.max(0, Math.round(event.time - origin)),
      ...(event.cause.kind === 'do' ? {} : { c: event.cause.kind }),
      l: event.cause.label,
      op: event.op.kind,
    };
    const op = event.op;
    switch (op.kind) {
      case 'add':
        return { ...head, s: ref(op.stroke), i: op.index };
      case 'restore':
        return {
          ...head,
          s: op.entries.map((entry) => ref(entry.stroke)),
          i: op.entries.map((entry) => entry.index),
        };
      case 'remove':
        return { ...head, ids: op.ids };
      case 'move':
        return { ...head, ids: op.ids, dx: round(op.dx, 2), dy: round(op.dy, 2) };
      case 'replace':
        return { ...head, s: op.strokes.map(ref) };
      case 'layers':
        return { ...head, layers: op.layers.map(encodeLayer) };
    }
  });
  return {
    origin,
    start: {
      layers: timeline.start.layers.map(encodeLayer),
      strokes: timeline.start.strokes.map(ref),
    },
    strokes: archive,
    events,
  };
}

/** Serialises an encoded timeline with one archived stroke and one event per line. */
export function serializeTimeline(file: ProjectFileTimeline, indent: string): string {
  const inner = `${indent}  `;
  const list = (items: readonly unknown[]): string =>
    items.length === 0
      ? '[]'
      : `[\n${items.map((item) => `${inner}  ${JSON.stringify(item)}`).join(',\n')}\n${inner}]`;
  return (
    `{\n${inner}"origin": ${file.origin},\n` +
    `${inner}"start": ${JSON.stringify(file.start)},\n` +
    `${inner}"strokes": ${list(file.strokes)},\n` +
    `${inner}"events": ${list(file.events)}\n${indent}}`
  );
}

export interface TimelineReadContext {
  /** The drawing as read from the file. */
  readonly contents: DocumentContents;
  /** Samples the archived strokes may still add (the file's overall limit). */
  readonly pointBudget: number;
  readonly maxStrokes: number;
  /** Reads one stored stroke against a set of known layer ids, or reports why it cannot. */
  readonly readStroke: (
    value: unknown,
    path: string,
    layerIds: ReadonlySet<string>,
  ) => { stroke: Stroke | null; problem: string | null };
  /** Reads a layer list, or reports why it cannot. */
  readonly readLayers: (value: unknown, path: string) => Layer[] | string;
}

export type TimelineReadResult =
  | { readonly timeline: Timeline; readonly note: null }
  | { readonly timeline: null; readonly note: string | null };

class TimelineProblem extends Error {}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * Reads a stored timeline. It is auxiliary data: any problem drops the timeline with a note
 * (replay then follows the stroke order) instead of refusing the drawing. A timeline that does
 * not lead to the stored drawing is dropped the same way.
 */
export function readTimeline(value: unknown, context: TimelineReadContext): TimelineReadResult {
  if (value === undefined || value === null) {
    return { timeline: null, note: null };
  }
  try {
    const timeline = parseTimeline(value, context);
    const mismatch = checkTimeline(timeline, context.contents);
    if (mismatch !== null) {
      throw new TimelineProblem(`it does not lead to the saved drawing (${mismatch})`);
    }
    return { timeline, note: null };
  } catch (error) {
    if (!(error instanceof TimelineProblem)) {
      throw error;
    }
    return {
      timeline: null,
      note:
        `The drawing's edit history could not be used (${error.message}). ` +
        'Replay shows its strokes in the order they were drawn.',
    };
  }
}

function parseTimeline(value: unknown, context: TimelineReadContext): Timeline {
  const fail = (message: string): never => {
    throw new TimelineProblem(message);
  };
  if (!isObject(value)) {
    return fail('expected an object');
  }
  const { origin, start, strokes, events } = value;
  if (!finite(origin) || origin < 0) {
    return fail('origin: expected a timestamp');
  }
  if (!isObject(start) || !Array.isArray(start.strokes)) {
    return fail('start: expected { layers, strokes }');
  }
  if (!Array.isArray(strokes) || !Array.isArray(events)) {
    return fail('expected lists of strokes and events');
  }
  if (events.length > MAX_TIMELINE_EVENTS) {
    return fail(`more than ${MAX_TIMELINE_EVENTS} events`);
  }
  if (strokes.length > context.maxStrokes) {
    return fail(`more than ${context.maxStrokes} stored strokes`);
  }

  const readLayerList = (raw: unknown, path: string): Layer[] => {
    const result = context.readLayers(raw, path);
    return typeof result === 'string' ? fail(result) : result;
  };
  const startLayers = readLayerList(start.layers, 'start.layers');

  // Archived strokes may belong to layers that were deleted since: accept any layer the
  // timeline ever had.
  const layerIds = new Set<string>(context.contents.layers.map((layer) => layer.id));
  for (const layer of startLayers) {
    layerIds.add(layer.id);
  }
  const eventLayers = new Map<number, Layer[]>();
  events.forEach((event: unknown, index) => {
    if (isObject(event) && event.op === 'layers') {
      const layers = readLayerList(event.layers, `events[${index}].layers`);
      eventLayers.set(index, layers);
      for (const layer of layers) {
        layerIds.add(layer.id);
      }
    }
  });

  const archive: Stroke[] = [];
  let points = 0;
  strokes.forEach((raw: unknown, index) => {
    const { stroke, problem } = context.readStroke(raw, `strokes[${index}]`, layerIds);
    if (stroke === null) {
      return fail(problem ?? `strokes[${index}] could not be read`);
    }
    points += stroke.points.length;
    if (points > context.pointBudget) {
      return fail('too many samples');
    }
    archive.push(stroke);
  });

  const finalById = new Map(context.contents.strokes.map((stroke) => [stroke.id, stroke]));
  const resolve = (ref: unknown, path: string): Stroke => {
    if (typeof ref === 'string') {
      return finalById.get(ref) ?? fail(`${path}: no stroke ${JSON.stringify(ref)} in the drawing`);
    }
    if (typeof ref === 'number' && Number.isInteger(ref)) {
      return archive[ref] ?? fail(`${path}: no stored stroke ${ref}`);
    }
    return fail(`${path}: expected a stroke id or index`);
  };
  const resolveList = (refs: unknown, path: string): Stroke[] =>
    Array.isArray(refs)
      ? refs.map((ref: unknown, index) => resolve(ref, `${path}[${index}]`))
      : fail(`${path}: expected a list`);
  const indexList = (raw: unknown, length: number, path: string): number[] =>
    Array.isArray(raw) &&
    raw.length === length &&
    raw.every((index) => Number.isInteger(index) && (index as number) >= 0)
      ? (raw as number[])
      : fail(`${path}: expected ${length} positions`);
  const idList = (raw: unknown, path: string): string[] =>
    Array.isArray(raw) && raw.every((id) => typeof id === 'string')
      ? raw
      : fail(`${path}: expected a list of stroke ids`);

  let previous = 0;
  const parsed = events.map((raw: unknown, index): TimelineEvent => {
    const path = `events[${index}]`;
    if (!isObject(raw)) {
      return fail(`${path}: expected an object`);
    }
    if (!finite(raw.t) || raw.t < previous) {
      return fail(`${path}.t: expected a time not before the previous event`);
    }
    previous = raw.t;
    const kind = raw.c === undefined ? 'do' : raw.c;
    if (kind !== 'do' && kind !== 'undo' && kind !== 'redo') {
      return fail(`${path}.c: expected "undo" or "redo"`);
    }
    if (typeof raw.l !== 'string') {
      return fail(`${path}.l: expected a label`);
    }
    const cause: TimelineCause = { kind, label: raw.l.slice(0, 80) };
    let op: TimelineOp;
    switch (raw.op) {
      case 'add':
        if (!Number.isInteger(raw.i) || (raw.i as number) < 0) {
          return fail(`${path}.i: expected a position`);
        }
        op = { kind: 'add', stroke: resolve(raw.s, `${path}.s`), index: raw.i as number };
        break;
      case 'restore': {
        const restored = resolveList(raw.s, `${path}.s`);
        const indices = indexList(raw.i, restored.length, `${path}.i`);
        op = {
          kind: 'restore',
          entries: restored.map((stroke, n): IndexedStroke => ({ stroke, index: indices[n]! })),
        };
        break;
      }
      case 'remove':
        op = { kind: 'remove', ids: idList(raw.ids, `${path}.ids`) };
        break;
      case 'move':
        if (!finite(raw.dx) || !finite(raw.dy)) {
          return fail(`${path}: expected dx and dy`);
        }
        op = { kind: 'move', ids: idList(raw.ids, `${path}.ids`), dx: raw.dx, dy: raw.dy };
        break;
      case 'replace':
        op = { kind: 'replace', strokes: resolveList(raw.s, `${path}.s`) };
        break;
      case 'layers':
        op = { kind: 'layers', layers: eventLayers.get(index)! };
        break;
      default:
        return fail(`${path}.op: unknown change ${JSON.stringify(raw.op)}`);
    }
    return { time: origin + raw.t, cause, op };
  });

  return {
    start: {
      layers: startLayers,
      strokes: resolveList(start.strokes, 'start.strokes'),
    },
    events: parsed,
  };
}
