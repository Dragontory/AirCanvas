import type { DrawingEngine } from '../engine/drawingEngine';
import { findTopmostStrokeAt, isSelectable, strokeIntersectsPolygon } from '../engine/geometry';
import { shapeFromDrag, transformShape } from '../engine/shapes';
import type { ShapeKind, Stroke, StrokePoint, StrokeStyle } from '../engine/types';
import { clamp } from '../math/scalar';
import { applySimilarity, invertSimilarity, type Similarity } from '../math/similarity';
import { distance, lerp, type Vec2 } from '../math/vec2';
import type { ScreenRect } from '../render/canvasRenderer';
import { isShapeTool, type EraserMode, type ToolId } from '../state/tools';

/** Pressure recorded for devices that do not measure it (mouse, most touchscreens). */
export const NEUTRAL_PRESSURE = 0.5;
/** Hit-test slack around strokes, in screen pixels (constant regardless of zoom). */
export const HIT_TOLERANCE_PX = 6;
/** Pointer travel before a press becomes a drag (move or marquee), in screen pixels. */
export const DRAG_THRESHOLD_PX = 3;
/** Ctrl/⌘ + wheel: zoom factor per normalised wheel pixel is e^(−0.0035). */
export const WHEEL_ZOOM_SENSITIVITY = 0.0035;
/** Clamp per-event zoom so a fast mouse wheel notch cannot jump more than ~23 %. */
export const MAX_WHEEL_ZOOM_DELTA = 60;
/** Alt + wheel: one standard 100 px wheel notch rotates by 15°. */
export const WHEEL_ROTATION_PER_PIXEL = Math.PI / 12 / 100;
const WHEEL_LINE_HEIGHT = 16;
const MAX_ERASER_SAMPLES_PER_SEGMENT = 256;

export interface ViewController {
  getView(): Similarity;
  panBy(dx: number, dy: number): void;
  zoomBy(factor: number, anchor: Vec2): void;
  rotateBy(delta: number, anchor: Vec2): void;
}

export interface PointerHover {
  /** Position relative to the element's top-left corner, in CSS pixels. */
  readonly local: Vec2;
  /** Position in world (document) coordinates. */
  readonly world: Vec2;
  readonly pointerType: string;
}

export type InteractionKind = 'draw' | 'shape' | 'pan' | 'select' | 'move' | 'marquee' | 'erase';

export interface CanvasInputOptions {
  readonly engine: DrawingEngine;
  readonly view: ViewController;
  /** The tool pointer input acts as; read at the start of every interaction. */
  readonly getTool: () => ToolId;
  /** Read at the start of each stroke, so tool changes never alter a stroke mid-way. */
  readonly getStyle: () => StrokeStyle | null;
  readonly getEraserMode: () => EraserMode;
  readonly onStrokeCommitted?: (stroke: Stroke) => void;
  /** Called on every pointer move over the element, and with `null` when the pointer leaves. */
  readonly onHover?: (hover: PointerHover | null) => void;
  readonly onMarqueeChange?: (rect: ScreenRect | null) => void;
  /** The stroke under the pointer while the select tool is idle (for a hover highlight). */
  readonly onHoverStrokeChange?: (id: string | null) => void;
}

/** One pointer interaction from press to release. */
interface Session {
  readonly kind: InteractionKind;
  move(event: PointerEvent, local: Vec2): void;
  /** Shift/Alt changed without pointer movement (shapes update their constraints live). */
  modifiers?(shift: boolean, alt: boolean): void;
  end(): void;
  cancel(): void;
}

/**
 * Maps a pointer's reported pressure into [0, 1]. Only pens measure pressure; browsers report
 * 0.5 for pressed mice and some pens report 0 for very light contact, so both are normalised.
 */
export function normalizePressure(pointerType: string, pressure: number): number {
  if (pointerType === 'pen' && Number.isFinite(pressure) && pressure > 0) {
    return clamp(pressure, 0, 1);
  }
  return NEUTRAL_PRESSURE;
}

/** Converts a DOM event timestamp (relative to `performance.timeOrigin`) to Unix epoch ms. */
export function eventTimeToEpoch(timeStamp: number): number {
  return Math.round(performance.timeOrigin + timeStamp);
}

