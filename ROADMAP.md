# AirCanvas Roadmap

This file is the source of truth for development progress. It is updated at the end of every
iteration so work can be resumed in a fresh session: read **Current status**, then the section of
the next iteration, then [`docs/architecture.md`](docs/architecture.md).

## Current status

| Field              | Value                                                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Current iteration  | **11 of 11 — complete** (version 1.0), awaiting review                                                                                |
| Next iteration     | None planned; see **After 1.0** below                                                                                                 |
| Approx. completion | 100% of the planned iterations                                                                                                        |
| Last updated       | 2026-12-15                                                                                                                            |
| Quality gate       | `npm run check` (typecheck, lint, format, tests) + `npm run build`; for `lab/`: `ruff check`, `ruff format --check`, `mypy`, `pytest` |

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
| 2   | Canvas viewport and complete 2D toolset          | ✅ Complete |
| 3   | Camera pipeline and hand tracking                | ✅ Complete |
| 4   | Signal processing and stroke smoothing           | ✅ Complete |
| 5   | Gesture engine and hands-free drawing            | ✅ Complete |
| 6   | Radial menu and two-handed interaction           | ✅ Complete |
| 7   | Layers, projects, persistence and export         | ✅ Complete |
| 8   | AR drawing mode and smart shape recognition      | ✅ Complete |
| 9   | Spatial (3D) drawing mode                        | ✅ Complete |
| 10  | Replay and timelapse, settings, calibration      | ✅ Complete |
| 11  | Performance instrumentation, Python lab, release | ✅ Complete |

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

## 2. Canvas viewport and complete 2D toolset ✅

**Goal:** an infinite, transformable canvas and the rest of the 2D drawing tools.

- [x] Similarity view transform (zoom, pan, rotate) stored as parameters, exact screen ↔ world mapping
- [x] Zoom to cursor (Ctrl/⌘ + wheel, trackpad pinch), hand tool, Space-drag and middle-mouse panning
- [x] Canvas rotation (Alt + wheel, `,`/`.` snapping to 15°), reset view, zoom to fit; zoom/rotation controls in the status bar
- [x] Renderer cache under view transforms: adaptive policy (re-raster when cheap; otherwise transformed bitmap + settle re-raster)
- [x] Pencil brush with deterministic, world-anchored grain texture
- [x] Line, rectangle and ellipse tools (Shift to constrain, Alt from centre), exact shape rendering
- [x] Selection: click, Shift-click, marquee (rotation-aware), hover highlight, drag to move, nudge, delete, select all
- [x] Stroke eraser mode (deletes whole strokes) alongside the pixel eraser
- [x] Canvas background: dark, light, transparent, custom; grid style (dots, lines, none) with zoom-adaptive spacing
- [x] Highlighter blending that adapts to light vs dark backgrounds (`multiply` / `screen`)
- [x] Tests: matrix and similarity round-trips, view drift/reversibility, hit testing, shapes, batch document ops,
      move/delete commands, renderer policy, input sessions, UI integration (247 tests)
- [x] `docs/drawing-engine.md`: coordinate systems, view transform, geometry, rendering pipeline

## 3. Camera pipeline and hand tracking ✅

**Goal:** real-time 21-landmark tracking of up to two hands, fully local, with debugging views.

- [x] Camera manager: device enumeration, resolution, permission/unavailable/busy/disconnect
      handling with Windows-specific advice, default-device fallback, race-safe restarts
- [x] MediaPipe Hand Landmarker (`@mediapipe/tasks-vision` 1.4.0) in a Web Worker; Auto/GPU/CPU
      delegate choice, CPU fallback at start and at run time, software-WebGL detection
- [x] Latest-frame-wins pipeline (`requestVideoFrameCallback` → transferred `ImageBitmap`),
      dropped and stalled frame counting, 5 s stall guard
- [x] Model + WASM served locally: `npm run setup:model` (size + SHA-256, `--from` for proxies),
      Vite plugin serving the runtime from the npm package; licences documented
- [x] Hand model: handedness, fingertips, joint angles, finger extension, palm centre/normal/facing,
      normalised pinch
- [x] Stable hand identity (exact min-cost assignment with motion prediction), loss and
      reacquisition (600 ms), smoothed handedness with hysteresis
- [x] Floating camera preview: drag (also by keyboard), resize, minimise, hide; skeleton overlay;
      mirrored mode; landmark numbers
- [x] Debug panel: hand cards, landmark table (indices, normalised coordinates), pinch distance,
      tracking FPS, inference and pipeline timings (p50/p95), blocked-request counter
- [x] Landmark session recording to JSON and playback through the same pipeline; five real
      MediaPipe landmark fixtures from MediaPipe's test photos
- [x] MediaPipe usage-metrics upload blocked (worker fetch guard + `connect-src 'self'` CSP)
- [x] `docs/computer-vision.md`; 409 tests
- [ ] Physical-webcam verification on Windows: **not done** (only fake-camera checks; see
      `docs/testing.md`, iteration 3 log, part C)

## 4. Signal processing and stroke smoothing ✅

**Goal:** jitter-free yet responsive cursor and clean strokes from noisy landmarks.

