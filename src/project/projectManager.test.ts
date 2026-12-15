import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingEngine } from '../engine/drawingEngine';
import { DEFAULT_LAYER_ID } from '../engine/types';
import { resetEditorStore, useEditorStore } from '../state/editorStore';
import { resetViewStore, viewStore } from '../state/viewStore';
import { PEN_STYLE, point, sequentialIds } from '../test/fixtures';
import { SpatialEngine } from '../spatial/spatialEngine';
import { createSpatialStore } from '../spatial/spatialStore';
import { serializeProject } from './projectFormat';
import { ProjectManager } from './projectManager';
import { MemoryProjectStorage } from './projectStorage';

const DELAY = 1000;

function setup(storage: MemoryProjectStorage | null = new MemoryProjectStorage()) {
  const engine = new DrawingEngine({ createId: sequentialIds('stroke') });
  const manager = new ProjectManager({
    engine,
    storage,
    createId: sequentialIds('project'),
    autosaveDelayMs: DELAY,
    maxAutosaveWaitMs: 5000,
    thumbnail: () => 'data:image/png;base64,AAAA',
  });
  return { engine, manager, storage };
}

function draw(engine: DrawingEngine, x = 0): void {
  engine.beginStroke(PEN_STYLE, point(x, 0), 1_700_000_000_000);
  engine.addPoint(point(x + 30, 10, 16));
  engine.endStroke();
}

async function started(manager: ProjectManager): Promise<() => void> {
  const detach = manager.attach();
  await manager.start();
  return detach;
}

function projectFile(name: string, text = serializeProject(sampleProject(name))) {
  return new File([text], `${name}.aircanvas.json`, { type: 'application/json' });
}

function sampleProject(name: string) {
  const { engine, manager } = setup(null);
  useEditorStore.setState({ drawingName: name });
  draw(engine);
  const project = manager.currentProject();
  resetEditorStore();
  return project;
}

