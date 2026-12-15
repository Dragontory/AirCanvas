import type { DocumentContents } from '../engine/document';
import { strokeBounds } from '../engine/geometry';
import type { Timeline, TimelineCause, TimelineOp } from '../engine/timeline';
import type { Stroke } from '../engine/types';
import { unionBounds, type Bounds } from '../math/bounds';

/**
 * A replay script: the timeline's changes placed on the replay clock. Pure data, built once when
 * a replay opens; `ReplayPlayer` applies it. See `docs/replay.md`.
 *
 * Timing. A drawn stroke plays over the time it took to draw, sample by sample (sample times are
 * stored with every stroke). Pauses between actions are kept or shortened:
 *
 * - with **skip idle time**, every pause longer than {@link IDLE_SKIP_MS} lasts exactly that long;
 * - without it, pauses keep their real length up to {@link MAX_PAUSE_MS} (longer breaks, e.g.
 *   between sessions on different days, are shortened to that).
 *
 * Real time maps to replay time piecewise-linearly: inside periods of activity one real
 * millisecond is one replay millisecond, so strokes keep their real speed at 1×.
 */

export const IDLE_SKIP_MS = 500;
export const MAX_PAUSE_MS = 30_000;
/** Empty canvas shown before the first change. */
export const LEAD_IN_MS = 400;
/** The finished drawing stays on screen this long at the end. */
export const HOLD_END_MS = 1500;

/** Playback speeds offered by the replay controls. */
export const REPLAY_SPEEDS = [0.5, 1, 2, 4, 8, 16] as const;

