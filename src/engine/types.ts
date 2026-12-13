/**
 * Core drawing data model.
 *
 * Strokes are stored as vectors (ordered, timestamped samples) rather than pixels. This keeps
 * the document resolution-independent, lets undo/redo operate on discrete objects, and preserves
 * enough information to replay or re-render a drawing later (e.g. with a different smoothing
 * algorithm, or in SVG).
 */

/** Brushes available for freehand strokes. */
export type BrushKind = 'pen' | 'marker' | 'highlighter' | 'eraser';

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
  readonly points: readonly StrokePoint[];
}

/** Identifier of the single implicit layer used until the layer system arrives. */
export const DEFAULT_LAYER_ID = 'layer-base';
