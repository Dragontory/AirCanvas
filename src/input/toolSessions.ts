import type { DrawingEngine } from '../engine/drawingEngine';
import { findTopmostStrokeAt, isSelectable, strokeIntersectsPolygon } from '../engine/geometry';
import { shapeFromDrag, transformShape } from '../engine/shapes';
import type { ShapeKind, Stroke, StrokePoint, StrokeStyle } from '../engine/types';
import { clamp } from '../math/scalar';
import { applySimilarity, invertSimilarity, type Similarity } from '../math/similarity';
import { distance, lerp, type Vec2 } from '../math/vec2';
import type { ScreenRect } from '../render/canvasRenderer';
import { isShapeTool, type EraserMode, type ToolId } from '../state/tools';

/**
 * Tool sessions: what a press does with each tool, from press to release, independent of the
 * input device. Mouse, pen and touch (`canvasInput.ts`) and hand gestures (`handInput.ts`) both
 * drive these, so a pinch behaves exactly like a mouse press with the same tool.
 */

/** Hit-test slack around strokes, in screen pixels (constant regardless of zoom). */
export const HIT_TOLERANCE_PX = 6;
/** Travel before a press becomes a drag (move or marquee), in screen pixels. */
export const DRAG_THRESHOLD_PX = 3;
const MAX_ERASER_SAMPLES_PER_SEGMENT = 256;

export interface ViewController {
  getView(): Similarity;
  panBy(dx: number, dy: number): void;
  zoomBy(factor: number, anchor: Vec2): void;
  rotateBy(delta: number, anchor: Vec2): void;
}

export type InteractionKind = 'draw' | 'shape' | 'pan' | 'select' | 'move' | 'marquee' | 'erase';

/** One input sample from any device. */
export interface InputSample {
  /** Position relative to the canvas element's top-left corner, in CSS pixels. */
  readonly local: Vec2;
  /** Time on the `performance.now()` clock, in milliseconds. */
  readonly time: number;
  /** Normalised pressure in [0, 1]. */
  readonly pressure: number;
}

export interface Modifiers {
  readonly shift: boolean;
  readonly alt: boolean;
}

export const NO_MODIFIERS: Modifiers = { shift: false, alt: false };

/** One interaction from press to release. */
export interface ToolSession {
  readonly kind: InteractionKind;
  /** Samples since the previous call, oldest first. Never empty. */
  move(samples: readonly InputSample[], modifiers: Modifiers): void;
  /** Shift/Alt changed without movement (shapes update their constraints live). */
  modifiers?(modifiers: Modifiers): void;
  end(): void;
  cancel(): void;
}

export interface ToolSessionContext {
  readonly engine: DrawingEngine;
  readonly view: ViewController;
  readonly onStrokeCommitted?: (stroke: Stroke) => void;
  readonly onMarqueeChange?: (rect: ScreenRect | null) => void;
  /** A select session became a move (so the device adapter can update its cursor). */
  readonly onKindChange?: (kind: InteractionKind) => void;
}

export interface ToolSessionStart {
  readonly tool: ToolId;
  /** The style for styled tools; null for select and hand. */
  readonly style: StrokeStyle | null;
  readonly eraserMode: EraserMode;
  readonly sample: InputSample;
  readonly modifiers: Modifiers;
}

/** Converts a `performance.now()`-based time to Unix epoch milliseconds. */
export function timeToEpoch(time: number): number {
  return Math.round(performance.timeOrigin + time);
}

/** Normalised rectangle spanned by two corners. */
export function rectFromCorners(a: Vec2, b: Vec2): ScreenRect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

function rectCorners(rect: ScreenRect): Vec2[] {
  return [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y },
    { x: rect.x + rect.width, y: rect.y + rect.height },
    { x: rect.x, y: rect.y + rect.height },
  ];
}

/** Points every `step` units along segment ab (excluding a, including b). */
function sampleSegment(a: Vec2, b: Vec2, step: number): Vec2[] {
  const count = clamp(Math.ceil(distance(a, b) / step), 1, MAX_ERASER_SAMPLES_PER_SEGMENT);
  return Array.from({ length: count }, (_, index) => lerp(a, b, (index + 1) / count));
}

/**
 * Starts the session for `start.tool` at `start.sample`. Returns null when the tool cannot act
 * (a styled tool without a style).
 */
