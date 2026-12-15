import { normalizePressure } from '../input/canvasInput';
import type { InputLock } from '../input/inputLock';
import type { InputSample, ToolSession } from '../input/toolSessions';
import type { Vec2 } from '../math/vec2';
import { DEPTH_STEP } from './drawingPlane';
import {
  startSpatialSession,
  type SpatialAction,
  type SpatialSessionContext,
} from './spatialSessions';
import type { SpatialStyle } from './types';

/** Wheel zoom: factor e^(−0.0025) per normalised wheel pixel (a 100 px notch ≈ 22%). */
export const SPATIAL_WHEEL_ZOOM_SENSITIVITY = 0.0025;
/** Larger deltas (fast wheels, page mode) are clamped to one standard 100 px notch. */
const MAX_WHEEL_DELTA = 100;
const WHEEL_LINE_HEIGHT = 16;
/** Alt + wheel: one standard notch orbits by 15°. */
const WHEEL_ORBIT_PER_PIXEL = Math.PI / 12 / 100;

export type SpatialWheelAction =
  | { readonly kind: 'zoom'; readonly factor: number }
  | { readonly kind: 'depth'; readonly delta: number }
  | { readonly kind: 'orbit'; readonly delta: number };

export interface SpatialWheelInput {
  readonly deltaX: number;
  readonly deltaY: number;
  readonly deltaMode: number;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
}

/**
 * Interprets a wheel event in 3D mode:
 *
 * - wheel (and trackpad pinch, reported as Ctrl + wheel) zooms the camera towards the target;
 * - Shift + wheel moves the drawing plane: scrolling up (away from you) pushes it farther, one
 *   notch per `DEPTH_STEP`; browsers that turn Shift + wheel into horizontal scrolling are
 *   handled by reading whichever axis moved;
 * - Alt + wheel orbits around the vertical axis.
 */
export function interpretSpatialWheel(
  input: SpatialWheelInput,
  pageHeight: number,
): SpatialWheelAction {
  const unit = input.deltaMode === 1 ? WHEEL_LINE_HEIGHT : input.deltaMode === 2 ? pageHeight : 1;
  const raw = (input.deltaY !== 0 ? input.deltaY : input.deltaX) * unit;
  const delta = Math.min(MAX_WHEEL_DELTA, Math.max(-MAX_WHEEL_DELTA, raw));
  if (input.shiftKey) {
    return { kind: 'depth', delta: (-delta / 100) * DEPTH_STEP };
  }
  if (input.altKey) {
    return { kind: 'orbit', delta: -delta * WHEEL_ORBIT_PER_PIXEL };
  }
  return { kind: 'zoom', factor: Math.exp(-delta * SPATIAL_WHEEL_ZOOM_SENSITIVITY) };
}

export interface SpatialInputOptions {
  readonly context: SpatialSessionContext;
  /** The action of the left button for the current tool (read at every press). */
  readonly getAction: () => SpatialAction;
  /** The tube style for drawing (read at every stroke start). */
  readonly getStyle: () => SpatialStyle | null;
  /** Called on every pointer move over the element, with `null` when it leaves. */
  readonly onHover?: (local: Vec2 | null) => void;
  readonly onDepthChange: (delta: number) => void;
  readonly onZoom: (factor: number) => void;
  readonly onOrbit: (deltaAzimuth: number) => void;
  /**
   * Subscribes to changes of the drawing depth (wheel, keys, slider or hand). During a stroke
   * the point under the pointer moves with the plane, so the stroke follows at once: holding the
   * pointer still while changing the depth draws straight into the scene along the line of sight.
   */
  readonly subscribeDepth?: (listener: () => void) => () => void;
  /** A press started a session (e.g. to stop the turntable). */
  readonly onSessionStart?: (action: SpatialAction) => void;
  readonly lock?: InputLock;
}

/**
 * Mouse, pen, touch and wheel input for the 3D viewport. The left button (or a pen or finger)
 * acts with the current tool: draw on the drawing plane, erase whole strokes, or orbit with the
 * hand tool. The right button always orbits and the middle button pans, so the camera can be
 * moved with any tool. One pointer at a time; Escape cancels the current gesture.
 */
