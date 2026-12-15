import { shapeOutline } from '../engine/shapes';
import type { Timeline } from '../engine/timeline';
import {
  MAX_LAYERS,
  MAX_LAYER_NAME_LENGTH,
  MAX_POLYGON_POINTS,
  MIN_POLYGON_POINTS,
  type BrushKind,
  type Layer,
  type ShapeDescriptor,
  type Stroke,
  type StrokePoint,
} from '../engine/types';
import type { Similarity } from '../math/similarity';
import type { GridStyle } from '../render/background';
import { DRAWING_MODES, type DrawingMode } from '../state/drawingMode';
import { normalizeHexColor } from '../utils/color';
import { clampZoom } from '../view/viewTransform';
import { clampDepth } from '../spatial/drawingPlane';
import { DEFAULT_ORBIT_VIEW, normalizeOrbitView, type OrbitView } from '../spatial/orbitView';
import { MAX_SPATIAL_WIDTH, type SpatialPoint, type SpatialStroke } from '../spatial/types';
import {
  encodeTimeline,
  readTimeline,
  serializeTimeline,
  type ProjectFileTimeline,
} from './timelineFormat';

/**
 * The AirCanvas project file: a versioned JSON document holding everything needed to rebuild a
 * drawing — layers, strokes (with their timestamps), canvas settings and the view.
 *
 * The same structure is stored in IndexedDB and written to `.aircanvas.json` files, and both go
 * through the same validation when read, so a corrupted database record is caught just like a
 * damaged file. See docs/project-format.md for the specification.
 */
export const PROJECT_FORMAT = 'aircanvas/project';
export const PROJECT_VERSION = 4;
export const PROJECT_FILE_EXTENSION = '.aircanvas.json';
export const PROJECT_MIME_TYPE = 'application/json';

/** Limits that keep a hostile or damaged file from exhausting memory. */
export const PROJECT_LIMITS = {
  maxFileBytes: 200 * 1024 * 1024,
  maxStrokes: 200_000,
  maxPoints: 10_000_000,
  maxStrokeWidth: 1000,
  maxNameLength: 80,
} as const;

/** At most this many problems are reported for one file. */
export const MAX_REPORTED_ISSUES = 12;

export type BackgroundPresetName = 'dark' | 'light' | 'transparent' | 'custom';

export interface ProjectCanvasSettings {
  readonly background: BackgroundPresetName;
  /** The custom background colour (kept even while another preset is chosen). */
  readonly customBackground: string;
  readonly grid: GridStyle;
  /**
   * Canvas, AR (camera background; version 2) or 3D (version 3). Older files open as canvas.
   */
  readonly mode: DrawingMode;
}

/** The 3D scene (format version 3). Files without one open with an empty scene. */
export interface ProjectSpatial {
  readonly view: OrbitView;
  readonly depth: number;
  readonly strokes: readonly SpatialStroke[];
}

export const EMPTY_SPATIAL: ProjectSpatial = { view: DEFAULT_ORBIT_VIEW, depth: 0, strokes: [] };

/** A drawing as the application uses it (decoded, validated). */
export interface Project {
  readonly name: string;
  /** ISO 8601 timestamps. */
  readonly createdAt: string;
  readonly modifiedAt: string;
  readonly canvas: ProjectCanvasSettings;
  readonly view: Similarity;
  readonly activeLayerId: string;
  readonly layers: readonly Layer[];
  readonly strokes: readonly Stroke[];
  readonly spatial: ProjectSpatial;
  /** The edit timeline for replay (absent for drawings recorded before version 4). */
  readonly timeline?: Timeline;
  /** Non-fatal remarks from reading the file (e.g. a timeline that could not be used). */
  readonly notes?: readonly string[];
}

// -----------------------------------------------------------------------------------------------
// File structure (version 4)
// -----------------------------------------------------------------------------------------------

export interface ProjectFileStroke {
  readonly id: string;
  readonly layerId: string;
  readonly brush: BrushKind;
  readonly color: string;
  readonly width: number;
  readonly opacity: number;
  /** Epoch milliseconds when the stroke began. */
  readonly startedAt: number;
  /** Freehand strokes: flat samples `[x, y, t, pressure, x, y, t, pressure, …]`. */
  readonly points?: readonly number[];
  /** Shape strokes: the exact shape; its outline is rebuilt when the file is read. */
  readonly shape?: ShapeDescriptor;
  /** Shape strokes: milliseconds from the start of the drag to its end. */
  readonly duration?: number;
}

