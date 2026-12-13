import type { DocumentChange } from '../engine/document';
import type { ActiveStroke, DrawingEngine } from '../engine/drawingEngine';
import { strokesBounds } from '../engine/geometry';
import type { Stroke } from '../engine/types';
import {
  affineEquals,
  applyAffine,
  IDENTITY_AFFINE,
  invertAffine,
  multiplyAffine,
  scaleAffine,
  setContextTransform,
  translateAffine,
  type Affine,
} from '../math/affine';
import { boundsCorners, expandBounds } from '../math/bounds';
import { similarityToAffine, type Similarity } from '../math/similarity';
import { resolveBackingStore } from './backingStore';
import { drawBackground, highlighterBlendFor, type CanvasBackground } from './background';
import {
  DEFAULT_RENDER_OPTIONS,
  drawStroke,
  traceStroke,
  type RenderableStroke,
  type StrokeRenderOptions,
} from './drawStroke';
import type { ElementSize } from './observeCanvasSize';

/** Accent colour for selection overlays; mirrors the `--color-accent` design token. */
export const OVERLAY_ACCENT = '#8a8ff7';

interface CanvasSurface {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
}

/** Read access to the current view (world → screen) and change notifications. */
export interface ViewSource {
  getView(): Similarity;
  subscribe(listener: () => void): () => void;
}

/** A rectangle in screen (CSS pixel) coordinates. */
export interface ScreenRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CanvasRendererOptions {
  /** Clock used to time cache rebuilds (injectable for tests). */
  readonly now?: () => number;
  /**
   * If a full cache rebuild took at most this long, it is repeated on every view change so the
   * canvas stays perfectly sharp while zooming. Slower documents instead show the cached bitmap
   * transformed to the new view and rebuild once the view settles.
   */
  readonly rebakeBudgetMs?: number;
  /** Quiet period after the last view change before a deferred rebuild runs. */
  readonly settleDelayMs?: number;
}

/** Counters that make the renderer's caching behaviour observable (tests, performance panel). */
export interface RenderStats {
  /** Times the committed-stroke cache was rebuilt from the full document. */
  readonly fullRebakes: number;
  /** Strokes rasterised individually into the cache as they were committed. */
  readonly incrementalBakes: number;
  /** Frames composited to the visible canvas. */
  readonly framesRendered: number;
  /** Frames that reused a cache rendered for a different view (transformed bitmap). */
  readonly transformedFrames: number;
  /** Duration of the most recent full rebuild, in milliseconds. */
  readonly lastRebakeMs: number;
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

function toRenderable(active: ActiveStroke): RenderableStroke {
  return { ...active.style, points: active.points, shape: active.shape };
}

/**
 * Renders the drawing engine's state to a visible canvas.
 *
 * Layers, bottom to top, composited each frame:
 *
 * 1. **Background** — colour and a world-anchored grid.
 * 2. **Bake** — an offscreen cache of every committed stroke, rasterised for a particular view.
 *    A newly committed stroke is added to it once (O(stroke)); structural edits (undo, delete,
 *    move) rebuild it (O(document)).
 * 3. **Transient edits** — strokes being dragged or marked by the stroke eraser. They are excluded
 *    from the bake and drawn live, so dragging costs O(selection) per frame, not O(document).
 * 4. **Live stroke** — the stroke being drawn, re-traced each frame.
 * 5. **Overlays** — hover and selection outlines, selection bounds, marquee.
 *
 * View changes (zoom, pan, rotate) use an adaptive policy based on the measured cost of the last
 * rebuild: cheap documents are re-rasterised every frame; expensive ones reuse the bake drawn
 * through the transform `D·V_now·(D·V_bake)⁻¹` (a single GPU-accelerated `drawImage`) and are
 * re-rasterised once the view has been still for `settleDelayMs`.
 *
 * Frames are scheduled on demand with `requestAnimationFrame`, so rendering is capped at the
 * display refresh rate no matter how fast input arrives, and an idle canvas costs nothing.
 */
export class CanvasRenderer {
  private readonly display: CanvasSurface;
  private readonly bake: CanvasSurface;
  private scratch: CanvasSurface | null = null;
  private readonly engine: DrawingEngine;
  private readonly view: ViewSource;
  private readonly now: () => number;
  private readonly rebakeBudgetMs: number;
  private readonly settleDelayMs: number;

  private cssWidth = 0;
  private cssHeight = 0;
  private scaleX = 1;
  private scaleY = 1;
  private bakeValid = false;
  private bakeMatrix: Affine = IDENTITY_AFFINE;
  private bakedSuppression = -1;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;
  private frameHandle: number | null = null;
  private disposed = false;

  private background: CanvasBackground = { color: null, grid: 'none' };
  private renderOptions: StrokeRenderOptions = DEFAULT_RENDER_OPTIONS;
  private marquee: ScreenRect | null = null;
  private hoverStrokeId: string | null = null;

