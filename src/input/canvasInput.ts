import type { DrawingEngine } from '../engine/drawingEngine';
import { findTopmostStrokeAt } from '../engine/geometry';
import type { Stroke, StrokeStyle } from '../engine/types';
import { clamp } from '../math/scalar';
import { applySimilarity, invertSimilarity } from '../math/similarity';
import type { Vec2 } from '../math/vec2';
import type { ScreenRect } from '../render/canvasRenderer';
import type { EraserMode, ToolId } from '../state/tools';
import type { InputLock } from './inputLock';
import {
  HIT_TOLERANCE_PX,
  startToolSession,
  timeToEpoch,
  type InputSample,
  type Modifiers,
  type ToolSession,
  type ViewController,
} from './toolSessions';

export {
  DRAG_THRESHOLD_PX,
  HIT_TOLERANCE_PX,
  rectFromCorners,
  type InteractionKind,
  type ViewController,
} from './toolSessions';

/** Pressure recorded for devices that do not measure it (mouse, most touchscreens). */
export const NEUTRAL_PRESSURE = 0.5;
/** Ctrl/⌘ + wheel: zoom factor per normalised wheel pixel is e^(−0.0035). */
export const WHEEL_ZOOM_SENSITIVITY = 0.0035;
/** Clamp per-event zoom so a fast mouse wheel notch cannot jump more than ~23 %. */
export const MAX_WHEEL_ZOOM_DELTA = 60;
/** Alt + wheel: one standard 100 px wheel notch rotates by 15°. */
export const WHEEL_ROTATION_PER_PIXEL = Math.PI / 12 / 100;
const WHEEL_LINE_HEIGHT = 16;

export interface PointerHover {
  /** Position relative to the element's top-left corner, in CSS pixels. */
  readonly local: Vec2;
  /** Position in world (document) coordinates. */
  readonly world: Vec2;
  readonly pointerType: string;
}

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
  /** Shared with hand input, so only one device acts on the canvas at a time. */
  readonly lock?: InputLock;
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
  return timeToEpoch(timeStamp);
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
  const { engine, view, onHover, onHoverStrokeChange, lock } = options;
  let session: ToolSession | null = null;
  let activePointerId: number | null = null;
  let hoverStrokeId: string | null = null;

  const localOf = (event: { clientX: number; clientY: number }): Vec2 => {
    const rect = element.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const toWorld = (local: Vec2): Vec2 => applySimilarity(invertSimilarity(view.getView()), local);
  const hitTolerance = (): number => HIT_TOLERANCE_PX / view.getView().scale;
  const sampleOf = (event: PointerEvent): InputSample => ({
    local: localOf(event),
    time: event.timeStamp,
    pressure: normalizePressure(event.pointerType, event.pressure),
  });
  const modifiersOf = (event: { shiftKey: boolean; altKey: boolean }): Modifiers => ({
    shift: event.shiftKey,
    alt: event.altKey,
  });

  const setHoverStroke = (id: string | null): void => {
    if (id !== hoverStrokeId) {
      hoverStrokeId = id;
      element.dataset.hoverStroke = String(id !== null);
      onHoverStrokeChange?.(id);
    }
  };

  const createSession = (event: PointerEvent, tool: ToolId): ToolSession | null =>
    startToolSession(
      {
        engine,
        view,
        ...(options.onStrokeCommitted === undefined
          ? {}
          : { onStrokeCommitted: options.onStrokeCommitted }),
        ...(options.onMarqueeChange === undefined
          ? {}
          : { onMarqueeChange: options.onMarqueeChange }),
        onKindChange: (kind) => {
          element.dataset.interaction = kind;
        },
      },
      {
        tool,
        style: tool === 'hand' || tool === 'select' ? null : options.getStyle(),
        eraserMode: options.getEraserMode(),
        sample: sampleOf(event),
        modifiers: modifiersOf(event),
      },
    );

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
    lock?.release('pointer');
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
    lock?.release('pointer');
    if (pointerId !== null) {
      try {
        element.releasePointerCapture(pointerId);
      } catch {
        // Already released (or capture unsupported); nothing to undo.
      }
    }
  };

  const handlePointerDown = (event: PointerEvent): void => {
    if (session !== null || !event.isPrimary || lock?.owner === 'hand') {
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
    const next = createSession(event, middle ? 'hand' : options.getTool());
    if (next === null) {
      return;
    }
    lock?.acquire('pointer');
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
        session.move(coalescedEvents(event).map(sampleOf), modifiersOf(event));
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
      session.modifiers(modifiersOf(event));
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
      lock?.release('pointer');
    }
  };
}
