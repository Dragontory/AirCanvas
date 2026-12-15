# Architecture

AirCanvas is a single-page web application that runs entirely on the user's machine. This
document records the system design, the reasoning behind it, and the module boundaries that keep
it maintainable. Everything described here is implemented.

## 1. Goals that shape the design

1. **Low input-to-ink latency.** A hand moving in front of the camera should move the cursor within
   a couple of frames.
2. **Webcam frames never leave the device.** No cloud inference and no network hop for video.
3. **Works on an ordinary Windows laptop.** No dedicated GPU, no native build tools, no Python
   needed for normal use.
4. **Algorithms testable without a camera.** Gesture, filtering, geometry and document logic are
   pure TypeScript fed by fixtures.

## 2. Decision record: where does hand tracking run?

Three architectures were evaluated.

| Option | Description                                                                                       | Verdict    |
| ------ | ------------------------------------------------------------------------------------------------- | ---------- |
| A      | Python backend (OpenCV capture + MediaPipe) streams **landmarks** to the browser over WebSocket   | Rejected   |
| B      | Browser streams compressed **frames** to a Python backend over WebSocket, receives landmarks back | Rejected   |
| C      | **MediaPipe Tasks Vision in the browser** (WASM + WebGL), inference in a Web Worker               | **Chosen** |

**Why not A.** OpenCV would own the webcam, so the browser could not also open it (Windows camera
drivers generally allow only one consumer). AR mode needs the live video in the browser, which
would mean streaming frames _back_ from Python, duplicating the most expensive data path.
It also adds a second process, Python environment setup on Windows, and WebSocket
reconnection logic, all on the latency-critical path.

**Why not B.** Encoding every frame (JPEG at ~30–60 fps), sending it over a socket and decoding it
in Python adds latency and CPU cost before inference even starts. That buys nothing, because
the same model runs in the browser.

**Why C.** `@mediapipe/tasks-vision` runs the identical Hand Landmarker model through WebAssembly
with a WebGL (GPU) delegate. The video element, the tracker and the renderer share one process.
Landmarks are a few hundred bytes per frame, the camera has exactly one owner, and the app is a
static site that runs offline once the model and WASM files are served locally.

**What Python is still good for.** Python has no role at runtime. It has a home in the optional,
offline **lab** (`lab/`, [lab/README.md](../lab/README.md)) for work that suits a NumPy-and-plots
workflow: extracting landmark sessions from recorded videos into the same recording format the
app and its tests use, and evaluating the cursor filters on them. The lab's filters and hand
measurements are ports of the TypeScript code, checked against reference values that the
TypeScript code generates (`npm run lab:reference`), so the two cannot drift apart silently.
There is no server that exists only to tick a box.

**Version note.** At the time of writing, `mediapipe` 1.4.0 publishes Python wheels for Windows and
Python 3.14. A Python backend was therefore feasible; it was rejected on latency and camera
ownership grounds, not availability.

## 3. System overview