export interface ProjectFileSpatialStroke {
  readonly id: string;
  readonly color: string;
  /** Tube diameter in scene units. */
  readonly width: number;
  readonly opacity: number;
  readonly startedAt: number;
  /** Flat samples `[x, y, z, t, x, y, z, t, …]`. */
  readonly points: readonly number[];
}

export interface ProjectFileSpatial {
  readonly view: {
    readonly target: { readonly x: number; readonly y: number; readonly z: number };
    readonly distance: number;
    readonly azimuth: number;
    readonly elevation: number;
  };
  readonly depth: number;
  readonly strokes: readonly ProjectFileSpatialStroke[];
}

export interface ProjectFile {
  readonly format: typeof PROJECT_FORMAT;
  readonly version: typeof PROJECT_VERSION;
  readonly generator: string;
  readonly name: string;
  readonly createdAt: string;
  readonly modifiedAt: string;
  readonly canvas: ProjectCanvasSettings;
  readonly view: Similarity;
  readonly activeLayerId: string;
  readonly layers: readonly Layer[];
  readonly strokes: readonly ProjectFileStroke[];
  readonly spatial: ProjectFileSpatial;
  readonly timeline?: ProjectFileTimeline;
}

export const GENERATOR = 'AirCanvas';

const BRUSHES: readonly BrushKind[] = ['pen', 'pencil', 'marker', 'highlighter', 'eraser'];
const BACKGROUNDS: readonly BackgroundPresetName[] = ['dark', 'light', 'transparent', 'custom'];
const GRIDS: readonly GridStyle[] = ['dots', 'lines', 'none'];

/** Rounds to `digits` decimals. Coordinates keep 1/100 world unit: far below a visible pixel. */
function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

const roundXY = (value: number): number => round(value, 2);

function roundShape(shape: ShapeDescriptor): ShapeDescriptor {
  const vec = (v: { x: number; y: number }) => ({ x: roundXY(v.x), y: roundXY(v.y) });
  if (shape.kind === 'polygon') {
    return { kind: 'polygon', points: shape.points.map(vec) };
  }
  if (shape.kind === 'line') {
    return { kind: 'line', start: vec(shape.start), end: vec(shape.end) };
  }
  return {
    kind: shape.kind,
    center: vec(shape.center),
    halfWidth: roundXY(shape.halfWidth),
    halfHeight: roundXY(shape.halfHeight),
    rotation: round(shape.rotation, 6),
  };
}

function encodeStroke(stroke: Stroke): ProjectFileStroke {
  const base = {
    id: stroke.id,
    layerId: stroke.layerId,
    brush: stroke.brush,
    color: stroke.color,
    width: round(stroke.width, 2),
    opacity: round(stroke.opacity, 3),
    startedAt: Math.round(stroke.startedAt),
  };
  if (stroke.shape !== undefined) {
    return {
      ...base,
      shape: roundShape(stroke.shape),
      duration: round(stroke.points[0]?.t ?? 0, 1),
    };
  }
  const points: number[] = [];
  for (const point of stroke.points) {
    points.push(roundXY(point.x), roundXY(point.y), round(point.t, 1), round(point.pressure, 3));
  }
  return { ...base, points };
}

/** Scene coordinates keep 1/1000 unit (about a tenth of a pixel at the default distance). */
const roundXYZ = (value: number): number => round(value, 3);

function encodeSpatialStroke(stroke: SpatialStroke): ProjectFileSpatialStroke {
  const points: number[] = [];
  for (const point of stroke.points) {
    points.push(roundXYZ(point.x), roundXYZ(point.y), roundXYZ(point.z), round(point.t, 1));
  }
  return {
    id: stroke.id,
    color: stroke.color,
    width: round(stroke.width, 4),
    opacity: round(stroke.opacity, 3),
    startedAt: Math.round(stroke.startedAt),
    points,
  };
}