- [x] Filters behind one interface, all using real timestamps: EMA (exact discretisation), One
      Euro (isotropic speed from raw samples, seeded after restarts), constant-velocity Kalman (for
      comparison)
- [x] Per-hand cursor filtering of the index fingertip in image-height units; restart after a
      250 ms gap, time reversal or settings change; Off / EMA / One Euro / Kalman with one strength
      slider and a parameter readout (Hand tracking → Smoothing)
- [x] Centripetal Catmull-Rom with phantom endpoints and corner preservation, built incrementally
      (stable output + provisional tail, equal to batch output); RDP simplification that keeps
      corners
- [x] Developer overlay: raw (white dots) vs filtered (conditioned curve) cursor trails, toggleable
- [x] Reproducible synthetic benchmark (`npm run bench:filters`): stationary jitter, lines at three
      speeds, circles, dropped frames, zigzag, quick move, dropout; jitter reduction, lag, path
      error, settle time, overshoot, reacquisition; curve and RDP comparisons. Generated report in
      `docs/benchmarks/`, guarded by a test
- [x] `docs/signal-processing.md` with derivations and caveats; 466 tests
- [ ] Physical-webcam check of the presets: **not done** (tuned on synthetic noise; see
      `docs/testing.md`, iteration 4 log, part C)

Hand-off to iteration 5: `HandCursor.filtered` is the input for gestures, and `StrokeConditioner`
(push/finish) plus `simplifyStroke` turn the cursor into a committed stroke. Only the overlay uses
the conditioner so far.

## 5. Gesture engine and hands-free drawing ✅

**Goal:** draw, erase and pan with gestures through a robust state machine.

- [x] Geometric classifier on palm-normalised features (finger extension from joint angles, pinch
      ratio, index reach, thumb direction); priority rules with a dead band; checked on the five
      real MediaPipe fixtures. `indexReach` separates pinch from fist (real fist: pinch ratio 0.32)
- [x] Gestures: point (hover), pinch (draw / press with the current tool), two fingers (erase with
      the eraser's settings), fist (pan, gripping the filtered palm centre); open palm and thumbs
      up recognised and shown, actions in iteration 6
- [x] State machine for the controlling hand (lowest visible id, keeps control while briefly
      lost): no-hand, hovering, drawing, erasing, panning, tracking-lost
- [x] Hysteresis (pinch engages < 0.35, releases > 0.49), 40 ms confirmation back-dated to the
      pinch start, 200 ms erase hold (configurable), 120 ms pan hold, 60 ms release debounce,
      150 ms switch cooldown, 80 ms label debounce, confidence floor
- [x] Tracking loss: gaps ≤ 100 ms bridged, longer gaps end the stroke (a new one starts if the
      pinch is still held), > 500 ms resets and requires a fresh pinch (also on hand entry)
- [x] Release-hook removal: samples held back while the gesture is uncertain, dropped on release
      (at most 150 ms)
- [x] Interaction region in displayed (mirrored) coordinates with the viewport's aspect: Reach
      slider, centre on my hand, reset; drawn in the preview
- [x] Tool sessions shared by mouse and hands (`input/toolSessions.ts`); input lock so one device
      acts at a time; hand strokes conditioned by centripetal Catmull-Rom
- [x] Hand cursor layer: brush-sized ring, hold-progress arc, provisional tail, edge pinning, hints;
      gesture in the status bar, preview labels and hand cards; Gestures section (hand control,
      pinch sensitivity with live ratio, erase hold, reach); floating gesture guide (`G`)
- [x] Scripted gesture sequences played through the real session: rapid switching, low
      confidence, dropouts, disappearance mid-stroke, two hands crossing; 539 tests
- [x] `docs/gesture-recognition.md`
- [ ] Physical-webcam verification of the gestures and pinch thresholds: **not done** (synthetic
      playback in headless Chromium only; see `docs/testing.md`, iteration 5 log, part C)

Hand-off to iteration 6: `GestureMachine` already classifies open palm and thumbs up, and its
`hold` progress and `InteractionState` are ready for `menu-open`. The second hand is tracked and
labelled in `AnalyzedFrame` but has no action yet. Two-hand gestures need a controller for a hand
pair alongside the single-hand machine.

## 6. Radial menu and two-handed interaction ✅

**Goal:** draw, recolour, erase, undo and clear without touching the computer; use both hands.

- [x] One `GestureMachine` per hand, with per-mode **bindings** (what each gesture does), still
      holds and latching (`abandon`: a taken-away gesture must be released before it acts)
- [x] `ControlCoordinator`: roles (dominant hand draws when visible, never switched mid-action),
      modes (normal, menu, confirm), two-hand rules; new states `transforming`, `adjusting`,
      `menu-open`, `selecting`, `confirming`
- [x] Radial menu: open palm held still (700 ms, configurable 400–1500 ms) opens it at the
      fingertip, clamped on screen, with an opening animation; direction targeting with
      hysteresis; pinch chooses what was highlighted when the pinch started; nested levels;
      centre = back/close; closes on choice, Escape, outside click, 12 s idle or hand loss; works
      with the mouse
- [x] Menu: Pen, Colour (12 swatches), Redo, Size (6 log-spaced presets), Canvas (zoom in/out,
      fit, reset, clear…), Tools (pencil, marker, highlighter, line, rectangle, ellipse, select,
      hand), Undo, Eraser; undo/redo/zoom keep it open; unavailable items disabled
- [x] Two-hand pinch: pan/zoom/rotate from the gesture's start (`twoPointView`; both pinch points
      pinned, 4° continuous rotation dead zone, rotation can be switched off); no drift; a fresh
      stroke (< 300 ms) is discarded when the second hand joins; release latches both pinches;
      one-hand dropout freezes and resumes re-anchored, or ends after 500 ms