```mermaid
flowchart LR
  subgraph Browser["Browser (single origin, fully local)"]
    direction LR
    subgraph Main["Main thread"]
      direction TB
      UI["React UI<br/>(chrome, panels, dialogs)"]
      Store["Zustand editor store<br/>(tool, colour, canvas, panels)"]
      View["View store<br/>(zoom · pan · rotation)"]
      Pointer["Pointer + wheel input<br/>mouse · pen · touch"]
      Session["Hand tracking session<br/>identity · hand model · cursor filters · gestures · metrics · recorder"]
      Hands["Hand input<br/>region mapping → tool sessions → stroke conditioner"]
      Engine["Drawing engine<br/>layers · document · commands · history · selection"]
      Renderer["Canvas renderer<br/>background · layer caches · previews · overlays"]
      Projects["Project manager<br/>autosave · recovery · import · export"]
      Shapes["Shape suggestions<br/>recogniser · preview · accept"]
      AR["AR mode<br/>view lock · backdrop video · freeze"]
      Spatial["3D mode<br/>spatial engine · orbit camera · drawing plane"]
      Three["Three.js renderer<br/>(lazy chunk) tubes · grid · cursor"]
      Replay["Replay player<br/>own engine · checkpoints · timelapse"]
      Settings["Settings<br/>theme · prefs persistence · calibration wizard"]
      Perf["Performance panel<br/>frame monitor · metric definitions · benchmarks"]
    end
    subgraph Worker["Web Worker"]
      Tracker["MediaPipe Hand Landmarker<br/>WASM (CPU) or WebGL (GPU)"]
    end
    Camera["Camera (getUserMedia)"]
  end
  Storage[("IndexedDB<br/>drawings + thumbnails")]
  Local[("localStorage<br/>settings")]
  Files[["Downloads<br/>PNG · SVG · GLB · project JSON · WebM · landmark JSON"]]
  Lab["Python lab (optional, offline)<br/>extract · evaluate · plots"]

  Pointer --> Engine
  Hands --> Engine
  Hands --> View
  Camera -- "ImageBitmap (transfer)" --> Tracker
  Tracker -- "landmarks" --> Session
  Session -- "analysed hands" --> UI
  Session -- "gesture events + cursor" --> Hands
  Store --> Pointer
  Store --> UI
  Pointer --> View
  View --> Renderer
  View --> UI
  Engine -- "discrete snapshots" --> UI
  Engine -- "change events" --> Renderer
  Engine -- "changes" --> Projects
  Store -- "name · canvas settings" --> Projects
  Projects <--> Storage
  Projects --> Files
  Pointer -- "committed stroke" --> Shapes
  Hands -- "committed stroke" --> Shapes
  Shapes -- "convertToShape" --> Engine
  Shapes -- "dashed preview" --> Renderer
  Store -- "mode" --> AR
  AR -- "lock / unlock" --> View
  Camera -- "MediaStream" --> AR
  Pointer --> Spatial
  Hands -- "3D sessions · depth" --> Spatial
  Spatial -- "strokes · view · cursor" --> Three
  Spatial -- "changes" --> Projects
  Three -- "GLB · view PNG" --> Files
  Engine -- "timeline (read once)" --> Replay
  Replay -- "timelapse video" --> Files
  Session -- "analysed hands" --> Settings
  Settings -- "prefs · calibration" --> Session
  Settings <--> Local
  Session -- "timings · rates" --> Perf
  Renderer -- "frame times" --> Perf
  Three -- "frame times" --> Perf
  Session -- "landmark recordings" --> Files
  Files -.->|"recordings"| Lab
  Lab -.->|"recordings from video"| Session
```

## 4. Module boundaries