/** Converts a project to its file structure (version {@link PROJECT_VERSION}). */
export function encodeProject(project: Project): ProjectFile {
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    generator: GENERATOR,
    name: project.name,
    createdAt: project.createdAt,
    modifiedAt: project.modifiedAt,
    // Properties are listed explicitly so files always have the same key order.
    canvas: {
      background: project.canvas.background,
      customBackground: project.canvas.customBackground,
      grid: project.canvas.grid,
      mode: project.canvas.mode,
    },
    view: {
      scale: project.view.scale,
      rotation: project.view.rotation,
      tx: project.view.tx,
      ty: project.view.ty,
    },
    activeLayerId: project.activeLayerId,
    layers: project.layers.map((layer) => ({
      id: layer.id,
      name: layer.name,
      visible: layer.visible,
      locked: layer.locked,
      opacity: round(layer.opacity, 3),
    })),
    strokes: project.strokes.map(encodeStroke),
    spatial: {
      view: {
        target: {
          x: roundXYZ(project.spatial.view.target.x),
          y: roundXYZ(project.spatial.view.target.y),
          z: roundXYZ(project.spatial.view.target.z),
        },
        distance: project.spatial.view.distance,
        azimuth: project.spatial.view.azimuth,
        elevation: project.spatial.view.elevation,
      },
      depth: project.spatial.depth,
      strokes: project.spatial.strokes.map(encodeSpatialStroke),
    },
    ...(project.timeline === undefined
      ? {}
      : { timeline: encodeTimeline(project.timeline, project.strokes, encodeStroke) }),
  };
}

/**
 * Serialises a project as JSON text. The structure is indented for readability, but each layer
 * and each stroke is kept on a single line: a stroke's samples would otherwise take one line per
 * number, multiplying the file size and making it impossible to read.
 */
export function serializeProject(project: Project): string {
  const file = encodeProject(project);
  const { layers, strokes, spatial, timeline, ...header } = file;
  const headerJson = JSON.stringify(header, null, 2);
  const list = (items: readonly unknown[], indent = '  '): string =>
    items.length === 0
      ? '[]'
      : `[\n${items.map((item) => `${indent}  ${JSON.stringify(item)}`).join(',\n')}\n${indent}]`;
  const spatialJson =
    `{\n    "view": ${JSON.stringify(spatial.view)},\n    "depth": ${JSON.stringify(spatial.depth)},` +
    `\n    "strokes": ${list(spatial.strokes, '    ')}\n  }`;
  const timelineJson =
    timeline === undefined ? '' : `,\n  "timeline": ${serializeTimeline(timeline, '  ')}`;
  return (
    `${headerJson.slice(0, -2)},\n  "layers": ${list(layers)},\n  "strokes": ${list(strokes)},` +
    `\n  "spatial": ${spatialJson}${timelineJson}\n}\n`
  );
}

// -----------------------------------------------------------------------------------------------
// Reading
// -----------------------------------------------------------------------------------------------

/** A file that cannot be read as a project. `issues` lists problems with their location. */
export class ProjectFormatError extends Error {
  readonly issues: readonly string[];

  constructor(message: string, issues: readonly string[] = []) {
    super(message);
    this.name = 'ProjectFormatError';
    this.issues = issues;
  }
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Upgrades the data of version `n` to version `n + 1`. */
export type ProjectMigration = (data: JsonObject) => JsonObject;

/**
 * Migrations keyed by the version they upgrade *from*; `migrateProject` sets the new version
 * number after each one. Every old migration is kept, so files of any earlier version open.
 *
 * - 1 → 2: version 2 added polygon shapes (triangles and polygons from shape recognition) and
 *   `canvas.mode` (canvas or AR). Both are additions, so version 1 data is already valid
 *   version 2 data; the version number still changes so that version 1 readers refuse files
 *   that may contain polygons, instead of failing on them stroke by stroke.
 * - 2 → 3: version 3 added the 3D scene (`spatial`: camera, drawing depth, tube strokes) and the
 *   `3d` mode. Files without a scene open with an empty one, so no data changes; older readers
 *   refuse version 3 rather than silently dropping 3D strokes.
 * - 3 → 4: version 4 added the edit timeline (`timeline`) used by replay. Files without one
 *   replay their strokes in drawing order, so no data changes.
 */
export const PROJECT_MIGRATIONS: Readonly<Record<number, ProjectMigration>> = {
  1: (data) => data,
  2: (data) => data,
  3: (data) => data,
};

/** Brings data of any supported version up to `current` by applying migrations in sequence. */
export function migrateProject(
  data: JsonObject,
  migrations: Readonly<Record<number, ProjectMigration>> = PROJECT_MIGRATIONS,
  current: number = PROJECT_VERSION,
): JsonObject {
  const version = data.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new ProjectFormatError('The project file has no valid format version.', [
      'version: expected a positive whole number',
    ]);
  }
  if (version > current) {
    throw new ProjectFormatError(
      `This project was saved by a newer version of AirCanvas (format version ${version}). ` +
        `This version can open format ${current} and older.`,
    );
  }
  let migrated = data;
  for (let from = version; from < current; from += 1) {
    const migrate = migrations[from];
    if (migrate === undefined) {
      throw new ProjectFormatError(`Format version ${from} is not supported.`);
    }
    migrated = { ...migrate(migrated), version: from + 1 };
  }
  return migrated;
}