describe('ProjectManager', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetEditorStore();
    resetViewStore();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('autosave', () => {
    it('does not store an untouched new drawing', async () => {
      const { manager, storage } = setup();
      await started(manager);
      await vi.advanceTimersByTimeAsync(DELAY * 3);
      await manager.flush();
      expect(manager.state.status).toBe('new');
      expect(storage!.saves).toBe(0);
      expect(manager.hasUnsavedChanges).toBe(false);
    });

    it('saves shortly after the last change and remembers the project for next time', async () => {
      const { engine, manager, storage } = setup();
      await started(manager);
      draw(engine);
      expect(manager.state.status).toBe('pending');
      expect(manager.hasUnsavedChanges).toBe(true);

      await vi.advanceTimersByTimeAsync(DELAY - 1);
      expect(storage!.saves).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(manager.state.status).toBe('saved');
      expect(manager.hasUnsavedChanges).toBe(false);
      expect(storage!.lastOpened).toBe(manager.state.projectId);
      expect(manager.state.recent[0]).toMatchObject({
        name: 'Untitled drawing',
        strokeCount: 1,
        layerCount: 1,
        thumbnail: 'data:image/png;base64,AAAA',
      });
    });

    it('still saves during continuous editing once the maximum wait is reached', async () => {
      const { engine, manager, storage } = setup();
      await started(manager);
      for (let index = 0; index < 12; index += 1) {
        draw(engine, index);
        await vi.advanceTimersByTimeAsync(DELAY / 2);
      }
      expect(storage!.saves).toBeGreaterThanOrEqual(1);
    });

    it('tracks the name and canvas settings as changes to the drawing', async () => {
      const { manager, storage } = setup();
      await started(manager);
      useEditorStore.getState().renameDrawing('Harbour');
      await vi.advanceTimersByTimeAsync(DELAY);
      useEditorStore.getState().setGrid('lines');
      await vi.advanceTimersByTimeAsync(DELAY);
      expect(storage!.saves).toBe(2);
      expect(storage!.summaries.get(manager.state.projectId)?.name).toBe('Harbour');
    });

    it('saves view changes lazily without reporting unsaved work', async () => {
      const { engine, manager, storage } = setup();
      await started(manager);
      draw(engine);
      await manager.flush();
      viewStore.getState().panBy(40, 0);
      expect(manager.hasUnsavedChanges).toBe(false);
      expect(manager.state.status).toBe('saved');
      await vi.advanceTimersByTimeAsync(DELAY);
      expect(storage!.saves).toBe(2);
    });

    it('saves edits made while a save is in flight', async () => {
      const { engine, manager, storage } = setup();
      await started(manager);
      draw(engine);
      const first = manager.save();
      draw(engine, 50);
      await first;
      expect(manager.state.status).toBe('pending');
      await vi.advanceTimersByTimeAsync(DELAY);
      expect(manager.state.status).toBe('saved');
      expect(storage!.summaries.get(manager.state.projectId)?.strokeCount).toBe(2);
    });

    it('reports a failed save, keeps the changes and succeeds on retry', async () => {
      const { engine, manager, storage } = setup();
      await started(manager);
      storage!.failWith = new DOMException('full', 'QuotaExceededError');
      draw(engine);
      await vi.advanceTimersByTimeAsync(DELAY);
      expect(manager.state.status).toBe('error');
      expect(manager.state.error).toMatch(/run out of storage space/);
      expect(manager.hasUnsavedChanges).toBe(true);

      storage!.failWith = null;
      expect(await manager.save()).toBe(true);
      expect(manager.state.status).toBe('saved');
    });

    it('keeps working without storage and reports unsaved work', async () => {
      const { engine, manager } = setup(null);
      await started(manager);
      expect(manager.state.status).toBe('unavailable');
      draw(engine);
      expect(manager.hasUnsavedChanges).toBe(true);
      expect(await manager.save()).toBe(false);
    });
  });

  describe('recovery after a reload', () => {
    it('saves the drawing mode, and the canvas view rather than the fixed AR view', async () => {
      const first = setup();
      await started(first.manager);
      draw(first.engine);
      viewStore.getState().setTransform({ scale: 3, rotation: 0.2, tx: 7, ty: 8 });
      useEditorStore.getState().setMode('ar');
      viewStore.getState().lockView({ scale: 0.6, rotation: 0, tx: 400, ty: 300 });
      // Refitting the AR view is not a change to the drawing.
      viewStore.getState().lockView({ scale: 0.5, rotation: 0, tx: 400, ty: 300 });
      await first.manager.flush();
      const saved = first.manager.currentProject();
      expect(saved.canvas.mode).toBe('ar');
      expect(saved.view).toEqual({ scale: 3, rotation: 0.2, tx: 7, ty: 8 });

      resetEditorStore();
      resetViewStore();
      const second = setup(first.storage);
      await started(second.manager);
      expect(useEditorStore.getState().mode).toBe('ar');
      expect(second.manager.currentProject().view).toEqual({
        scale: 3,
        rotation: 0.2,
        tx: 7,
        ty: 8,
      });
    });

    it('reopens the last drawing with its layers, settings and view', async () => {
      const first = setup();
      await started(first.manager);
      draw(first.engine);
      const layer = first.engine.addLayer('Ink')!;
      draw(first.engine, 40);
      first.engine.setLayerOpacity(DEFAULT_LAYER_ID, 0.5);
      useEditorStore.getState().renameDrawing('Harbour');
      useEditorStore.getState().setBackgroundPreset('light');
      viewStore.getState().setTransform({ scale: 2, rotation: 0.1, tx: 5, ty: 6 });
      await first.manager.flush();
      const strokes = first.engine.document.strokes;

      // A reload: fresh engine, stores and manager over the same storage.
      resetEditorStore();
      resetViewStore();
      const second = setup(first.storage);
      await started(second.manager);
      expect(second.engine.document.strokes).toEqual(strokes);
      expect(second.engine.layers.map((entry) => entry.name)).toEqual(['Layer 1', 'Ink']);
      expect(second.engine.layers[0]!.opacity).toBe(0.5);
      expect(second.engine.activeLayerId).toBe(layer.id);
      expect(second.engine.getSnapshot().canUndo).toBe(false);
      expect(useEditorStore.getState().drawingName).toBe('Harbour');
      expect(useEditorStore.getState().backgroundPreset).toBe('light');
      expect(viewStore.getState().transform).toEqual({ scale: 2, rotation: 0.1, tx: 5, ty: 6 });
      expect(second.manager.state).toMatchObject({
        ready: true,
        status: 'saved',
        projectId: first.manager.state.projectId,
      });
      expect(second.manager.state.notice?.title).toBe('Restored “Harbour”');
      expect(second.manager.hasUnsavedChanges).toBe(false);
    });

    it('starts empty when the last drawing was a new, unsaved one', async () => {
      const first = setup();
      await started(first.manager);
      draw(first.engine);
      await first.manager.flush();
      await first.manager.newProject();

      resetEditorStore();
      const second = setup(first.storage);
      await started(second.manager);
      expect(second.engine.document.strokeCount).toBe(0);
      expect(second.manager.state.recent).toHaveLength(1);
    });

    it('reports a damaged record instead of opening it', async () => {
      const storage = new MemoryProjectStorage();
      const first = setup(storage);
      await started(first.manager);
      draw(first.engine);
      await first.manager.flush();
      const id = first.manager.state.projectId;
      storage.files.set(id, { format: 'aircanvas/project', version: 1, layers: 'oops' });

      const second = setup(storage);
      await started(second.manager);
      expect(second.engine.document.strokeCount).toBe(0);
      expect(second.manager.state.notice).toMatchObject({ kind: 'error' });
      expect(second.manager.state.notice?.details).toContain(
        'layers: expected a non-empty list of layers',
      );
      expect(storage.lastOpened).toBeNull();
    });

    it('never replaces work begun before the restore finished', async () => {
      const first = setup();
      await started(first.manager);
      draw(first.engine);
      await first.manager.flush();

      const second = setup(first.storage);
      second.manager.attach();
      draw(second.engine, 100); // before the asynchronous restore completes
      await second.manager.start();
      expect(second.engine.document.strokes[0]!.points[0]!.x).toBe(100);
    });
  });

  describe('projects', () => {
    it('starts a new drawing after saving the current one', async () => {
      const { engine, manager, storage } = setup();
      await started(manager);
      useEditorStore.getState().setBackgroundPreset('light');
      draw(engine);
      const firstId = manager.state.projectId;
      await manager.newProject();
      expect(storage!.summaries.get(firstId)?.strokeCount).toBe(1);
      expect(engine.document.strokeCount).toBe(0);
      expect(manager.state.projectId).not.toBe(firstId);
      expect(manager.state.status).toBe('new');
      expect(useEditorStore.getState().drawingName).toBe('Untitled drawing');
      expect(useEditorStore.getState().backgroundPreset).toBe('light');
    });

    it('switches between stored drawings', async () => {
      const { engine, manager } = setup();
      await started(manager);
      useEditorStore.getState().renameDrawing('First');
      draw(engine);
      const firstId = manager.state.projectId;
      await manager.newProject();
      useEditorStore.getState().renameDrawing('Second');
      draw(engine, 10);
      draw(engine, 20);

      expect(await manager.open(firstId)).toBe(true);
      expect(useEditorStore.getState().drawingName).toBe('First');
      expect(engine.document.strokeCount).toBe(1);
      expect(manager.state.recent.map((entry) => entry.name)).toEqual(['Second', 'First']);
    });

    it('deletes drawings, starting afresh when the open one is deleted', async () => {
      const { engine, manager, storage } = setup();
      await started(manager);
      draw(engine);
      await manager.flush();
      const firstId = manager.state.projectId;
      await manager.newProject();
      draw(engine);
      await manager.flush();
      const secondId = manager.state.projectId;

      await manager.deleteProject(firstId);
      expect(storage!.summaries.has(firstId)).toBe(false);
      expect(manager.state.projectId).toBe(secondId);

      await manager.deleteProject(secondId);
      expect(storage!.summaries.size).toBe(0);
      expect(engine.document.strokeCount).toBe(0);
      expect(manager.state.projectId).not.toBe(secondId);
    });
  });

  describe('import and export', () => {
    it('imports a project file as a new stored drawing', async () => {
      const { engine, manager, storage } = setup();
      await started(manager);
      draw(engine);
      const before = manager.state.projectId;
      expect(await manager.importFile(projectFile('Imported art'))).toBe(true);
      expect(manager.state.projectId).not.toBe(before);
      expect(useEditorStore.getState().drawingName).toBe('Imported art');
      expect(engine.document.strokeCount).toBe(1);
      expect(storage!.summaries.size).toBe(2);
      expect(manager.state.notice).toMatchObject({
        kind: 'info',
        title: 'Imported “Imported art”',
      });
    });

    it('rejects an invalid file with its problems and keeps the open drawing', async () => {
      const { engine, manager } = setup();
      await started(manager);
      draw(engine);
      const strokes = engine.document.strokes;
      const ok = await manager.importFile(projectFile('Broken', '{"format":"aircanvas/project"'));
      expect(ok).toBe(false);
      expect(engine.document.strokes).toBe(strokes);
      expect(manager.state.notice?.title).toBe('Could not import Broken.aircanvas.json');
      expect(manager.state.notice?.details[0]).toMatch(/not valid JSON/);
    });

    it('exports the open drawing as project JSON that imports back identically', async () => {
      const { engine, manager } = setup();
      await started(manager);
      draw(engine);
      engine.addLayer('Top');
      draw(engine, 60);
      const json = manager.exportJson();
      const strokes = engine.document.strokes;
      await manager.newProject();
      await manager.importFile(new File([json], 'copy.aircanvas.json'));
      expect(engine.document.strokes).toEqual(strokes);
      expect(engine.layers.map((layer) => layer.name)).toEqual(['Layer 1', 'Top']);
    });
  });

  describe('3D scene', () => {
    function setupSpatial(storage: MemoryProjectStorage | null = new MemoryProjectStorage()) {
      const engine = new DrawingEngine({ createId: sequentialIds('stroke') });
      const spatial = new SpatialEngine({ createId: sequentialIds('tube') });
      const spatialView = createSpatialStore();
      const thumbnails: string[] = [];
      const manager = new ProjectManager({
        engine,
        spatial,
        spatialView,
        storage,
        createId: sequentialIds('project'),
        autosaveDelayMs: DELAY,
        maxAutosaveWaitMs: 5000,
        thumbnail: (scene) => (scene.strokes.length === 0 ? null : 'data:image/png;base64,2D'),
        spatialThumbnail: (strokes) => {
          thumbnails.push(`${strokes.length}`);
          return 'data:image/png;base64,3D';
        },
      });
      return { engine, spatial, spatialView, manager, storage, thumbnails };
    }

    function drawTube(spatial: SpatialEngine, z = 0): void {
      spatial.beginStroke(
        { color: '#5aa9f5', width: 0.08, opacity: 1 },
        { x: 0, y: 1, z, t: 0 },
        1_700_000_000_000,
      );
      spatial.addPoint({ x: 1, y: 1.5, z, t: 16 });
      spatial.endStroke();
    }

    it('autosaves 3D strokes, the camera and the depth, and restores them', async () => {
      const { spatial, spatialView, manager, storage } = setupSpatial();
      await started(manager);
      expect(manager.hasUnsavedChanges).toBe(false);
      drawTube(spatial);
      expect(manager.hasUnsavedChanges).toBe(true);
      spatialView.getState().setDepth(1.5);
      spatialView.getState().showPreset('top');
      useEditorStore.getState().setMode('3d');
      await vi.advanceTimersByTimeAsync(DELAY);
      const id = manager.state.projectId;
      expect(storage!.summaries.get(id)).toMatchObject({
        strokeCount: 1,
        thumbnail: 'data:image/png;base64,3D',
      });

      await manager.newProject();
      expect(spatial.strokes).toHaveLength(0);
      expect(spatialView.getState().depth).toBe(0);

      expect(await manager.open(id)).toBe(true);
      expect(spatial.strokes).toHaveLength(1);
      expect(spatial.strokes[0]!.points[1]).toEqual({ x: 1, y: 1.5, z: 0, t: 16 });
      expect(spatialView.getState().depth).toBe(1.5);
      expect(spatialView.getState().view.elevation).toBeGreaterThan(1.5);
      expect(useEditorStore.getState().mode).toBe('3d');
      // Opening a drawing starts a fresh 3D history.
      expect(spatial.getSnapshot().canUndo).toBe(false);
    });

    it('saves where the turntable stops, not every frame', async () => {
      const { spatial, spatialView, manager, storage } = setupSpatial();
      await started(manager);
      drawTube(spatial);
      await vi.advanceTimersByTimeAsync(DELAY);
      const saves = storage!.saves;
      spatialView.getState().setTurntable(true);
      for (let frame = 0; frame < 120; frame += 1) {
        spatialView.getState().advanceTurntable(16);
        await vi.advanceTimersByTimeAsync(16);
      }
      await vi.advanceTimersByTimeAsync(DELAY * 3);
      expect(storage!.saves).toBe(saves);
      spatialView.getState().setTurntable(false);
      await vi.advanceTimersByTimeAsync(DELAY * 6);
      expect(storage!.saves).toBe(saves + 1);
      const file = (await storage!.load(manager.state.projectId)) as {
        spatial: { view: { azimuth: number } };
      };
      expect(file.spatial.view.azimuth).toBeCloseTo(spatialView.getState().view.azimuth, 9);
    });

    it('shows the 2D drawing as the thumbnail outside 3D mode, and 3D strokes if that is all', async () => {
      const { engine, spatial, manager, storage } = setupSpatial();
      await started(manager);
      drawTube(spatial);
      await manager.save({ forceThumbnail: true });
      expect(storage!.summaries.get(manager.state.projectId)?.thumbnail).toBe(
        'data:image/png;base64,3D',
      );
      draw(engine);
      await manager.save({ forceThumbnail: true });
      expect(storage!.summaries.get(manager.state.projectId)).toMatchObject({
        thumbnail: 'data:image/png;base64,2D',
        strokeCount: 2,
      });
    });
  });
});