- [x] Other hand alone: brush size (pinch 250 ms, then up/down; ×2 per quarter canvas height)
- [x] Two open palms (1 s) → clear confirmation card; thumbs up (400 ms) clears, fist (400 ms)
      cancels, buttons for the mouse, 10 s timeout; "Nothing to clear" on an empty canvas;
      clearing is undoable
- [x] Settings: drawing hand (right/left), rotate with two hands, menu hold; role row on hand
      cards; secondary cursor, transform line, brush-size label and hold arcs in the cursor layer;
      guide card updated
- [x] Tests: similarity-transform maths (incl. 10,000-frame drift), one-hand dropout, hands
      crossing, grace cancel, menu targeting, mode latching, UI menu and prompt; 598 tests
- [x] `docs/gesture-recognition.md` §8–10
- [ ] Physical-webcam verification of the menu, two-hand gestures and answers: **not done**
      (synthetic two-hand playback in headless Chromium only; see `docs/testing.md`, iteration
      6 log, part C)

Hand-off to iteration 7: the menu tree lives in `src/app/handMenu.ts`, so new commands (layers,
save, export) can be added as items or a submenu. The engine still has one implicit layer
(`layerId` on strokes); every new control must also be reachable by the mouse.

## 7. Layers, projects, persistence and export ✅

**Goal:** organise a drawing in layers, never lose it, and take it out of the app.

- [x] Layers in the document (stacking order, up to 32): create (above the active layer),
      rename, delete (with its strokes), reorder, opacity — all undoable, opacity-slider drags
      merged into one step; hide/show and lock/unlock are view state outside the undo history
- [x] Active layer receives new strokes; locked or hidden layers refuse drawing, selection,
      stroke erasing and deletion; Clear canvas spares locked layers; pixel erasers cut only
      their own layer; Fit drawing frames visible layers only
- [x] Renderer: three caches (below / active / above) for any number of layers, each layer
      rendered in isolation then composited with its opacity; drawing stays incremental;
      changing the active layer's opacity needs no rebuild; exact previews on translucent layers
- [x] Layers tab (eye, name, stroke count, lock per row; name field, opacity slider, move up/down,
      delete); canvas notice with one-click fix when the active layer is locked or hidden;
      Layers submenu (new layer, switch layer) in the gesture menu under Canvas
- [x] Project format `aircanvas/project` v1 (`docs/project-format.md`): layers, strokes with
      timestamps, canvas settings, view, active layer; compact sample arrays; shapes stored
      exactly; readable JSON with one line per layer/stroke
- [x] Validation that reports every problem with its path (up to 12), no cascading errors,
      plain-language messages for non-JSON, wrong format, hand-tracking recordings and newer
      versions; size limits; migration pipeline (none needed yet: v1 is the first format)
- [x] IndexedDB storage (summaries + files stores, one transaction per save); autosave 1 s after
      the last change (at most 8 s while editing continues), save on tab hide and page close,
      Ctrl+S; recovery of the last drawing after a reload; recent drawings with thumbnails;
      new, open, delete (confirmed), import; editable name; save status in the top bar; the
      browser only warns on leaving while a change is not yet stored
- [x] Export dialog: PNG and transparent PNG at 1×/2×/4× (capped to browser canvas limits), SVG
      (Bézier paths, exact shapes, one Inkscape layer group per layer, eraser masks), project
      JSON; hidden layers never exported
- [x] Tests: round trips (incl. 5,000 strokes / 200,000 samples), idempotent re-serialisation,
      migrations, invalid imports, layer commands, renderer caches, storage/recovery manager,
      SVG structure, App flows; 703 tests
- [x] Browser verification in headless Chromium (mouse input, real IndexedDB): per-layer erasing
      checked on canvas pixels, recovery after reload, all four exports decoded, import of the
      exported file, rejected import (`docs/testing.md`, iteration 7 log)
- [ ] Unit tests for the IndexedDB adapter itself: **not done** (adding `fake-indexeddb` was not
      approved in this session; the adapter is verified in headless Chromium only)

Hand-off to iteration 8: AR mode needs a video layer beneath the canvas and composite export —
`renderRaster` (`src/project/exportRaster.ts`) composites layers onto any canvas, so a video frame
can be drawn first. Shape recognition can replace a freehand stroke with a shape stroke via a new
command (`UpdateStrokes`-style, keeping id, layer and timestamps). Project files must keep
round-tripping: new stroke kinds need a format version bump and a migration in
`PROJECT_MIGRATIONS`.

## 8. AR drawing mode and smart shape recognition ✅

**Goal:** draw over the live camera image, and let rough shapes become clean ones on request.