export function attachSpatialInput(element: HTMLElement, options: SpatialInputOptions): () => void {
  const { lock } = options;
  let session: ToolSession | null = null;
  let activePointerId: number | null = null;
  /** The last sample of the current session, re-used when the plane moves under it. */
  let lastSample: InputSample | null = null;

  const localOf = (event: { clientX: number; clientY: number }): Vec2 => {
    const rect = element.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const sampleOf = (event: PointerEvent): InputSample => ({
    local: localOf(event),
    time: event.timeStamp,
    pressure: normalizePressure(event.pointerType, event.pressure),
  });
  const coalesced = (event: PointerEvent): PointerEvent[] => {
    const list = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
    return list.length > 0 ? list : [event];
  };

  const release = (): void => {
    session = null;
    activePointerId = null;
    lastSample = null;
    delete element.dataset.interaction;
    lock?.release('pointer');
  };

  const handlePointerDown = (event: PointerEvent): void => {
    if (session !== null || !event.isPrimary || lock?.owner === 'hand') {
      return;
    }
    const mouse = event.pointerType === 'mouse';
    if (mouse && event.button > 2) {
      return;
    }
    event.preventDefault();
    if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }
    const action: SpatialAction =
      mouse && event.button === 2
        ? 'orbit'
        : mouse && event.button === 1
          ? 'pan'
          : options.getAction();
    const next = startSpatialSession(options.context, {
      action,
      style: action === 'draw' ? options.getStyle() : null,
      sample: sampleOf(event),
    });
    if (next === null) {
      return;
    }
    lock?.acquire('pointer');
    try {
      element.setPointerCapture(event.pointerId);
    } catch {
      // The session works without capture.
    }
    session = next;
    activePointerId = event.pointerId;
    lastSample = sampleOf(event);
    element.dataset.interaction = next.kind;
    options.onSessionStart?.(action);
  };

  const handlePointerMove = (event: PointerEvent): void => {
    options.onHover?.(localOf(event));
    if (session !== null && event.pointerId === activePointerId) {
      const samples = coalesced(event).map(sampleOf);
      lastSample = samples.at(-1) ?? lastSample;
      session.move(samples, { shift: event.shiftKey, alt: event.altKey });
    }
  };

  const handleDepthChange = (): void => {
    if (session?.kind === 'draw' && lastSample !== null) {
      session.move([{ ...lastSample, time: performance.now() }], { shift: false, alt: false });
    }
  };
  const stopDepth = options.subscribeDepth?.(handleDepthChange);

  const handlePointerEnd = (event: PointerEvent): void => {
    if (event.pointerId !== activePointerId || session === null) {
      return;
    }
    const ending = session;
    release();
    ending.end();
  };

  const handlePointerLeave = (): void => {
    if (session === null) {
      options.onHover?.(null);
    }
  };

  const handleWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const action = interpretSpatialWheel(event, element.clientHeight);
    if (action.kind === 'depth') {
      options.onDepthChange(action.delta);
    } else if (action.kind === 'orbit') {
      options.onOrbit(action.delta);
    } else {
      options.onZoom(action.factor);
    }
  };

  // The right button orbits, so the browser's context menu must not open over the viewport.
  const handleContextMenu = (event: Event): void => {
    event.preventDefault();
  };
  const handleMouseDown = (event: MouseEvent): void => {
    if (event.button === 1) {
      event.preventDefault();
    }
  };

  const handleKey = (event: KeyboardEvent): void => {
    if (session !== null && event.type === 'keydown' && event.key === 'Escape') {
      event.preventDefault();
      const cancelling = session;
      const pointerId = activePointerId;
      release();
      cancelling.cancel();
      if (pointerId !== null) {
        try {
          element.releasePointerCapture(pointerId);
        } catch {
          // Already released.
        }
      }
    }
  };

  element.addEventListener('pointerdown', handlePointerDown);
  element.addEventListener('pointermove', handlePointerMove);
  element.addEventListener('pointerup', handlePointerEnd);
  element.addEventListener('pointercancel', handlePointerEnd);
  element.addEventListener('lostpointercapture', handlePointerEnd);
  element.addEventListener('pointerleave', handlePointerLeave);
  element.addEventListener('wheel', handleWheel, { passive: false });
  element.addEventListener('contextmenu', handleContextMenu);
  element.addEventListener('mousedown', handleMouseDown);
  window.addEventListener('keydown', handleKey, true);

  return () => {
    element.removeEventListener('pointerdown', handlePointerDown);
    element.removeEventListener('pointermove', handlePointerMove);
    element.removeEventListener('pointerup', handlePointerEnd);
    element.removeEventListener('pointercancel', handlePointerEnd);
    element.removeEventListener('lostpointercapture', handlePointerEnd);
    element.removeEventListener('pointerleave', handlePointerLeave);
    element.removeEventListener('wheel', handleWheel);
    stopDepth?.();
    element.removeEventListener('contextmenu', handleContextMenu);
    element.removeEventListener('mousedown', handleMouseDown);
    window.removeEventListener('keydown', handleKey, true);
    if (session !== null) {
      const ending = session;
      release();
      ending.end();
    }
  };
}
