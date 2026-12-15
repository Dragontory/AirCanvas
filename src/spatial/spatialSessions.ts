import type { StrokeStyle } from '../engine/types';
import type { Vec2 } from '../math/vec2';
import { timeToEpoch, type InputSample, type ToolSession } from '../input/toolSessions';
import type { ToolId } from '../state/tools';
import { drawingPlane, intersectPlane, withDepth, type DrawingPlane } from './drawingPlane';
import { rayThrough, type OrbitView, type ViewportSize } from './orbitView';
import type { SpatialEngine } from './spatialEngine';
import { strokesHitByRay } from './spatialGeometry';
import {
  clampSpatialWidth,
  SPATIAL_UNITS_PER_SIZE,
  type SpatialStroke,
  type SpatialStyle,
} from './types';

/**
 * The tools that work in 3D mode: the pen and marker draw tubes (with their own size, opacity
 * and the ink colour), the eraser removes whole strokes, and the hand orbits the camera.
 */
export const SPATIAL_TOOLS = ['hand', 'pen', 'marker', 'eraser'] as const;
export type SpatialToolId = (typeof SPATIAL_TOOLS)[number];

export function isSpatialTool(tool: ToolId): tool is SpatialToolId {
  return (SPATIAL_TOOLS as readonly ToolId[]).includes(tool);
}

/** The tool a 2D tool acts as in 3D: tools without a 3D version draw with the pen. */
export function spatialToolFor(tool: ToolId): SpatialToolId {
  return isSpatialTool(tool) ? tool : 'pen';
}

/** A 2D brush style as a tube: the size (px) becomes a diameter in world units. */
export function toSpatialStyle(style: StrokeStyle): SpatialStyle {
  return {
    color: style.color,
    width: clampSpatialWidth(style.width * SPATIAL_UNITS_PER_SIZE),
    opacity: style.opacity,
  };
}

/** What 3D sessions need from the view (read at the time of each sample). */
export interface SpatialViewController {
  getView(): OrbitView;
  getViewport(): ViewportSize;
  getDepth(): number;
  orbitByDrag(dx: number, dy: number): void;
  panBy(dx: number, dy: number): void;
}

export interface SpatialSessionContext {
  readonly engine: SpatialEngine;
  readonly view: SpatialViewController;
  readonly onStrokeCommitted?: (stroke: SpatialStroke) => void;
}

export type SpatialAction = 'draw' | 'erase' | 'orbit' | 'pan';

export interface SpatialSessionStart {
  readonly action: SpatialAction;
  /** The tube style (draw only). */
  readonly style: SpatialStyle | null;
  readonly sample: InputSample;
}

/** Samples closer than this on screen to the last one are skipped while drawing. */
const MIN_SCREEN_SPACING_PX = 0.75;
/** The eraser tests the path between samples every this many pixels, so fast moves still hit. */
const ERASE_STEP_PX = 4;

/** Where a viewport point meets the drawing plane (null: the ray misses it). */
export function planePoint(
  view: OrbitView,
  viewport: ViewportSize,
  plane: DrawingPlane,
  local: Vec2,
) {
  return intersectPlane(rayThrough(view, local, viewport), plane);
}

/**
 * Starts a 3D session. Drawing casts each sample from the camera onto the drawing plane: the
 * plane's orientation is fixed when the stroke starts, its depth is read for every sample, so
 * changing the depth during a stroke (wheel, keys) draws into the depth.
 */
export function startSpatialSession(
  context: SpatialSessionContext,
  start: SpatialSessionStart,
): ToolSession | null {
  const { engine, view } = context;
  switch (start.action) {
    case 'draw': {
      if (start.style === null) {
        return null;
      }
      const cameraView = view.getView();
      const plane = drawingPlane(cameraView, view.getDepth());
      const origin = start.sample.time;
      const pointFor = (sample: InputSample) => {
        const current = withDepth(plane, cameraView.target, view.getDepth());
        const hit = planePoint(view.getView(), view.getViewport(), current, sample.local);
        return hit === null ? null : { ...hit, t: Math.max(0, sample.time - origin) };
      };
      const first = pointFor(start.sample);
      if (first === null) {
        return null;
      }
      engine.beginStroke(start.style, first, timeToEpoch(start.sample.time));
      let last = start.sample.local;
      let lastDepth = view.getDepth();
      return {
        kind: 'draw',
        move: (samples) => {
          for (const sample of samples) {
            // A sample at the same place still counts when the plane moved under it.
            const depth = view.getDepth();
            const distance = Math.hypot(sample.local.x - last.x, sample.local.y - last.y);
            if (distance < MIN_SCREEN_SPACING_PX && depth === lastDepth) {
              continue;
            }
            const point = pointFor(sample);
            if (point !== null) {
              engine.addPoint(point);
              last = sample.local;
              lastDepth = depth;
            }
          }
        },
        end: () => {
          const stroke = engine.endStroke();
          if (stroke !== null) {
            context.onStrokeCommitted?.(stroke);
          }
        },
        cancel: () => {
          engine.cancelStroke();
        },
      };
    }
    case 'erase': {
      engine.beginErase();
      const hitAt = (local: Vec2): void => {
        const ray = rayThrough(view.getView(), local, view.getViewport());
        engine.markErase(strokesHitByRay(engine.strokes, ray, view.getViewport()));
      };
      hitAt(start.sample.local);
      let last = start.sample.local;
      return {
        kind: 'erase',
        move: (samples) => {
          for (const sample of samples) {
            const distance = Math.hypot(sample.local.x - last.x, sample.local.y - last.y);
            const steps = Math.max(1, Math.ceil(distance / ERASE_STEP_PX));
            for (let step = 1; step <= steps; step += 1) {
              const t = step / steps;
              hitAt({
                x: last.x + (sample.local.x - last.x) * t,
                y: last.y + (sample.local.y - last.y) * t,
              });
            }
            last = sample.local;
          }
        },
        end: () => {
          engine.endErase();
        },
        cancel: () => {
          engine.endErase(false);
        },
      };
    }
    case 'orbit':
    case 'pan': {
      let last = start.sample.local;
      const move = (dx: number, dy: number): void => {
        if (start.action === 'orbit') {
          view.orbitByDrag(dx, dy);
        } else {
          view.panBy(dx, dy);
        }
      };
      return {
        kind: 'pan',
        move: (samples) => {
          const current = samples[samples.length - 1]!.local;
          move(current.x - last.x, current.y - last.y);
          last = current;
        },
        end: () => undefined,
        cancel: () => undefined,
      };
    }
  }
}

/** The 3D action for a 2D tool session request (from hand input or the pointer). */
export function spatialActionFor(tool: ToolId): SpatialAction {
  const spatial = spatialToolFor(tool);
  return spatial === 'eraser' ? 'erase' : spatial === 'hand' ? 'orbit' : 'draw';
}