export interface WheelInput {
  readonly deltaX: number;
  readonly deltaY: number;
  readonly deltaMode: number;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

export type WheelAction =
  | { readonly kind: 'zoom'; readonly factor: number }
  | { readonly kind: 'rotate'; readonly delta: number }
  | { readonly kind: 'pan'; readonly dx: number; readonly dy: number };

/**
 * Interprets a wheel event.
 *
 * - Ctrl/⌘ + wheel zooms. Browsers also report trackpad pinch as a wheel event with `ctrlKey`
 *   set, so pinch-to-zoom works with the same code. The factor e^(−k·Δ) is multiplicative, so
 *   zooming in and back out by the same wheel distance returns exactly to the start.
 * - Alt + wheel rotates.
 * - Plain wheel (or two-finger trackpad scroll) pans; Shift + mouse wheel pans horizontally.
 *
 * Deltas are first normalised to pixels: `deltaMode` 1 means lines, 2 means pages.
 */
export function interpretWheel(input: WheelInput, pageHeight: number): WheelAction {
  const unit = input.deltaMode === 1 ? WHEEL_LINE_HEIGHT : input.deltaMode === 2 ? pageHeight : 1;
  let dx = input.deltaX * unit;
  let dy = input.deltaY * unit;
  if (input.ctrlKey || input.metaKey) {
    const clamped = clamp(dy, -MAX_WHEEL_ZOOM_DELTA, MAX_WHEEL_ZOOM_DELTA);
    return { kind: 'zoom', factor: Math.exp(-clamped * WHEEL_ZOOM_SENSITIVITY) };
  }
  if (input.altKey) {
    return { kind: 'rotate', delta: (dy !== 0 ? dy : dx) * WHEEL_ROTATION_PER_PIXEL };
  }
  if (input.shiftKey && dx === 0) {
    dx = dy;
    dy = 0;
  }
  // As on a web page, scrolling down reveals what lies below: the content moves up.
  return { kind: 'pan', dx: dx === 0 ? 0 : -dx, dy: dy === 0 ? 0 : -dy };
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

function coalescedEvents(event: PointerEvent): PointerEvent[] {
  const coalesced =
    typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
  return coalesced.length > 0 ? coalesced : [event];
}

/**
 * Connects mouse, pen, touch and wheel input on `element` to the drawing engine and the view.
 *
 * Every press starts one *session* chosen by the active tool (draw, shape, pan, select/move,
 * marquee, stroke erase). Middle-button drags always pan. Sessions receive all moves until
 * release, so tools never interfere with each other mid-gesture.
 *
 * - Pointer capture keeps a session alive when the pointer leaves the element.
 * - Only one pointer is active at a time; additional touches are ignored.
 * - `getCoalescedEvents()` recovers every hardware sample the browser merged into one
 *   `pointermove` (pens and gaming mice report at 120–1000 Hz, far above the frame rate).
 * - Escape cancels the current session; Shift/Alt changes update shapes without moving.
 *
 * The element's `data-interaction` and `data-hover-stroke` attributes reflect the current state
 * so CSS can choose a cursor. Returns a function that detaches everything and commits any
 * stroke in progress.
 */
export function attachCanvasInput(element: HTMLElement, options: CanvasInputOptions): () => void {
  const { engine, view, onStrokeCommitted, onHover, onMarqueeChange, onHoverStrokeChange } =
    options;
  let session: Session | null = null;
  let activePointerId: number | null = null;
  let hoverStrokeId: string | null = null;

  const localOf = (event: { clientX: number; clientY: number }): Vec2 => {
    const rect = element.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const toWorld = (local: Vec2): Vec2 => applySimilarity(invertSimilarity(view.getView()), local);
  const toScreen = (world: Vec2): Vec2 => applySimilarity(view.getView(), world);
  const hitTolerance = (): number => HIT_TOLERANCE_PX / view.getView().scale;

  const setHoverStroke = (id: string | null): void => {
    if (id !== hoverStrokeId) {
      hoverStrokeId = id;
      element.dataset.hoverStroke = String(id !== null);
      onHoverStrokeChange?.(id);
    }
  };

  const commit = (stroke: Stroke | null): void => {
    if (stroke !== null) {
      onStrokeCommitted?.(stroke);
    }
  };

  // --- Sessions --------------------------------------------------------------------------------

  const startFreehand = (event: PointerEvent, local: Vec2, style: StrokeStyle): Session => {
    const origin = event.timeStamp;
    const sample = (source: PointerEvent, position: Vec2): StrokePoint => {
      const world = toWorld(position);
      return {
        x: world.x,
        y: world.y,
        t: Math.max(0, source.timeStamp - origin),
        pressure: normalizePressure(source.pointerType, source.pressure),
      };
    };
    engine.beginStroke(style, sample(event, local), eventTimeToEpoch(event.timeStamp));
    return {
      kind: 'draw',
      move: (moveEvent) => {
        for (const coalesced of coalescedEvents(moveEvent)) {
          engine.addPoint(sample(coalesced, localOf(coalesced)));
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
    event: PointerEvent,
    local: Vec2,
    kind: ShapeKind,
    style: StrokeStyle,
  ): Session => {
    // The anchor is stored in world space so it stays put if the view changes mid-drag, but the
    // drag itself is evaluated in screen space: rectangles stay aligned with the screen and
    // Shift-snapping uses on-screen angles even when the canvas is rotated.
    const anchor = toWorld(local);
    const origin = event.timeStamp;
    let current = local;
    let shift = event.shiftKey;
    let alt = event.altKey;
    let elapsed = 0;
    const build = () =>
      transformShape(
        shapeFromDrag(kind, toScreen(anchor), current, { constrain: shift, fromCenter: alt }),
        invertSimilarity(view.getView()),
      );
    engine.beginShape(style, build(), eventTimeToEpoch(event.timeStamp));
    return {
      kind: 'shape',
      move: (moveEvent, position) => {
        current = position;
        shift = moveEvent.shiftKey;
        alt = moveEvent.altKey;
        elapsed = Math.max(0, moveEvent.timeStamp - origin);
        engine.updateShape(build(), elapsed);
      },
      modifiers: (nextShift, nextAlt) => {
        shift = nextShift;
        alt = nextAlt;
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

  const startPan = (local: Vec2): Session => {
    let last = local;
    return {
      kind: 'pan',
      move: (_event, position) => {
        view.panBy(position.x - last.x, position.y - last.y);
        last = position;
      },
      end: () => undefined,
      cancel: () => undefined,
    };
  };

  const startMove = (local: Vec2): Session => {
    const startWorld = toWorld(local);
    let moving = false;
    return {
      kind: 'select',
      move: (_event, position) => {
        if (!moving) {
          if (distance(position, local) < DRAG_THRESHOLD_PX || !engine.beginMove()) {
            return;
          }
          moving = true;
          element.dataset.interaction = 'move';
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

  const startMarquee = (local: Vec2, additive: boolean): Session => {
    const initial = new Set(engine.selection);
    const base = additive ? initial : new Set<string>();
    let rect: ScreenRect | null = null;
    return {
      kind: 'marquee',
      move: (_event, position) => {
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

  const startSelect = (event: PointerEvent, local: Vec2): Session => {
    const hit = findTopmostStrokeAt(engine.document.strokes, toWorld(local), hitTolerance());
    if (hit === null) {
      return startMarquee(local, event.shiftKey);
    }
    if (event.shiftKey) {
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

  const startStrokeErase = (local: Vec2, style: StrokeStyle): Session => {
    const radius = style.width / 2;
    const step = Math.max(radius / 2, 0.5);
    let last = toWorld(local);
    engine.beginStrokeErase();
    engine.eraseStrokesNear([last], radius);
    return {
      kind: 'erase',
      move: (moveEvent) => {
        for (const coalesced of coalescedEvents(moveEvent)) {
          const world = toWorld(localOf(coalesced));
          // Sample the path between events so fast sweeps cannot skip over thin strokes.
          engine.eraseStrokesNear(sampleSegment(last, world, step), radius);
          last = world;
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

  const createSession = (event: PointerEvent, local: Vec2, tool: ToolId): Session | null => {
    if (tool === 'hand') {
      return startPan(local);
    }
    if (tool === 'select') {
      return startSelect(event, local);
    }
    const style = options.getStyle();
    if (style === null) {
      return null;
    }
    if (isShapeTool(tool)) {
      return startShape(event, local, tool, style);
    }
    if (tool === 'eraser' && options.getEraserMode() === 'stroke') {
      return startStrokeErase(local, style);
    }
    return startFreehand(event, local, style);
  };

  // --- Event handlers --------------------------------------------------------------------------

  const finish = (pointerId: number): void => {
    if (pointerId !== activePointerId || session === null) {
      return;
    }
    const ending = session;
    session = null;
    activePointerId = null;
    delete element.dataset.interaction;
    ending.end();
  };

  const cancelSession = (): void => {
    const cancelling = session;
    const pointerId = activePointerId;
    if (cancelling === null) {
      return;
    }
    session = null;
    activePointerId = null;
    delete element.dataset.interaction;
    cancelling.cancel();
    if (pointerId !== null) {
      try {
        element.releasePointerCapture(pointerId);
      } catch {
        // Already released (or capture unsupported); nothing to undo.
      }
    }
  };

  const handlePointerDown = (event: PointerEvent): void => {
    if (session !== null || !event.isPrimary) {
      return;
    }
    const middle = event.pointerType === 'mouse' && event.button === 1;
    if (event.pointerType === 'mouse' && event.button !== 0 && !middle) {
      return;
    }
    event.preventDefault();
    // Pointer-down is prevented, so focus would otherwise stay on e.g. a toolbar button, where
    // Space would press the button instead of panning.
    if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }
    const local = localOf(event);
    const next = createSession(event, local, middle ? 'hand' : options.getTool());
    if (next === null) {
      return;
    }
    try {
      element.setPointerCapture(event.pointerId);
    } catch {
      // Capture can fail if the pointer is already gone; the session still works without it.
    }
    session = next;
    activePointerId = event.pointerId;
    element.dataset.interaction = next.kind;
    setHoverStroke(null);
  };

  const handlePointerMove = (event: PointerEvent): void => {
    const local = localOf(event);
    onHover?.({ local, world: toWorld(local), pointerType: event.pointerType });
    if (session !== null) {
      if (event.pointerId === activePointerId) {
        session.move(event, local);
      }
      return;
    }
    setHoverStroke(
      options.getTool() === 'select' && event.pointerType !== 'touch'
        ? (findTopmostStrokeAt(engine.document.strokes, toWorld(local), hitTolerance())?.id ?? null)
        : null,
    );
  };

  const handlePointerEnd = (event: PointerEvent): void => {
    finish(event.pointerId);
  };

  const handlePointerLeave = (): void => {
    if (session === null) {
      onHover?.(null);
      setHoverStroke(null);
    }
  };

  const handleWheel = (event: WheelEvent): void => {
    // Also stops the browser's own page zoom on Ctrl + wheel.
    event.preventDefault();
    const action = interpretWheel(event, element.clientHeight);
    const anchor = localOf(event);
    if (action.kind === 'zoom') {
      view.zoomBy(action.factor, anchor);
    } else if (action.kind === 'rotate') {
      view.rotateBy(action.delta, anchor);
    } else {
      view.panBy(action.dx, action.dy);
    }
  };

  const handleMouseDown = (event: MouseEvent): void => {
    if (event.button === 1) {
      event.preventDefault(); // no autoscroll widget on middle-button pan
    }
  };

  // Capture phase on window: runs before the global shortcut handler, which skips events whose
  // default was prevented, so Escape cancels the gesture instead of also clearing the selection.
  const handleKey = (event: KeyboardEvent): void => {
    if (session === null) {
      return;
    }
    if (event.type === 'keydown' && event.key === 'Escape') {
      event.preventDefault();
      cancelSession();
      return;
    }
    if ((event.key === 'Shift' || event.key === 'Alt') && session.modifiers !== undefined) {
      event.preventDefault(); // a lone Alt press would otherwise focus the browser menu
      session.modifiers(event.shiftKey, event.altKey);
    }
  };

  element.addEventListener('pointerdown', handlePointerDown);
  element.addEventListener('pointermove', handlePointerMove);
  element.addEventListener('pointerup', handlePointerEnd);
  element.addEventListener('pointercancel', handlePointerEnd);
  element.addEventListener('lostpointercapture', handlePointerEnd);
  element.addEventListener('pointerleave', handlePointerLeave);
  element.addEventListener('wheel', handleWheel, { passive: false });
  element.addEventListener('mousedown', handleMouseDown);
  window.addEventListener('keydown', handleKey, true);
  window.addEventListener('keyup', handleKey, true);

  return () => {
    element.removeEventListener('pointerdown', handlePointerDown);
    element.removeEventListener('pointermove', handlePointerMove);
    element.removeEventListener('pointerup', handlePointerEnd);
    element.removeEventListener('pointercancel', handlePointerEnd);
    element.removeEventListener('lostpointercapture', handlePointerEnd);
    element.removeEventListener('pointerleave', handlePointerLeave);
    element.removeEventListener('wheel', handleWheel);
    element.removeEventListener('mousedown', handleMouseDown);
    window.removeEventListener('keydown', handleKey, true);
    window.removeEventListener('keyup', handleKey, true);
    if (session !== null) {
      const ending = session;
      session = null;
      activePointerId = null;
      ending.end();
    }
  };
}
