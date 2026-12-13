# Architecture

AirCanvas is a single-page web application that runs entirely on the user's machine. This
document records the system design, the reasoning behind it, and the module boundaries that keep
it maintainable. Sections marked **(planned)** describe designs for later iterations; everything
else is implemented.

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

**What Python is still good for.** Python has no role at runtime. It keeps a home in an optional
offline **lab** (iteration 11) for work that suits a notebook-and-NumPy workflow: extracting
landmark sessions from recorded videos into the same JSON fixture format the web tests use, and
evaluating filters with plots. This keeps the stack honest. There is no server that exists only
to tick a box.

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
      Hands["Hand input (planned)<br/>filters → gestures → actions"]
      Engine["Drawing engine<br/>document · commands · history · selection"]
      Renderer["Canvas renderer<br/>background · cache · previews · overlays"]
    end
    subgraph Worker["Web Worker (planned)"]
      Tracker["MediaPipe Hand Landmarker<br/>WASM + WebGL"]
    end
    Camera["Camera (getUserMedia)<br/>(planned)"]
  end
  Storage[("IndexedDB / localStorage<br/>(planned)")]

  Pointer --> Engine
  Hands --> Engine
  Camera -- "ImageBitmap (transfer)" --> Tracker
  Tracker -- "landmarks" --> Hands
  Store --> Pointer
  Store --> UI
  Pointer --> View
  View --> Renderer
  View --> UI
  Engine -- "discrete snapshots" --> UI
  Engine -- "change events" --> Renderer
  Engine <--> Storage
```

## 4. Module boundaries

```
src/
  math/        Pure geometry: vectors, affine matrices, similarity transforms, bounds, polygons,
               seeded PRNG. Depends on nothing.
  view/        Pure view-transform operations (zoom/rotate at anchor, fit, grid spacing).
  engine/      Drawing data model, brushes, shapes, hit testing, commands, undo history,
               selection, engine facade. Depends only on math/. No DOM access, no React.
  render/      Canvas 2D rendering: background/grid, stroke and shape paths, pencil texture,
               cache policy, overlays, backing-store sizing. No React.
  input/       Adapters that turn device input into engine and view calls (pointer and wheel
               today; hands later).
  state/       Zustand stores for UI-level editor state and the view, tool model, observables.
  hooks/       React hooks bridging DOM APIs (fullscreen, keyboard, unload).
  app/         Composition root: App, engine context, keyboard shortcut table.
  components/  React components, grouped by region (layout, canvas, inspector, dialogs, ui).
  utils/       Small framework-free utilities (colour parsing, class names).
  test/        Test setup, canvas stub, shared fixtures.
```

Dependency rules:

- `math` ← `view` / `engine` ← `render` / `input` ← `components` ← `app`. Arrows never point the
  other way. (`render` and `input` import a few _types_ from `state`, such as the tool and
  background descriptors, but no store instances; the canvas component wires the stores in.)
- `engine/` and `render/` never import React, so they can be unit-tested directly and reused
  by the 3D renderer and the replay engine later.
- Input adapters call the engine's public API (`beginStroke`, `addPoint`, `beginShape`,
  `setSelection`, `beginMove`, …) and a small `ViewController` interface (`panBy`, `zoomBy`,
  `rotateBy`). They never mutate the document directly. Hand input will plug in at the same seams,
  and two-handed zoom/rotate (iteration 6) will drive the same view operations.

## 5. State ownership

| State                                                            | Owner            | Why                                                               |
| ---------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------- |
| Strokes, history, in-progress stroke, selection, transient edits | `DrawingEngine`  | High-volume data; must not cause React renders                    |
| View transform (zoom, pan, rotation), viewport size              | `viewStore`      | Changes at input rate; renderer reads it imperatively             |
| Tool, colour, per-tool settings, eraser mode, background, panels | `editorStore`    | UI state shared across components; selector-based subscriptions   |
| Pointer position readout                                         | `pointerReadout` | Updated at input rate; written straight to the DOM                |
| Canvas pixels                                                    | `CanvasRenderer` | Imperative, cached, driven by engine, view and background changes |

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

1. Committed strokes live in an offscreen **bake** canvas, rasterised for a particular view. A new
   stroke is rasterised onto it once.
2. The visible canvas is recomposed only when something changed: background and grid, the bake
   (through `D·V_now·(D·V_bake)⁻¹` if the view moved), transient previews, the live stroke and
   overlays, scheduled with `requestAnimationFrame` (at most one frame per display refresh, zero
   when idle).
3. Structural edits (undo, delete, move, clear) invalidate the bake, which is rebuilt lazily.
4. View changes either rebuild the bake immediately (when the last rebuild took ≤ 6 ms) or reuse the
   transformed bitmap and rebuild once the view settles (an adaptive policy with measured cost).

## 7. Real-time pipeline for hand tracking (planned, iteration 3)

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
    M->>M: filter → classify → state machine → engine
    M->>R: mark dirty
  else worker busy
    M->>M: drop frame (latest-frame-wins), count it
  end
  R->>R: rAF: composite at display rate
```

- **Latest-frame-wins.** At most one frame is in flight, so stale frames can never queue up and
  latency stays bounded under load.
- **Rendering is decoupled from tracking.** Tracking marks the canvas dirty, and rendering happens at
  the display refresh rate whatever the inference rate.

## 8. Technology choices

| Concern       | Choice                                       | Notes                                                        |
| ------------- | -------------------------------------------- | ------------------------------------------------------------ |
| UI            | React 19, TypeScript 6 (strict)              | TS 7 is incompatible with `typescript-eslint` 8.x at present |
| Build         | Vite 8                                       | Fast HMR; static output                                      |
| Styling       | Tailwind CSS 4 with design tokens            | Tokens in `src/index.css` (`@theme`)                         |
| State         | Zustand 5                                    | Selector subscriptions; actions usable outside React         |
| Icons / font  | Lucide React, Inter (bundled)                | No CDN requests, so it works offline                         |
| 2D rendering  | Canvas 2D                                    | Vector model, raster cache                                   |
| Tests         | Vitest 5, Testing Library, jsdom             | Canvas stubbed with a recording context                      |
| Hand tracking | MediaPipe Tasks Vision _(iteration 3)_       | Apache-2.0                                                   |
| 3D            | Three.js / React Three Fiber _(iteration 9)_ |                                                              |