export function startToolSession(
  context: ToolSessionContext,
  start: ToolSessionStart,
): ToolSession | null {
  const { engine, view, onStrokeCommitted, onMarqueeChange, onKindChange } = context;
  const toWorld = (local: Vec2): Vec2 => applySimilarity(invertSimilarity(view.getView()), local);
  const toScreen = (world: Vec2): Vec2 => applySimilarity(view.getView(), world);
  const hitTolerance = (): number => HIT_TOLERANCE_PX / view.getView().scale;
  const commit = (stroke: Stroke | null): void => {
    if (stroke !== null) {
      onStrokeCommitted?.(stroke);
    }
  };
  const last = <T>(items: readonly T[]): T => items[items.length - 1]!;

  const startFreehand = (sample: InputSample, style: StrokeStyle): ToolSession => {
    const origin = sample.time;
    const point = (input: InputSample): StrokePoint => {
      const world = toWorld(input.local);
      return {
        x: world.x,
        y: world.y,
        t: Math.max(0, input.time - origin),
        pressure: input.pressure,
      };
    };
    engine.beginStroke(style, point(sample), timeToEpoch(sample.time));
    return {
      kind: 'draw',
      move: (samples) => {
        for (const input of samples) {
          engine.addPoint(point(input));
        }
      },
      end: () => {
        commit(engine.endStroke());
      },
      cancel: () => {
        engine.cancelStroke();
      },
    };
  };

  const startShape = (
    sample: InputSample,
    modifiers: Modifiers,
    kind: ShapeKind,
    style: StrokeStyle,
  ): ToolSession => {
    // The anchor is stored in world space so it stays put if the view changes mid-drag, but the
    // drag itself is evaluated in screen space: rectangles stay aligned with the screen and
    // Shift-snapping uses on-screen angles even when the canvas is rotated.
    const anchor = toWorld(sample.local);
    const origin = sample.time;
    let current = sample.local;
    let { shift, alt } = modifiers;
    let elapsed = 0;
    const build = () =>
      transformShape(
        shapeFromDrag(kind, toScreen(anchor), current, { constrain: shift, fromCenter: alt }),
        invertSimilarity(view.getView()),
      );
    engine.beginShape(style, build(), timeToEpoch(sample.time));
    return {
      kind: 'shape',
      move: (samples, next) => {
        const latest = last(samples);
        current = latest.local;
        ({ shift, alt } = next);
        elapsed = Math.max(0, latest.time - origin);
        engine.updateShape(build(), elapsed);
      },
      modifiers: (next) => {
        ({ shift, alt } = next);
        engine.updateShape(build(), elapsed);
      },
      end: () => {
        if (distance(toScreen(anchor), current) < DRAG_THRESHOLD_PX) {
          engine.cancelStroke(); // a click, not a drag
        } else {
          commit(engine.endStroke());
        }
      },
      cancel: () => {
        engine.cancelStroke();
      },
    };
  };

  const startPan = (local: Vec2): ToolSession => {
    let previous = local;
    return {
      kind: 'pan',
      move: (samples) => {
        const position = last(samples).local;
        view.panBy(position.x - previous.x, position.y - previous.y);
        previous = position;
      },
      end: () => undefined,
      cancel: () => undefined,
    };
  };

  const startMove = (local: Vec2): ToolSession => {
    const startWorld = toWorld(local);
    let moving = false;
    return {
      kind: 'select',
      move: (samples) => {
        const position = last(samples).local;
        if (!moving) {
          if (distance(position, local) < DRAG_THRESHOLD_PX || !engine.beginMove()) {
            return;
          }
          moving = true;
          onKindChange?.('move');
        }
        const world = toWorld(position);
        engine.updateMove(world.x - startWorld.x, world.y - startWorld.y);
      },
      end: () => {
        if (moving) {
          engine.endMove();
        }
      },
      cancel: () => {
        if (moving) {
          engine.cancelTransient();
        }
      },
    };
  };

  const startMarquee = (local: Vec2, additive: boolean): ToolSession => {
    const initial = new Set(engine.selection);
    const base = additive ? initial : new Set<string>();
    let rect: ScreenRect | null = null;
    return {
      kind: 'marquee',
      move: (samples) => {
        const position = last(samples).local;
        if (rect === null && distance(position, local) < DRAG_THRESHOLD_PX) {
          return;
        }
        rect = rectFromCorners(local, position);
        onMarqueeChange?.(rect);
        // The screen rectangle becomes a (possibly rotated) quadrilateral in world space.
        const polygon = rectCorners(rect).map(toWorld);
        const ids = new Set(base);
        for (const stroke of engine.document.strokes) {
          if (isSelectable(stroke) && strokeIntersectsPolygon(stroke, polygon)) {
            ids.add(stroke.id);
          }
        }
        engine.setSelection(ids);
      },
      end: () => {
        if (rect === null && !additive) {
          engine.clearSelection(); // click on empty canvas
        }
        onMarqueeChange?.(null);
      },
      cancel: () => {
        engine.setSelection(initial);
        onMarqueeChange?.(null);
      },
    };
  };

  const startSelect = (local: Vec2, additive: boolean): ToolSession => {
    const hit = findTopmostStrokeAt(engine.document.strokes, toWorld(local), hitTolerance());
    if (hit === null) {
      return startMarquee(local, additive);
    }
    if (additive) {
      const next = new Set(engine.selection);
      if (next.has(hit.id)) {
        next.delete(hit.id);
      } else {
        next.add(hit.id);
      }
      engine.setSelection(next);
    } else if (!engine.selection.has(hit.id)) {
      engine.setSelection([hit.id]);
    }
    return startMove(local);
  };

  const startStrokeErase = (local: Vec2, style: StrokeStyle): ToolSession => {
    const radius = style.width / 2;
    const step = Math.max(radius / 2, 0.5);
    let previous = toWorld(local);
    engine.beginStrokeErase();
    engine.eraseStrokesNear([previous], radius);
    return {
      kind: 'erase',
      move: (samples) => {
        for (const input of samples) {
          const world = toWorld(input.local);
          // Sample the path between samples so fast sweeps cannot skip over thin strokes.
          engine.eraseStrokesNear(sampleSegment(previous, world, step), radius);
          previous = world;
        }
      },
      end: () => {
        engine.endStrokeErase();
      },
      cancel: () => {
        engine.cancelTransient();
      },
    };
  };

  const { tool, style, sample, modifiers } = start;
  if (tool === 'hand') {
    return startPan(sample.local);
  }
  if (tool === 'select') {
    return startSelect(sample.local, modifiers.shift);
  }
  if (style === null) {
    return null;
  }
  if (isShapeTool(tool)) {
    return startShape(sample, modifiers, tool, style);
  }
  if (tool === 'eraser' && start.eraserMode === 'stroke') {
    return startStrokeErase(sample.local, style);
  }
  return startFreehand(sample, style);
}
