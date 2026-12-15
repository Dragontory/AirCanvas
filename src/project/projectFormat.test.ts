import { describe, expect, it } from 'vitest';
import { createLayer, DEFAULT_LAYER, type Stroke } from '../engine/types';
import { linePoints, makeStroke } from '../test/fixtures';
import {
  encodeProject,
  migrateProject,
  parseProject,
  parseProjectJson,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  ProjectFormatError,
  projectFileName,
  serializeProject,
  type Project,
} from './projectFormat';

const NOW = new Date('2026-12-14T10:00:00.000Z');

function sampleProject(overrides: Partial<Project> = {}): Project {
  const sketch = { ...createLayer('layer-sketch', 'Sketch'), opacity: 0.5, locked: true };
  const ink = { ...createLayer('layer-ink', 'Ink'), visible: false };
  return {
    name: 'Harbour study',
    createdAt: '2026-12-01T08:00:00.000Z',
    modifiedAt: '2026-12-14T09:30:00.000Z',
    canvas: { background: 'custom', customBackground: '#1d2b3a', grid: 'lines', mode: 'ar' },
    view: { scale: 1.5, rotation: 0.25, tx: -40, ty: 12.5 },
    activeLayerId: 'layer-ink',
    layers: [sketch, ink],
    strokes: [
      makeStroke({ id: 'a', layerId: 'layer-sketch', brush: 'pencil', color: '#e8655a' }),
      makeStroke({ id: 'b', layerId: 'layer-ink', brush: 'eraser', points: linePoints(1) }),
      makeStroke({
        id: 'c',
        layerId: 'layer-ink',
        brush: 'pen',
        shape: {
          kind: 'ellipse',
          center: { x: 10, y: 20 },
          halfWidth: 30,
          halfHeight: 15,
          rotation: 0.5,
        },
        points: [],
      }),
      makeStroke({
        id: 'd',
        layerId: 'layer-ink',
        shape: { kind: 'line', start: { x: 0, y: 0 }, end: { x: 40, y: 0 } },
        points: [],
      }),
      makeStroke({
        id: 'e',
        layerId: 'layer-ink',
        brush: 'marker',
        shape: {
          kind: 'polygon',
          points: [
            { x: 0, y: 0 },
            { x: 50, y: 10.25 },
            { x: 20, y: 60 },
          ],
        },
        points: [],
      }),
    ],
    spatial: {
      view: { target: { x: 1, y: 2.5, z: -0.75 }, distance: 9, azimuth: 0.5, elevation: 0.25 },
      depth: 1.25,
      strokes: [
        {
          id: 'tube',
          color: '#5aa9f5',
          width: 0.04,
          opacity: 1,
          startedAt: 1765706290511,
          points: [
            { x: 0, y: 1, z: 0, t: 0 },
            { x: 0.5, y: 1.25, z: -0.125, t: 16.7 },
          ],
        },
        {
          id: 'ball',
          color: '#f26b5b',
          width: 0.3,
          opacity: 0.5,
          startedAt: 1765706291000,
          points: [{ x: -2, y: 0, z: 3, t: 0 }],
        },
      ],
    },
    ...overrides,
  };
}

