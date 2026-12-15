import type { DocumentChange } from '../engine/document';
import type { ActiveStroke, DrawingEngine } from '../engine/drawingEngine';
import { strokesBounds } from '../engine/geometry';
import type { Layer, ShapeDescriptor, Stroke } from '../engine/types';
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
import {
  clearSurface,
  compositeLayers,
  createSurface,
  paintStrokes,
  strokesByLayer,
  type CanvasSurface,
} from './layerCompositing';
import type { ElementSize } from './observeCanvasSize';
import { traceShape } from './strokePath';

/** Accent colour for selection overlays; mirrors the `--color-accent` design token. */
export const OVERLAY_ACCENT = '#8a8ff7';

/** Read access to the current view (world → screen) and change notifications. */
export interface ViewSource {
  getView(): Similarity;
  subscribe(listener: () => void): () => void;
}

/** A shape previewed over the drawing (shape recognition), in world units. */
export interface ShapePreview {
  readonly shape: ShapeDescriptor;
  readonly color: string;
  readonly width: number;
}

/** A rectangle in screen (CSS pixel) coordinates. */
export interface ScreenRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Draws on top of everything else each frame. `device` maps world coordinates to backing-store
 * pixels and is already set on the context; `scale` is device pixels per world unit.
 */
export type OverlayPainter = (
  context: CanvasRenderingContext2D,
  device: Affine,
  scale: number,
) => void;

export interface CanvasRendererOptions {
  /** Clock used to time cache rebuilds (injectable for tests). */
  readonly now?: () => number;
  /** Told how long each frame took to draw (for the performance panel). */
  readonly onFrame?: (durationMs: number, at: number) => void;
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
  /** Rebuild passes: times one or more layer caches were re-rendered from the document. */
  readonly fullRebakes: number;
  /** Layer caches (below / active / above) re-rendered across all passes. */
  readonly groupRebakes: number;
  /** Strokes rasterised individually into the active layer's cache as they were committed. */
  readonly incrementalBakes: number;
  /** Frames composited to the visible canvas. */
  readonly framesRendered: number;
  /** Frames that reused caches rendered for a different view (transformed bitmaps). */
  readonly transformedFrames: number;
  /** Estimated cost of rebuilding every cache: the sum of each cache's last rebuild time. */
  readonly lastRebakeMs: number;
}

/** The three layer caches: everything below the active layer, the active layer, everything above. */
type GroupName = 'below' | 'active' | 'above';
const GROUPS: readonly GroupName[] = ['below', 'active', 'above'];

interface LayerGroup {
  surface: CanvasSurface | null;
  valid: boolean;
  /** Signature of the layers the cache was rendered from; a different signature invalidates it. */
  key: string;
  /** Whether the cache holds anything to composite. */
  drawable: boolean;
  costMs: number;
}

interface LayerLayout {
  readonly below: readonly Layer[];
  readonly active: Layer;
  readonly above: readonly Layer[];
}

function layoutKey(layers: readonly Layer[]): string {
  return layers
    .filter((layer) => layer.visible)
    .map((layer) => `${layer.id}:${layer.opacity}`)
    .join('|');
}

function toRenderable(active: ActiveStroke): RenderableStroke {
  return { ...active.style, points: active.points, shape: active.shape };
}