- [x] Drawing mode selector **Canvas | AR** in the top bar (`A`, gesture menu); the mode is saved
      with the drawing (format v2, `canvas.mode`); entering AR starts the camera if it is off
- [x] AR mode: mirrored, contain-fitted live video behind a transparent canvas; **screen-anchored**
      ink on a fixed 1280-unit frame (view locked, canvas view remembered and restored and the one
      autosaved); video opacity 10–100%; optional hand skeleton; camera-off/error card; playback
      notice (`docs/ar-mode.md`)
- [x] Freeze/resume (`Shift+F`, status chip, inspector, gesture menu): an in-memory still, never
      saved; drawing continues over it
- [x] Hands in AR: cursor mapped through the image's on-screen rectangle, so it sits on the
      fingertip in the video
- [x] Exports in AR: **Camera and drawing** (composite PNG: still/video frame at the chosen
      opacity, mirrored as on screen, then the ink), **Drawing only** (transparent PNG) and SVG,
      all covering the AR frame; project file
- [x] Shape recognition (`src/recognition/`): resampling, total-least-squares line, ellipse from
      area moments, Kåsa circle, RDP polygon with corner refinement and a cornerness check, right
      angle rectangle fit, scores relative to sensitivity thresholds, ambiguity margin, snapping
      to screen axes; line, circle, ellipse, rectangle, triangle, polygon (4–8 sides)
      (`docs/shape-recognition.md`)
- [x] Suggestion UI, off by default: dashed preview + chip; accept with `Enter`, Convert or a held
      thumbs up (bound only while a suggestion is shown); keep with `Esc`, Keep, the next stroke or
      8 s; Low/Medium/High sensitivity; conversion is one undoable `ReplaceStrokeCommand` keeping
      id, layer, style and timestamps; new `polygon` shape kind (render, hit test, SVG, format)
- [x] Synthetic tests: 6 kinds × sizes × rotations × noise levels × seeds, 13 kinds of irregular
      stroke (none recognised at any sensitivity), geometry accuracy, overshoot, gaps, direction
      and speed independence; generated benchmark `docs/benchmarks/shape-recognition.md`
      (`npm run bench:shapes`), checked by a test; 783 tests
- [x] Browser verification in headless Chromium with a fake camera (still photos): suggestions
      and conversions, AR backdrop, opacity, skeleton alignment, freeze, all AR exports decoded,
      production build (`docs/testing.md`, iteration 8 log)
- [x] Build: dependencies split into a `vendor` chunk (no chunk-size warning)
- [ ] AR mode, freeze and thumbs-up accept with a **physical webcam**: not verified
- [ ] Recogniser thresholds checked on **real** hand-drawn strokes (mouse, pen, hands): not done;
      tuned on synthetic strokes only
- [ ] World-anchored AR (scene tracking): not implemented; ink is screen-anchored by design

Hand-off to iteration 9: the drawing mode is a union in `src/state/drawingMode.ts`, saved as
`canvas.mode`; adding `'3d'` needs a format version bump (v3, with a v2→v3 migration) because
v2 validates the mode strictly. `switchDrawingMode` (`src/app/drawingModeActions.ts`) and
`attachArMode` show how a mode takes over the viewport and restores the canvas view on exit.
3D strokes need their own data (3D samples) rather than the 2D `Stroke`; keep the 2D engine
untouched and give the 3D scene its own document, history and export (GLB). Hand input already
exposes the cursor and gesture events independently of the 2D engine.

## 9. Spatial (3D) drawing mode ✅

**Goal:** draw something recognisable in three dimensions with controllable depth, and turn it
around afterwards.

- [x] Mode selector **Canvas | AR | 3D** (`D`, gesture menu); project format **v3** with a
      `spatial` block (view, depth, strokes as `[x, y, z, t]`); v2 files open with an empty scene
- [x] Separate 3D document and engine (`src/spatial/`) with its own undo history (the generic
      `CommandHistory<D>` is shared with 2D); the 2D drawing is untouched; undo, redo, clear,
      export, status bar, tool rail and inspector follow the shown mode
- [x] Plain Three.js renderer, **lazy-loaded** (three chunks, none requested in 2D): ground grid,
      axes, lights, tubes, 3D cursor with drop line and drawing-plane patch, live stroke built in
      48-sample chunks; WebGL failure card; a fresh canvas per renderer
- [x] Orbit camera stored as target/distance/azimuth/elevation: right-drag orbit, middle-drag
      pan, wheel zoom, `Alt` + wheel turn, seven presets (`1`/`3`/`7`/`5` by physical key), reset,
      fit, turntable (saved when it stops)
- [x] **Drawing plane** (vertical facing the heading, flat when looking steeply down/up) at a
      chosen depth ±10: `Shift` + wheel, `PgUp`/`PgDn`, slider, status-bar stepper, and the
      **second hand's pinch-and-rise**; depth read per sample, so changing it mid-stroke draws
      along the line of sight. MediaPipe `z` is not used; palm-size depth deliberately not built
- [x] Tubes along centripetal Catmull-Rom curves with round caps; diameter = size × 0.01 units;
      Pen, Marker, whole-stroke Eraser (ray vs tube + 6 px) and Orbit tools
