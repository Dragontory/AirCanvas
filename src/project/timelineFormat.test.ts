import { describe, expect, it } from 'vitest';
import { DrawingEngine } from '../engine/drawingEngine';
import { checkTimeline, timelineContents } from '../engine/timeline';
import { mulberry32 } from '../math/random';
import { PEN_STYLE, point, sequentialIds } from '../test/fixtures';
import { EMPTY_SPATIAL, parseProjectJson, serializeProject, type Project } from './projectFormat';

/** A drawing made through the engine with erasing, undo, moves, shapes and layer edits. */
function editedEngine(seed = 3) {
  const random = mulberry32(seed);
  let clock = 1_765_700_000_000;
  const engine = new DrawingEngine({
    createId: sequentialIds('s'),
    minPointDistance: 1,
    now: () => (clock += 40 + Math.floor(random() * 900)),
  });
  const draw = (brush: 'pen' | 'eraser' = 'pen') => {
    const x = Math.round(random() * 600);
    const y = Math.round(random() * 400);
    engine.beginStroke({ ...PEN_STYLE, brush }, point(x, y), clock);
    for (let i = 1; i < 8; i += 1) {
      engine.addPoint(point(x + i * 9.137, y + Math.sin(i) * 7.21, i * 16.7));
    }
    return engine.endStroke()!;
  };
  const first = draw();
  draw();
  draw('eraser');
  const layer = engine.addLayer('Ink')!;
  const second = draw();
  draw();
  engine.setSelection([second.id]);
  engine.nudgeSelection(13.337, -4.21);
  engine.convertToShape(
    first.id,
    { kind: 'line', start: { x: 0, y: 0 }, end: { x: 120.5, y: 3.25 } },
    'Convert to line',
  );
  engine.undo();
  engine.undo();
  engine.redo();
  engine.beginStrokeErase();
  engine.eraseStrokesNear([second.points[0]!], 30);
  engine.endStrokeErase();
  engine.setLayerOpacity(layer.id, 0.4);
  engine.setLayerVisible(layer.id, false);
  engine.setLayerVisible(layer.id, true);
  engine.renameLayer(layer.id, 'Outlines');
  engine.clear();
  engine.undo();
  return engine;
}

function projectOf(engine: DrawingEngine): Project {
  return {
    name: 'Timeline test',
    createdAt: '2026-12-14T10:00:00.000Z',
    modifiedAt: '2026-12-14T10:05:00.000Z',
    canvas: { background: 'dark', customBackground: '#24304a', grid: 'dots', mode: 'canvas' },
    view: { scale: 1, rotation: 0, tx: 0, ty: 0 },
    activeLayerId: engine.activeLayerId,
    layers: engine.layers,
    strokes: engine.document.strokes,
    spatial: EMPTY_SPATIAL,
    timeline: engine.timeline.timeline,
  };
}

describe('timeline in project files', () => {
  it('round-trips: the saved timeline replays to the saved drawing', () => {
    for (const seed of [1, 2, 3]) {
      const engine = editedEngine(seed);
      const text = serializeProject(projectOf(engine));
      const project = parseProjectJson(text);
      expect(project.notes).toBeUndefined();
      expect(project.timeline?.events).toHaveLength(engine.timeline.eventCount);
      expect(checkTimeline(project.timeline!, project)).toBeNull();
      // Causes and times survive (times to the millisecond).
      const original = engine.timeline.timeline.events;
      project.timeline!.events.forEach((event, index) => {
        expect(event.cause).toEqual(original[index]!.cause);
        expect(event.time).toBe(Math.round(original[index]!.time));
      });
      // Writing the parsed project again gives the same text.
      expect(serializeProject(project)).toBe(text);
    }
  });

  it('stores each stroke once: by id when it is in the drawing, else in the timeline', () => {
    const engine = editedEngine();
    const file = JSON.parse(serializeProject(projectOf(engine))) as {
      strokes: { id: string }[];
      timeline: { strokes: { id: string }[]; events: { op: string; s?: unknown }[] };
    };
    const finalIds = new Set(file.strokes.map((stroke) => stroke.id));
    const archived = file.timeline.strokes;
    // The archive holds earlier versions (before the move and the conversion) and erased strokes.
    expect(archived.length).toBeGreaterThan(0);
    const adds = file.timeline.events.filter((event) => event.op === 'add');
    for (const event of adds) {
      if (typeof event.s === 'string') {
        expect(finalIds.has(event.s)).toBe(true);
      } else {
        expect(archived[event.s as number]).toBeDefined();
      }
    }
    // One line per event.
    const text = serializeProject(projectOf(engine));
    expect(text).toMatch(/\n {6}\{"t":0,"l":"Draw stroke","op":"add","s":/);
  });

  it('opens the drawing without its timeline, with a note, when the timeline is damaged', () => {
    const engine = editedEngine();
    const file = JSON.parse(serializeProject(projectOf(engine))) as Record<string, unknown> & {
      timeline: { events: Record<string, unknown>[] };
    };
    file.timeline.events.splice(1, 1); // a missing change no longer leads to the drawing
    const project = parseProjectJson(JSON.stringify(file));
    expect(project.timeline).toBeUndefined();
    expect(project.strokes).toHaveLength(engine.document.strokeCount);
    expect(project.notes?.[0]).toMatch(/edit history could not be used/);

    const garbled = { ...file, timeline: { origin: 'yesterday' } };
    expect(parseProjectJson(JSON.stringify(garbled)).notes?.[0]).toMatch(/origin/);
  });

  it('opens version 3 files without a timeline, and continues recording from them', () => {
    const engine = editedEngine();
    const file = JSON.parse(serializeProject(projectOf(engine))) as Record<string, unknown>;
    delete file.timeline;
    file.version = 3;
    const project = parseProjectJson(JSON.stringify(file));
    expect(project.timeline).toBeUndefined();
    const reopened = new DrawingEngine({ createId: sequentialIds('n') });
    reopened.loadContents(project, project.activeLayerId, project.timeline);
    expect(reopened.timeline.timeline.start.strokes).toEqual(project.strokes);
    expect(timelineContents(reopened.timeline.timeline)).toEqual(reopened.contents);
  });
});