/** Parses JSON of a structurally modified file and returns the error it raises. */
function importError(mutate: (file: Record<string, unknown>) => void): ProjectFormatError {
  const file = JSON.parse(serializeProject(sampleProject())) as Record<string, unknown>;
  mutate(file);
  try {
    parseProject(file, NOW);
  } catch (error) {
    if (error instanceof ProjectFormatError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected the import to fail');
}

const strokesOf = (file: Record<string, unknown>) => file.strokes as Record<string, unknown>[];
const layersOf = (file: Record<string, unknown>) => file.layers as Record<string, unknown>[];

describe('project format', () => {
  describe('round trip', () => {
    it('preserves layers, strokes, timestamps, canvas settings and the view', () => {
      const project = sampleProject();
      const restored = parseProjectJson(serializeProject(project), NOW);
      expect(restored.name).toBe(project.name);
      expect(restored.createdAt).toBe(project.createdAt);
      expect(restored.modifiedAt).toBe(project.modifiedAt);
      expect(restored.canvas).toEqual(project.canvas);
      expect(restored.view).toEqual(project.view);
      expect(restored.activeLayerId).toBe('layer-ink');
      expect(restored.layers).toEqual(project.layers);
      expect(restored.strokes.map((stroke) => stroke.startedAt)).toEqual(
        project.strokes.map((stroke) => stroke.startedAt),
      );
      const [freehand] = restored.strokes;
      expect(freehand).toEqual(project.strokes[0]);
      expect(restored.spatial).toEqual(project.spatial);
    });

    it('rounds 3D samples to 1/1000 unit, and re-serialising is lossless', () => {
      const project = sampleProject({
        spatial: {
          view: sampleProject().spatial.view,
          depth: 0,
          strokes: [
            {
              id: 'r',
              color: '#ffffff',
              width: 0.123456,
              opacity: 1,
              startedAt: 0,
              points: [{ x: 1.23456, y: -0.0000001, z: 2.0004, t: 16.66666 }],
            },
          ],
        },
      });
      const json = serializeProject(project);
      const restored = parseProjectJson(json, NOW);
      expect(restored.spatial.strokes[0]!.points[0]).toEqual({ x: 1.235, y: 0, z: 2, t: 16.7 });
      expect(restored.spatial.strokes[0]!.width).toBe(0.1235);
      expect(serializeProject(restored)).toBe(json);
    });

    it('stores shapes exactly and rebuilds their outline on load', () => {
      const restored = parseProjectJson(serializeProject(sampleProject()), NOW);
      const ellipse = restored.strokes.find((stroke) => stroke.id === 'c')!;
      expect(ellipse.shape).toEqual(sampleProject().strokes[2]!.shape);
      expect(ellipse.points.length).toBeGreaterThan(8);
      const file = encodeProject(sampleProject());
      expect(file.strokes[2]).not.toHaveProperty('points');
    });

    it('rounds samples to 1/100 unit, and re-serialising is lossless', () => {
      const stroke = makeStroke({
        id: 'r',
        layerId: 'layer-ink',
        points: [{ x: 1.234567, y: -0.0000001, t: 16.66666, pressure: 0.3333333 }],
      });
      const project = sampleProject({ strokes: [stroke] });
      const json = serializeProject(project);
      const restored = parseProjectJson(json, NOW);
      expect(restored.strokes[0]!.points[0]).toEqual({ x: 1.23, y: 0, t: 16.7, pressure: 0.333 });
      expect(serializeProject(restored)).toBe(json);
    });

    it('writes readable JSON with one line per layer and stroke', () => {
      const json = serializeProject(sampleProject());
      const lines = json.trimEnd().split('\n');
      expect(lines[0]).toBe('{');
      expect(lines).toContain(`  "format": "${PROJECT_FORMAT}",`);
      expect(lines.filter((line) => line.startsWith('    {"id":'))).toHaveLength(7);
      expect(lines.filter((line) => line.startsWith('      {"id":'))).toHaveLength(2);
      expect(lines).toContain('  "spatial": {');
      expect(() => JSON.parse(json) as unknown).not.toThrow();
    });

    it('round-trips an empty drawing', () => {
      const project = sampleProject({ layers: [DEFAULT_LAYER], strokes: [], activeLayerId: '' });
      const restored = parseProjectJson(serializeProject(project), NOW);
      expect(restored.strokes).toEqual([]);
      expect(restored.activeLayerId).toBe(DEFAULT_LAYER.id);
    });

    it('handles a large stroke history', () => {
      const strokes: Stroke[] = Array.from({ length: 5000 }, (_, index) =>
        makeStroke({
          id: `s${index}`,
          layerId: index % 2 === 0 ? 'layer-sketch' : 'layer-ink',
          points: linePoints(40, 2, index),
        }),
      );
      const json = serializeProject(sampleProject({ strokes }));
      const restored = parseProjectJson(json, NOW);
      expect(restored.strokes).toHaveLength(5000);
      expect(restored.strokes.reduce((total, stroke) => total + stroke.points.length, 0)).toBe(
        200_000,
      );
      expect(restored.strokes[4999]).toEqual(strokes[4999]);
    });
  });

  describe('defaults for optional sections', () => {
    it('fills in canvas, view, timestamps and active layer', () => {
      const project = parseProject(
        {
          format: PROJECT_FORMAT,
          version: 1,
          layers: [{ id: 'l', name: '', visible: true, locked: false, opacity: 1 }],
          strokes: [],
        },
        NOW,
      );
      expect(project.name).toBe('Untitled drawing');
      expect(project.createdAt).toBe(NOW.toISOString());
      expect(project.canvas.background).toBe('dark');
      expect(project.canvas.mode).toBe('canvas');
      expect(project.view).toEqual({ scale: 1, rotation: 0, tx: 0, ty: 0 });
      expect(project.layers[0]!.name).toBe('Layer 1');
      expect(project.activeLayerId).toBe('l');
    });

    it('ignores unknown properties from newer optional additions', () => {
      const file = JSON.parse(serializeProject(sampleProject())) as Record<string, unknown>;
      file.futureFeature = { anything: true };
      strokesOf(file)[0]!.tilt = [1, 2, 3];
      expect(() => parseProject(file, NOW)).not.toThrow();
    });
  });

  describe('invalid imports', () => {
    it('explains malformed JSON', () => {
      expect(() => parseProjectJson('{"format": "aircanvas/project",', NOW)).toThrow(
        /not valid JSON/,
      );
    });

    it('rejects files that are not projects', () => {
      expect(() => parseProject([1, 2, 3], NOW)).toThrow(/not an AirCanvas project/);
      expect(() => parseProject({ format: 'something-else' }, NOW)).toThrow(/"something-else"/);
    });

    it('recognises a hand-tracking recording opened by mistake', () => {
      expect(() => parseProject({ format: 'aircanvas/hand-landmarks', version: 1 }, NOW)).toThrow(
        /hand-tracking recording/,
      );
    });

    it('rejects files from a newer format version with a clear message', () => {
      const error = importError((file) => {
        file.version = PROJECT_VERSION + 1;
      });
      expect(error.message).toMatch(/newer version of AirCanvas/);
    });

    it('rejects a missing or invalid version', () => {
      expect(
        importError((file) => {
          delete file.version;
        }).issues,
      ).toEqual(['version: expected a positive whole number']);
    });

    it('reports every problem with its location', () => {
      const error = importError((file) => {
        const strokes = strokesOf(file);
        strokes[0]!.brush = 'spray';
        strokes[0]!.color = 'blue';
        strokes[1]!.points = [1, 2, 3];
        strokes[2]!.layerId = 'missing';
        layersOf(file)[1]!.opacity = 2;
      });
      expect(error.issues).toEqual([
        'layers[1].opacity: expected a number between 0 and 1',
        'strokes[0].brush: unsupported brush "spray" (expected pen, pencil, marker, highlighter, eraser)',
        'strokes[0].color: expected a hex colour such as "#e8655a"',
        'strokes[1].points: expected a non-empty list of [x, y, t, pressure] numbers (a multiple of 4)',
        'strokes[2].layerId: refers to a layer that does not exist ("missing")',
      ]);
      // Strokes on the layer with the bad opacity are not reported a second time.
      expect(error.message).toMatch(/5 problems/);
    });

    it('rejects duplicate ids and non-finite samples', () => {
      const error = importError((file) => {
        const strokes = strokesOf(file);
        strokes[3]!.id = 'a';
        delete strokes[3]!.shape;
        strokes[3]!.points = [0, 0, 0, 0.5];
        (strokes[0]!.points as unknown[])[1] = null;
        layersOf(file)[1]!.id = 'layer-sketch';
      });
      expect(error.issues).toContain('layers[1].id: duplicate layer id "layer-sketch"');
      // "layer-ink" is really gone (its entry now repeats another id), so its strokes are reported.
      expect(error.issues.filter((issue) => issue.includes('does not exist'))).toHaveLength(4);
      expect(error.issues).toContain('strokes[0].points[0]: sample values must be finite numbers');
    });

    it('rejects invalid shapes, settings and views', () => {
      const error = importError((file) => {
        strokesOf(file)[2]!.shape = { kind: 'star' };
        strokesOf(file)[3]!.shape = { kind: 'line', start: { x: 0 }, end: { x: 1, y: 1 } };
        file.canvas = { background: 'neon', grid: 'dots' };
        file.view = { scale: 0, rotation: 0, tx: 0, ty: 0 };
        file.createdAt = 'yesterday';
      });
      expect(error.issues).toEqual(
        expect.arrayContaining([
          'strokes[2].shape.kind: expected "line", "rectangle", "ellipse" or "polygon"',
          'strokes[3].shape.start: expected { "x": number, "y": number }',
          'canvas.background: expected one of dark, light, transparent, custom',
          'view: expected { scale > 0, rotation, tx, ty } numbers',
          'createdAt: expected an ISO 8601 date',
        ]),
      );
    });

    it('rejects polygons with too few or malformed points, and unknown modes', () => {
      const error = importError((file) => {
        strokesOf(file)[4]!.shape = {
          kind: 'polygon',
          points: [
            { x: 0, y: 0 },
            { x: 1, y: 1 },
          ],
        };
        strokesOf(file)[3]!.shape = {
          kind: 'polygon',
          points: [
            { x: 0, y: 0 },
            { x: 1, y: 'a' },
            { x: 2, y: 0 },
          ],
        };
        file.canvas = { background: 'dark', grid: 'dots', mode: 'vr' };
      });
      expect(error.issues).toEqual([
        'canvas.mode: expected one of canvas, ar, 3d',
        'strokes[3].shape.points[1]: expected { "x": number, "y": number }',
        'strokes[4].shape.points: expected 3 to 64 points',
      ]);
    });

    it('reports invalid 3D scenes with their paths', () => {
      const error = importError((file) => {
        const spatial = file.spatial as Record<string, unknown>;
        spatial.view = { target: { x: 0, y: 0 }, distance: 5, azimuth: 0, elevation: 0 };
        spatial.depth = 'far';
        spatial.strokes = [
          { id: 'a', color: '#fff', width: 0.1, opacity: 1, startedAt: 0, points: [0, 0, 0] },
          { id: 'b', color: 'red', width: 5, opacity: 1, startedAt: 0, points: [0, 0, 0, 0] },
          { id: 'c', color: '#ffffff', width: 0.1, opacity: 1, startedAt: 0, points: [0, 0, 0, 0] },
          { id: 'c', color: '#ffffff', width: 0.1, opacity: 1, startedAt: 0, points: [1, 0, 0, 0] },
        ];
      });
      expect(error.issues).toEqual([
        'spatial.view: expected { target: { x, y, z }, distance > 0, azimuth, elevation } numbers',
        'spatial.depth: expected a number',
        'spatial.strokes[0].points: expected a non-empty list of [x, y, z, t] numbers (a multiple of 4)',
        'spatial.strokes[1].color: expected a hex colour such as "#e8655a"',
        'spatial.strokes[1].width: expected a number in (0, 2]',
        'spatial.strokes[3].id: duplicate stroke id "c"',
      ]);
    });

    it('requires at least one layer', () => {
      expect(
        importError((file) => {
          file.layers = [];
          file.strokes = [];
        }).issues,
      ).toEqual(['layers: expected a non-empty list of layers']);
    });

    it('caps the number of reported problems', () => {
      const error = importError((file) => {
        file.strokes = Array.from({ length: 50 }, () => ({ id: 1 }));
      });
      expect(error.issues.length).toBeLessThanOrEqual(12);
      expect(error.message).toMatch(/more than 12 problems/);
    });
  });

  describe('migrations', () => {
    const v1 = { format: PROJECT_FORMAT, version: 1, title: 'Old name' };

    it('opens version 1 files (no polygons, no mode) as canvas drawings', () => {
      const file = JSON.parse(serializeProject(sampleProject())) as Record<string, unknown>;
      file.version = 1;
      file.strokes = (file.strokes as Record<string, unknown>[]).slice(0, 4);
      delete (file.canvas as Record<string, unknown>).mode;
      const project = parseProject(file, NOW);
      expect(project.canvas.mode).toBe('canvas');
      expect(project.strokes.map((stroke) => stroke.id)).toEqual(['a', 'b', 'c', 'd']);
      // Saving again writes the current version.
      expect(JSON.parse(serializeProject(project))).toMatchObject({ version: PROJECT_VERSION });
      expect(PROJECT_VERSION).toBe(3);
    });

    it('opens version 2 files (no 3D scene) with an empty scene and the default camera', () => {
      const file = JSON.parse(serializeProject(sampleProject())) as Record<string, unknown>;
      file.version = 2;
      delete file.spatial;
      const project = parseProject(file, NOW);
      expect(project.spatial.strokes).toEqual([]);
      expect(project.spatial.depth).toBe(0);
      expect(project.spatial.view.distance).toBeGreaterThan(0);
      expect(project.strokes).toHaveLength(5);
    });

    it('applies migrations in sequence up to the current version', () => {
      const migrations = {
        1: (data: Record<string, unknown>) => ({ ...data, name: data.title }),
        2: (data: Record<string, unknown>) => ({ ...data, migratedTwice: true }),
      };
      expect(migrateProject(v1, migrations, 3)).toEqual({
        ...v1,
        version: 3,
        name: 'Old name',
        migratedTwice: true,
      });
    });

    it('leaves current-version data unchanged', () => {
      expect(migrateProject(v1, {}, 1)).toBe(v1);
    });

    it('fails clearly when a migration step is missing', () => {
      expect(() => migrateProject(v1, {}, 2)).toThrow(/Format version 1 is not supported/);
    });
  });

  it('builds safe file names', () => {
    expect(projectFileName('Harbour: study / v2?')).toBe('Harbour study v2.aircanvas.json');
    expect(projectFileName('  ...  ')).toBe('drawing.aircanvas.json');
    expect(projectFileName('Sketch', '.png')).toBe('Sketch.png');
  });
});