  private stats: RenderStats = {
    fullRebakes: 0,
    incrementalBakes: 0,
    framesRendered: 0,
    transformedFrames: 0,
    lastRebakeMs: 0,
  };
  private readonly unsubscribers: (() => void)[];

  constructor(
    canvas: HTMLCanvasElement,
    engine: DrawingEngine,
    view: ViewSource,
    options: CanvasRendererOptions = {},
  ) {
    this.engine = engine;
    this.view = view;
    this.now = options.now ?? (() => performance.now());
    this.rebakeBudgetMs = options.rebakeBudgetMs ?? 6;
    this.settleDelayMs = options.settleDelayMs ?? 140;
    this.display = createSurface(canvas);
    this.bake = createSurface();
    this.unsubscribers = [
      engine.document.subscribe(this.handleDocumentChange),
      engine.onLiveChange(this.requestRender),
      view.subscribe(this.requestRender),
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
    this.cssWidth = size.cssWidth;
    this.cssHeight = size.cssHeight;
    // Separate x/y scales absorb the sub-pixel rounding of the backing-store dimensions.
    this.scaleX = size.cssWidth > 0 ? backing.width / size.cssWidth : backing.pixelRatio;
    this.scaleY = size.cssHeight > 0 ? backing.height / size.cssHeight : backing.pixelRatio;
    this.bakeValid = false;
    this.renderNow();
  }

  setBackground(background: CanvasBackground): void {
    if (background.color === this.background.color && background.grid === this.background.grid) {
      return;
    }
    const blend = highlighterBlendFor(background);
    if (blend !== this.renderOptions.highlighterBlend) {
      this.renderOptions = { highlighterBlend: blend };
      this.bakeValid = false;
    }
    this.background = background;
    this.requestRender();
  }

  /** Marquee rectangle in screen coordinates, or `null` to hide it. */
  setMarquee(marquee: ScreenRect | null): void {
    this.marquee = marquee;
    this.requestRender();
  }

  setHoverStroke(id: string | null): void {
    if (id !== this.hoverStrokeId) {
      this.hoverStrokeId = id;
      this.requestRender();
    }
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
    const device = this.deviceMatrix();
    this.ensureBake(device);

    const { context, canvas } = this.display;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    drawBackground(
      context,
      this.background,
      this.view.getView(),
      { width: this.cssWidth, height: this.cssHeight },
      this.scaleX,
      this.scaleY,
    );

    const bakeToDisplay = multiplyAffine(device, invertAffine(this.bakeMatrix));
    const transformed = !affineEquals(bakeToDisplay, IDENTITY_AFFINE);
    const live = this.engine.activeStroke;

    if (live !== null && live.style.brush === 'eraser') {
      // An eraser must cut through cached ink, so preview it on a copy of the cache.
      const scratch = this.ensureScratch();
      scratch.context.setTransform(1, 0, 0, 1, 0, 0);
      scratch.context.clearRect(0, 0, scratch.canvas.width, scratch.canvas.height);
      setContextTransform(scratch.context, bakeToDisplay);
      scratch.context.drawImage(this.bake.canvas, 0, 0);
      setContextTransform(scratch.context, device);
      drawStroke(scratch.context, toRenderable(live), this.renderOptions);
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.drawImage(scratch.canvas, 0, 0);
    } else {
      setContextTransform(context, bakeToDisplay);
      context.drawImage(this.bake.canvas, 0, 0);
    }

    this.drawTransientEdit(context, device);
    if (live !== null && live.style.brush !== 'eraser') {
      setContextTransform(context, device);
      drawStroke(context, toRenderable(live), this.renderOptions);
    }
    this.drawOverlays(context, device);

    this.stats = {
      ...this.stats,
      framesRendered: this.stats.framesRendered + 1,
      transformedFrames: this.stats.transformedFrames + (transformed ? 1 : 0),
    };
  }

  dispose(): void {
    this.disposed = true;
    if (this.frameHandle !== null) {
      cancelAnimationFrame(this.frameHandle);
      this.frameHandle = null;
    }
    if (this.settleTimer !== null) {
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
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
      change.kind === 'insert' &&
      change.index === this.engine.document.strokeCount - 1 &&
      !this.engine.isSuppressed(change.stroke.id);
    if (this.bakeValid && appendedOnTop) {
      setContextTransform(this.bake.context, this.bakeMatrix);
      drawStroke(this.bake.context, change.stroke, this.renderOptions);
      this.stats = { ...this.stats, incrementalBakes: this.stats.incrementalBakes + 1 };
    } else {
      // Removal, update or reordering: pixels cannot be "un-painted", so rebuild on the next frame.
      this.bakeValid = false;
    }
    this.requestRender();
  };

  /** World → device-pixel transform: D · V, where D is the backing-store scale. */
  private deviceMatrix(): Affine {
    return multiplyAffine(
      scaleAffine(this.scaleX, this.scaleY),
      similarityToAffine(this.view.getView()),
    );
  }

  private ensureBake(device: Affine): void {
    if (!this.bakeValid || this.engine.suppressionVersion !== this.bakedSuppression) {
      this.rebake(device);
      return;
    }
    if (affineEquals(this.bakeMatrix, device)) {
      return;
    }
    if (this.stats.lastRebakeMs <= this.rebakeBudgetMs) {
      this.rebake(device);
    } else {
      this.scheduleSettledRebake();
    }
  }

  private rebake(device: Affine): void {
    const started = this.now();
    const { context, canvas } = this.bake;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    setContextTransform(context, device);
    for (const stroke of this.engine.document.strokes) {
      if (!this.engine.isSuppressed(stroke.id)) {
        drawStroke(context, stroke, this.renderOptions);
      }
    }
    this.bakeMatrix = device;
    this.bakeValid = true;
    this.bakedSuppression = this.engine.suppressionVersion;
    this.stats = {
      ...this.stats,
      fullRebakes: this.stats.fullRebakes + 1,
      lastRebakeMs: this.now() - started,
    };
  }

  private scheduleSettledRebake(): void {
    if (this.settleTimer !== null) {
      clearTimeout(this.settleTimer);
    }
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null;
      if (!this.disposed) {
        this.rebake(this.deviceMatrix());
        this.renderNow();
      }
    }, this.settleDelayMs);
  }