/** Collects problems with their path instead of stopping at the first. */
class Issues {
  readonly list: string[] = [];
  private truncated = false;

  add(path: string, message: string): void {
    if (this.list.length < MAX_REPORTED_ISSUES) {
      this.list.push(`${path}: ${message}`);
    } else {
      this.truncated = true;
    }
  }

  get full(): boolean {
    return this.list.length >= MAX_REPORTED_ISSUES;
  }

  throwIfAny(): void {
    if (this.list.length === 0) {
      return;
    }
    const count = this.truncated ? `more than ${MAX_REPORTED_ISSUES}` : String(this.list.length);
    const noun = this.list.length === 1 && !this.truncated ? 'problem' : 'problems';
    throw new ProjectFormatError(
      `This project file is damaged or was edited incorrectly (${count} ${noun}).`,
      this.list,
    );
  }
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function readVec(value: unknown, path: string, issues: Issues): { x: number; y: number } | null {
  if (!isObject(value) || !finite(value.x) || !finite(value.y)) {
    issues.add(path, 'expected { "x": number, "y": number }');
    return null;
  }
  return { x: value.x, y: value.y };
}

function readShape(value: unknown, path: string, issues: Issues): ShapeDescriptor | null {
  if (!isObject(value)) {
    issues.add(path, 'expected an object');
    return null;
  }
  if (value.kind === 'line') {
    const start = readVec(value.start, `${path}.start`, issues);
    const end = readVec(value.end, `${path}.end`, issues);
    return start === null || end === null ? null : { kind: 'line', start, end };
  }
  if (value.kind === 'polygon') {
    const list = value.points;
    if (
      !Array.isArray(list) ||
      list.length < MIN_POLYGON_POINTS ||
      list.length > MAX_POLYGON_POINTS
    ) {
      issues.add(
        `${path}.points`,
        `expected ${MIN_POLYGON_POINTS} to ${MAX_POLYGON_POINTS} points`,
      );
      return null;
    }
    const points: { x: number; y: number }[] = [];
    for (const [index, entry] of (list as unknown[]).entries()) {
      const point = readVec(entry, `${path}.points[${index}]`, issues);
      if (point === null) {
        return null;
      }
      points.push(point);
    }
    return { kind: 'polygon', points };
  }
  if (value.kind === 'rectangle' || value.kind === 'ellipse') {
    const center = readVec(value.center, `${path}.center`, issues);
    let valid = center !== null;
    for (const key of ['halfWidth', 'halfHeight'] as const) {
      const size = value[key];
      if (!finite(size) || size < 0) {
        issues.add(`${path}.${key}`, 'expected a number ≥ 0');
        valid = false;
      }
    }
    if (!finite(value.rotation)) {
      issues.add(`${path}.rotation`, 'expected a number (radians)');
      valid = false;
    }
    return valid && center !== null
      ? {
          kind: value.kind,
          center,
          halfWidth: value.halfWidth as number,
          halfHeight: value.halfHeight as number,
          rotation: value.rotation as number,
        }
      : null;
  }
  issues.add(`${path}.kind`, 'expected "line", "rectangle", "ellipse" or "polygon"');
  return null;
}

function readPoints(value: unknown, path: string, issues: Issues): StrokePoint[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length % 4 !== 0) {
    issues.add(path, 'expected a non-empty list of [x, y, t, pressure] numbers (a multiple of 4)');
    return null;
  }
  const points: StrokePoint[] = [];
  for (let index = 0; index < value.length; index += 4) {
    const [x, y, t, pressure] = value.slice(index, index + 4) as unknown[];
    if (!finite(x) || !finite(y) || !finite(t) || !finite(pressure)) {
      issues.add(`${path}[${index / 4}]`, 'sample values must be finite numbers');
      return null;
    }
    if (pressure < 0 || pressure > 1) {
      issues.add(`${path}[${index / 4}]`, 'pressure must be between 0 and 1');
      return null;
    }
    points.push({ x, y, t, pressure });
  }
  return points;
}