```
src/
  math/        Pure geometry: vectors, affine matrices, similarity transforms, bounds, polygons,
               seeded PRNG. Depends on nothing.
  view/        Pure view-transform operations (zoom/rotate at anchor, fit, grid spacing).
  engine/      Drawing data model (layers and strokes), brushes, shapes, hit testing, commands,
               undo history, the edit timeline (recorder, apply, check), selection, engine
               facade. Depends only on math/. No DOM, no React.
  render/      Canvas 2D rendering: background/grid, stroke and shape paths, pencil texture,
               layer compositing and the three layer caches, overlays, backing-store sizing.
               No React.
  project/     The versioned project format (encode, validate, migrate), storage (IndexedDB
               adapter, in-memory implementation), the ProjectManager (autosave, recovery,
               recent drawings, import) and exports (PNG via render/'s compositor, SVG through
               the same path tracers, downloads). No React.
  input/       Device-independent tool sessions (what a press does with each tool) and the
               adapters that drive them: pointer and wheel, and hand input (gesture events →
               sessions, region mapping, stroke conditioning, the two-hand view transform,
               brush-size adjustment, the clear prompt, the hand cursor). The radial menu's
               geometry and controller (radialMenu.ts) are framework-free; its contents come from
               app/handMenu.ts. A shared input lock lets one device act at a time.
  gestures/    Pure gesture logic: palm-normalised features, the priority classifier, the
               per-hand gesture state machine (bindings, timing, hysteresis, loss handling), the
               two-hand coordinator (roles, modes, transform/adjust/clear rules), the
               interaction region and gesture settings. Depends on math/ and hands/ types.
  camera/      getUserMedia wrapper (devices, constraints, errors, disconnects) and the video
               frame source (requestVideoFrameCallback). No React.
  hands/       Pure hand logic: landmark topology, hand model (angles, extension, palm, pinch),
               identity tracking, per-hand cursor filtering, recording format. Depends on math/
               and signal/.
  signal/      Pure signal processing: filters (EMA, One Euro, Kalman) behind one interface,
               smoothing presets, centripetal Catmull-Rom, corners, RDP, the incremental stroke
               conditioner, and the synthetic benchmark (benchmark/). Depends only on math/.
               The benchmark sits above the rest: it also uses hands/ (the app's filter-restart
               gap) and render/strokePath (to compare the pointer smoother).
  tracking/    Tracking worker and its testable core, the worker client (latest-frame-wins),
               the HandTrackingSession that ties camera, worker and hands/ together, stats,
               recording playback and the network guard. No React.
  state/       Zustand stores for UI-level editor state and the view, tool model, observables.
  recognition/ Shape recognition: least-squares and moment fits, the classifier (line, circle,
               ellipse, rectangle, triangle, polygon) with sensitivity thresholds, the suggestion
               controller, synthetic strokes and the generated benchmark. Depends on math/,
               signal/ (RDP) and engine/ types; no DOM, no React.
  ar/          AR mode: frame geometry (pure), the view-lock controller, the freeze store and video
               registry, composite export. No React.
  spatial/     3D mode: orbit camera and drawing plane (pure), the 3D document and SpatialEngine
               (history shared with engine/), tool sessions, pointer/wheel input, hand options,
               the view store, the Canvas 2D thumbnail. three/ is the only folder that imports
               Three.js (renderer, tube meshes, GLB export) and is loaded on demand. No React.
  replay/      Replay: the script (timeline → replay clock, idle skipping), the player (its own
               DrawingEngine, checkpoints, seeking), the surface (CanvasRenderer + fitted view +
               cursor/caption painter), timelapse recording (MediaRecorder) and the example
               drawing generator. No React.
  settings/    App settings store (theme, single-key shortcuts, performance panel,
               calibration record), the lenient settings record (read/serialise), persistence
               to localStorage with a debounced save, and the theme attachment. No React.
  calibration/ The calibration wizard's pure state machine: steps, holds, measurements (pinch
               threshold, drawing region), retries and the cursor test. Fed analysed frames;
               no DOM, no React.
  perf/        Performance instrumentation: the frame monitor fed by both renderers, the metric
               definitions and Markdown reports shared by the panel and the tests, the in-app
               rendering benchmark (real CanvasRenderer on its own canvas) and the Node CPU
               benchmark. No React.
  hooks/       React hooks bridging DOM APIs (fullscreen, keyboard, page lifecycle → saving).
  app/         Composition root: App, engine/project/tracking contexts, keyboard shortcut table,
               the hand menu tree.
  components/  React components, grouped by region (layout, canvas, inspector, layers, project,
               dialogs, replay, settings, tracking, spatial, perf, ui).
  utils/       Small framework-free utilities (colour parsing, class names).
  test/        Test setup, canvas stub, shared fixtures, the lab's reference-data generator.
```

Outside `src/`: `lab/` is a separate Python package (`aircanvas_lab`: recording format,
features, filters, evaluation, extraction, CLI) that shares only the recording file format and
the reference data with the app.

Dependency rules:

- `math` ← `view` / `engine` ← `render` / `input` ← `components` ← `app`. Arrows never point the
  other way. (`render` and `input` import a few _types_ from `state`, such as the tool and
  background descriptors, but no store instances; the canvas component wires the stores in.)
- `engine/` and `render/` never import React, so they can be unit-tested directly and reused:
  the replay player runs a second `DrawingEngine` and draws it with an ordinary
  `CanvasRenderer`, so replays look exactly like the canvas.
- Replay reads the project's engine once (`engine.timeline.timeline`, an immutable snapshot) and
  never writes to it. Everything it plays lives in its own engine.
- Settings do not duplicate state: tracking and gesture preferences stay in
  `HandTrackingSession.store`, editor preferences in `editorStore`. `attachSettingsPersistence`
  restores them into those stores at start and saves them when they change. Only settings that
  had no home (theme, single-key shortcuts, the performance panel, the calibration record)
  live in `settingsStore`.
- The calibration wizard reads the session's analysed frames (`session.frame`) and writes its
  results through the same session methods the settings controls use. While it is open the
  canvas ignores hand input, so a calibration pinch never draws.
- `signal/` knows nothing about hands or landmarks: it filters vectors and conditions timed
  points. `hands/handCursor.ts` applies it to fingertips (math ← signal ← hands), and
  `render/handOverlay.ts` uses the stroke conditioner to draw the filtered trail.
- `gestures/` is pure and knows nothing about tools, menus or the engine: it turns features into
  states and begin/end/trigger events. `tracking/` runs the coordinator (one machine per hand)
  and publishes the result with each frame; `input/handInput.ts` turns events into tool
  sessions, view changes, menu choices and prompt answers, and tells the session which mode it
  is in (`setControlMode`) when the menu or a prompt opens or closes. Mouse and hands share
  `input/toolSessions.ts`, so every tool behaves the same with either.
