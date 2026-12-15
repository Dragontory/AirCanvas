import { createStore, type StoreApi } from 'zustand/vanilla';
import type { DrawingEngine } from '../engine/drawingEngine';
import { createId as createUuid } from '../engine/ids';
import { DEFAULT_LAYER } from '../engine/types';
import { IDENTITY_SIMILARITY } from '../math/similarity';
import {
  DEFAULT_DRAWING_NAME,
  selectCanvasBackground,
  useEditorStore,
  type EditorStore,
} from '../state/editorStore';
import {
  selectDrawingView,
  viewStore as globalViewStore,
  type ViewStore,
} from '../state/viewStore';
import { SpatialEngine } from '../spatial/spatialEngine';
import { spatialStore as globalSpatialStore, type SpatialViewStore } from '../spatial/spatialStore';
import { renderSpatialThumbnail } from '../spatial/spatialThumbnail';
import type { OrbitView } from '../spatial/orbitView';
import type { SpatialStroke } from '../spatial/types';
import { exampleUrl } from './example';
import { renderThumbnail } from './exportRaster';
import type { ExportScene } from './exportScene';
import {
  EMPTY_SPATIAL,
  encodeProject,
  parseProject,
  parseProjectJson,
  PROJECT_LIMITS,
  ProjectFormatError,
  serializeProject,
  type Project,
} from './projectFormat';
import type { ProjectStorage, ProjectSummary } from './projectStorage';

/**
 * - `new`: an untouched new drawing; nothing to save yet.
 * - `pending`: changes are waiting for the next autosave.
 * - `saving` / `saved`: a save is in progress / everything is stored.
 * - `error`: the last save failed (see `error`); changes are kept and retried.
 * - `unavailable`: this browser offers no local storage (e.g. some private modes).
 */
export type SaveStatus = 'new' | 'pending' | 'saving' | 'saved' | 'error' | 'unavailable';

/** A message for the user about a project operation (shown as a toast). */
export interface ProjectNotice {
  readonly id: number;
  readonly kind: 'info' | 'error';
  readonly title: string;
  readonly details: readonly string[];
}

export interface ProjectState {
  /** False until the last session's drawing has been restored (or found absent). */
  readonly ready: boolean;
  readonly projectId: string;
  readonly status: SaveStatus;
  /** ISO time of the last successful save of this project. */
  readonly lastSavedAt: string | null;
  readonly error: string | null;
  readonly recent: readonly ProjectSummary[];
  readonly notice: ProjectNotice | null;
}

export interface ProjectManagerOptions {
  readonly engine: DrawingEngine;
  /** `null` when the browser has no IndexedDB: editing works, nothing persists. */
  readonly storage: ProjectStorage | null;
  readonly editor?: StoreApi<EditorStore>;
  readonly view?: StoreApi<ViewStore>;
  /** The 3D scene (a fresh one by default, so 2D-only tests need not create one). */
  readonly spatial?: SpatialEngine;
  readonly spatialView?: StoreApi<SpatialViewStore>;
  readonly createId?: () => string;
  readonly now?: () => Date;
  /** Quiet time after the last change before an autosave. */
  readonly autosaveDelayMs?: number;
  /** Longest time changes wait while edits keep coming (continuous drawing still saves). */
  readonly maxAutosaveWaitMs?: number;
  /** Minimum time between thumbnail renders during autosaves. */
  readonly thumbnailIntervalMs?: number;
  readonly thumbnail?: (scene: ExportScene) => string | null;
  readonly spatialThumbnail?: (strokes: readonly SpatialStroke[], view: OrbitView) => string | null;
}

export const DEFAULT_AUTOSAVE_DELAY_MS = 1000;
export const DEFAULT_MAX_AUTOSAVE_WAIT_MS = 8000;