/**
 * Renders the drawing engine's state to a visible canvas.
 *
 * Planes, bottom to top, composited each frame:
 *
 * 1. **Background** — colour and a world-anchored grid.
 * 2. **Layer caches** — offscreen bitmaps of the committed strokes, rasterised for a particular
 *    view, in three groups: the layers *below* the active layer (each composited with its
 *    opacity), the *active* layer on its own (its opacity is applied when it is drawn), and the
 *    layers *above* it. Three caches serve any number of layers, so memory stays bounded at 32
 *    layers, while drawing — which only ever touches the active layer — stays incremental: a
 *    newly committed stroke is added to the active cache once (O(stroke)). Structural edits
 *    (undo, delete, move) rebuild only the caches whose layers they touched.
 * 3. **Live stroke** — the stroke being drawn, re-traced each frame between the active layer and
 *    the layers above it.
 * 4. **Transient edits** — strokes being dragged or marked by the stroke eraser. They are excluded
 *    from the caches and drawn live, so dragging costs O(selection) per frame, not O(document).
 * 5. **Overlays** — hover and selection outlines, selection bounds, marquee.
 *
 * Each layer is rendered in isolation before it is composited, so an eraser cuts only its own
 * layer and a layer's opacity applies to the layer as a whole.
 *
 * View changes (zoom, pan, rotate) use an adaptive policy based on the measured cost of the last
 * rebuild: cheap documents are re-rasterised every frame; expensive ones reuse the caches drawn
 * through the transform `D·V_now·(D·V_bake)⁻¹` (a single GPU-accelerated `drawImage` each) and
 * are re-rasterised once the view has been still for `settleDelayMs`.
 *
 * Frames are scheduled on demand with `requestAnimationFrame`, so rendering is capped at the
 * display refresh rate no matter how fast input arrives, and an idle canvas costs nothing.
 */
export class CanvasRenderer {
  private readonly display: CanvasSurface;
  private readonly groups: Record<GroupName, LayerGroup>;
  private scratch: CanvasSurface | null = null;
  private readonly engine: DrawingEngine;
  private readonly view: ViewSource;
  private readonly now: () => number;
  private readonly rebakeBudgetMs: number;
  private readonly settleDelayMs: number;
  private readonly onFrame: ((durationMs: number, at: number) => void) | null;

  private cssWidth = 0;
  private cssHeight = 0;
  private scaleX = 1;
  private scaleY = 1;
  private bakeMatrix: Affine = IDENTITY_AFFINE;
  private bakedSuppression = -1;
  /** Which cache each layer was rendered into at the last rebuild. */
  private bakedGroupOf = new Map<string, GroupName>();
  private bakedActiveLayerId: string | null = null;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;
  private frameHandle: number | null = null;
  private disposed = false;
  private overlayPainter: OverlayPainter | null = null;

  private background: CanvasBackground = { color: null, grid: 'none' };
  private renderOptions: StrokeRenderOptions = DEFAULT_RENDER_OPTIONS;
  private marquee: ScreenRect | null = null;
  private hoverStrokeId: string | null = null;
  private suggestion: ShapePreview | null = null;

  private stats: RenderStats = {
    fullRebakes: 0,
    groupRebakes: 0,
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
    this.onFrame = options.onFrame ?? null;
    this.display = createSurface(canvas);
    const group = (): LayerGroup => ({
      surface: null,
      valid: false,
      key: '',
      drawable: false,
      costMs: 0,
    });
    this.groups = { below: group(), active: group(), above: group() };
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
    for (const surface of this.surfaces()) {
      surface.canvas.width = backing.width;
      surface.canvas.height = backing.height;
    }
    this.cssWidth = size.cssWidth;
    this.cssHeight = size.cssHeight;
    // Separate x/y scales absorb the sub-pixel rounding of the backing-store dimensions.
    this.scaleX = size.cssWidth > 0 ? backing.width / size.cssWidth : backing.pixelRatio;
    this.scaleY = size.cssHeight > 0 ? backing.height / size.cssHeight : backing.pixelRatio;
    this.invalidateAll();
    this.renderNow();
  }

  setBackground(background: CanvasBackground): void {
    if (background.color === this.background.color && background.grid === this.background.grid) {
      return;
    }
    const blend = highlighterBlendFor(background);
    if (blend !== this.renderOptions.highlighterBlend) {
      this.renderOptions = { highlighterBlend: blend };
      this.invalidateAll();
    }
    this.background = background;
    this.requestRender();
  }

