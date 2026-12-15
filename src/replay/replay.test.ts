import { describe, expect, it } from 'vitest';
import { timelineContents, type Timeline } from '../engine/timeline';
import { DEFAULT_LAYER } from '../engine/types';
import { createEngine, draw, randomSession } from '../test/editingSession';
import { makeStroke, point } from '../test/fixtures';
import { captionFor, CURSOR_LINGER_MS, partialStroke, ReplayPlayer } from './replayPlayer';
import {
  buildReplayScript,
  HOLD_END_MS,
  IDLE_SKIP_MS,
  LEAD_IN_MS,
  MAX_PAUSE_MS,
  stepsUntil,
} from './replayScript';

/** A stroke drawn for `duration` ms, committed at `time`. */
function timedStroke(id: string, time: number, duration: number) {
  return makeStroke({
    id,
    startedAt: time - duration,
    points: [point(0, 0, 0), point(10, 0, duration / 2), point(20, 0, duration)],
  });
}

function drawingTimeline(...strokes: { stroke: ReturnType<typeof timedStroke>; time: number }[]) {
  return {
    start: { layers: [DEFAULT_LAYER], strokes: [] },
    events: strokes.map(({ stroke, time }, index) => ({
      time,
      cause: { kind: 'do' as const, label: 'Draw stroke' },
      op: { kind: 'add' as const, stroke, index },
    })),
  } satisfies Timeline;
}

describe('replay script', () => {
  it('plays strokes over the time they took and shortens long pauses', () => {
    const a = timedStroke('a', 10_000, 800);
    const b = timedStroke('b', 70_000, 400); // drawn a minute later
    const timeline = drawingTimeline({ stroke: a, time: 10_000 }, { stroke: b, time: 70_000 });

    const skipping = buildReplayScript(timeline, { skipIdle: true });
    expect(skipping.steps.map((step) => [step.drawFrom, step.at])).toEqual([
      [LEAD_IN_MS, LEAD_IN_MS + 800],
      [LEAD_IN_MS + 800 + IDLE_SKIP_MS, LEAD_IN_MS + 800 + IDLE_SKIP_MS + 400],
    ]);
    expect(skipping.duration).toBe(LEAD_IN_MS + 800 + IDLE_SKIP_MS + 400 + HOLD_END_MS);

    const real = buildReplayScript(timeline, { skipIdle: false });
    // The 59.6 s pause is longer than the cap, so it is shortened to it.
    expect(real.steps[1]!.drawFrom).toBe(LEAD_IN_MS + 800 + MAX_PAUSE_MS);
    const short = buildReplayScript(
      drawingTimeline(
        { stroke: a, time: 10_000 },
        { stroke: timedStroke('b', 13_000, 400), time: 13_000 },
      ),
      { skipIdle: false },
    );
    // The 2.6 s pause (10.0 s → 12.6 s, when the second stroke starts) is kept as it was.
    expect(short.steps[1]!.drawFrom).toBe(LEAD_IN_MS + 800 + 2600);
  });

  it('frames everything that is ever drawn, including later erased strokes', () => {
    const { engine } = randomSession(11, 120);
    const script = buildReplayScript(engine.timeline.timeline, { skipIdle: true });
    expect(script.bounds).not.toBeNull();
    for (const stroke of engine.contents.strokes.filter((s) => s.brush !== 'eraser')) {
      for (const p of stroke.points) {
        expect(p.x).toBeGreaterThanOrEqual(script.bounds!.minX);
        expect(p.x).toBeLessThanOrEqual(script.bounds!.maxX);
      }
    }
  });

  it('reconstructs drawings recorded before timelines in drawing order', () => {
    const a = timedStroke('a', 5000, 300);
    const b = timedStroke('b', 2000, 300); // drawn earlier but painted later (e.g. moved up)
    const script = buildReplayScript(
      { start: { layers: [DEFAULT_LAYER], strokes: [a, b] }, events: [] },
      { skipIdle: true },
    );
    expect(script.reconstructedStrokes).toBe(2);
    expect(script.start.strokes).toEqual([]);
    expect(script.steps.map((step) => step.op.kind === 'add' && step.op.stroke.id)).toEqual([
      'a',
      'b',
    ]);
    // Times never run backwards.
    expect(script.steps[1]!.at).toBeGreaterThanOrEqual(script.steps[0]!.at);
  });
});