function readStroke(
  value: unknown,
  path: string,
  layerIds: ReadonlySet<string>,
  issues: Issues,
): Stroke | null {
  if (!isObject(value)) {
    issues.add(path, 'expected an object');
    return null;
  }
  const before = issues.list.length;
  const { id, layerId, brush, color, width, opacity, startedAt } = value;
  if (typeof id !== 'string' || id.length === 0) {
    issues.add(`${path}.id`, 'expected a non-empty string');
  }
  if (typeof layerId !== 'string' || !layerIds.has(layerId)) {
    issues.add(
      `${path}.layerId`,
      `refers to a layer that does not exist (${JSON.stringify(layerId)})`,
    );
  }
  if (!BRUSHES.includes(brush as BrushKind)) {
    issues.add(
      `${path}.brush`,
      `unsupported brush ${JSON.stringify(brush)} (expected ${BRUSHES.join(', ')})`,
    );
  }
  const normalizedColor = typeof color === 'string' ? normalizeHexColor(color) : null;
  if (normalizedColor === null) {
    issues.add(`${path}.color`, 'expected a hex colour such as "#e8655a"');
  }
  if (!finite(width) || width <= 0 || width > PROJECT_LIMITS.maxStrokeWidth) {
    issues.add(`${path}.width`, `expected a number in (0, ${PROJECT_LIMITS.maxStrokeWidth}]`);
  }
  if (!finite(opacity) || opacity <= 0 || opacity > 1) {
    issues.add(`${path}.opacity`, 'expected a number in (0, 1]');
  }
  if (!finite(startedAt) || startedAt < 0) {
    issues.add(`${path}.startedAt`, 'expected a timestamp in milliseconds');
  }

  let points: StrokePoint[] | null = null;
  let shape: ShapeDescriptor | null = null;
  if (value.shape !== undefined) {
    shape = readShape(value.shape, `${path}.shape`, issues);
    const duration = value.duration ?? 0;
    if (!finite(duration) || duration < 0) {
      issues.add(`${path}.duration`, 'expected a number of milliseconds ≥ 0');
    } else if (shape !== null) {
      points = shapeOutline(shape).map(({ x, y }) => ({ x, y, t: duration, pressure: 0.5 }));
    }
  } else {
    points = readPoints(value.points, `${path}.points`, issues);
  }
  if (issues.list.length > before || points === null) {
    return null;
  }
  return {
    id: id as string,
    layerId: layerId as string,
    brush: brush as BrushKind,
    color: normalizedColor!,
    width: width as number,
    opacity: opacity as number,
    startedAt: startedAt as number,
    points,
    ...(shape === null ? {} : { shape }),
  };
}

/**
 * Reads the layer list. `ids` also holds the ids of layers rejected for other reasons, so their
 * strokes are not additionally reported as referring to a missing layer.
 */
function readLayers(value: unknown, issues: Issues): { layers: Layer[]; ids: Set<string> } {
  const layers: Layer[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(value) || value.length === 0) {
    issues.add('layers', 'expected a non-empty list of layers');
    return { layers, ids: seen };
  }
  if (value.length > MAX_LAYERS) {
    issues.add('layers', `at most ${MAX_LAYERS} layers are supported (found ${value.length})`);
    return { layers, ids: seen };
  }
  value.forEach((entry: unknown, index) => {
    const path = `layers[${index}]`;
    if (!isObject(entry)) {
      issues.add(path, 'expected an object');
      return;
    }
    const { id, name, visible, locked, opacity } = entry;
    let valid = true;
    const fail = (key: string, message: string): void => {
      issues.add(`${path}.${key}`, message);
      valid = false;
    };
    if (typeof id !== 'string' || id.length === 0) {
      fail('id', 'expected a non-empty string');
    } else if (seen.has(id)) {
      fail('id', `duplicate layer id ${JSON.stringify(id)}`);
    } else {
      seen.add(id);
    }
    if (typeof name !== 'string') {
      fail('name', 'expected a string');
    }
    if (typeof visible !== 'boolean') {
      fail('visible', 'expected true or false');
    }
    if (typeof locked !== 'boolean') {
      fail('locked', 'expected true or false');
    }
    if (!finite(opacity) || opacity < 0 || opacity > 1) {
      fail('opacity', 'expected a number between 0 and 1');
    }
    if (valid) {
      const cleaned = (name as string).replace(/\s+/g, ' ').trim().slice(0, MAX_LAYER_NAME_LENGTH);
      layers.push({
        id: id as string,
        name: cleaned.length > 0 ? cleaned : `Layer ${index + 1}`,
        visible: visible as boolean,
        locked: locked as boolean,
        opacity: opacity as number,
      });
    }
  });
  return { layers, ids: seen };
}