- [x] Hands in 3D: pinch draws, two fingers erase, fist orbits, both pinches pan/zoom/turn, open
      palm opens a 3D radial menu (Scene: views, turntable, fit, reset, clear, back to Canvas),
      both palms + thumbs up clear the 3D scene
- [x] Export: **GLB** (one PBR mesh per stroke, 0.1 m per unit, `GLTFExporter`, no WebGL needed),
      3D view PNG 1×/2×, transparent PNG, project file; 3D thumbnails drawn with Canvas 2D
- [x] Tests: 859 in total (spatial math, plane, engine, input, hands with synthetic gestures,
      GLB structure, format v3, manager, UI with a fake renderer)
- [x] Browser verification on SwiftShader WebGL, dev and production builds: a house drawn with
      the mouse, line-of-sight stroke, views, turntable, eraser, undo, GLB/PNG/project exports,
      reload; synthetic hand recording played back in 3D (`docs/testing.md`, iteration 9 log)
- [x] `docs/spatial-drawing.md`
- [ ] 3D mode with a **physical webcam**: not verified (synthetic recordings only)
- [ ] 3D mode on a **real GPU**, and its frame rate with large scenes: not measured
- [ ] GLB opened in an external viewer (Blender etc.): not done; checked by parsing only
- [ ] Palm-size depth control: not implemented (see `docs/spatial-drawing.md` §2 for why)

