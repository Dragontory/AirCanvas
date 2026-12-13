import type { DrawingEngine } from '../engine/drawingEngine';
import type { Stroke, StrokePoint, StrokeStyle } from '../engine/types';
import { clamp } from '../math/scalar';
import type { Vec2 } from '../math/vec2';

/** Pressure recorded for devices that do not measure it (mouse, most touchscreens). */
export const NEUTRAL_PRESSURE = 0.5;

export interface PointerHover {
  /** Position relative to the element's top-left corner, in CSS pixels. */
  readonly local: Vec2;
  /** Position in world (document) coordinates. */
  readonly world: Vec2;
  readonly pointerType: string;
}

export interface PointerDrawingOptions {
  readonly engine: DrawingEngine;
  /** Read at the start of each stroke, so tool changes never alter a stroke mid-way. */
  readonly getStyle: () => StrokeStyle;
  /** Element-local CSS pixels → world coordinates. Identity until the view transform exists. */
  readonly localToWorld?: (local: Vec2) => Vec2;
  readonly onStrokeCommitted?: (stroke: Stroke) => void;
  /** Called on every pointer move over the element, and with `null` when the pointer leaves. */
  readonly onHover?: (hover: PointerHover | null) => void;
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

const identity = (local: Vec2): Vec2 => local;

/**
 * Connects mouse, pen and touch input on `element` to the drawing engine.
 *
 * - Pointer capture keeps the stroke alive when the pointer leaves the element mid-stroke.
 * - Only one pointer draws at a time; additional touches are ignored rather than starting a
 *   second, interleaved stroke.
 * - `getCoalescedEvents()` recovers every hardware sample the browser merged into one
 *   `pointermove` (pens and gaming mice report at 120–1000 Hz, far above the frame rate),
 *   which makes fast curves noticeably smoother.
 *
 * Returns a function that detaches all listeners and commits any stroke in progress.
 */
export function attachPointerDrawing(
  element: HTMLElement,
  options: PointerDrawingOptions,
): () => void {
  const { engine, getStyle, onStrokeCommitted, onHover } = options;
  const localToWorld = options.localToWorld ?? identity;
  let activePointerId: number | null = null;
  let strokeOriginTime = 0;

  const toLocal = (event: PointerEvent, rect: DOMRect): Vec2 => ({
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  });

  const toSample = (event: PointerEvent, rect: DOMRect): StrokePoint => {
    const world = localToWorld(toLocal(event, rect));
    return {
      x: world.x,
      y: world.y,
      t: Math.max(0, event.timeStamp - strokeOriginTime),
      pressure: normalizePressure(event.pointerType, event.pressure),
    };
  };

  const finish = (pointerId: number): void => {
    if (pointerId !== activePointerId) {
      return;
    }
    activePointerId = null;
    const stroke = engine.endStroke();
    if (stroke !== null) {
      onStrokeCommitted?.(stroke);
    }
  };

  const handlePointerDown = (event: PointerEvent): void => {
    if (activePointerId !== null || !event.isPrimary) {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    event.preventDefault();
    try {
      element.setPointerCapture(event.pointerId);
    } catch {
      // Capture can fail if the pointer is already gone; the stroke still works without it.
    }
    activePointerId = event.pointerId;
    strokeOriginTime = event.timeStamp;
    const rect = element.getBoundingClientRect();
    engine.beginStroke(getStyle(), toSample(event, rect), eventTimeToEpoch(event.timeStamp));
  };

  const handlePointerMove = (event: PointerEvent): void => {
    const rect = element.getBoundingClientRect();
    if (onHover !== undefined) {
      const local = toLocal(event, rect);
      onHover({ local, world: localToWorld(local), pointerType: event.pointerType });
    }
    if (event.pointerId !== activePointerId) {
      return;
    }
    const coalesced =
      typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
    const samples = coalesced.length > 0 ? coalesced : [event];
    for (const sample of samples) {
      engine.addPoint(toSample(sample, rect));
    }
  };

  const handlePointerEnd = (event: PointerEvent): void => {
    finish(event.pointerId);
  };

  const handlePointerLeave = (): void => {
    if (activePointerId === null) {
      onHover?.(null);
    }
  };

  element.addEventListener('pointerdown', handlePointerDown);
  element.addEventListener('pointermove', handlePointerMove);
  element.addEventListener('pointerup', handlePointerEnd);
  element.addEventListener('pointercancel', handlePointerEnd);
  element.addEventListener('lostpointercapture', handlePointerEnd);
  element.addEventListener('pointerleave', handlePointerLeave);

  return () => {
    element.removeEventListener('pointerdown', handlePointerDown);
    element.removeEventListener('pointermove', handlePointerMove);
    element.removeEventListener('pointerup', handlePointerEnd);
    element.removeEventListener('pointercancel', handlePointerEnd);
    element.removeEventListener('lostpointercapture', handlePointerEnd);
    element.removeEventListener('pointerleave', handlePointerLeave);
    if (activePointerId !== null) {
      activePointerId = null;
      engine.endStroke();
    }
  };
}