- `hands/` is pure and `tracking/` and `camera/` receive their browser dependencies (media
  devices, worker factory, frame source, clock, bitmap factory) through constructors, so the whole
  tracking pipeline runs in unit tests with fakes and no camera. `browserSession.ts` is the only
  place that wires in the real browser objects.
- `recognition/` never edits the document itself: `ShapeSuggestions` offers a result and, when
  accepted, calls `engine.convertToShape`, one undoable command. Tool sessions report committed
  strokes through `onStrokeCommitted`, so mouse and hand strokes are analysed the same way.
- 3D mode adds a second document instead of changing the first: `SpatialEngine` has its own
  strokes and history (the generic `CommandHistory<D>` of `engine/history.ts`), and the 2D
  engine and renderer are untouched. Its tool sessions implement the same `ToolSession`
  interface, so `HandInputController` drives them through three optional seams
  (`startSession`, `beginTwoHand`, `adjust`). UI code that must follow the mode (undo, clear,
  export, status) asks `useModeHistory()` or checks `mode === '3d'`. Components never import
  `three`: the viewport receives a `SpatialRenderer` from a factory (`loadThreeRenderer`
  imports `spatial/three/threeRenderer` dynamically), and tests pass a fake one.
- AR mode changes no engine or renderer code paths: the renderer gets a transparent background,
  `viewStore` is locked by `ar/arMode.ts`, and the camera image is a `<video>` element behind
  the canvas. Hand input receives the image's screen rectangle (`HandMapping.imageRect`).
- Input adapters call the engine's public API (`beginStroke`, `addPoint`, `beginShape`,
  `setSelection`, `beginMove`, …) and a small `ViewController` interface (`panBy`, `zoomBy`,
  `rotateBy`). They never mutate the document directly. Hand input uses the same seams, and
  two-handed zoom/rotate (iteration 6) will drive the same view operations.

## 5. State ownership

| State                                                            | Owner                                                                       | Why                                                                          |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Strokes, history, in-progress stroke, selection, transient edits | `DrawingEngine`                                                             | High-volume data; must not cause React renders                               |
| Layers and the active layer                                      | `DrawingEngine` (published in the snapshot)                                 | Part of the document; the Layers panel re-renders only on change             |
| Open drawing id, save status, recent drawings, notices           | `ProjectManager.store`                                                      | Discrete; React subscribes with selectors                                    |
| Stored drawings                                                  | IndexedDB (`summaries`, `files`)                                            | Survives reloads and crashes; see `project-format.md`                        |
| View transform (zoom, pan, rotation), viewport size              | `viewStore`                                                                 | Changes at input rate; renderer reads it imperatively                        |
| View lock (AR) and the remembered canvas view                    | `viewStore.lock`, set by `ar/arMode.ts`                                     | User view changes are ignored while locked; saving reads `selectDrawingView` |
| Drawing mode, AR video opacity, skeleton, smart-shape settings   | `editorStore` (mode also saved in the project)                              | UI state; the mode belongs to the drawing                                    |
| Frozen AR camera still                                           | `arStore` (memory only)                                                     | Never persisted: camera images stay out of storage                           |
| Pending shape suggestion                                         | `ShapeSuggestions.current` (`LiveValue`)                                    | One at a time; withdrawn on any change to its stroke                         |
| Tool, colour, per-tool settings, eraser mode, background, panels | `editorStore`                                                               | UI state shared across components; selector-based subscriptions              |
| Pointer position readout                                         | `pointerReadout`                                                            | Updated at input rate; written straight to the DOM                           |
| Canvas pixels                                                    | `CanvasRenderer`                                                            | Imperative, cached, driven by engine, view and background changes            |
| Camera, tracker, preferences, recording, playback status         | `HandTrackingSession.store`                                                 | Discrete changes; React subscribes with selectors                            |
| Latest analysed hands (per camera frame)                         | `session.frame` (`LiveValue`)                                               | Camera rate; the overlay redraws on rAF, panels sample at 4–10 Hz            |
| Gesture state of both hands, roles, control mode                 | `ControlCoordinator` in the session, published as `frame.control`           | One coordinator for camera and playback; consumers only read it              |
| Gesture settings, interaction region                             | `HandTrackingSession.store` (preferences)                                   | Discrete; read by the session and the hand input controller                  |
| Active hand tool session, held-back samples, hand cursor         | `HandInputController` (`cursor` is a `LiveValue`)                           | Camera rate; the cursor layer redraws on change, no React renders            |
| Two-hand transform anchor, brush-size anchor                     | `HandInputController`                                                       | Gesture-local; the view itself stays in `viewStore`                          |
| Radial menu (open level, target), clear prompt                   | `RadialMenuController.state`, `HandInputController.prompt` (`LiveValue`s)   | Change at UI rate; React renders them via `useLiveValue`                     |
| Gesture guide open                                               | `editorStore`                                                               | UI state toggled by the top bar and `G`                                      |
| 3D strokes, 3D history, live 3D stroke, erase marks              | `SpatialEngine` (snapshot + `onLiveChange`, like `DrawingEngine`)           | Separate document; the 2D engine is never touched by 3D mode                 |
| Orbit camera, drawing depth, turntable, grid/axes/plane toggles  | `spatialStore` (view and depth also saved in the project)                   | Changes at input rate; the renderer subscribes imperatively                  |
| 3D cursor, active 3D renderer                                    | `SpatialRenderer.setCursor`, `activeSpatialRenderer` (`LiveValue`)          | Pointer rate; export reads the renderer for view snapshots                   |
| Edit timeline (every document change with cause and time)        | `TimelineRecorder` in `DrawingEngine` (saved in the project, version 4)     | Recorded at the document level, so no edit path can be missed                |
| Replay: its document, position, cursor and caption               | `ReplayPlayer` (own `DrawingEngine`; `frame` is a `LiveValue`)              | Never shares objects with the project's engine; discarded on close           |
| Theme, single-key shortcuts, performance panel, calibration      | `settingsStore`                                                             | App settings with no other home                                              |
| Render frame times and rate (2D or 3D)                           | `canvasFrames` (`FrameMonitor` in `src/perf/`)                              | Recorded by the renderers on every frame; the panel samples it every 500 ms  |
| Tracking timings (inference, gesture, latency, drops)            | `HandTrackingSession.metrics()`                                             | Rolling windows inside the session; read on demand, never pushed to React    |
| Saved settings (app, tracking and gesture prefs, editor prefs)   | `localStorage` `aircanvas:settings`, written by `attachSettingsPersistence` | One lenient record; the live values stay in their own stores                 |
| Calibration in progress (step, holds, measurements)              | `CalibrationRun` inside the wizard dialog                                   | Pure and per-run; nothing changes until **Save calibration**                 |