Hand-off to iteration 10: the 2D engine's commands and the 3D engine's strokes both keep sample
timestamps (`t`, ms from the stroke start) and `startedAt`, so a replay can be built from the
document without a separate event log; the undo history is in memory only. A replay must not
mutate the project: render into its own canvas from a copy. The settings that exist today live
in several Zustand stores (editor, tracking, gestures, spatial view) and are **not persisted**
(only the last opened drawing's id is kept, in `localStorage`); a settings dialog should gather
and persist them rather than duplicate them.

## 10. Replay and timelapse, settings, calibration ✅

**Goal:** watch how a drawing was made and share it as a video; make every setting findable,
remembered and tunable to the user's hand.

- [x] **Edit timeline** recorded by the 2D engine at the document level (`add`, `restore`,
      `remove`, `move`, `replace`, `layers`) with cause (do/undo/redo + label) and time; strokes
      referenced, not copied; bounded at 100,000 events
- [x] Project format **v4** with a `timeline` block: strokes referenced by id or by index into an
      archive of versions no longer in the drawing; checked against the drawing on every read and
      dropped with a note if it does not match; v3 files open and replay in drawing order
- [x] **Replay** player (`Shift+R`, top bar): play/pause, restart, scrubber, 0.5×–16×, **skip
      idle time** (pauses → 500 ms; otherwise capped at 30 s), cursor, progress, captions for
      undo/redo, erasing, moves and layer changes; its own `DrawingEngine` with checkpoints
      every 64 steps; the project is never touched
- [x] **Timelapse video**: `MediaRecorder` on a hidden canvas's `captureStream(30)`, WebM
      VP9/VP8 or MP4 by browser support, 720p/1080p, 15 s/30 s/1 min, progress and Cancel; an
      explanation where unsupported
- [x] **Bundled example drawing** generated through the real engine (`npm run example`,
      checked by a test); **Drawings → Open example**
- [x] **Settings dialog** (`Ctrl+,`, gear): General (theme dark/light/system, performance
      overlay, reset), Camera & tracking (camera, resolution, mirror, delegate, hands,
      **sensitivity**, landmark visibility), Hands & gestures (drawing hand, pinch threshold,
      holds, rotation, region, smoothing), Calibration, Keyboard (**single-key shortcuts** switch,
      WCAG 2.1.4)
- [x] **Persisted settings**: one lenient `localStorage` record restored at start, saved 400 ms
      after a change and on page hide; app, tracking/gesture and editor preferences
- [x] **Light theme** through token overrides; System follows the OS
- [x] **Performance overlay** (camera/tracking rate, inference and frame → hands medians,
      dropped frames; labelled as pipeline timings)
- [x] **Calibration wizard**: position, open hand, pinch, release, comfortable area, cursor test;
      every step and the whole wizard skippable, repeatable, offered once; measures handedness,
      pinch threshold and region, applied only on Save; hand input paused while open; camera
      errors with Try again
- [x] Tests: 911 in total (+52)
- [x] Browser verification (production build, SwiftShader): replay pixels, seeking, idle skip,
      16×, captions, a recorded WebM decoded frame by frame, settings and theme across reload,
      calibration from a synthetic recording, the offer with Chromium's fake camera
      (`docs/testing.md`, iteration 10 log)
- [x] `docs/replay.md`; format v4 in `docs/project-format.md`; calibration in
      `docs/gesture-recognition.md`; replay and editing in `docs/drawing-engine.md`
- [ ] Calibration and the performance overlay with a **physical webcam**: not verified
- [ ] Timelapse in **Firefox/Safari** (and MP4 output): not tried; WebM files have no seek index
- [ ] Replay of the **3D scene**: not implemented (2D only)

Hand-off to iteration 11: the performance overlay (`src/components/settings/PerformanceOverlay.tsx`)
already samples `session.metrics()` (camera/tracking fps, inference and frame → hands medians,
dropped frames); the developer panel should extend it with render FPS, gesture time and
stroke/point counts, each with a written definition, and must still not call anything
end-to-end latency without measuring it. Settings are persisted in `localStorage`
(`aircanvas:settings`, `src/settings/`), so new options belong in that record. Replay and the
example drawing give a repeatable workload for rendering benchmarks (`ReplayPlayer.seek`).

## 11. Performance instrumentation, Python lab, release ✅

- [x] **Developer performance panel** (`src/components/perf/`, `Shift+P` or Settings): camera,
      hand-detection and canvas rates; inference, gesture-processing and render times (median /
      p95); dropped frames; frame → hands, capture → hands and an estimated processing latency
      (to the next animation frame, labelled not end-to-end); strokes, points, JS heap. Every
      metric has a written definition (`METRIC_DEFINITIONS`, shown in the panel and in
      `docs/performance.md`); collapsible, remembered; Copy as Markdown
- [x] **Measurement plumbing**: session times gesture processing and the latency estimate;
      `FrameMonitor` fed by the 2D and 3D renderers; percentiles in `tracking/stats.ts`
- [x] **Rendering benchmark** in the app (four scenes on the real renderer, its own canvas) and
      **CPU benchmark** in Node (`npm run bench:cpu`, with sanity checks on its workloads)
- [x] **`docs/performance.md`** with measured results (headless Chromium, software WebGL, fake
      camera, CPU delegate), targets compared, and a list of what was not measured
- [x] **Python lab** (`lab/`): recording format, hand features, NumPy ports of the three filters,
      evaluation (roughness, lag, plots), MediaPipe extraction from video and images, CLI; typed
      (mypy strict), ruff-clean, 45 tests; reference data generated by the TypeScript code
      (`npm run lab:reference`) and checked on both sides; CI job on Ubuntu and Windows
- [x] **Setup scripts**: `scripts/setup.ps1` (Windows PowerShell 5.1+) and `scripts/setup.sh`
      (check Node/npm, `npm ci`, model, optional lab venv, start)
- [x] **Node engine range corrected** to `^22.22.2 || ^24.15.0 || >=26.0.0` (found by a clean
      Windows install on Node 22.19)
- [x] **Final README** (GIFs with honest captions, features, quick start, drawing modes,
      configuration, testing, measured performance, limitations, troubleshooting, future
      improvements) and **`docs/demo.md`** (90-second walkthrough)
- [x] Tests: 926 in total (+15); lab 45
- [x] Browser verification (production build, SwiftShader, fake camera and synthetic recordings):
      panel, benchmark, and a release smoke test of every release step that can run without a
      physical webcam; clean install on Linux and on Windows; Windows Chrome launch
      (`docs/testing.md`, iteration 11 log)
- [ ] **Physical webcam**: tracking, gestures, AR, calibration and the panel's numbers not
      verified with a real camera
- [ ] **Windows browser use** beyond launching (drawing, camera) and real-GPU performance:
      not verified
- [ ] **CI lab job**: not run yet (runs when the workflow next runs on GitHub)
- [ ] **License**: the owner's decision; none added

### After 1.0

Suggested order, if development continues: (1) a session with a physical webcam on Windows,
recording landmark sessions of real hands with the app's recorder; (2) tune gesture thresholds and
smoothing presets on those recordings with the lab (`aircanvas-lab evaluate`); (3) measure
end-to-end latency; (4) the remaining items in the README's _Future improvements_.

---

## Decision log

| Date       | Decision                                                                     | Rationale (details in `docs/architecture.md`)                                                |
| ---------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 2026-12-13 | Hand tracking runs in the browser (MediaPipe Tasks Vision, WASM + WebGL)     | No frame transport, one camera owner, AR mode needs video in the browser anyway              |
| 2026-12-13 | No FastAPI server; Python limited to an optional offline lab                 | Avoids infrastructure with no runtime role                                                   |
| 2026-12-13 | TypeScript 6.0 rather than 7.0                                               | `typescript-eslint` 8.75 supports `typescript <6.1`                                          |
| 2026-12-13 | Document data in a framework-free engine; UI state in Zustand                | High-frequency input never triggers React renders                                            |
| 2026-12-13 | Eraser is a vector stroke composited with `destination-out`                  | Keeps erasing replayable and undoable without rasterising the document                       |
| 2026-12-13 | View stored as similarity parameters, not a matrix                           | No accumulated shear/drift; exact inverse; readable zoom and angle                           |
| 2026-12-13 | Shapes stored as strokes with an exact descriptor plus sampled outline       | Every stroke tool (select, move, erase, hit test) works on shapes unchanged                  |
| 2026-12-13 | Adaptive cache policy under view changes (6 ms budget, 140 ms settle)        | Sharp zoom for typical drawings; bounded frame cost for very large ones                      |
| 2026-12-13 | Moves revert to original stroke objects instead of the inverse offset        | Undo/redo stays bit-exact over any number of cycles                                          |
| 2026-12-13 | No left/right swap of MediaPipe handedness; mirroring is display-only        | Current Tasks docs: labels refer to the subject's hands for unmirrored input                 |
| 2026-12-13 | Block MediaPipe's usage-metrics upload (worker fetch guard + CSP)            | The library posts usage logs to Google every ~60 s; frames must stay local                   |
| 2026-12-13 | Serve the WASM runtime from the installed npm package via a Vite plugin      | Offline, no CDN, runtime always matches the JS package version                               |
| 2026-12-13 | Model downloaded by script and verified by size + SHA-256, not committed     | Keeps a 7.8 MB binary out of Git while staying reproducible and tamper-evident               |
| 2026-12-13 | Latest-frame-wins with one frame in flight and a 5 s stall guard             | Bounded latency under load; first software-GPU inference measured at ~3 s                    |
| 2026-12-13 | Auto delegate skips software-rendered WebGL                                  | Measured 556 ms (SwiftShader GPU) vs 70 ms (CPU) median inference                            |
| 2026-12-13 | Real-image landmark fixtures in addition to synthetic hands                  | Tests the hand model against genuine MediaPipe output, without storing images                |
| 2026-12-13 | Timing statistics restart when the tracker restarts                          | Percentiles never mix two inference devices                                                  |
| 2026-12-13 | One Euro is the default cursor filter (β 20, d_cutoff 1.5 Hz)                | Only filter improving jitter, shape and overshoot at once, at < 8 ms lag (synthetic)         |
| 2026-12-13 | Filter in image-height units with one speed norm for both axes               | Same behaviour in every direction and at every camera resolution                             |
| 2026-12-13 | One Euro speed from raw samples, seeded on the first interval                | Estimate-based speed is biased by 1 + lag/Δt; seeding cuts post-dropout error 7.9 → 4.6 px   |
| 2026-12-13 | Centripetal (α = 0.5) Catmull-Rom with corner detection for hand strokes     | Passes through samples, no loops at uneven spacing, sharp corners stay sharp                 |
| 2026-12-13 | Benchmark results generated into the repo and checked by a test              | Published numbers always match the code; nothing typed in by hand                            |
| 2026-12-13 | Pinch = press with the current tool; tool sessions shared with the mouse     | One implementation per tool; shapes, select and pan work by hand with no extra code          |
| 2026-12-13 | Pinch also requires the index finger away from the palm (`indexReach`)       | A real fist has a pinch ratio of 0.32: fingertip distance alone reads fists as pinches       |
| 2026-12-13 | Gesture state machine runs in the tracking session                           | Recordings drive gestures exactly like the camera; tests use the real pipeline               |
| 2026-12-13 | Interaction region in displayed coordinates with the viewport's aspect       | Mirror-correct mapping that follows the preview; uniform scale keeps circles round           |
| 2026-12-13 | Uncertain samples held back and dropped on release (≤ 150 ms)                | Removes the release hook without delaying committed ink by more than 150 ms                  |
| 2026-12-13 | Gesture guide is a floating card, not a dialog                               | A modal would block the canvas and could not be dismissed by hand                            |
| 2026-12-14 | One gesture machine per hand, combined by a pure coordinator                 | Timing and loss handling stay per hand; two-hand rules are testable on features alone        |
| 2026-12-14 | Gesture meaning set by bindings per mode, latched on every mode change       | The pinch that chooses a menu item, or answers a prompt, can never draw                      |
| 2026-12-14 | Two-hand view computed from the gesture's start, not per-frame deltas        | No drift; both pinch points stay pinned; resumption re-anchors instead of jumping            |
| 2026-12-14 | Strokes younger than 300 ms are discarded when the second hand pinches       | Two pinches are never exactly simultaneous; the first one should not leave ink               |
| 2026-12-14 | Menu items chosen by direction; choice taken at the pinch start              | Small movements reach every item; closing the fingers cannot change the choice               |
| 2026-12-14 | Clear confirmation is a non-modal card answered by gesture or mouse          | A modal dialog could not be answered by hand; clearing stays undoable                        |
| 2026-12-14 | Three layer caches (below / active / above) instead of one per layer         | Memory independent of layer count; drawing touches only the active cache                     |
| 2026-12-14 | Each layer composited in isolation, then drawn with its opacity              | Erasers cut only their own layer; translucent layers do not show their own overlaps          |
| 2026-12-14 | Visibility and lock are not undoable; name, opacity and order are            | Toggling what you see is not an edit; matches common editors                                 |
| 2026-12-14 | One JSON format for files and IndexedDB, validated on every read             | A damaged database record is reported like a damaged file, never crashes the editor          |
| 2026-12-14 | Samples stored as flat arrays rounded to 1/100 unit                          | ~2.5× smaller files; error far below a pixel; re-serialising is lossless                     |
| 2026-12-14 | Shapes saved as exact descriptors, outline rebuilt on load                   | A hand-edited file cannot make a shape's outline disagree with the shape                     |
| 2026-12-14 | Autosave after 1 s of quiet (max 8 s), not on every stroke                   | Bounded loss on a crash without writing during continuous drawing                            |
| 2026-12-14 | SVG erasers exported as luminance masks over earlier ink                     | Same arithmetic as `destination-out`; later ink stays uncut, as on the canvas                |
| 2026-12-14 | AR ink is screen-anchored on a fixed 1280-unit frame with a locked view      | Honest without scene tracking; the frame keeps ink aligned with the image at any window size |
| 2026-12-14 | Camera image is a `<video>` behind a transparent canvas, not drawn in it     | No per-frame canvas work for video; ink caches stay valid while the video plays              |
| 2026-12-14 | Frozen AR stills kept in memory only                                         | Camera images never reach storage; only an explicit composite export writes one              |
| 2026-12-14 | Shape recognition suggests, never converts, and is off by default            | Ordinary artwork is never changed without the user's say; conversion is undoable             |
| 2026-12-14 | Polygon vertices kept only if they turn ≥ 25° and keep sides ≥ 12%           | Wobble at small sizes produced extra corners (rectangle → pentagon) in the benchmark         |
| 2026-12-14 | Recognition benchmark generated into the repo and checked by a test          | Published rates and confusions always match the code; nothing typed by hand                  |
| 2026-12-14 | New `polygon` shape kind; project format v2 (v1 files open unchanged)        | Triangles and polygons need exact vertices; v1 readers refuse v2 instead of losing shapes    |
| 2026-12-14 | Thumbs up bound to accept only while a suggestion is shown                   | No new mode: drawing gestures keep working, and the gesture has no meaning otherwise         |
| 2026-12-14 | Dependencies split into a `vendor` chunk                                     | Removes the 500 kB warning; app updates no longer invalidate the cached libraries            |
| 2026-12-14 | Plain Three.js for 3D, not React Three Fiber                                 | One imperative renderer like the 2D one; no per-frame React work; fewer dependencies         |
| 2026-12-14 | 3D depth chosen with a drawing plane, never read from MediaPipe `z`          | Landmark `z` is wrist-relative, not metric; explicit depth is predictable                    |
| 2026-12-14 | Depth by wheel, keys, slider and the second hand; no palm-size depth         | Apparent palm size changes with rotation and spread; it would move the plane unasked         |
| 2026-12-14 | Depth read per sample during a stroke                                        | Lets a stroke go straight into the depth; plane orientation stays fixed for the stroke       |
| 2026-12-14 | Separate 3D document and history; project format v3                          | 2D engine untouched; v2 readers refuse v3 instead of dropping the 3D scene                   |
| 2026-12-14 | Three.js lazy-loaded in its own chunks                                       | The 2D studio downloads none of it; no chunk-size warning                                    |
| 2026-12-14 | A fresh `<canvas>` for every 3D renderer                                     | A WebGL context lost on dispose cannot be reused (blank view under React's double mount)     |
| 2026-12-14 | GLB at 0.1 m per scene unit                                                  | The 20-unit grid becomes 2 m: drawings open at a sensible size in model viewers              |
| 2026-12-14 | Edit timeline recorded from document changes, not commands                   | Every edit path is captured; replay needs no per-command code                                |
| 2026-12-14 | Timeline references strokes; files store each stroke once (id or archive)    | Strokes are immutable; the example's timeline adds 6 strokes to 18 rather than copying all   |
| 2026-12-14 | A stored timeline is replayed and compared with the drawing on every read    | A damaged or hand-edited timeline can never show a replay that ends somewhere else           |
| 2026-12-14 | Replay runs its own `DrawingEngine`, with checkpoints every 64 steps         | The project cannot be mutated by replay; seeking costs at most 63 steps                      |
| 2026-12-14 | Skip idle time caps pauses at 500 ms; without it at 30 s                     | Strokes keep their real speed at 1×; breaks between sessions never leave a blank replay      |
| 2026-12-14 | Timelapse via `MediaRecorder` in real time, no muxer dependency              | Browser-native and offline; the missing WebM seek index is documented instead                |
| 2026-12-14 | Example drawing generated through the real engine and checked by a test      | Reproducible and always in the current format; nothing hand-written or recorded              |
| 2026-12-14 | Settings persisted as one lenient `localStorage` record                      | Settings stay in their own stores; a bad field keeps its default instead of losing the rest  |
| 2026-12-14 | Single-key shortcuts can be turned off                                       | WCAG 2.1.4 (Character Key Shortcuts); speech input and accidental presses                    |
| 2026-12-14 | Calibration measures relative to the user's open hand; applied on Save       | Works even when the current threshold misses the user's pinch; nothing changes unasked       |
| 2026-12-14 | Calibration timed by frame timestamps; hand input paused while it runs       | Recordings and tests behave like the camera; a calibration pinch never draws                 |
| 2026-12-15 | Panel metrics defined once (`METRIC_DEFINITIONS`) for the UI, docs and tests | The panel, its Markdown report and `performance.md` cannot disagree on what a number means   |
| 2026-12-15 | Latency estimated to the next animation frame, never called end-to-end       | Exposure, buffering, compositing and scan-out cannot be measured from inside the page        |
| 2026-12-15 | Rendering benchmark draws on its own canvas with the real renderer           | Repeatable workloads without touching the user's drawing or history                          |
| 2026-12-15 | Python lab ports the filters and checks them against TypeScript output       | One source of truth; a drifted constant fails tests on both sides                            |
| 2026-12-15 | Lab extracts into the app's recording format (`source: "video"`)             | Real-video sessions replay through the full app pipeline, gestures included                  |
| 2026-12-15 | Node engine range follows the strictest dependency (jsdom)                   | `engine-strict` stopped a clean Windows install on Node 22.19                                |
