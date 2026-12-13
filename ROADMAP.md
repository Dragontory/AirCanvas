# AirCanvas Roadmap

This file is the source of truth for development progress. It is updated at the end of every
iteration so work can be resumed in a fresh session: read **Current status**, then the section of
the next iteration, then [`docs/architecture.md`](docs/architecture.md).

## Current status

| Field              | Value                                                              |
| ------------------ | ------------------------------------------------------------------ |
| Current iteration  | **1 of 11 — complete**, awaiting review                            |
| Next iteration     | 2 — Canvas viewport and complete 2D toolset                        |
| Approx. completion | ~9%                                                                |
| Last updated       | 2026-12-13                                                         |
| Quality gate       | `npm run check` (typecheck, lint, format, tests) + `npm run build` |

### Working agreement

- Each iteration produces a working, independently testable application.
- Future iterations are not implemented early. Controls appear only when they work.
- At the end of an iteration: docs and this file are updated, tests are run and reported, and
  suggested Git commands are provided. The repository owner performs all Git operations.
- Automated fixture results are always reported separately from physical-camera verification.

## Overview

| #   | Iteration                                        | Status      |
| --- | ------------------------------------------------ | ----------- |
| 1   | Foundation: studio shell and pointer drawing     | ✅ Complete |
| 2   | Canvas viewport and complete 2D toolset          | ⏳ Next     |
| 3   | Camera pipeline and hand tracking                | Planned     |
| 4   | Signal processing and stroke smoothing           | Planned     |
| 5   | Gesture engine and hands-free drawing            | Planned     |
| 6   | Radial menu and two-handed interaction           | Planned     |
| 7   | Layers, projects, persistence and export         | Planned     |
| 8   | AR drawing mode and smart shape recognition      | Planned     |
| 9   | Spatial (3D) drawing mode                        | Planned     |
| 10  | Replay and timelapse, settings, calibration      | Planned     |
| 11  | Performance instrumentation, Python lab, release | Planned     |

---

## 1. Foundation: studio shell and pointer drawing ✅

**Goal:** a polished, runnable drawing studio driven by mouse, pen or touch, on an architecture
that later input sources (hands) plug into without changes to the engine.

- [x] Vite + React 19 + strict TypeScript 6 scaffold, ESLint (type-aware), Prettier, Vitest
- [x] Design system: dark charcoal tokens, Inter (bundled for offline use), periwinkle accent
- [x] App shell: top bar, tool rail, canvas, collapsible inspector, status bar
- [x] Vector stroke model (id, timestamped samples, pressure, colour, brush, width, opacity, layer id)
- [x] Brushes: pen, marker, highlighter, eraser (vector `destination-out` strokes)
- [x] Pointer capture, coalesced events, distance-based sample decimation
- [x] Midpoint quadratic Bézier stroke smoothing (C¹ continuous)
- [x] Incremental rendering: baked stroke cache + live stroke layer, on-demand rAF
- [x] HiDPI rendering with backing-store area cap
- [x] Command-pattern undo/redo, clear canvas with confirmation (undoable)
- [x] Per-brush size/opacity memory, logarithmic size slider, palette, custom/hex colour, recent colours
- [x] Brush cursor preview, editable drawing name, fullscreen, keyboard shortcuts + reference dialog
- [x] 115 unit/integration tests; GitHub Actions CI (Ubuntu + Windows)
- [x] README, `docs/architecture.md`, `docs/drawing-engine.md`, `docs/testing.md`

## 2. Canvas viewport and complete 2D toolset

**Goal:** an infinite, transformable canvas and the rest of the 2D drawing tools.

- [ ] Affine view transform (zoom, pan, rotate) with exact screen ↔ world mapping
- [ ] Zoom to cursor (wheel / trackpad pinch), hand tool, Space-drag and middle-mouse panning
- [ ] Canvas rotation, reset view, zoom indicator and controls in the status bar
- [ ] Renderer cache strategy under view transforms (re-raster on settle, transform cached bitmap while moving)
- [ ] Pencil / textured brush
- [ ] Line, rectangle and ellipse tools (Shift to constrain)
- [ ] Selection: click and marquee select, move, delete (hit-testing on stroke geometry)
- [ ] Canvas background: dark, white, transparent, custom; grid style (dots, lines, none)
- [ ] Highlighter blending that adapts to light vs dark backgrounds
- [ ] Tests: matrix math and inverse round-trips, hit testing, shape generation, move commands
- [ ] `docs/drawing-engine.md`: coordinate systems and view transform

## 3. Camera pipeline and hand tracking

**Goal:** real-time 21-landmark tracking of up to two hands, fully local, with debugging views.

- [ ] Camera manager: device enumeration, resolution, permission/unavailable/disconnect handling
- [ ] MediaPipe Hand Landmarker (`@mediapipe/tasks-vision`) in a Web Worker, GPU delegate with CPU fallback
- [ ] Latest-frame-wins pipeline (`requestVideoFrameCallback` → `ImageBitmap` transfer), dropped-frame counting
- [ ] Model + WASM assets served locally (download script with checksum; licence documented)
- [ ] Hand model: handedness, fingertips, joint angles, finger extension, palm centre/normal, normalised pinch
- [ ] Stable hand identity across frames (nearest-neighbour assignment), loss and reacquisition
- [ ] Floating camera preview: drag, resize, minimise, hide; skeleton overlay; mirrored mode
- [ ] Debug panel: landmark indices, normalised coordinates, pinch distance, tracking FPS, inference time
- [ ] Landmark session recording to JSON (becomes test fixtures)
- [ ] `docs/computer-vision.md`

