import {
  BufferGeometry,
  CircleGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Fog,
  GridHelper,
  Group,
  HemisphereLight,
  Line,
  LineBasicMaterial,
  LineDashedMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  type MeshStandardMaterial,
  type Object3D,
} from 'three';
import type { ElementSize } from '../../render/observeCanvasSize';
import { cameraBasis, FOV_DEGREES, GROUND_HALF_SIZE } from '../orbitView';
import type {
  SpatialCursor,
  SpatialRenderer,
  SpatialRendererDeps,
  SpatialSnapshotOptions,
} from '../spatialRendering';
import type { SpatialStroke } from '../types';
import { strokeGeometry, strokeMaterial } from './strokeMesh';

/** The app's surface colour, so 3D mode sits in the same chrome as the canvas. */
const BACKGROUND = '#16171b';
const GRID_CENTER = '#3d3f4a';
const GRID_LINES = '#2a2c34';
const AXIS_COLORS = { x: '#d9534f', y: '#5cb85c', z: '#4a7fd9' } as const;
/** Height of the drawn Y axis. */
const Y_AXIS_HEIGHT = 5;
/** The drawing-plane patch shown around the cursor (world units). */
const PLANE_PATCH_SIZE = 4;
const PLANE_PATCH_STEP = 0.5;
/** Marked-for-erasing strokes fade to this opacity. */
const ERASE_PREVIEW_OPACITY = 0.2;
/** Live strokes are drawn as frozen chunks of this many samples plus a short rebuilt tail. */
const LIVE_CHUNK = 48;
/** The cursor ball is at least this large on screen-ish terms (world units). */
const MIN_CURSOR_RADIUS = 0.03;

function lineGeometry(points: readonly number[]): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
  return geometry;
}

/** X (red) and Z (blue) across the ground, Y (green) upwards from the origin. */
function axisLines(): Group {
  const group = new Group();
  const lift = 0.002; // above the grid, so the axes are not hidden by its centre lines
  const axes: [string, number[]][] = [
    [AXIS_COLORS.x, [-GROUND_HALF_SIZE, lift, 0, GROUND_HALF_SIZE, lift, 0]],
    [AXIS_COLORS.z, [0, lift, -GROUND_HALF_SIZE, 0, lift, GROUND_HALF_SIZE]],
    [AXIS_COLORS.y, [0, 0, 0, 0, Y_AXIS_HEIGHT, 0]],
  ];
  for (const [color, points] of axes) {
    group.add(new Line(lineGeometry(points), new LineBasicMaterial({ color })));
  }
  return group;
}

/** A square of grid lines in the XY plane, centred on the origin (oriented later). */
function planePatch(): Group {
  const group = new Group();
  const half = PLANE_PATCH_SIZE / 2;
  const fill = new Mesh(
    new PlaneGeometry(PLANE_PATCH_SIZE, PLANE_PATCH_SIZE),
    new MeshBasicMaterial({
      color: '#8a8ff7',
      transparent: true,
      opacity: 0.05,
      side: DoubleSide,
      depthWrite: false,
    }),
  );
  const points: number[] = [];
  for (let offset = -half; offset <= half + 1e-9; offset += PLANE_PATCH_STEP) {
    points.push(-half, offset, 0, half, offset, 0, offset, -half, 0, offset, half, 0);
  }
  const lines = new LineSegments(
    lineGeometry(points),
    new LineBasicMaterial({
      color: '#8a8ff7',
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    }),
  );
  group.add(fill, lines);
  return group;
}

function disposeObject(object: Object3D): void {
  object.traverse((child) => {
    if (child instanceof Mesh || child instanceof Line) {
      (child.geometry as BufferGeometry).dispose();
      const material = child.material as { dispose: () => void } | { dispose: () => void }[];
      for (const each of Array.isArray(material) ? material : [material]) {
        each.dispose();
      }
    }
  });
}

/**
 * Renders the 3D scene with Three.js: one mesh per stroke, the stroke being drawn, the ground
 * grid and axes, and the 3D cursor with the drawing plane. Frames are rendered on demand
 * (`requestAnimationFrame`, at most once per display refresh, none while idle). Throws when
 * WebGL is not available.
 */
