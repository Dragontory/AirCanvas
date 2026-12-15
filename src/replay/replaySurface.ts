import type { Bounds } from '../math/bounds';
import { IDENTITY_SIMILARITY, type Similarity } from '../math/similarity';
import type { CanvasBackground } from '../render/background';
import { CanvasRenderer, type ViewSource } from '../render/canvasRenderer';
import type { ElementSize } from '../render/observeCanvasSize';
import { fitViewToBounds } from '../view/viewTransform';
import type { ReplayFrame, ReplayPlayer } from './replayPlayer';

/** The replay is framed with this much space (CSS pixels) around the artwork. */
export const REPLAY_PADDING = 40;

/** A fixed view framing `bounds` in the current viewport (refitted on resize). */
class FittedView implements ViewSource {
  private view: Similarity = IDENTITY_SIMILARITY;
  private readonly listeners = new Set<() => void>();
  private readonly bounds: Bounds | null;

  constructor(bounds: Bounds | null) {
    this.bounds = bounds;
  }

  getView(): Similarity {
    return this.view;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  fit(width: number, height: number): void {
    const padding = Math.min(REPLAY_PADDING, width / 8, height / 8);
    this.view =
      this.bounds === null
        ? { ...IDENTITY_SIMILARITY, tx: width / 2, ty: height / 2 }
        : fitViewToBounds(IDENTITY_SIMILARITY, this.bounds, { width, height }, padding);
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export interface ReplaySurfaceOptions {
  readonly background: CanvasBackground;
  /** Draw the cursor at the tip of the stroke being drawn. */
  readonly showCursor: boolean;
  /** Also paint the caption (undo, layer changes…) into the image, for video export. */
  readonly paintCaption?: boolean;
}

/**
 * Draws a replay: the player's engine through the ordinary `CanvasRenderer` (so layers, erasers,
 * blending and opacity look exactly as in the editor), framed to fit, with the replay cursor on
 * top. Used on screen and, on its own canvas, for timelapse video.
 */
export class ReplaySurface {
  readonly renderer: CanvasRenderer;
  private readonly view: FittedView;
  private readonly player: ReplayPlayer;
  private options: ReplaySurfaceOptions;
  private readonly unsubscribe: () => void;

  constructor(canvas: HTMLCanvasElement, player: ReplayPlayer, options: ReplaySurfaceOptions) {
    this.player = player;
    this.options = options;
    this.view = new FittedView(player.script.bounds);
    this.renderer = new CanvasRenderer(canvas, player.engine, this.view);
    this.renderer.setBackground(options.background);
    this.renderer.setOverlayPainter(this.paint);
    // The cursor and caption change without a document change: repaint on every frame update.
    this.unsubscribe = player.frame.subscribe(() => {
      this.renderer.requestRender();
    });
  }

  setOptions(options: ReplaySurfaceOptions): void {
    this.options = options;
    this.renderer.setBackground(options.background);
    this.renderer.requestRender();
  }

  resize(size: ElementSize): void {
    this.view.fit(size.cssWidth, size.cssHeight);
    this.renderer.resize(size);
  }

  dispose(): void {
    this.unsubscribe();
    this.renderer.dispose();
  }

  private readonly paint = (context: CanvasRenderingContext2D, _device: unknown, scale: number) => {
    const frame = this.player.frame.get();
    if (this.options.showCursor) {
      paintCursor(context, frame, scale);
    }
    if (this.options.paintCaption === true) {
      paintCaption(context, frame);
    }
  };
}

/** A ring around the tip of the stroke being drawn, sized like the brush (at least 6 px). */
function paintCursor(context: CanvasRenderingContext2D, frame: ReplayFrame, scale: number): void {
  const cursor = frame.cursor;
  if (cursor === null) {
    return;
  }
  const radius = Math.max(cursor.width / 2 + 2 / scale, 6 / scale);
  context.lineWidth = 1.5 / scale;
  context.beginPath();
  context.arc(cursor.x, cursor.y, radius, 0, Math.PI * 2);
  context.strokeStyle = 'rgba(0, 0, 0, 0.55)';
  context.stroke();
  context.beginPath();
  context.arc(cursor.x, cursor.y, radius + 1.5 / scale, 0, Math.PI * 2);
  context.strokeStyle = cursor.brush === 'eraser' ? '#ffffff' : cursor.color;
  context.stroke();
}

/** The caption as a small pill at the bottom left, in device pixels. */
function paintCaption(context: CanvasRenderingContext2D, frame: ReplayFrame): void {
  if (frame.caption === null) {
    return;
  }
  const canvas = context.canvas;
  const unit = Math.max(1, canvas.height / 720);
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.font = `${Math.round(15 * unit)}px Inter, system-ui, sans-serif`;
  const width = context.measureText(frame.caption).width + 24 * unit;
  const height = 30 * unit;
  const x = 20 * unit;
  const y = canvas.height - height - 20 * unit;
  context.fillStyle = 'rgba(12, 13, 16, 0.78)';
  context.beginPath();
  context.roundRect(x, y, width, height, height / 2);
  context.fill();
  context.fillStyle = '#ececf1';
  context.textBaseline = 'middle';
  context.fillText(frame.caption, x + 12 * unit, y + height / 2);
}