  /** Marquee rectangle in screen coordinates, or `null` to hide it. */
  /** Installs (or removes) a painter drawn above everything (e.g. the replay cursor). */
  setOverlayPainter(painter: OverlayPainter | null): void {
    this.overlayPainter = painter;
    this.requestRender();
  }

  setMarquee(marquee: ScreenRect | null): void {
    this.marquee = marquee;
    this.requestRender();
  }

  /** A recognised shape offered for a stroke, drawn as a dashed preview, or `null` to hide it. */
  setShapePreview(preview: ShapePreview | null): void {
    if (preview !== this.suggestion) {
      this.suggestion = preview;
      this.requestRender();
    }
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
    const startedAt = this.now();
    const device = this.deviceMatrix();
    const layout = this.layout();
    this.ensureBake(device, layout);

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

    this.drawGroup(this.groups.below, bakeToDisplay);
    const active = this.groups.active;
    if (active.drawable && active.surface !== null) {
      const opacity = layout.active.opacity;
      if (live !== null && (live.style.brush === 'eraser' || opacity < 1)) {
        // An eraser must cut through cached ink, and a stroke on a translucent layer must look
        // the way it will once committed (layer opacity applied to the layer as a whole), so
        // preview both on a copy of the active layer's cache.
        const scratch = this.ensureScratch();
        clearSurface(scratch);
        setContextTransform(scratch.context, bakeToDisplay);
        scratch.context.drawImage(active.surface.canvas, 0, 0);
        setContextTransform(scratch.context, device);
        drawStroke(scratch.context, toRenderable(live), this.renderOptions);
        this.drawSurface(scratch, IDENTITY_AFFINE, opacity);
      } else {
        this.drawSurface(active.surface, bakeToDisplay, opacity);
        if (live !== null) {
          setContextTransform(context, device);
          drawStroke(context, toRenderable(live), this.renderOptions);
        }
      }
    }
    this.drawGroup(this.groups.above, bakeToDisplay);

    this.drawTransientEdit(context, device);
    this.drawOverlays(context, device);
    if (this.overlayPainter !== null) {
      setContextTransform(context, device);
      context.save();
      this.overlayPainter(context, device, this.view.getView().scale * this.scaleX);
      context.restore();
    }

    this.stats = {
      ...this.stats,
      framesRendered: this.stats.framesRendered + 1,
      transformedFrames: this.stats.transformedFrames + (transformed ? 1 : 0),
    };
    if (this.onFrame !== null) {
      const endedAt = this.now();
      this.onFrame(endedAt - startedAt, endedAt);
    }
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
    for (const surface of this.surfaces()) {
      if (surface !== this.display) {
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
    switch (change.kind) {
      case 'insert': {
        const { stroke, index } = change;
        const active = this.groups.active;
        if (
          index === this.engine.document.strokeCount - 1 &&
          stroke.layerId === this.bakedActiveLayerId &&
          active.valid &&
          active.surface !== null &&
          !this.engine.isSuppressed(stroke.id)
        ) {
          // Appended on top of the active layer: paint it into the cache once.
          setContextTransform(active.surface.context, this.bakeMatrix);
          drawStroke(active.surface.context, stroke, this.renderOptions);
          this.stats = { ...this.stats, incrementalBakes: this.stats.incrementalBakes + 1 };
        } else {
          this.invalidateLayer(stroke.layerId);
        }
        break;
      }
      case 'remove':
        this.invalidateLayer(change.stroke.layerId);
        break;
      case 'insert-many':
      case 'remove-many':
        for (const entry of change.entries) {
          this.invalidateLayer(entry.stroke.layerId);
        }
        break;
      case 'update':
        // Pixels cannot be "un-painted", so changed strokes rebuild their cache on the next frame.
        for (const stroke of change.strokes) {
          this.invalidateLayer(stroke.layerId);
        }
        break;
      case 'replace-all':
        this.invalidateAll();
        break;
      case 'layers':
        // Layer order, visibility and opacity are compared by `ensureBake` (see `layoutKey`):
        // changing the active layer's opacity, for example, needs no rebuild at all.
        break;
    }
    this.requestRender();
  };

  private invalidateLayer(layerId: string): void {
    const group = this.bakedGroupOf.get(layerId);
    if (group === undefined) {
      this.invalidateAll();
    } else {
      this.groups[group].valid = false;
    }
  }

  private invalidateAll(): void {
    for (const name of GROUPS) {
      this.groups[name].valid = false;
    }
  }

  /** World → device-pixel transform: D · V, where D is the backing-store scale. */
  private deviceMatrix(): Affine {
    return multiplyAffine(
      scaleAffine(this.scaleX, this.scaleY),
      similarityToAffine(this.view.getView()),
    );
  }

  private layout(): LayerLayout {
    const layers = this.engine.layers;
    const active = this.engine.activeLayer;
    const index = layers.indexOf(active);
    return { below: layers.slice(0, index), active, above: layers.slice(index + 1) };
  }

  private groupKeys(layout: LayerLayout): Record<GroupName, string> {
    return {
      below: layoutKey(layout.below),
      active: `${layout.active.id}:${layout.active.visible}`,
      above: layoutKey(layout.above),
    };
  }

  private ensureBake(device: Affine, layout: LayerLayout): void {
    const keys = this.groupKeys(layout);
    const suppressionChanged = this.engine.suppressionVersion !== this.bakedSuppression;
    for (const name of GROUPS) {
      const group = this.groups[name];
      if (suppressionChanged || group.key !== keys[name]) {
        group.valid = false;
      }
    }
    const stale = GROUPS.filter((name) => !this.groups[name].valid);
    const viewChanged = !affineEquals(this.bakeMatrix, device);
    if (stale.length > 0) {
      // All caches must share one matrix, so a view change while rebuilding rebuilds them all.
      this.rebake(viewChanged ? GROUPS : stale, device, layout, keys);
      return;
    }
    if (!viewChanged) {
      return;
    }
    if (this.stats.lastRebakeMs <= this.rebakeBudgetMs) {
      this.rebake(GROUPS, device, layout, keys);
    } else {
      this.scheduleSettledRebake();
    }
  }

  private rebake(
    names: readonly GroupName[],
    device: Affine,
    layout: LayerLayout,
    keys: Record<GroupName, string>,
  ): void {
    const strokes = strokesByLayer(this.engine.document.strokes, (stroke) =>
      this.engine.isSuppressed(stroke.id),
    );
    for (const name of names) {
      const started = this.now();
      this.bakeGroup(name, device, layout, strokes);
      const group = this.groups[name];
      group.valid = true;
      group.key = keys[name];
      group.costMs = this.now() - started;
    }
    this.bakeMatrix = device;
    this.bakedSuppression = this.engine.suppressionVersion;
    this.bakedActiveLayerId = layout.active.id;
    this.bakedGroupOf = new Map([
      ...layout.below.map((layer) => [layer.id, 'below'] as const),
      [layout.active.id, 'active'] as const,
      ...layout.above.map((layer) => [layer.id, 'above'] as const),
    ]);
    this.stats = {
      ...this.stats,
      fullRebakes: this.stats.fullRebakes + 1,
      groupRebakes: this.stats.groupRebakes + names.length,
      lastRebakeMs: GROUPS.reduce((total, name) => total + this.groups[name].costMs, 0),
    };
  }

  private bakeGroup(
    name: GroupName,
    device: Affine,
    layout: LayerLayout,
    strokes: ReadonlyMap<string, readonly Stroke[]>,
  ): void {
    const group = this.groups[name];
    if (name === 'active') {
      // Always kept, even when empty, so new strokes can be baked into it incrementally.
      const surface = this.ensureGroupSurface(group);
      clearSurface(surface);
      group.drawable = layout.active.visible;
      if (layout.active.visible) {
        paintStrokes(
          surface.context,
          strokes.get(layout.active.id) ?? [],
          device,
          this.renderOptions,
        );
      }
      return;
    }
    const layers = layout[name].filter((layer) => layer.visible && strokes.has(layer.id));
    group.drawable = layers.length > 0;
    if (!group.drawable) {
      return; // nothing to draw: no need to allocate (or clear) a full-size bitmap
    }
    const surface = this.ensureGroupSurface(group);
    clearSurface(surface);
    compositeLayers(surface, this.ensureScratch(), layers, strokes, device, this.renderOptions);
  }

  private scheduleSettledRebake(): void {
    if (this.settleTimer !== null) {
      clearTimeout(this.settleTimer);
    }
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null;
      if (!this.disposed) {
        const layout = this.layout();
        this.rebake(GROUPS, this.deviceMatrix(), layout, this.groupKeys(layout));
        this.renderNow();
      }
    }, this.settleDelayMs);
  }

