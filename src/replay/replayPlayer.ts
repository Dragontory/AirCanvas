import type { DocumentContents } from '../engine/document';
import { DrawingEngine, type ActiveStroke } from '../engine/drawingEngine';
import { applyTimelineOp, type TimelineCause } from '../engine/timeline';
import type { Stroke, StrokePoint } from '../engine/types';
import { createLiveValue, type LiveValue } from '../state/liveValue';
import { stepsUntil, type ReplayScript, type ReplayStep } from './replayScript';

/** A document checkpoint is kept every this many steps, so seeking never replays everything. */
export const CHECKPOINT_INTERVAL = 64;
/** How long (replay ms) a change other than drawing is named on screen. */
export const CAPTION_MS = 1400;
/** The cursor stays at the end of a stroke this long (replay ms) before it hides. */
export const CURSOR_LINGER_MS = 350;

export interface ReplayCursor {
  /** World coordinates. */
  readonly x: number;
  readonly y: number;
  readonly color: string;
  readonly width: number;
  readonly brush: Stroke['brush'];
}

export interface ReplayFrame {
  readonly time: number;
  readonly cursor: ReplayCursor | null;
  /** What just happened, when it is not plain drawing ("Undo · Draw stroke", "Hide layer"…). */
  readonly caption: string | null;
}

/** "Undo · Draw stroke", "Redo · Move", or the label of an ordinary edit. */
export function captionFor(cause: TimelineCause): string {
  switch (cause.kind) {
    case 'undo':
      return `Undo · ${cause.label}`;
    case 'redo':
      return `Redo · ${cause.label}`;
    case 'do':
      return cause.label;
  }
}

/**
 * Plays a replay script on its own `DrawingEngine`, which a `CanvasRenderer` can draw like the
 * real canvas (layers, erasers, opacity and visibility included). The original drawing is never
 * touched: the player has no reference to it, only to the timeline's immutable strokes.
 *
 * `seek(time)` puts the engine in the state of that moment: all changes up to it applied and the
 * stroke being drawn shown sample by sample. Seeking forward applies changes incrementally;
 * seeking backward restores the nearest checkpoint and replays from there.
 */
export class ReplayPlayer {
  readonly engine = new DrawingEngine();
  readonly frame: LiveValue<ReplayFrame>;
  readonly script: ReplayScript;

  private applied = 0;
  private readonly checkpoints: { readonly index: number; readonly contents: DocumentContents }[];

  constructor(script: ReplayScript) {
    this.script = script;
    this.load(script.start);
    this.checkpoints = [{ index: 0, contents: script.start }];
    this.frame = createLiveValue<ReplayFrame>({ time: 0, cursor: null, caption: null });
  }

  get duration(): number {
    return this.script.duration;
  }

  get time(): number {
    return this.frame.get().time;
  }

  /** Number of changes applied so far. */
  get appliedSteps(): number {
    return this.applied;
  }

  seek(time: number): void {
    const clamped = Math.min(Math.max(0, time), this.script.duration);
    const target = stepsUntil(this.script, clamped);
    if (target < this.applied || target - this.applied > CHECKPOINT_INTERVAL * 2) {
      const checkpoint = this.checkpointBefore(target);
      if (target < this.applied || checkpoint.index > this.applied) {
        this.load(checkpoint.contents);
        this.applied = checkpoint.index;
      }
    }
    this.engine.timeline.suspend(() => {
      while (this.applied < target) {
        this.apply(this.script.steps[this.applied]!);
        this.applied += 1;
        if (
          this.applied % CHECKPOINT_INTERVAL === 0 &&
          this.checkpoints.at(-1)!.index < this.applied
        ) {
          this.checkpoints.push({ index: this.applied, contents: this.engine.contents });
        }
      }
    });
    const cursor = this.updatePreview(clamped);
    this.frame.set({ time: clamped, cursor, caption: this.captionAt(clamped) });
  }

  dispose(): void {
    this.engine.setPreviewStroke(null);
  }

  private load(contents: DocumentContents): void {
    this.engine.setPreviewStroke(null);
    this.engine.timeline.suspend(() => {
      this.engine.document.replaceContents(contents);
    });
  }

  private checkpointBefore(index: number) {
    let best = this.checkpoints[0]!;
    for (const checkpoint of this.checkpoints) {
      if (checkpoint.index <= index && checkpoint.index > best.index) {
        best = checkpoint;
      }
    }
    return best;
  }

  private apply(step: ReplayStep): void {
    if (step.op.kind === 'add') {
      // Draw on the stroke's own layer, so the renderer adds it to that layer's cache.
      this.engine.setActiveLayer(step.op.stroke.layerId);
    }
    applyTimelineOp(this.engine.document, step.op);
  }

  /** Shows the stroke being drawn at `time` (if any) and returns the cursor. */
  private updatePreview(time: number): ReplayCursor | null {
    const next = this.script.steps[this.applied];
    if (
      next !== undefined &&
      next.drawFrom !== null &&
      next.op.kind === 'add' &&
      time >= next.drawFrom
    ) {
      const stroke = next.op.stroke;
      this.engine.setActiveLayer(stroke.layerId);
      const elapsed = time - next.drawFrom;
      const partial = partialStroke(stroke, elapsed, next.at - next.drawFrom);
      this.engine.setPreviewStroke(partial.stroke);
      return cursorAt(stroke, partial.tip);
    }
    this.engine.setPreviewStroke(null);
    const previous = this.script.steps[this.applied - 1];
    if (
      previous?.drawFrom !== null &&
      previous !== undefined &&
      previous.op.kind === 'add' &&
      time - previous.at <= CURSOR_LINGER_MS
    ) {
      const stroke = previous.op.stroke;
      return cursorAt(stroke, stroke.points.at(-1) ?? null);
    }
    return null;
  }

  private captionAt(time: number): string | null {
    for (let index = this.applied - 1; index >= 0; index -= 1) {
      const step = this.script.steps[index]!;
      if (time - step.at > CAPTION_MS) {
        return null;
      }
      if (step.drawFrom === null) {
        return captionFor(step.cause);
      }
    }
    return null;
  }
}

function cursorAt(stroke: Stroke, tip: { x: number; y: number } | null): ReplayCursor | null {
  return tip === null
    ? null
    : { x: tip.x, y: tip.y, color: stroke.color, width: stroke.width, brush: stroke.brush };
}

/**
 * The part of a stroke drawn `elapsed` ms after it started. Freehand strokes reveal the samples
 * recorded by then (their own timestamps). Shapes, whose drag is not recorded, reveal their
 * outline evenly over `span` and become the exact shape when the step is applied.
 */
export function partialStroke(
  stroke: Stroke,
  elapsed: number,
  span: number,
): { stroke: ActiveStroke; tip: StrokePoint | null } {
  const style = {
    brush: stroke.brush,
    color: stroke.color,
    width: stroke.width,
    opacity: stroke.opacity,
  };
  let count: number;
  if (stroke.shape === undefined) {
    count = 0;
    while (count < stroke.points.length && stroke.points[count]!.t <= elapsed) {
      count += 1;
    }
  } else {
    const fraction = span <= 0 ? 1 : Math.min(1, Math.max(0, elapsed / span));
    count = Math.round(fraction * stroke.points.length);
  }
  const points = stroke.points.slice(0, Math.max(1, count));
  return { stroke: { style, points }, tip: points.at(-1) ?? null };
}