## 4. Signal processing and stroke smoothing

**Goal:** jitter-free yet responsive cursor and clean strokes from noisy landmarks.

- [ ] Filters: EMA, One Euro (adaptive cutoff), constant-velocity Kalman (for comparison)
- [ ] Per-hand filter state, adjustable strength, velocity-adaptive smoothing
- [ ] Catmull-Rom spline interpolation, Ramer–Douglas–Peucker simplification, corner preservation
- [ ] Developer overlay: raw vs filtered cursor paths
- [ ] Reproducible synthetic benchmarks: stationary jitter, lines, curves, direction changes, dropouts;
      measured jitter reduction and lag
- [ ] `docs/signal-processing.md` with derivations

## 5. Gesture engine and hands-free drawing

**Goal:** draw, erase and pan with gestures through a robust state machine.

- [ ] Geometric classifier (palm-normalised distances, joint angles, extension states, orientation)
- [ ] Gestures: point (hover), pinch (draw), two-finger (erase), fist (pan), open palm, thumbs up
- [ ] State machine: NO_HAND, HOVERING, DRAWING, ERASING, PANNING, TRACKING_LOST, …
- [ ] Hysteresis (separate pinch engage/release thresholds), debouncing, hold durations, cooldowns, priorities
- [ ] Never draw across tracking loss; no connecting lines when switching gestures
- [ ] Calibrated interaction region mapping camera space → canvas (mirror-correct)
- [ ] Hand cursor with brush preview and hold-progress indicators; gesture reference panel
- [ ] Synthetic landmark fixtures and gesture-sequence tests (rapid switching, low confidence, dropouts)
- [ ] `docs/gesture-recognition.md`

## 6. Radial menu and two-handed interaction

- [ ] Open-palm hold opens a radial menu near the hand; pinch to select; nested submenus
- [ ] Options: pen, eraser, brush size, colour, undo, redo, shapes, canvas controls; cancel; edge clamping
- [ ] Two-hand pinch: translate/zoom/rotate relative to gesture start (no accumulated drift)
- [ ] Dominant-hand setting; non-dominant modifiers (e.g. brush width)
- [ ] Thumbs-up confirm; two-open-palms clear request with hold + explicit confirmation
- [ ] Tests: similarity-transform maths, one-hand dropout, hands crossing

## 7. Layers, projects, persistence and export

- [ ] Layers: create, rename, delete, reorder, hide, lock, opacity (per-layer render caches)
- [ ] IndexedDB projects: new, save, load, autosave, crash/refresh recovery, recent projects
- [ ] Versioned project file format with schema validation and helpful import errors
- [ ] Export: PNG, transparent PNG, SVG, project JSON
- [ ] Tests: serialization round-trips, migrations, invalid imports, large histories

## 8. AR drawing mode and smart shape recognition

- [ ] AR mode: mirrored webcam background, persistent screen-anchored ink, freeze/resume, video opacity
- [ ] Composite export (video + ink) and ink-only export
- [ ] Shape recognition: line, circle, ellipse, rectangle, triangle, polygon (least-squares fits, RDP,
      circularity, closure), suggestion UI, sensitivity, undoable conversion
- [ ] Synthetic tests: sizes, rotations, noise levels, irregular freehand

## 9. Spatial (3D) drawing mode

- [ ] React Three Fiber scene: grid, axes, orbit/pan/zoom, view presets, reset
- [ ] 3D brush cursor; strokes as smooth tubes
- [ ] Controllable depth: non-dominant hand depth control and mouse-wheel fallback (no fake metric depth)
- [ ] GLB export
- [ ] `docs/spatial-drawing.md`

## 10. Replay and timelapse, settings, calibration

- [ ] Replay engine from the event history: play/pause, scrub, speed, skip idle, cursor, progress
- [ ] Timelapse video export (MediaRecorder); replay never mutates the project
- [ ] Bundled example drawing
- [ ] Settings dialog (persisted): camera, resolution, mirror, handedness, sensitivity, thresholds,
      smoothing, hold duration, region, landmark visibility, performance overlay, shortcuts
- [ ] Calibration wizard (skippable, repeatable)

## 11. Performance instrumentation, Python lab, release

- [ ] Developer performance panel with documented metric definitions (camera/detection/render FPS,
      inference and gesture time, dropped frames, stroke/point counts, estimated processing latency)
- [ ] Measured benchmarks recorded in `docs/performance.md` (no invented numbers)
- [ ] Optional `lab/` Python toolkit (MediaPipe + OpenCV + NumPy + pytest): extract landmark sessions
      from recorded video, offline filter evaluation and plots; CI job for it
- [ ] Windows setup script, final README (GIFs, gesture table, troubleshooting), 90-second demo walkthrough

---

## Decision log

| Date       | Decision                                                                 | Rationale (details in `docs/architecture.md`)                                   |
| ---------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| 2026-12-13 | Hand tracking runs in the browser (MediaPipe Tasks Vision, WASM + WebGL) | No frame transport, one camera owner, AR mode needs video in the browser anyway |
| 2026-12-13 | No FastAPI server; Python limited to an optional offline lab             | Avoids infrastructure with no runtime role                                      |
| 2026-12-13 | TypeScript 6.0 rather than 7.0                                           | `typescript-eslint` 8.75 supports `typescript <6.1`                             |
| 2026-12-13 | Document data in a framework-free engine; UI state in Zustand            | High-frequency input never triggers React renders                               |
| 2026-12-13 | Eraser is a vector stroke composited with `destination-out`              | Keeps erasing replayable and undoable without rasterising the document          |