/** 83 400 ms → "1:23". */
export function formatReplayTime(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export interface ReplayStep {
  /** Replay time (ms) at which the change is applied. */
  readonly at: number;
  /** For a stroke being drawn: replay time of its first sample (its samples follow from there). */
  readonly drawFrom: number | null;
  readonly cause: TimelineCause;
  readonly op: TimelineOp;
}

export interface ReplayScript {
  readonly start: DocumentContents;
  readonly steps: readonly ReplayStep[];
  /** Total replay length (ms), including the lead-in and the final hold. */
  readonly duration: number;
  /** Everything that is ever on the canvas (erasers excluded), for framing the replay. */
  readonly bounds: Bounds | null;
  /**
   * Strokes that existed before the timeline began recording (drawings saved before version 4)
   * are replayed in drawing order without their erasing, undoing or layer changes.
   */
  readonly reconstructedStrokes: number;
}

export interface ReplayOptions {
  readonly skipIdle: boolean;
}

/** How long drawing a stroke took (ms): its last sample's time. */
export function strokeDuration(stroke: Stroke): number {
  return Math.max(0, stroke.points.at(-1)?.t ?? 0);
}

function drawLabel(stroke: Stroke): string {
  if (stroke.brush === 'eraser') {
    return 'Erase';
  }
  return stroke.shape === undefined ? 'Draw stroke' : 'Draw shape';
}

interface RawStep {
  readonly time: number;
  readonly duration: number;
  readonly cause: TimelineCause;
  readonly op: TimelineOp;
}

const isDrawing = (step: { cause: TimelineCause; op: TimelineOp }): boolean =>
  step.cause.kind === 'do' && step.op.kind === 'add';

export function buildReplayScript(timeline: Timeline, options: ReplayOptions): ReplayScript {
  const raw: RawStep[] = [];
  let last = -Infinity;
  // Strokes from before recording: drawn in paint order, at the times they were drawn.
  const reconstructed = timeline.start.strokes;
  reconstructed.forEach((stroke, index) => {
    const duration = strokeDuration(stroke);
    const time = Math.max(stroke.startedAt + duration, last);
    last = time;
    raw.push({
      time,
      duration,
      cause: { kind: 'do', label: drawLabel(stroke) },
      op: { kind: 'add', stroke, index },
    });
  });
  for (const event of timeline.events) {
    const time = Math.max(event.time, last);
    last = time;
    const duration =
      isDrawing(event) && event.op.kind === 'add' ? strokeDuration(event.op.stroke) : 0;
    raw.push({ time, duration, cause: event.cause, op: event.op });
  }

  const map = timeMapping(raw, options);
  const steps = raw.map((step): ReplayStep => {
    const at = map(step.time);
    return {
      at,
      drawFrom: isDrawing(step) ? Math.max(0, map(step.time - step.duration)) : null,
      cause: step.cause,
      op: step.op,
    };
  });
  const end = steps.at(-1)?.at ?? LEAD_IN_MS;
  return {
    start: { layers: timeline.start.layers, strokes: [] },
    steps,
    duration: end + HOLD_END_MS,
    bounds: scriptBounds(raw),
    reconstructedStrokes: reconstructed.length,
  };
}

/**
 * Real time → replay time. Activity intervals ([start, end] of each stroke, instants for other
 * changes) are merged into blocks that keep their length; the pauses between blocks are
 * shortened as described above.
 */
function timeMapping(steps: readonly RawStep[], options: ReplayOptions): (time: number) => number {
  const intervals = steps
    .map((step) => [step.time - step.duration, step.time] as const)
    .sort((a, b) => a[0] - b[0]);
  const blocks: { start: number; end: number; replayStart: number }[] = [];
  const maxPause = options.skipIdle ? IDLE_SKIP_MS : MAX_PAUSE_MS;
  for (const [start, end] of intervals) {
    const previous = blocks.at(-1);
    if (previous !== undefined && start <= previous.end) {
      previous.end = Math.max(previous.end, end);
      continue;
    }
    const replayStart =
      previous === undefined
        ? LEAD_IN_MS
        : previous.replayStart +
          (previous.end - previous.start) +
          Math.min(start - previous.end, maxPause);
    blocks.push({ start, end, replayStart });
  }
  return (time) => {
    // Binary search for the last block starting at or before `time`.
    let low = 0;
    let high = blocks.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (blocks[middle]!.start <= time) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    const block = blocks[low];
    if (block === undefined) {
      return LEAD_IN_MS;
    }
    return block.replayStart + Math.min(Math.max(0, time - block.start), block.end - block.start);
  };
}

function scriptBounds(steps: readonly RawStep[]): Bounds | null {
  let bounds: Bounds | null = null;
  const include = (stroke: Stroke, dx = 0, dy = 0): void => {
    if (stroke.brush === 'eraser') {
      return;
    }
    const box = strokeBounds(stroke);
    const moved = {
      minX: box.minX + dx,
      minY: box.minY + dy,
      maxX: box.maxX + dx,
      maxY: box.maxY + dy,
    };
    bounds = bounds === null ? moved : unionBounds(bounds, moved);
  };
  // Moves are applied to whatever version of a stroke was last seen.
  const latest = new Map<string, Stroke>();
  const offsets = new Map<string, { dx: number; dy: number }>();
  for (const { op } of steps) {
    switch (op.kind) {
      case 'add':
        latest.set(op.stroke.id, op.stroke);
        offsets.delete(op.stroke.id);
        include(op.stroke);
        break;
      case 'restore':
        for (const { stroke } of op.entries) {
          latest.set(stroke.id, stroke);
          offsets.delete(stroke.id);
          include(stroke);
        }
        break;
      case 'replace':
        for (const stroke of op.strokes) {
          latest.set(stroke.id, stroke);
          offsets.delete(stroke.id);
          include(stroke);
        }
        break;
      case 'move':
        for (const id of op.ids) {
          const stroke = latest.get(id);
          if (stroke !== undefined) {
            const offset = offsets.get(id) ?? { dx: 0, dy: 0 };
            const next = { dx: offset.dx + op.dx, dy: offset.dy + op.dy };
            offsets.set(id, next);
            include(stroke, next.dx, next.dy);
          }
        }
        break;
      case 'remove':
      case 'layers':
        break;
    }
  }
  return bounds;
}

/** Index of the first step applied after `time` (i.e. the number of steps at or before it). */
export function stepsUntil(script: ReplayScript, time: number): number {
  let low = 0;
  let high = script.steps.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (script.steps[middle]!.at <= time) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}