function readTimestamp(value: unknown, path: string, issues: Issues, fallback: string): string {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    issues.add(path, 'expected an ISO 8601 date');
    return fallback;
  }
  return new Date(value).toISOString();
}

function readCanvas(value: unknown, issues: Issues): ProjectCanvasSettings {
  const defaults: ProjectCanvasSettings = {
    background: 'dark',
    customBackground: '#24304a',
    grid: 'dots',
    mode: 'canvas',
  };
  if (value === undefined) {
    return defaults;
  }
  if (!isObject(value)) {
    issues.add('canvas', 'expected an object');
    return defaults;
  }
  const background = value.background ?? defaults.background;
  const grid = value.grid ?? defaults.grid;
  const mode = value.mode ?? defaults.mode;
  const custom =
    typeof value.customBackground === 'string'
      ? normalizeHexColor(value.customBackground)
      : value.customBackground === undefined
        ? defaults.customBackground
        : null;
  if (!BACKGROUNDS.includes(background as BackgroundPresetName)) {
    issues.add('canvas.background', `expected one of ${BACKGROUNDS.join(', ')}`);
  }
  if (!GRIDS.includes(grid as GridStyle)) {
    issues.add('canvas.grid', `expected one of ${GRIDS.join(', ')}`);
  }
  if (custom === null) {
    issues.add('canvas.customBackground', 'expected a hex colour');
  }
  if (!DRAWING_MODES.includes(mode as DrawingMode)) {
    issues.add('canvas.mode', `expected one of ${DRAWING_MODES.join(', ')}`);
  }
  return {
    background: background as BackgroundPresetName,
    grid: grid as GridStyle,
    customBackground: custom ?? defaults.customBackground,
    mode: DRAWING_MODES.includes(mode as DrawingMode) ? (mode as DrawingMode) : defaults.mode,
  };
}

function readView(value: unknown, issues: Issues): Similarity {
  const identity: Similarity = { scale: 1, rotation: 0, tx: 0, ty: 0 };
  if (value === undefined) {
    return identity;
  }
  if (
    !isObject(value) ||
    !finite(value.scale) ||
    value.scale <= 0 ||
    !finite(value.rotation) ||
    !finite(value.tx) ||
    !finite(value.ty)
  ) {
    issues.add('view', 'expected { scale > 0, rotation, tx, ty } numbers');
    return identity;
  }
  return { scale: clampZoom(value.scale), rotation: value.rotation, tx: value.tx, ty: value.ty };
}

function readSpatialPoints(value: unknown, path: string, issues: Issues): SpatialPoint[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length % 4 !== 0) {
    issues.add(path, 'expected a non-empty list of [x, y, z, t] numbers (a multiple of 4)');
    return null;
  }
  const points: SpatialPoint[] = [];
  for (let index = 0; index < value.length; index += 4) {
    const [x, y, z, t] = value.slice(index, index + 4) as unknown[];
    if (!finite(x) || !finite(y) || !finite(z) || !finite(t)) {
      issues.add(`${path}[${index / 4}]`, 'sample values must be finite numbers');
      return null;
    }
    points.push({ x, y, z, t });
  }
  return points;
}

