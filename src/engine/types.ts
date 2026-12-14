import type { Vec2 } from '../math/vec2';

/**
 * Core drawing data model.
 *
 * Strokes are stored as vectors (ordered, timestamped samples) rather than pixels. This keeps
 * the document resolution-independent, lets undo/redo operate on discrete objects, and preserves
 * enough information to replay or re-render a drawing later (e.g. with a different smoothing
 * algorithm, or in SVG).
 */

/** Brushes available for freehand strokes. Shapes are drawn with the pen brush. */
export type BrushKind = 'pen' | 'pencil' | 'marker' | 'highlighter' | 'eraser';

export type ShapeKind = 'line' | 'rectangle' | 'ellipse';

/** A straight segment between two world points. */
export interface LineShape {
  readonly kind: 'line';
  readonly start: Vec2;
  readonly end: Vec2;
}

/** A rectangle or ellipse described by its centre, half extents and rotation (radians). */
export interface BoxShape {
  readonly kind: 'rectangle' | 'ellipse';
  readonly center: Vec2;
  readonly halfWidth: number;
  readonly halfHeight: number;
  readonly rotation: number;
}

/**
 * A closed polygon through its vertices (triangles and other polygons come from shape
 * recognition; there is no polygon drawing tool).
 */
export interface PolygonShape {
  readonly kind: 'polygon';
  readonly points: readonly Vec2[];
}

/** Vertex limits of a polygon shape. */
export const MIN_POLYGON_POINTS = 3;
export const MAX_POLYGON_POINTS = 64;

/**
 * Exact geometric description of a shape stroke. Kept alongside the sampled outline so shapes
 * render perfectly at any zoom and can be exported as true SVG primitives.
 */
export type ShapeDescriptor = LineShape | BoxShape | PolygonShape;

/** A single input sample along a stroke, in world (canvas) coordinates. */
export interface StrokePoint {
  readonly x: number;
  readonly y: number;
  /** Milliseconds since the stroke started (`Stroke.startedAt`). */
  readonly t: number;
  /** Normalised pressure in [0, 1]. Mouse input reports a neutral 0.5. */
  readonly pressure: number;
}

/** Visual parameters shared by an in-progress stroke and a committed stroke. */
export interface StrokeStyle {
  readonly brush: BrushKind;
  /** Colour as a lowercase `#rrggbb` hex string. */
  readonly color: string;
  /** Nominal brush diameter in world units. */
  readonly width: number;
  /** Stroke opacity in [0, 1]; for the eraser this is erase strength. */
  readonly opacity: number;
}

/** A committed, immutable stroke in the drawing document. */
export interface Stroke extends StrokeStyle {
  readonly id: string;
  readonly layerId: string;
  /** Wall-clock start time in Unix epoch milliseconds. */
  readonly startedAt: number;
  /**
   * Freehand: the input samples. Shapes: the sampled outline (used for hit testing and bounds;
   * rendering uses `shape`).
   */
  readonly points: readonly StrokePoint[];
  readonly shape?: ShapeDescriptor;
}

/**
 * A layer: a named group of strokes composited as a unit. Strokes refer to their layer by id;
 * the document's layer list gives the stacking order (index 0 is the bottom).
 *
 * An eraser stroke cuts only its own layer, because each layer is rendered on its own before it
 * is composited with the layer's opacity.
 */
export interface Layer {
  readonly id: string;
  readonly name: string;
  readonly visible: boolean;
  /** Locked layers cannot be drawn on, erased, selected or deleted. */
  readonly locked: boolean;
  /** Opacity in [0, 1], applied to the layer as a whole after its strokes are composited. */
  readonly opacity: number;
}

/** Identifier of the layer every new document starts with. */
export const DEFAULT_LAYER_ID = 'layer-base';
export const MAX_LAYERS = 32;
export const MAX_LAYER_NAME_LENGTH = 60;

export function createLayer(id: string, name: string): Layer {
  return { id, name, visible: true, locked: false, opacity: 1 };
}

export const DEFAULT_LAYER: Layer = createLayer(DEFAULT_LAYER_ID, 'Layer 1');
