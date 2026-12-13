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
 * Exact geometric description of a shape stroke. Kept alongside the sampled outline so shapes
 * render perfectly at any zoom and can later be exported as true SVG primitives.
 */
export type ShapeDescriptor = LineShape | BoxShape;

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

/** Identifier of the single implicit layer used until the layer system arrives. */
export const DEFAULT_LAYER_ID = 'layer-base';