function readSpatialStroke(value: unknown, path: string, issues: Issues): SpatialStroke | null {
  if (!isObject(value)) {
    issues.add(path, 'expected an object');
    return null;
  }
  const before = issues.list.length;
  const { id, color, width, opacity, startedAt } = value;
  if (typeof id !== 'string' || id.length === 0) {
    issues.add(`${path}.id`, 'expected a non-empty string');
  }
  const normalizedColor = typeof color === 'string' ? normalizeHexColor(color) : null;
  if (normalizedColor === null) {
    issues.add(`${path}.color`, 'expected a hex colour such as "#e8655a"');
  }
  if (!finite(width) || width <= 0 || width > MAX_SPATIAL_WIDTH) {
    issues.add(`${path}.width`, `expected a number in (0, ${MAX_SPATIAL_WIDTH}]`);
  }
  if (!finite(opacity) || opacity <= 0 || opacity > 1) {
    issues.add(`${path}.opacity`, 'expected a number in (0, 1]');
  }
  if (!finite(startedAt) || startedAt < 0) {
    issues.add(`${path}.startedAt`, 'expected a timestamp in milliseconds');
  }
  const points = readSpatialPoints(value.points, `${path}.points`, issues);
  if (issues.list.length > before || points === null) {
    return null;
  }
  return {
    id: id as string,
    color: normalizedColor!,
    width: width as number,
    opacity: opacity as number,
    startedAt: startedAt as number,
    points,
  };
}

function readOrbitView(value: unknown, issues: Issues): OrbitView {
  if (value === undefined) {
    return DEFAULT_ORBIT_VIEW;
  }
  const target = isObject(value) ? value.target : undefined;
  if (
    !isObject(value) ||
    !isObject(target) ||
    !finite(target.x) ||
    !finite(target.y) ||
    !finite(target.z) ||
    !finite(value.distance) ||
    value.distance <= 0 ||
    !finite(value.azimuth) ||
    !finite(value.elevation)
  ) {
    issues.add(
      'spatial.view',
      'expected { target: { x, y, z }, distance > 0, azimuth, elevation } numbers',
    );
    return DEFAULT_ORBIT_VIEW;
  }
  return normalizeOrbitView({
    target: { x: target.x, y: target.y, z: target.z },
    distance: value.distance,
    azimuth: value.azimuth,
    elevation: value.elevation,
  });
}

/** Reads the 3D scene; `pointBudget` is what the 2D strokes left of the sample limit. */
function readSpatial(value: unknown, issues: Issues, pointBudget: number): ProjectSpatial {
  if (value === undefined) {
    return EMPTY_SPATIAL;
  }
  if (!isObject(value)) {
    issues.add('spatial', 'expected an object');
    return EMPTY_SPATIAL;
  }
  const view = readOrbitView(value.view, issues);
  const rawDepth = value.depth ?? 0;
  if (!finite(rawDepth)) {
    issues.add('spatial.depth', 'expected a number');
  }
  const depth = finite(rawDepth) ? clampDepth(rawDepth) : 0;
  const strokes: SpatialStroke[] = [];
  const list = value.strokes ?? [];
  if (!Array.isArray(list)) {
    issues.add('spatial.strokes', 'expected a list of strokes');
  } else if (list.length > PROJECT_LIMITS.maxStrokes) {
    issues.add('spatial.strokes', `at most ${PROJECT_LIMITS.maxStrokes} strokes are supported`);
  } else {
    const ids = new Set<string>();
    let pointTotal = 0;
    for (const [index, entry] of (list as unknown[]).entries()) {
      const path = `spatial.strokes[${index}]`;
      if (issues.full) {
        issues.add(path, 'not checked');
        break;
      }
      const stroke = readSpatialStroke(entry, path, issues);
      if (stroke === null) {
        continue;
      }
      if (ids.has(stroke.id)) {
        issues.add(`${path}.id`, `duplicate stroke id ${JSON.stringify(stroke.id)}`);
        continue;
      }
      pointTotal += stroke.points.length;
      if (pointTotal > pointBudget) {
        issues.add('spatial.strokes', `more than ${PROJECT_LIMITS.maxPoints} samples in total`);
        break;
      }
      ids.add(stroke.id);
      strokes.push(stroke);
    }
  }
  return { view, depth, strokes };
}

/**
 * Validates and decodes parsed JSON as a project, migrating older versions. Throws a
 * {@link ProjectFormatError} that names every problem found (up to {@link MAX_REPORTED_ISSUES}).
 *
 * Unknown properties are ignored, so files written by a newer version with optional additions
 * still open. Optional sections (canvas, view, timestamps, active layer) fall back to defaults.
 */