function errorMessage(error: unknown): string {
  if (error instanceof DOMException && error.name === 'QuotaExceededError') {
    return 'The browser has run out of storage space for this site.';
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Keeps the open drawing in local storage and manages the list of projects.
 *
 * Every change to the drawing (strokes, layers, name, canvas settings) bumps a revision counter
 * and schedules an autosave after a short quiet period, so a reload or crash loses at most about
 * a second of work. View changes (pan, zoom) are saved too, but lazily, and do not count as
 * unsaved work. A save captures the state synchronously and writes it in one IndexedDB
 * transaction; edits made while it is in flight are saved by the next one.
 *
 * Opening, importing and starting a new drawing first flush any pending save, so switching
 * projects never loses work. The undo history is not saved: it belongs to the editing session.
 */
export class ProjectManager {
  readonly store: StoreApi<ProjectState>;
  private readonly engine: DrawingEngine;
  private readonly storage: ProjectStorage | null;
  private readonly editor: StoreApi<EditorStore>;
  private readonly view: StoreApi<ViewStore>;
  private readonly spatial: SpatialEngine;
  private readonly spatialView: StoreApi<SpatialViewStore>;
  private readonly createId: () => string;
  private readonly now: () => Date;
  private readonly autosaveDelayMs: number;
  private readonly maxAutosaveWaitMs: number;
  private readonly thumbnailIntervalMs: number;
  private readonly thumbnail: (scene: ExportScene) => string | null;
  private readonly spatialThumbnail: (
    strokes: readonly SpatialStroke[],
    view: OrbitView,
  ) => string | null;

  private createdAt: string;
  private modifiedAt: string;
  /** Incremented on every change to the drawing. */
  private revision = 0;
  private savedRevision = 0;
  private viewDirty = false;
  /** Whether the open project has a record in storage. */
  private stored = false;
  private applying = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pendingSince: number | null = null;
  private saving: Promise<boolean> | null = null;
  private thumbnailCache: { revision: number; time: number; url: string | null } | null = null;
  private starting: Promise<void> | null = null;
  private unsubscribers: (() => void)[] = [];
  private noticeCount = 0;

  constructor(options: ProjectManagerOptions) {
    this.engine = options.engine;
    this.storage = options.storage;
    this.editor = options.editor ?? useEditorStore;
    this.view = options.view ?? globalViewStore;
    this.spatial = options.spatial ?? new SpatialEngine();
    this.spatialView = options.spatialView ?? globalSpatialStore;
    this.createId = options.createId ?? createUuid;
    this.now = options.now ?? (() => new Date());
    this.autosaveDelayMs = options.autosaveDelayMs ?? DEFAULT_AUTOSAVE_DELAY_MS;
    this.maxAutosaveWaitMs = options.maxAutosaveWaitMs ?? DEFAULT_MAX_AUTOSAVE_WAIT_MS;
    this.thumbnailIntervalMs = options.thumbnailIntervalMs ?? 4000;
    this.thumbnail = options.thumbnail ?? renderThumbnail;
    this.spatialThumbnail = options.spatialThumbnail ?? renderSpatialThumbnail;
    const now = this.now().toISOString();
    this.createdAt = now;
    this.modifiedAt = now;
    this.store = createStore<ProjectState>()(() => ({
      ready: false,
      projectId: this.createId(),
      status: this.storage === null ? 'unavailable' : 'new',
      lastSavedAt: null,
      error: null,
      recent: [],
      notice: null,
    }));
  }

  get state(): ProjectState {
    return this.store.getState();
  }

  /** True while some change to the drawing is not yet in storage. */
  get hasUnsavedChanges(): boolean {
    return this.revision !== this.savedRevision && !(!this.stored && this.isPristine());
  }

  /**
   * Starts tracking changes and, the first time, restores the drawing that was open when the
   * page was last closed. Returns a function that stops tracking (a pending save is flushed).
   */
  attach(): () => void {
    const engine = this.engine;
    this.unsubscribers = [
      engine.document.subscribe(() => {
        this.contentChanged();
      }),
      this.editor.subscribe((state, previous) => {
        if (
          state.drawingName !== previous.drawingName ||
          state.backgroundPreset !== previous.backgroundPreset ||
          state.customBackground !== previous.customBackground ||
          state.grid !== previous.grid ||
          state.mode !== previous.mode
        ) {
          this.contentChanged();
        }
      }),
      this.view.subscribe((state, previous) => {
        // AR mode fixes the view; only the drawing's own (canvas) view is saved.
        if (selectDrawingView(state) !== selectDrawingView(previous)) {
          this.viewChanged();
        }
      }),
      this.spatial.document.subscribe(() => {
        this.contentChanged();
      }),
      this.spatialView.subscribe((state, previous) => {
        // The turntable moves the camera every frame: save where it stops, not every frame.
        const moved = state.view !== previous.view && !state.turntable;
        const stopped = previous.turntable && !state.turntable;
        if (moved || stopped || state.depth !== previous.depth) {
          this.viewChanged();
        }
      }),
    ];
    void this.start();
    return () => {
      for (const unsubscribe of this.unsubscribers) {
        unsubscribe();
      }
      this.unsubscribers = [];
      void this.flush();
    };
  }

  /** Restores the last open project (once). */
  start(): Promise<void> {
    this.starting ??= this.restore();
    return this.starting;
  }

  /** Saves now if anything is waiting. Resolves when storage is up to date (or failed). */
  async flush(): Promise<void> {
    if (this.saving !== null) {
      await this.saving;
    }
    if (this.hasUnsavedChanges || (this.viewDirty && this.stored)) {
      await this.save();
    }
  }

  /** Saves the open drawing immediately. Returns false if it could not be saved. */
  async save(options: { forceThumbnail?: boolean } = {}): Promise<boolean> {
    this.clearTimer();
    const storage = this.storage;
    if (storage === null) {
      this.setState({ status: 'unavailable' });
      return false;
    }
    if (this.saving !== null) {
      await this.saving;
      if (!this.hasUnsavedChanges && !this.viewDirty) {
        return this.state.status === 'saved';
      }
    }
    if (!this.stored && this.isPristine()) {
      this.setState({ status: 'new' });
      return true;
    }
    const revision = this.revision;
    const project = this.currentProject();
    const file = encodeProject(project);
    const summary: ProjectSummary = {
      id: this.state.projectId,
      name: project.name,
      createdAt: project.createdAt,
      modifiedAt: project.modifiedAt,
      strokeCount: project.strokes.length + project.spatial.strokes.length,
      layerCount: project.layers.length,
      thumbnail: this.thumbnailFor(revision, options.forceThumbnail === true),
    };
    this.setState({ status: 'saving' });
    this.saving = (async () => {
      try {
        await storage.save(summary, file);
        this.stored = true;
        this.savedRevision = revision;
        this.viewDirty = false;
        storage.setLastOpened(summary.id);
        const upToDate = revision === this.revision;
        this.setState({
          status: upToDate ? 'saved' : 'pending',
          lastSavedAt: this.now().toISOString(),
          error: null,
          recent: [summary, ...this.state.recent.filter((entry) => entry.id !== summary.id)],
        });
        if (!upToDate) {
          this.schedule();
        }
        return true;
      } catch (error) {
        this.setState({ status: 'error', error: errorMessage(error) });
        return false;
      } finally {
        this.saving = null;
      }
    })();
    return this.saving;
  }

  /** Saves the current drawing, then starts an empty one (keeping the canvas settings). */
  async newProject(): Promise<void> {
    await this.flush();
    const now = this.now().toISOString();
    const editor = this.editor.getState();
    this.apply(
      {
        name: DEFAULT_DRAWING_NAME,
        createdAt: now,
        modifiedAt: now,
        canvas: {
          background: editor.backgroundPreset,
          customBackground: editor.customBackground,
          grid: editor.grid,
          mode: editor.mode,
        },
        view: IDENTITY_SIMILARITY,
        activeLayerId: DEFAULT_LAYER.id,
        layers: [DEFAULT_LAYER],
        strokes: [],
        spatial: EMPTY_SPATIAL,
      },
      this.createId(),
      false,
    );
    this.storage?.setLastOpened(null);
  }

  /** Saves the current drawing, then opens a stored one. Returns false if it could not. */
  async open(id: string): Promise<boolean> {
    if (id === this.state.projectId) {
      return true;
    }
    await this.flush();
    return this.openStored(id, false);
  }

  /**
   * Reads a project file and opens it as a new project (the original file is not linked).
   * Problems are reported through `notice`. Returns false if the file was rejected.
   */
  async importFile(
    file: Blob & { readonly name?: string },
    hints: readonly string[] = [],
  ): Promise<boolean> {
    const label = file.name ?? 'the file';
    if (file.size > PROJECT_LIMITS.maxFileBytes) {
      this.notify('error', `Could not import ${label}`, [
        `The file is larger than ${PROJECT_LIMITS.maxFileBytes / 1024 / 1024} MB.`,
      ]);
      return false;
    }
    let project: Project;
    try {
      project = parseProjectJson(await file.text(), this.now());
    } catch (error) {
      this.reportFormatError(`Could not import ${label}`, error);
      return false;
    }
    await this.flush();
    this.apply(project, this.createId(), false);
    // The file's view was for another window size: frame the artwork instead.
    this.view.getState().fitTo(this.engine.visibleBounds());
    this.revision += 1;
    await this.save({ forceThumbnail: true });
    this.notify('info', `Imported “${project.name}”`, [...(project.notes ?? []), ...hints]);
    return true;
  }

  /**
   * Opens a copy of the bundled example drawing (fetched from the app's own files, so it works
   * offline once the app is loaded). Returns false if it could not be loaded.
   */
  async openExample(fetchFile: typeof fetch = fetch): Promise<boolean> {
    let blob: Blob;
    try {
      const response = await fetchFile(exampleUrl());
      if (!response.ok) {
        throw new Error(`the app server answered ${response.status} ${response.statusText}`);
      }
      blob = await response.blob();
    } catch (error) {
      this.notify('error', 'Could not open the example drawing', [errorMessage(error)]);
      return false;
    }
    return this.importFile(Object.assign(blob, { name: 'the example drawing' }), [
      'Watch how it was drawn with Replay drawing in the top bar (Shift+R).',
    ]);
  }

  /** Deletes a stored project. Deleting the open one starts a new, empty drawing. */
  async deleteProject(id: string): Promise<void> {
    const storage = this.storage;
    if (storage === null) {
      return;
    }
    if (id === this.state.projectId) {
      this.clearTimer();
      if (this.saving !== null) {
        await this.saving;
      }
      this.stored = false;
      this.savedRevision = this.revision;
      await this.newProject();
    }
    try {
      await storage.remove(id);
    } catch (error) {
      this.notify('error', 'Could not delete the drawing', [errorMessage(error)]);
    }
    this.setState({ recent: this.state.recent.filter((entry) => entry.id !== id) });
  }

  /** Re-reads the recent-projects list from storage. */
  async refreshRecent(): Promise<void> {
    if (this.storage === null) {
      return;
    }
    try {
      this.setState({ recent: await this.storage.list() });
    } catch (error) {
      this.setState({ status: 'error', error: errorMessage(error) });
    }
  }

  /** The open drawing as a project (what is saved and exported). */
  currentProject(): Project {
    const editor = this.editor.getState();
    return {
      name: editor.drawingName,
      createdAt: this.createdAt,
      modifiedAt: this.modifiedAt,
      canvas: {
        background: editor.backgroundPreset,
        customBackground: editor.customBackground,
        grid: editor.grid,
        mode: editor.mode,
      },
      view: selectDrawingView(this.view.getState()),
      activeLayerId: this.engine.activeLayerId,
      layers: this.engine.layers,
      strokes: this.engine.document.strokes,
      spatial: {
        view: this.spatialView.getState().view,
        depth: this.spatialView.getState().depth,
        strokes: this.spatial.strokes,
      },
      timeline: this.engine.timeline.timeline,
    };
  }

  /** The open drawing for image export. */
  scene(): ExportScene {
    const editor = this.editor.getState();
    return {
      name: editor.drawingName,
      layers: this.engine.layers,
      strokes: this.engine.document.strokes,
      background: selectCanvasBackground(editor),
    };
  }

  exportJson(): string {
    return serializeProject({ ...this.currentProject(), modifiedAt: this.modifiedAt });
  }

  dismissNotice(): void {
    this.setState({ notice: null });
  }

  // ---------------------------------------------------------------------------------------------

  private async restore(): Promise<void> {
    const storage = this.storage;
    if (storage === null) {
      this.setState({ ready: true });
      return;
    }
    try {
      const recent = await storage.list();
      this.setState({ recent });
      const last = storage.getLastOpened();
      // Never replace work started before the restore finished.
      if (last !== null && this.revision === 0 && recent.some((entry) => entry.id === last)) {
        await this.openStored(last, true);
      }
    } catch (error) {
      this.setState({
        status: 'error',
        error: `Local storage could not be opened: ${errorMessage(error)}`,
      });
    } finally {
      this.setState({ ready: true });
    }
  }

  private async openStored(id: string, restoring: boolean): Promise<boolean> {
    const storage = this.storage;
    if (storage === null) {
      return false;
    }
    const name = this.state.recent.find((entry) => entry.id === id)?.name ?? 'the drawing';
    let project: Project;
    try {
      const data = await storage.load(id);
      if (data === null) {
        throw new ProjectFormatError('It is no longer in this browser’s storage.');
      }
      project = parseProject(data, this.now());
    } catch (error) {
      this.reportFormatError(`Could not open “${name}”`, error);
      if (restoring) {
        storage.setLastOpened(null);
      }
      return false;
    }
    if (restoring && this.revision !== 0) {
      return false; // the user started drawing while the file was loading
    }
    this.apply(project, id, true);
    storage.setLastOpened(id);
    if (project.notes !== undefined && project.notes.length > 0) {
      this.notify('info', `Opened “${project.name}”`, project.notes);
    } else if (restoring) {
      this.notify('info', `Restored “${project.name}”`, [
        'Your drawing is kept in this browser and saved automatically.',
      ]);
    }
    return true;
  }

  private apply(project: Project, id: string, stored: boolean): void {
    this.clearTimer();
    this.applying = true;
    try {
      this.engine.loadContents(
        { layers: project.layers, strokes: project.strokes },
        project.activeLayerId,
        project.timeline,
      );
      this.editor.setState({
        drawingName: project.name,
        backgroundPreset: project.canvas.background,
        customBackground: project.canvas.customBackground,
        grid: project.canvas.grid,
        mode: project.canvas.mode,
      });
      this.view.getState().setTransform(project.view);
      this.spatial.load(project.spatial.strokes);
      const spatialView = this.spatialView.getState();
      spatialView.setTurntable(false);
      spatialView.setView(project.spatial.view);
      spatialView.setDepth(project.spatial.depth);
    } finally {
      this.applying = false;
    }
    this.createdAt = project.createdAt;
    this.modifiedAt = project.modifiedAt;
    this.revision = 0;
    this.savedRevision = 0;
    this.viewDirty = false;
    this.stored = stored;
    this.thumbnailCache = null;
    this.setState({
      projectId: id,
      status: this.storage === null ? 'unavailable' : stored ? 'saved' : 'new',
      lastSavedAt: stored ? project.modifiedAt : null,
      error: null,
    });
  }

  private contentChanged(): void {
    if (this.applying) {
      return;
    }
    this.revision += 1;
    this.modifiedAt = this.now().toISOString();
    if (this.storage === null) {
      return;
    }
    if (!this.stored && this.isPristine()) {
      this.setState({ status: 'new' });
      return;
    }
    if (this.state.status !== 'saving') {
      this.setState({ status: 'pending' });
    }
    this.schedule();
  }

  private viewChanged(): void {
    if (this.applying) {
      return;
    }
    this.viewDirty = true;
    if (this.stored && this.storage !== null) {
      this.schedule();
    }
  }

  private schedule(): void {
    const now = Date.now();
    this.pendingSince ??= now;
    const waited = now - this.pendingSince;
    const delay = waited >= this.maxAutosaveWaitMs ? 0 : this.autosaveDelayMs;
    if (this.timer !== null) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.save();
    }, delay);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pendingSince = null;
  }

  /** An untouched new drawing: nothing worth a record in the project list. */
  private isPristine(): boolean {
    const layers = this.engine.layers;
    return (
      this.engine.document.strokeCount === 0 &&
      this.spatial.document.strokeCount === 0 &&
      layers.length === 1 &&
      layers[0]!.name === DEFAULT_LAYER.name &&
      this.editor.getState().drawingName === DEFAULT_DRAWING_NAME
    );
  }

  private thumbnailFor(revision: number, force: boolean): string | null {
    const cached = this.thumbnailCache;
    const now = Date.now();
    if (
      cached !== null &&
      (cached.revision === revision || (!force && now - cached.time < this.thumbnailIntervalMs))
    ) {
      return cached.url;
    }
    // 3D drawings show their scene; a drawing with only 3D strokes shows them in any mode.
    const spatial = (): string | null =>
      this.spatial.strokes.length === 0
        ? null
        : this.spatialThumbnail(this.spatial.strokes, this.spatialView.getState().view);
    const url =
      this.editor.getState().mode === '3d'
        ? (spatial() ?? this.thumbnail(this.scene()))
        : (this.thumbnail(this.scene()) ?? spatial());
    this.thumbnailCache = { revision, time: now, url };
    return url;
  }

  private reportFormatError(title: string, error: unknown): void {
    if (error instanceof ProjectFormatError) {
      this.notify('error', title, [error.message, ...error.issues]);
    } else {
      this.notify('error', title, [errorMessage(error)]);
    }
  }

  private notify(kind: ProjectNotice['kind'], title: string, details: readonly string[]): void {
    this.noticeCount += 1;
    this.setState({ notice: { id: this.noticeCount, kind, title, details } });
  }

  private setState(partial: Partial<ProjectState>): void {
    this.store.setState(partial);
  }
}