  private drawGroup(group: LayerGroup, bakeToDisplay: Affine): void {
    if (group.drawable && group.surface !== null) {
      this.drawSurface(group.surface, bakeToDisplay, 1);
    }
  }

  private drawSurface(surface: CanvasSurface, matrix: Affine, alpha: number): void {
    const { context } = this.display;
    setContextTransform(context, matrix);
    context.globalAlpha = alpha;
    context.drawImage(surface.canvas, 0, 0);
    context.globalAlpha = 1;
  }

  private drawTransientEdit(context: CanvasRenderingContext2D, device: Affine): void {
    const edit = this.engine.transient;
    if (edit === null) {
      return;
    }
    // Iterate in paint order so overlapping transient strokes keep their stacking. They are drawn
    // above every layer while the edit lasts, with their layer's opacity applied per stroke.
    const { document } = this.engine;
    for (const stroke of document.strokes) {
      if (!edit.ids.has(stroke.id)) {
        continue;
      }
      const opacity = stroke.opacity * (document.getLayer(stroke.layerId)?.opacity ?? 1);
      if (edit.kind === 'move') {
        setContextTransform(context, multiplyAffine(device, translateAffine(edit.dx, edit.dy)));
        drawStroke(context, { ...stroke, opacity }, this.renderOptions);
      } else {
        // Strokes about to be erased are shown as faint ghosts until the eraser is released.
        setContextTransform(context, device);
        drawStroke(context, { ...stroke, opacity: opacity * 0.25 }, this.renderOptions);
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

    if (this.suggestion !== null) {
      // The shape at the stroke's own width, faint, under a dashed outline of its path.
      setContextTransform(context, device);
      context.save();
      context.lineCap = 'round';
      context.lineJoin = 'round';
      context.beginPath();
      traceShape(context, this.suggestion.shape);
      context.globalAlpha = 0.35;
      context.strokeStyle = this.suggestion.color;
      context.lineWidth = this.suggestion.width;
      context.stroke();
      context.globalAlpha = 1;
      context.strokeStyle = OVERLAY_ACCENT;
      context.lineWidth = 2 / scale;
      context.setLineDash([6 / scale, 4 / scale]);
      context.stroke();
      context.restore();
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

  private ensureGroupSurface(group: LayerGroup): CanvasSurface {
    if (group.surface === null) {
      // Allocated lazily: a single-layer drawing never needs the below/above bitmaps.
      group.surface = this.createSizedSurface();
    }
    return group.surface;
  }

  private ensureScratch(): CanvasSurface {
    // Allocated lazily: most sessions never need the extra full-size buffer.
    this.scratch ??= this.createSizedSurface();
    return this.scratch;
  }

  private createSizedSurface(): CanvasSurface {
    const surface = createSurface();
    surface.canvas.width = this.display.canvas.width;
    surface.canvas.height = this.display.canvas.height;
    return surface;
  }

  private surfaces(): CanvasSurface[] {
    return [this.display, ...GROUPS.map((name) => this.groups[name].surface), this.scratch].filter(
      (surface): surface is CanvasSurface => surface !== null,
    );
  }
}