export function parseProject(input: unknown, now: Date = new Date()): Project {
  if (!isObject(input)) {
    throw new ProjectFormatError('This file is not an AirCanvas project (expected a JSON object).');
  }
  if (input.format === 'aircanvas/hand-landmarks') {
    throw new ProjectFormatError(
      'This is a hand-tracking recording, not a drawing. To play it, use Play a recording… in Hand tracking → Recording.',
    );
  }
  if (input.format !== PROJECT_FORMAT) {
    throw new ProjectFormatError(
      `This file is not an AirCanvas project (its "format" is ${JSON.stringify(input.format ?? null)}, expected "${PROJECT_FORMAT}").`,
    );
  }
  const data = migrateProject(input);
  const issues = new Issues();

  const nowIso = now.toISOString();
  let name = 'Untitled drawing';
  if (typeof data.name === 'string') {
    const cleaned = data.name.replace(/\s+/g, ' ').trim().slice(0, PROJECT_LIMITS.maxNameLength);
    name = cleaned.trim().length > 0 ? cleaned.trim() : name;
  } else if (data.name !== undefined) {
    issues.add('name', 'expected a string');
  }
  const createdAt = readTimestamp(data.createdAt, 'createdAt', issues, nowIso);
  const modifiedAt = readTimestamp(data.modifiedAt, 'modifiedAt', issues, createdAt);
  const canvas = readCanvas(data.canvas, issues);
  const view = readView(data.view, issues);
  const { layers, ids: layerIds } = readLayers(data.layers, issues);

  const strokes: Stroke[] = [];
  let pointTotal = 0;
  if (!Array.isArray(data.strokes)) {
    issues.add('strokes', 'expected a list of strokes');
  } else if (data.strokes.length > PROJECT_LIMITS.maxStrokes) {
    issues.add('strokes', `at most ${PROJECT_LIMITS.maxStrokes} strokes are supported`);
  } else {
    const ids = new Set<string>();
    for (const [index, entry] of (data.strokes as unknown[]).entries()) {
      if (issues.full) {
        issues.add(`strokes[${index}]`, 'not checked');
        break;
      }
      const stroke = readStroke(entry, `strokes[${index}]`, layerIds, issues);
      if (stroke === null) {
        continue;
      }
      if (ids.has(stroke.id)) {
        issues.add(`strokes[${index}].id`, `duplicate stroke id ${JSON.stringify(stroke.id)}`);
        continue;
      }
      pointTotal += stroke.points.length;
      if (pointTotal > PROJECT_LIMITS.maxPoints) {
        issues.add('strokes', `more than ${PROJECT_LIMITS.maxPoints} samples in total`);
        break;
      }
      ids.add(stroke.id);
      strokes.push(stroke);
    }
  }
  const spatial = readSpatial(data.spatial, issues, PROJECT_LIMITS.maxPoints - pointTotal);
  issues.throwIfAny();

  const spatialPoints = spatial.strokes.reduce((total, stroke) => total + stroke.points.length, 0);
  const { timeline, note } = readTimeline(data.timeline, {
    contents: { layers, strokes },
    pointBudget: PROJECT_LIMITS.maxPoints - pointTotal - spatialPoints,
    maxStrokes: PROJECT_LIMITS.maxStrokes,
    readStroke: (value, path, ids) => {
      const local = new Issues();
      const stroke = readStroke(value, path, ids, local);
      return { stroke, problem: local.list[0] ?? null };
    },
    readLayers: (value, path) => {
      const local = new Issues();
      const result = readLayers(value, local);
      const problem = local.list[0];
      return problem === undefined ? result.layers : `${path}: ${problem}`;
    },
  });

  const active =
    typeof data.activeLayerId === 'string' && layerIds.has(data.activeLayerId)
      ? data.activeLayerId
      : layers.at(-1)!.id;
  return {
    name,
    createdAt,
    modifiedAt,
    canvas,
    view,
    activeLayerId: active,
    layers,
    strokes,
    spatial,
    ...(timeline === null ? {} : { timeline }),
    ...(note === null ? {} : { notes: [note] }),
  };
}

/** Parses JSON text as a project, explaining syntax errors in plain language. */
export function parseProjectJson(text: string, now?: Date): Project {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ProjectFormatError(`This file is not valid JSON (${detail}).`);
  }
  return parseProject(data, now);
}

/** A file name for a project: the drawing name made filesystem-safe, plus the extension. */
export function projectFileName(name: string, extension: string = PROJECT_FILE_EXTENSION): string {
  // Characters Windows forbids in file names; control characters become spaces below.
  const safe = Array.from(name.normalize('NFKC'), (char) => (char < ' ' ? ' ' : char))
    .join('')
    .replace(/[<>:"/\\|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 80);
  return `${safe.length > 0 ? safe : 'drawing'}${extension}`;
}