  private drawTransientEdit(context: CanvasRenderingContext2D, device: Affine): void {
    const edit = this.engine.transient;
    if (edit === null) {
      return;
    }
    // Iterate in paint order so overlapping transient strokes keep their stacking.
    for (const stroke of this.engine.document.strokes) {
      if (!edit.ids.has(stroke.id)) {
        continue;
      }
      if (edit.kind === 'move') {
        setContextTransform(context, multiplyAffine(device, translateAffine(edit.dx, edit.dy)));
        drawStroke(context, stroke, this.renderOptions);
      } else {
        // Strokes about to be erased are shown as faint ghosts until the eraser is released.
        setContextTransform(context, device);
        drawStroke(context, { ...stroke, opacity: stroke.opacity * 0.25 }, this.renderOptions);
      }
    }
  }

  private drawOverlays(context: CanvasRenderingContext2D, device: Affine): void {
    const scale = this.view.getView().scale;
    const edit = this.engine.transient;
    const offsetFor = (stroke: Stroke): Affine =>
      edit?.kind === 'move' && edit.ids.has(stroke.id)
        ? multiplyAffine(device, translateAffine(edit.dx, edit.dy))
        : device;

    const outline = (stroke: Stroke, alpha: number): void => {
      setContextTransform(context, offsetFor(stroke));
      context.save();
      context.globalAlpha = alpha;
      context.strokeStyle = OVERLAY_ACCENT;
      context.lineWidth = 1.5 / scale;
      context.lineCap = 'round';
      context.lineJoin = 'round';
      context.beginPath();
      traceStroke(context, stroke);
      context.stroke();
      context.restore();
    };

    const selection = this.engine.selection;
    const hovered =
      this.hoverStrokeId === null ? undefined : this.engine.document.getStroke(this.hoverStrokeId);
    if (hovered !== undefined && !selection.has(hovered.id)) {
      outline(hovered, 0.7);
    }

    if (selection.size > 0) {
      const selected = this.engine.document.strokes.filter((stroke) => selection.has(stroke.id));
      for (const stroke of selected) {
        outline(stroke, 1);
      }
      const bounds = strokesBounds(selected);
      if (bounds !== null) {
        const matrix = selected[0] === undefined ? device : offsetFor(selected[0]);
        const corners = boundsCorners(expandBounds(bounds, 4 / scale)).map((corner) =>
          applyAffine(matrix, corner),
        );
        context.save();
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.strokeStyle = OVERLAY_ACCENT;
        context.lineWidth = this.scaleX;
        context.setLineDash([4 * this.scaleX, 3 * this.scaleX]);
        context.beginPath();
        corners.forEach((corner, index) => {
          if (index === 0) {
            context.moveTo(corner.x, corner.y);
          } else {
            context.lineTo(corner.x, corner.y);
          }
        });
        context.closePath();
        context.stroke();
        context.restore();
      }
    }

    if (this.marquee !== null) {
      const { x, y, width, height } = this.marquee;
      context.save();
      context.setTransform(this.scaleX, 0, 0, this.scaleY, 0, 0);
      context.fillStyle = 'rgb(138 143 247 / 0.08)';
      context.fillRect(x, y, width, height);
      context.strokeStyle = OVERLAY_ACCENT;
      context.lineWidth = 1;
      context.strokeRect(x, y, width, height);
      context.restore();
    }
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