export function createThreeRenderer({
  canvas,
  engine,
  store,
  onFrame,
}: SpatialRendererDeps): SpatialRenderer {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setClearColor(BACKGROUND, 1);

  const scene = new Scene();
  const background = new Color(BACKGROUND);
  const fog = new Fog(BACKGROUND, 40, 120);
  scene.background = background;
  scene.fog = fog;
  const camera = new PerspectiveCamera(FOV_DEGREES, 1, 0.05, 500);

  scene.add(new HemisphereLight('#ffffff', '#3a3c46', 2.2));
  const sun = new DirectionalLight('#ffffff', 2);
  sun.position.set(6, 12, 8);
  scene.add(sun);

  const grid = new GridHelper(GROUND_HALF_SIZE * 2, GROUND_HALF_SIZE * 2, GRID_CENTER, GRID_LINES);
  const axes = axisLines();
  scene.add(grid, axes);

  const strokeGroup = new Group();
  const liveGroup = new Group();
  scene.add(strokeGroup, liveGroup);
  const meshes = new Map<string, Mesh>();

  // Cursor: a ball on the drawing plane, a dashed line down to the ground with a dot where it
  // lands (height cue), and a patch of the plane itself (orientation and depth cue).
  const cursorGroup = new Group();
  const ballMaterial = new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9 });
  const ball = new Mesh(new SphereGeometry(1, 20, 14), ballMaterial);
  const dropMaterial = new LineDashedMaterial({
    color: '#a3a4ae',
    dashSize: 0.12,
    gapSize: 0.08,
    transparent: true,
    opacity: 0.7,
  });
  const drop = new Line(lineGeometry([0, 0, 0, 0, 0, 0]), dropMaterial);
  const groundDot = new Mesh(
    new CircleGeometry(0.08, 20),
    new MeshBasicMaterial({ color: '#a3a4ae', transparent: true, opacity: 0.7, side: DoubleSide }),
  );
  groundDot.rotation.x = -Math.PI / 2;
  const patch = planePatch();
  cursorGroup.add(ball, drop, groundDot, patch);
  cursorGroup.visible = false;
  scene.add(cursorGroup);

  let cursor: SpatialCursor | null = null;
  let frame = 0;
  let liveDirty = false;
  let liveChunks: Mesh[] = [];
  let liveTail: Mesh | null = null;
  let liveId: string | null = null;
  /** While a snapshot renders: the cursor is hidden, and a transparent one also has no grid. */
  let snapshotting: { readonly transparent: boolean } | null = null;

  const syncCamera = (): void => {
    const { view } = store.getState();
    const basis = cameraBasis(view);
    camera.position.set(basis.position.x, basis.position.y, basis.position.z);
    camera.up.set(0, 1, 0);
    camera.lookAt(view.target.x, view.target.y, view.target.z);
  };

  const syncVisibility = (): void => {
    const state = store.getState();
    const bare = snapshotting?.transparent === true;
    grid.visible = state.showGrid && !bare;
    axes.visible = state.showAxes && !bare;
    cursorGroup.visible = cursor !== null && snapshotting === null;
    patch.visible = state.showPlane && cursor?.mode === 'draw';
  };

  const meshFor = (stroke: SpatialStroke): Mesh => {
    const mesh = new Mesh(strokeGeometry(stroke), strokeMaterial(stroke));
    mesh.name = stroke.id;
    mesh.userData = { opacity: stroke.opacity };
    return mesh;
  };

  const addStroke = (stroke: SpatialStroke): void => {
    if (meshes.has(stroke.id)) {
      return;
    }
    const mesh = meshFor(stroke);
    meshes.set(stroke.id, mesh);
    strokeGroup.add(mesh);
  };

  const removeStroke = (id: string): void => {
    const mesh = meshes.get(id);
    if (mesh !== undefined) {
      meshes.delete(id);
      strokeGroup.remove(mesh);
      disposeObject(mesh);
    }
  };

  const clearLive = (): void => {
    for (const mesh of [...liveChunks, ...(liveTail === null ? [] : [liveTail])]) {
      liveGroup.remove(mesh);
      disposeObject(mesh);
    }
    liveChunks = [];
    liveTail = null;
    liveId = null;
  };

  /** Rebuilds only the tail of the live stroke; full chunks are built once and kept. */
  const updateLive = (): void => {
    liveDirty = false;
    const live = engine.liveStroke;
    if (live === null || live.id !== liveId) {
      clearLive();
    }
    if (live === null) {
      return;
    }
    liveId = live.id;
    const points = live.points;
    const frozen = Math.floor((points.length - 1) / LIVE_CHUNK);
    while (liveChunks.length < frozen) {
      const start = liveChunks.length * LIVE_CHUNK;
      const chunk = meshFor({ ...live, points: points.slice(start, start + LIVE_CHUNK + 1) });
      liveChunks.push(chunk);
      liveGroup.add(chunk);
    }
    if (liveTail !== null) {
      liveGroup.remove(liveTail);
      disposeObject(liveTail);
    }
    liveTail = meshFor({ ...live, points: points.slice(frozen * LIVE_CHUNK) });
    liveGroup.add(liveTail);
  };

  const updateEraseMarks = (): void => {
    const marked = engine.erasing;
    for (const [id, mesh] of meshes) {
      const material = mesh.material as MeshStandardMaterial;
      const original = (mesh.userData as { opacity: number }).opacity;
      const opacity =
        marked?.has(id) === true ? Math.min(original, ERASE_PREVIEW_OPACITY) : original;
      if (material.opacity !== opacity) {
        material.opacity = opacity;
        material.transparent = opacity < 1;
        material.depthWrite = opacity >= 1;
        material.needsUpdate = true;
      }
    }
  };

  const updateCursor = (): void => {
    if (cursor === null) {
      return;
    }
    const { point, plane, diameter, color, mode } = cursor;
    ball.position.set(point.x, point.y, point.z);
    ball.scale.setScalar(mode === 'erase' ? 0.06 : Math.max(MIN_CURSOR_RADIUS, diameter / 2));
    ballMaterial.color.set(mode === 'erase' ? '#ffffff' : color);
    const ends = drop.geometry.getAttribute('position') as Float32BufferAttribute;
    ends.setXYZ(0, point.x, point.y, point.z);
    ends.setXYZ(1, point.x, 0, point.z);
    ends.needsUpdate = true;
    drop.geometry.computeBoundingSphere();
    drop.computeLineDistances();
    groundDot.position.set(point.x, 0.003, point.z);
    const showDrop = Math.abs(point.y) > 0.01;
    drop.visible = showDrop;
    groundDot.visible = showDrop;
    patch.position.set(point.x, point.y, point.z);
    patch.quaternion.copy(
      new Quaternion().setFromUnitVectors(
        new Vector3(0, 0, 1),
        new Vector3(plane.normal.x, plane.normal.y, plane.normal.z),
      ),
    );
  };

  const draw = (): void => {
    frame = 0;
    const startedAt = performance.now();
    if (liveDirty) {
      updateLive();
    }
    syncVisibility();
    syncCamera();
    renderer.render(scene, camera);
    if (onFrame !== undefined) {
      const endedAt = performance.now();
      onFrame(endedAt - startedAt, endedAt);
    }
  };

  const requestRender = (): void => {
    if (frame === 0) {
      frame = requestAnimationFrame(draw);
    }
  };

  for (const stroke of engine.strokes) {
    addStroke(stroke);
  }

  const unsubscribers = [
    engine.document.subscribe((change) => {
      if (change.type === 'add') {
        for (const stroke of change.strokes) {
          addStroke(stroke);
        }
      } else if (change.type === 'remove') {
        for (const id of change.ids) {
          removeStroke(id);
        }
      } else {
        for (const id of [...meshes.keys()]) {
          removeStroke(id);
        }
        for (const stroke of engine.strokes) {
          addStroke(stroke);
        }
      }
      updateEraseMarks();
      requestRender();
    }),
    engine.onLiveChange(() => {
      liveDirty = true;
      updateEraseMarks();
      requestRender();
    }),
    store.subscribe(() => {
      requestRender();
    }),
  ];

  return {
    resize: (size: ElementSize) => {
      if (size.cssWidth <= 0 || size.cssHeight <= 0) {
        return;
      }
      renderer.setPixelRatio(size.devicePixelRatio);
      renderer.setSize(size.cssWidth, size.cssHeight, false);
      camera.aspect = size.cssWidth / size.cssHeight;
      camera.updateProjectionMatrix();
      // Resizing clears the canvas: draw now rather than show a blank frame.
      draw();
    },
    setCursor: (next) => {
      cursor = next;
      updateCursor();
      requestRender();
    },
    snapshot: async ({ scale, transparent }: SpatialSnapshotOptions) => {
      const ratio = renderer.getPixelRatio();
      const size = renderer.getSize(new Vector2());
      if (size.x <= 0 || size.y <= 0) {
        return null;
      }
      snapshotting = { transparent };
      if (transparent) {
        scene.background = null;
        scene.fog = null;
        renderer.setClearColor(BACKGROUND, 0);
      }
      renderer.setPixelRatio(scale);
      renderer.setSize(size.x, size.y, false);
      if (liveDirty) {
        updateLive();
      }
      syncVisibility();
      syncCamera();
      renderer.render(scene, camera);
      // toBlob copies the drawing buffer now, before the next composite clears it.
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, 'image/png');
      });
      snapshotting = null;
      scene.background = background;
      scene.fog = fog;
      renderer.setClearColor(BACKGROUND, 1);
      renderer.setPixelRatio(ratio);
      renderer.setSize(size.x, size.y, false);
      draw();
      return blob;
    },
    dispose: () => {
      if (frame !== 0) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      for (const unsubscribe of unsubscribers) {
        unsubscribe();
      }
      clearLive();
      for (const id of [...meshes.keys()]) {
        removeStroke(id);
      }
      disposeObject(scene);
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
