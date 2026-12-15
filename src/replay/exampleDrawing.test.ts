// The committed file, as text (Vite's `?raw` import).
import committed from '../../public/examples/harbour-at-dusk.aircanvas.json?raw';
import { describe, expect, it } from 'vitest';
import { parseProjectJson } from '../project/projectFormat';
import { EXAMPLE_PATH, exampleProjectJson } from './exampleDrawing';
import { ReplayPlayer } from './replayPlayer';
import { buildReplayScript, IDLE_SKIP_MS } from './replayScript';

/** Numbers at the file's precision (a replayed move adds its offset to the stored original). */
const atFilePrecision = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (_key, item: unknown) =>
      typeof item === 'number' ? Math.round(item * 100) / 100 : item,
    ),
  );

describe('bundled example drawing', () => {
  it('is up to date with its script (run `npm run example` after changing it)', () => {
    expect(EXAMPLE_PATH).toBe('examples/harbour-at-dusk.aircanvas.json');
    expect(committed).toBe(exampleProjectJson());
  });

  it('opens cleanly with its edit history', () => {
    const project = parseProjectJson(committed);
    expect(project.notes).toBeUndefined();
    expect(project.timeline).toBeDefined();
    expect(project.layers.map((layer) => layer.name)).toEqual(['Sky', 'Sea', 'Boat']);
  });

  it('exercises everything replay has to reproduce', () => {
    const { timeline } = parseProjectJson(committed);
    const labels = new Set(timeline!.events.map((event) => event.cause.label));
    const kinds = new Set(timeline!.events.map((event) => event.op.kind));
    expect(timeline!.events.some((event) => event.cause.kind === 'undo')).toBe(true);
    for (const label of [
      'Draw shape',
      'Erase',
      'Erase strokes',
      'Move',
      'Hide layer',
      'Show layer',
    ]) {
      expect(labels).toContain(label);
    }
    expect(kinds).toEqual(new Set(['add', 'remove', 'move', 'layers']));
  });

  it('replays to exactly the saved drawing, and skipping idle time shortens the long break', () => {
    const project = parseProjectJson(committed);
    const skipping = buildReplayScript(project.timeline!, { skipIdle: true });
    const real = buildReplayScript(project.timeline!, { skipIdle: false });
    const player = new ReplayPlayer(skipping);
    player.seek(skipping.duration);
    expect(atFilePrecision(player.engine.contents)).toEqual(
      atFilePrecision({ layers: project.layers, strokes: project.strokes }),
    );
    expect(real.duration - skipping.duration).toBeGreaterThan(30_000 - IDLE_SKIP_MS);
  });
});