describe('replay player', () => {
  it('rebuilds the drawing exactly as it was at every moment, seeking in any order', () => {
    for (const seed of [21, 22, 23]) {
      const { engine } = randomSession(seed, 200);
      const timeline = engine.timeline.timeline;
      const script = buildReplayScript(timeline, { skipIdle: true });
      const player = new ReplayPlayer(script);
      player.seek(script.duration);
      expect(player.engine.contents).toEqual(engine.contents);

      // Random seeks (backwards, forwards, far jumps) match the timeline at that point.
      const times = [0.5, 0.1, 0.9, 0.3, 0.31, 0.7, 0, 1].map((f) => f * script.duration);
      for (const time of times) {
        player.seek(time);
        expect(player.engine.contents).toEqual(
          timelineContents(timeline, stepsUntil(script, time)),
        );
      }
    }
  });

  it('never changes the drawing it replays', () => {
    const { engine } = randomSession(5, 150);
    const before = engine.contents;
    const events = engine.timeline.eventCount;
    const version = engine.document.version;
    const player = new ReplayPlayer(
      buildReplayScript(engine.timeline.timeline, { skipIdle: false }),
    );
    for (let time = 0; time <= player.duration; time += player.duration / 37) {
      player.seek(time);
    }
    expect(engine.contents).toEqual(before);
    expect(engine.contents.strokes).toBe(before.strokes);
    expect(engine.timeline.eventCount).toBe(events);
    expect(engine.document.version).toBe(version);
  });

  it('shows the stroke being drawn sample by sample, with the cursor at its tip', () => {
    const engine = createEngine();
    const stroke = draw(engine, 0, 0)!;
    const script = buildReplayScript(engine.timeline.timeline, { skipIdle: true });
    const player = new ReplayPlayer(script);
    const step = script.steps[0]!;
    // Sample 3 was recorded 48 ms into the stroke.
    player.seek(step.drawFrom! + 48);
    expect(player.engine.activeStroke?.points).toHaveLength(4);
    expect(player.engine.document.strokeCount).toBe(0);
    expect(player.frame.get().cursor).toMatchObject({
      x: stroke.points[3]!.x,
      color: stroke.color,
    });
    player.seek(step.at);
    expect(player.engine.activeStroke).toBeNull();
    expect(player.engine.document.strokes).toEqual([stroke]);
    expect(player.frame.get().cursor).not.toBeNull();
    player.seek(step.at + CURSOR_LINGER_MS + 1);
    expect(player.frame.get().cursor).toBeNull();
  });

  it('names undo, redo and layer changes as they happen', () => {
    const engine = createEngine();
    draw(engine, 0, 0);
    engine.undo();
    engine.setLayerVisible(engine.activeLayerId, false);
    const script = buildReplayScript(engine.timeline.timeline, { skipIdle: true });
    const player = new ReplayPlayer(script);
    player.seek(script.steps[1]!.at);
    expect(player.frame.get().caption).toBe('Undo · Draw stroke');
    player.seek(script.steps[2]!.at);
    expect(player.frame.get().caption).toBe('Hide layer');
    expect(player.engine.layers[0]!.visible).toBe(false);
    expect(captionFor({ kind: 'redo', label: 'Move' })).toBe('Redo · Move');
  });

  it('reveals shapes along their outline', () => {
    const shape = makeStroke({
      shape: { kind: 'line', start: { x: 0, y: 0 }, end: { x: 100, y: 0 } },
      points: Array.from({ length: 10 }, (_, i) => point(i * 10, 0, 300)),
    });
    const half = partialStroke(shape, 150, 300);
    expect(half.stroke.points).toHaveLength(5);
    expect(half.stroke.shape).toBeUndefined();
    expect(half.tip?.x).toBe(40);
  });
});
