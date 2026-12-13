import type { DocumentChange } from '../engine/document';
import type { DrawingEngine } from '../engine/drawingEngine';
import { resolveBackingStore } from './backingStore';
import { drawStroke } from './drawStroke';
import type { ElementSize } from './observeCanvasSize';

interface CanvasSurface {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
}

/** Counters that make the renderer's caching behaviour observable (tests, performance panel). */
export interface RenderStats {
  /** Times the committed-stroke cache was rebuilt from the full document. */
  readonly fullRebakes: number;
  /** Strokes rasterised individually into the cache as they were committed. */
  readonly incrementalBakes: number;
  /** Frames composited to the visible canvas. */
  readonly framesRendered: number;
}

function createSurface(
  canvas: HTMLCanvasElement = document.createElement('canvas'),
): CanvasSurface {
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('The Canvas 2D API is unavailable in this browser.');
  }
  return { canvas, context };
}

/**
 * Renders the drawing engine's state to a visible canvas.
 *
 * Two-level cache:
 *
 * 1. **Bake surface** — an offscreen canvas holding every committed stroke. A newly committed
 *    stroke is rasterised onto it once (O(stroke)); only structural edits such as undo or clear
 *    trigger a full rebuild (O(document)).
 * 2. **Live stroke** — the stroke being drawn is re-traced each frame on top of the cached image,
 *    which costs O(points in the current stroke) regardless of document size.
 *
 * Eraser strokes cannot be previewed by painting on top, because they must remove ink from the
 * strokes beneath. While erasing, the cache is copied to a scratch surface, the live eraser is
 * applied there with `destination-out`, and the result is shown.
 *
 * Frames are scheduled on demand with `requestAnimationFrame`: input events only mark the canvas
 * dirty, so rendering is capped at the display refresh rate no matter how fast input arrives, and
 * an idle canvas costs nothing.
 */
export class CanvasRenderer {
  private readonly display: CanvasSurface;
  private readonly bake: CanvasSurface;
  private scratch: CanvasSurface | null = null;
  private scaleX = 1;
  private scaleY = 1;
  private bakeValid = false;
  private frameHandle: number | null = null;
  private disposed = false;
  private stats: RenderStats = { fullRebakes: 0, incrementalBakes: 0, framesRendered: 0 };
  private readonly unsubscribers: (() => void)[];
  private readonly engine: DrawingEngine;

  constructor(canvas: HTMLCanvasElement, engine: DrawingEngine) {
    this.engine = engine;
    this.display = createSurface(canvas);
    this.bake = createSurface();
    this.unsubscribers = [
      engine.document.subscribe(this.handleDocumentChange),
      engine.onLiveStrokeChange(this.requestRender),
    ];
  }

  get renderStats(): RenderStats {
    return this.stats;
  }

  /** Matches the backing stores to the element size; renders synchronously to avoid a blank frame. */
  resize(size: ElementSize): void {
    const backing = resolveBackingStore(size.cssWidth, size.cssHeight, size.devicePixelRatio);
    for (const surface of [this.display, this.bake, this.scratch]) {
      if (surface !== null) {
        surface.canvas.width = backing.width;
        surface.canvas.height = backing.height;
      }
    }
    // Separate x/y scales absorb the sub-pixel rounding of the backing-store dimensions.
    this.scaleX = size.cssWidth > 0 ? backing.width / size.cssWidth : backing.pixelRatio;
    this.scaleY = size.cssHeight > 0 ? backing.height / size.cssHeight : backing.pixelRatio;
    this.bakeValid = false;
    this.renderNow();
  }

  /** Schedules at most one frame per display refresh. */
  readonly requestRender = (): void => {
    if (this.frameHandle !== null || this.disposed) {
      return;
    }
    this.frameHandle = requestAnimationFrame(this.handleFrame);
  };

  renderNow(): void {
    if (this.disposed) {
      return;
    }
    if (!this.bakeValid) {
      this.rebake();
    }
    const { context, canvas } = this.display;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);

    const live = this.engine.activeStroke;
    if (live !== null && live.style.brush === 'eraser') {
      const scratch = this.ensureScratch();
      scratch.context.setTransform(1, 0, 0, 1, 0, 0);
      scratch.context.clearRect(0, 0, scratch.canvas.width, scratch.canvas.height);
      scratch.context.drawImage(this.bake.canvas, 0, 0);
      this.applyWorldTransform(scratch.context);
      drawStroke(scratch.context, live.style, live.points);
      context.drawImage(scratch.canvas, 0, 0);
    } else {
      context.drawImage(this.bake.canvas, 0, 0);
      if (live !== null) {
        this.applyWorldTransform(context);
        drawStroke(context, live.style, live.points);
      }
    }
    this.stats = { ...this.stats, framesRendered: this.stats.framesRendered + 1 };
  }

  dispose(): void {
    this.disposed = true;
    if (this.frameHandle !== null) {
      cancelAnimationFrame(this.frameHandle);
      this.frameHandle = null;
    }
    for (const unsubscribe of this.unsubscribers) {
      unsubscribe();
    }
    // Release backing-store memory eagerly instead of waiting for garbage collection.
    for (const surface of [this.bake, this.scratch]) {
      if (surface !== null) {
        surface.canvas.width = 0;
        surface.canvas.height = 0;
      }
    }
  }

  private readonly handleFrame = (): void => {
    this.frameHandle = null;
    this.renderNow();
  };

  private readonly handleDocumentChange = (change: DocumentChange): void => {
    const appendedOnTop =
      change.kind === 'insert' && change.index === this.engine.document.strokeCount - 1;
    if (this.bakeValid && appendedOnTop) {
      this.applyWorldTransform(this.bake.context);
      drawStroke(this.bake.context, change.stroke, change.stroke.points);
      this.stats = { ...this.stats, incrementalBakes: this.stats.incrementalBakes + 1 };
    } else {
      // Removal or reordering: pixels cannot be "un-painted", so rebuild on the next frame.
      this.bakeValid = false;
    }
    this.requestRender();
  };

  private rebake(): void {
    const { context, canvas } = this.bake;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    this.applyWorldTransform(context);
    for (const stroke of this.engine.document.strokes) {
      drawStroke(context, stroke, stroke.points);
    }
    this.bakeValid = true;
    this.stats = { ...this.stats, fullRebakes: this.stats.fullRebakes + 1 };
  }

  /**
   * World → device-pixel transform. World units currently coincide with CSS pixels of the canvas
   * element; the view transform (zoom, pan, rotation) will be composed in here.
   */
  private applyWorldTransform(context: CanvasRenderingContext2D): void {
    context.setTransform(this.scaleX, 0, 0, this.scaleY, 0, 0);
  }

  private ensureScratch(): CanvasSurface {
    if (this.scratch === null) {
      // Allocated lazily: most sessions never need the extra full-size buffer.
      this.scratch = createSurface();
      this.scratch.canvas.width = this.display.canvas.width;
      this.scratch.canvas.height = this.display.canvas.height;
    }
    return this.scratch;
  }
}
