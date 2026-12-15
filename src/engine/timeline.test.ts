import { describe, expect, it } from 'vitest';
import { createEngine, draw, randomSession } from '../test/editingSession';
import { checkTimeline, timelineContents, type Timeline } from './timeline';

describe('edit timeline', () => {
  it('replays a random editing session to the same document after every operation', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const { engine, checkpoints } = randomSession(seed, 250);
      const timeline = engine.timeline.timeline;
      for (const { events, contents } of checkpoints) {
        expect(timelineContents(timeline, events)).toEqual(contents);
      }
      expect(checkTimeline(timeline, engine.contents)).toBeNull();
    }
  });

  it('records what caused each change, including undo and redo', () => {
    const engine = createEngine();
    draw(engine, 0, 0);
    engine.undo();
    engine.redo();
    engine.setLayerVisible(engine.activeLayerId, false);
    engine.setLayerVisible(engine.activeLayerId, true);
    const layer = engine.addLayer()!;
    engine.setLayerOpacity(layer.id, 0.5);
    const events = engine.timeline.timeline.events;
    expect(events.map((event) => [event.cause.kind, event.cause.label, event.op.kind])).toEqual([
      ['do', 'Draw stroke', 'add'],
      ['undo', 'Draw stroke', 'remove'],
      ['redo', 'Draw stroke', 'add'],
      ['do', 'Hide layer', 'layers'],
      ['do', 'Show layer', 'layers'],
      ['do', 'Add layer', 'layers'],
      ['do', 'Layer opacity', 'layers'],
    ]);
    // Times come from the wall clock and never decrease.
    const times = events.map((event) => event.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it('records moves as offsets and conversions as replacements', () => {
    const engine = createEngine();
    const stroke = draw(engine, 0, 0)!;
    engine.setSelection([stroke.id]);
    engine.nudgeSelection(12, -3);
    engine.convertToShape(
      stroke.id,
      { kind: 'line', start: { x: 0, y: 0 }, end: { x: 40, y: 0 } },
      'Convert',
    );
    const ops = engine.timeline.timeline.events.map((event) => event.op);
    expect(ops[1]).toEqual({ kind: 'move', ids: [stroke.id], dx: 12, dy: -3 });
    expect(ops[2]?.kind).toBe('replace');
  });

  it('starts from the opened document when a drawing has no timeline, and continues a saved one', () => {
    const source = createEngine();
    draw(source, 0, 0);
    draw(source, 50, 0);
    const saved: Timeline = source.timeline.timeline;

    const opened = createEngine();
    opened.loadContents(source.contents);
    expect(opened.timeline.timeline.start).toEqual(source.contents);
    expect(opened.timeline.eventCount).toBe(0);

    const resumed = createEngine(undefined, 'r');
    resumed.loadContents(source.contents, undefined, saved);
    draw(resumed, 100, 0);
    const timeline = resumed.timeline.timeline;
    expect(timeline.events).toHaveLength(3);
    expect(checkTimeline(timeline, resumed.contents)).toBeNull();
  });

  it('folds the oldest events into the start beyond its limit, still replaying exactly', () => {
    const { engine } = randomSession(7, 300, 40);
    const timeline = engine.timeline.timeline;
    expect(timeline.events.length).toBeLessThanOrEqual(40);
    expect(timelineContents(timeline)).toEqual(engine.contents);
  });

  it('reports a timeline that does not lead to the document', () => {
    const engine = createEngine();
    const first = draw(engine, 0, 0)!;
    draw(engine, 50, 0);
    const timeline = engine.timeline.timeline;
    expect(checkTimeline(timeline, { ...engine.contents, strokes: [first] })).toMatch(
      /2 strokes instead of 1/,
    );
    const broken: Timeline = {
      ...timeline,
      events: [{ ...timeline.events[0]!, op: { kind: 'remove', ids: ['missing'] } }],
    };
    expect(checkTimeline(broken, engine.contents)).toMatch(/missing/);
  });
});