The engine exposes two notification channels on purpose:

- `subscribe` / `getSnapshot` fire on **discrete** changes (stroke committed, undo, begin/end) and
  feed React through `useSyncExternalStore`. Snapshots are reference-stable between changes.
- `onLiveChange` fires for **every visual change that is not (yet) a document change**: accepted
  samples, shape updates, move offsets, stroke-eraser marks, selection changes. Only the renderer
  listens, so a stroke of thousands of samples updates React only when it begins and when it is
  committed.
- Operations that touch both the document and the history (commit, undo, redo, clear) are batched,
  so subscribers receive exactly one consistent snapshot per operation. Unit tests enforce both
  properties.

## 6. Rendering pipeline

See [`drawing-engine.md`](drawing-engine.md) for details. In summary:

1. Committed strokes live in three offscreen **layer caches** (layers below the active one, the
   active layer, layers above), rasterised for a particular view. A new stroke is rasterised onto
   the active cache once. Each layer is composited in isolation, so erasers cut only their own
   layer.
2. The visible canvas is recomposed only when something changed: background and grid, the
   caches (through `D·V_now·(D·V_bake)⁻¹` if the view moved) with the active layer between the
   others, the live stroke, transient previews and overlays, scheduled with
   `requestAnimationFrame` (at most one frame per display refresh, zero when idle).
3. Structural edits (undo, delete, move, clear) invalidate only the caches holding the affected
   layers, which are rebuilt lazily.
4. View changes either rebuild the caches immediately (when the last rebuild took ≤ 6 ms) or
   reuse the transformed bitmaps and rebuild once the view settles (an adaptive policy with
   measured cost).

## 6a. Projects and persistence

