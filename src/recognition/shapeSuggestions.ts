import type { DrawingEngine } from '../engine/drawingEngine';
import type { Stroke } from '../engine/types';
import type { Similarity } from '../math/similarity';
import { createLiveValue, type LiveValue } from '../state/liveValue';
import { recognizeShape, type Recognition, type ShapeSensitivity } from './shapeRecognition';

/** A recognised shape offered for a just-finished stroke. */
export interface ShapeSuggestion {
  readonly stroke: Stroke;
  readonly recognition: Recognition;
}

export interface ShapeSuggestionSettings {
  readonly enabled: boolean;
  readonly sensitivity: ShapeSensitivity;
}

export interface ShapeSuggestionOptions {
  readonly engine: DrawingEngine;
  readonly getSettings: () => ShapeSuggestionSettings;
  /** The current view: strokes smaller than a minimum *on screen* are not analysed. */
  readonly getView: () => Similarity;
  /** How long an unanswered suggestion stays (ms). */
  readonly timeoutMs?: number;
}

/** A suggestion nobody answers disappears after this long. */
export const SUGGESTION_TIMEOUT_MS = 8000;
/** Strokes smaller than this on screen (bounding-box diagonal, CSS px) are not analysed. */
export const MIN_SHAPE_SCREEN_SIZE = 24;

/**
 * Offers to turn a finished freehand stroke into the shape it resembles. Nothing changes until
 * the suggestion is accepted (button, Enter, or a thumbs up); the conversion is one undoable step.
 *
 * A suggestion is withdrawn when the next stroke begins, when its stroke is changed or removed
 * (undo, erase, move), when it is dismissed (button, Escape), or after
 * {@link SUGGESTION_TIMEOUT_MS}. Erasers, shapes and strokes too small on screen are never
 * analysed.
 */
export class ShapeSuggestions {
  readonly current: LiveValue<ShapeSuggestion | null> = createLiveValue<ShapeSuggestion | null>(
    null,
  );

  private readonly options: ShapeSuggestionOptions;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribers: (() => void)[] = [];

  constructor(options: ShapeSuggestionOptions) {
    this.options = options;
  }

  /** Starts watching the engine for reasons to withdraw a suggestion. Returns a detach function. */
  attach(): () => void {
    const { engine } = this.options;
    const check = (): void => {
      const suggestion = this.current.get();
      if (
        suggestion !== null &&
        (engine.isDrawing || engine.document.getStroke(suggestion.stroke.id) !== suggestion.stroke)
      ) {
        this.dismiss();
      }
    };
    this.unsubscribers = [engine.subscribe(check), engine.document.subscribe(check)];
    return () => {
      for (const unsubscribe of this.unsubscribers) {
        unsubscribe();
      }
      this.unsubscribers = [];
      this.dismiss();
    };
  }

  /**
   * Analyses a stroke that was just committed and shows a suggestion if it is recognised.
   * Returns the recognition (or null).
   */
  offer(stroke: Stroke): Recognition | null {
    this.dismiss();
    const settings = this.options.getSettings();
    if (!settings.enabled || stroke.brush === 'eraser' || stroke.shape !== undefined) {
      return null;
    }
    const view = this.options.getView();
    const recognition = recognizeShape(stroke.points, {
      sensitivity: settings.sensitivity,
      minSize: MIN_SHAPE_SCREEN_SIZE / view.scale,
      viewRotation: view.rotation,
    });
    if (recognition === null || this.options.engine.document.getStroke(stroke.id) !== stroke) {
      return null;
    }
    this.current.set({ stroke, recognition });
    this.timer = setTimeout(() => {
      this.timer = null;
      this.dismiss();
    }, this.options.timeoutMs ?? SUGGESTION_TIMEOUT_MS);
    return recognition;
  }

  /** Converts the stroke into the suggested shape. Returns whether it was converted. */
  accept(): boolean {
    const suggestion = this.current.get();
    if (suggestion === null) {
      return false;
    }
    this.dismiss();
    return this.options.engine.convertToShape(
      suggestion.stroke.id,
      suggestion.recognition.shape,
      suggestion.recognition.label,
    );
  }

  /** Withdraws the suggestion, keeping the freehand stroke. */
  dismiss(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.current.get() !== null) {
      this.current.set(null);
    }
  }
}
