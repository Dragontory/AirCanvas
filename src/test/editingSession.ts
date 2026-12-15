import type { DocumentContents } from '../engine/document';
import { DrawingEngine } from '../engine/drawingEngine';
import type { BrushKind } from '../engine/types';
import { mulberry32 } from '../math/random';
import { PEN_STYLE, point, sequentialIds } from './fixtures';

/**
 * Seeded editing sessions for timeline and replay tests: drawing, erasing (both kinds), shapes,
 * undo/redo, clear, moves, deletion, shape conversion and every layer edit, with a wall clock
 * that advances 250 ms per change. Checkpoints record the document after every operation.
 */

export function createEngine(maxEvents?: number, prefix = 's') {
  let clock = 1_000_000;
  const engine = new DrawingEngine({
    createId: sequentialIds(prefix),
    minPointDistance: 1,
    now: () => (clock += 250),
  });
  if (maxEvents !== undefined) {
    // A small limit exercises folding old events into the start.
    (engine.timeline as unknown as { maxEvents: number }).maxEvents = maxEvents;
  }
  return engine;
}

export function draw(engine: DrawingEngine, x: number, y: number, brush: BrushKind = 'pen') {
  if (!engine.beginStroke({ ...PEN_STYLE, brush }, point(x, y), 5000)) {
    return null;
  }
  for (let i = 1; i <= 6; i += 1) {
    engine.addPoint(point(x + i * 8, y + (i % 2) * 6, i * 16));
  }
  return engine.endStroke();
}

export const snapshot = (engine: DrawingEngine): DocumentContents => ({
  layers: engine.layers,
  strokes: engine.document.strokes,
});

/** A seeded editing session; after every operation the timeline must replay to the document. */
export function randomSession(seed: number, steps: number, maxEvents?: number) {
  const random = mulberry32(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
  const engine = createEngine(maxEvents);
  const checkpoints: { events: number; contents: DocumentContents }[] = [];
  const operations: (() => void)[] = [
    () => draw(engine, random() * 400, random() * 300),
    () => draw(engine, random() * 400, random() * 300),
    () => draw(engine, random() * 400, random() * 300, 'eraser'),
    () => {
      engine.beginShape(
        PEN_STYLE,
        {
          kind: 'rectangle',
          center: { x: random() * 400, y: random() * 300 },
          halfWidth: 20,
          halfHeight: 10,
          rotation: 0,
        },
        6000,
      );
      engine.endStroke();
    },
    () => engine.undo(),
    () => engine.undo(),
    () => engine.redo(),
    () => engine.clear(),
    () => {
      const strokes = engine.editableStrokes();
      if (strokes.length > 0) {
        engine.setSelection([pick(strokes).id]);
        engine.nudgeSelection(random() * 20 - 10, random() * 20 - 10);
      }
    },
    () => {
      const strokes = engine.editableStrokes();
      if (strokes.length > 0) {
        engine.setSelection(strokes.slice(0, 3).map((stroke) => stroke.id));
        engine.deleteSelection();
      }
    },
    () => {
      engine.beginStrokeErase();
      engine.eraseStrokesNear([{ x: random() * 400, y: random() * 300 }], 60);
      engine.endStrokeErase();
    },
    () => {
      const strokes = engine.editableStrokes().filter((stroke) => stroke.shape === undefined);
      if (strokes.length > 0) {
        engine.convertToShape(
          pick(strokes).id,
          { kind: 'line', start: { x: 0, y: 0 }, end: { x: 50, y: 5 } },
          'Convert to line',
        );
      }
    },
    () => engine.addLayer(),
    () => engine.deleteLayer(),
    () => engine.setActiveLayer(pick(engine.layers).id),
    () => engine.renameLayer(engine.activeLayerId, `Name ${Math.floor(random() * 100)}`),
    () => engine.setLayerOpacity(engine.activeLayerId, random()),
    () => engine.moveLayer(engine.activeLayerId, Math.floor(random() * engine.layers.length)),
    () => engine.setLayerVisible(pick(engine.layers).id, random() < 0.5),
    () => engine.setLayerLocked(pick(engine.layers).id, random() < 0.3),
  ];
  for (let step = 0; step < steps; step += 1) {
    pick(operations)();
    checkpoints.push({ events: engine.timeline.eventCount, contents: snapshot(engine) });
  }
  return { engine, checkpoints };
}