See [`project-format.md`](project-format.md). The `ProjectManager` listens to the engine
(strokes and layers), the editor store (name, background, grid, drawing mode) and the view store
(the drawing's own view: the remembered canvas view while AR mode has the view locked), and to
the 3D engine and `spatialStore` (3D strokes, camera and depth; a turning turntable is saved
once it stops). Each change
schedules an autosave 1 s later (at most 8 s while edits continue); the page lifecycle hook
saves on tab hide and close. Files and the database share one versioned JSON format that is
validated on every read, so damaged data is reported, never loaded. Exports reuse the renderer's
layer compositor (PNG) and path tracers (SVG). Since version 4 the project also carries the edit
timeline for replay ([replay.md](replay.md)); it is checked against the drawing on every read
and dropped with a note when it does not match.

App settings are separate from drawings: one JSON record in `localStorage`
(`aircanvas:settings`), restored when the app mounts (before the first paint) and saved 400 ms
after a change and on
page hide. Reading is lenient field by field (unknown or out-of-range values keep their
defaults), so an older or hand-edited record never blocks the app. The camera `deviceId` is
stored so the same camera is chosen next time; it is an opaque per-site id, not a device name.

## 7. Real-time pipeline for hand tracking

Implemented end to end (iterations 3–5). Details, maths and measurements:
[`computer-vision.md`](computer-vision.md), [`signal-processing.md`](signal-processing.md) and
[`gesture-recognition.md`](gesture-recognition.md).

```mermaid
sequenceDiagram
  participant V as Video element
  participant M as Main thread
  participant W as Tracking worker
  participant R as Renderer
  V->>M: requestVideoFrameCallback (new camera frame)
  alt worker idle
    M->>W: ImageBitmap (transferred, zero-copy)
    W->>W: HandLandmarker.detectForVideo
    W-->>M: landmarks + timings
    M->>M: identity → hand model → cursor filter → features → classifier → coordinator (machine per hand)
    M->>M: LiveValue (preview, panel, hand input)
    M-->>R: hand input: region mapping → tool session / view transform / menu → engine or view, mark dirty
  else worker busy
    M->>M: drop frame (latest-frame-wins), count it
  end
  R->>R: rAF: composite at display rate
```

- **Latest-frame-wins.** At most one frame is in flight, so stale frames can never queue up and
  latency stays bounded under load.
- **Stall guard.** A frame with no answer after 5 s is abandoned, so a lost message cannot freeze
  tracking.
- **Rendering is decoupled from tracking.** Tracking publishes results, and drawing happens at the
  display refresh rate whatever the inference rate.
- **Assets are local.** The WASM runtime is served from the installed npm package by a Vite
  plugin (`vite/mediapipeAssets.ts`) and the model from `public/models/` after a checksum-verified
  download, so tracking works offline and versions can never drift from a CDN.
- **No telemetry.** A fetch guard in the worker and a `connect-src 'self'` CSP block MediaPipe's
  built-in usage-metrics upload.
- **Filtering uses real timestamps.** Frames arrive irregularly (10–30 per second, with drops), so
  every filter takes the actual interval rather than assuming a rate. Each hand has its own filter,
  restarted after a gap of more than 250 ms so a cursor never bridges a tracking loss.
- **Gesture timing uses frame timestamps too.** Holds, debounces and loss timeouts are measured in
  milliseconds between frames, so they behave the same at 10 and 30 fps (tested). A stroke never
  continues across a gap of more than 100 ms.
- **Measured, not assumed.** The session times each step (inference in the worker, gesture
  processing on the main thread) and estimates processing latency once per result at the next
  animation frame; the renderers report every frame's duration. The developer performance panel
  shows them with their definitions, and [`performance.md`](performance.md) records the
  measurements and what they exclude.

## 8. Technology choices

| Concern       | Choice                                       | Notes                                                        |
| ------------- | -------------------------------------------- | ------------------------------------------------------------ |
| UI            | React 19, TypeScript 6 (strict)              | TS 7 is incompatible with `typescript-eslint` 8.x at present |
| Build         | Vite 8                                       | Static output; `vendor` chunk, Three.js in lazy chunks       |
| Styling       | Tailwind CSS 4 with design tokens            | Tokens in `src/index.css` (`@theme`)                         |
| State         | Zustand 5                                    | Selector subscriptions; actions usable outside React         |
| Icons / font  | Lucide React, Inter (bundled)                | No CDN requests, so it works offline                         |
| 2D rendering  | Canvas 2D                                    | Vector model, raster cache                                   |
| Tests         | Vitest 5, Testing Library, jsdom             | Canvas stubbed with a recording context                      |
| Hand tracking | MediaPipe Tasks Vision 1.4.0 in a Web Worker | Apache-2.0; model and WASM served locally                    |
| 3D            | Three.js 0.187 (plain, no React Three Fiber) | One imperative renderer, like the 2D one; lazy-loaded chunks |
