# AirCanvas

**Draw beyond the screen.**

AirCanvas is a real-time drawing studio for the browser, built to be controlled with your hands
through an ordinary webcam. Everything runs locally: no accounts, no cloud inference, and webcam
frames never leave your machine.

[![CI](https://github.com/Dragontory/AirCanvas/actions/workflows/ci.yml/badge.svg)](https://github.com/Dragontory/AirCanvas/actions/workflows/ci.yml)

> **Project status: early development, iteration 6 of 11.** The 2D drawing studio works with
> mouse, pen and touch. The webcam pipeline tracks up to two hands locally, and you can **draw,
> erase, pan, change tools and colours, undo and clear without touching the computer**: pinch to
> draw, two fingers to erase, fist to pan, an open palm for the radial menu, two pinching hands
> to pan, zoom and rotate. The gesture engine has been verified with real MediaPipe fixtures and
> synthetic gesture recordings, **not yet with a physical webcam**. See [ROADMAP.md](ROADMAP.md)
> for exactly what exists and what is next.

![AirCanvas in iteration 6: the radial gesture menu open over a stroke, with Pen, Colour, Redo, Size, Canvas, Tools, Undo and Eraser around a close button, the camera preview showing an open palm, and the Hand tracking panel](docs/images/workspace-iteration-6.png)

<sub>Screenshot of the running application (iteration 6, headless Chromium, 1440×860). The hand is
a **synthetic** landmark recording (a scripted sequence of poses) played back through the live
pipeline, not a camera. The stroke was drawn by that recording's pinch, and the menu was opened
by its open palm held still.</sub>

## Features

### Available now

- **Drawing studio:** an infinite canvas, grouped tool rail, context-aware inspector and status
  bar. It opens straight into a usable workspace.
- **Infinite canvas:** zoom to the cursor (Ctrl/⌘ + wheel or trackpad pinch, 10%–2000%), pan
  (wheel, hand tool, hold Space, or middle mouse), rotate (Alt + wheel or `,` `.` in 15° steps),
  zoom to fit, and reset. The view is an exact similarity transform that cannot drift.
- **Brushes:** pen, textured pencil, marker, highlighter and eraser, each remembering its own size
  and opacity. The eraser has pixel and whole-stroke modes.
- **Shapes:** line, rectangle and ellipse. Shift constrains (square, circle, 15° lines) and Alt
  draws from the centre. Shapes render as exact geometry at any zoom.
- **Selection:** click, Shift-click and marquee selection with hover highlight, drag to move,
  arrow-key nudging, Delete and select all. Every edit is undoable.
- **Canvas appearance:** dark, light, transparent or custom background, and a dots, lines or
  no-grid option. The grid adapts to the zoom level. The highlighter blends differently on light
  and dark backgrounds, so ink beneath it stays readable.
- **Smooth ink:** coalesced high-frequency pointer samples, distance-based decimation, and C¹-continuous
  midpoint Bézier curves.
- **Vector document:** every stroke keeps timestamped samples, pressure, brush, colour, width,
  opacity and layer id, ready for replay, export and re-processing later.
- **Non-destructive eraser:** eraser strokes are vectors composited with `destination-out`, so erasing is undoable.
- **Undo/redo:** a command-pattern history covering drawing, erasing and clearing (with confirmation).
- **Colour:** a curated palette, the system colour picker, hex entry and recent colours.
- **Fast rendering:** committed strokes are cached, and only live strokes and previews are redrawn.
  Cache rebuilds during zoom are adaptive. Frames are on demand via `requestAnimationFrame`, output
  is HiDPI, and the canvas does no work while idle.
- **Keyboard first:** shortcuts for every tool, view and edit action, plus a built-in reference (`?`).

#### Hand tracking (iteration 3)

- **Local webcam tracking:** MediaPipe Hand Landmarker finds 21 landmarks on up to two hands, in a
  Web Worker so the UI never waits for inference. The model and runtime are served from your own
  machine; nothing is downloaded at run time.
- **Camera controls:** device and resolution choice, mirrored preview, and clear messages for a
  blocked, missing, busy or unplugged camera, with Windows-specific advice.
- **Floating preview:** drag it, resize it, minimise or hide it, with a colour-coded skeleton per
  hand and optional landmark numbers. Tracking continues while it is hidden.
- **Hand model:** stable ids for each hand (through crossings and brief dropouts), smoothed
  handedness, finger extension, palm orientation and a size-independent pinch measure.
- **Debug panel:** live hand cards, a 21-point landmark table, and measured pipeline timings
  (inference, frame → hands, capture → hands, dropped frames). These are not end-to-end latency.
- **Inference device:** Auto picks the WebGL GPU path, or the CPU when WebGL is software-rendered
  (measured to be much faster there); GPU and CPU can be forced for comparison.
- **Landmark recording:** save sessions as JSON (coordinates only, never images) and play them
  back through the same pipeline.
- **Privacy guard:** MediaPipe's built-in usage-metrics upload is blocked, and the panel counts
  blocked requests.

#### Cursor smoothing (iteration 4)

- **Filtered cursor per hand:** each hand's index fingertip is filtered on its own, in units of
  image height so every direction behaves the same. The filter restarts after tracking loss, so the
  cursor never glides across a gap.
- **Four choices with one strength slider:** Off, EMA, One Euro (adaptive: strong smoothing when
  still, light when moving; the default) and a constant-velocity Kalman filter for comparison.
  The panel shows the resulting parameters with units.
- **Raw vs filtered overlay:** the preview can show the last second of each cursor, with raw
  samples as white dots and the filtered path as a curve in the hand's colour.
- **Stroke conditioning, ready for hand drawing:** a centripetal Catmull-Rom spline that passes
  through every sample and keeps sharp corners, built incrementally, plus Ramer–Douglas–Peucker
  simplification that never removes corners.
- **Reproducible benchmark:** `npm run bench:filters` measures jitter, lag, path error, overshoot
  and recovery after dropouts on **synthetic** tracks with known ground truth
  ([results](docs/benchmarks/filter-benchmark.md)). A test keeps the published numbers in step with
  the code.

#### Hands-free drawing (iteration 5)

| Gesture     | How                              | Action                                                      |
| ----------- | -------------------------------- | ----------------------------------------------------------- |
| Point       | Index finger up                  | Move the cursor                                             |
| Pinch       | Thumb and index together         | Draw, or press with the current tool (shapes, select, hand) |
| Two fingers | Index and middle up, hold 200 ms | Erase, with the eraser's size and mode                      |
| Fist        | Close your hand, hold 120 ms     | Grab and pan the canvas                                     |
| Open palm   | All fingers up, held still 0.7 s | Open the radial menu: point at an item, pinch to choose     |
| Thumbs up   | Thumb up, fingers folded, hold   | Confirm (clearing the canvas)                               |
| Fist        | (while asked to confirm)         | Cancel                                                      |

#### Radial menu and two hands (iteration 6)

| With two hands                  | Action                                                          |
| ------------------------------- | --------------------------------------------------------------- |
| Pinch with both hands           | Pan, zoom and rotate the canvas, which stays under both pinches |
| Pinch with the other hand alone | Move it up or down to change the brush size                     |
| Both palms open, hold 1 s       | Ask to clear the canvas (thumbs up clears, fist cancels)        |

- **Radial menu:** opens at your fingertip and stays on screen. Pen, Colour (12 swatches), Redo,
  Size (six presets), Canvas (zoom, fit, reset, clear), Tools (every other tool), Undo, Eraser.
  Items are chosen by direction, so a small movement is enough; the centre goes back or closes.
  It also works with the mouse, and closes with Escape, after 12 s idle or when your hand leaves.
- **Drawing hand:** right or left (Hand tracking → Gestures). With both hands in view, that hand
  draws and the other one zooms or sets the brush size.
- **No stray ink:** the pinch that chooses a menu item, or that remains after a two-hand
  gesture, has to be re-formed before it draws. A stroke that was really the start of a
  two-hand pinch is discarded.
- **Drift-free transforms:** the view is computed from where the gesture started, so moving your
  hands back restores it exactly.

- **Robust by design:** gestures are measured relative to the palm, so hand size and distance
  from the camera do not matter. The pinch starts and stops at different thresholds
  (hysteresis), so it does not flicker. Holds, debouncing and a switch cooldown stop accidental
  erasing when passing between poses.
- **Safe tracking loss:** a stroke never continues across a gap of more than 100 ms, so no
  connecting lines. After half a second the pinch must be re-formed.
- **Clean strokes:** strokes start where the pinch started, the hook made by opening the fingers
  is removed, and the path is smoothed with centripetal Catmull-Rom.
- **Mirror mapping and interaction region:** the cursor follows your hand like a mirror. A
  region of the camera view (the dashed box in the preview) maps onto the whole canvas. Its size
  is adjustable, and **Centre on my hand** recentres it.
- **Hand cursor:** a ring the size of the brush, a progress arc for holds, and hints for lost
  tracking or a pinch that needs re-forming. The second hand gets its own small ring. The status
  bar, preview and hand cards show the recognised gesture and each hand's role.
- **Gesture guide:** a compact card, toggled with `G` or the hand button in the top bar.
- Details: [docs/gesture-recognition.md](docs/gesture-recognition.md).

### Planned

Layers · IndexedDB projects and autosave · PNG/SVG/GLB export · AR drawing over the webcam feed ·
3D spatial drawing · smart shape recognition · replay and timelapse · calibration wizard ·
performance panel. Each item is scheduled in [ROADMAP.md](ROADMAP.md).

## Quick start

**Requirements:** [Node.js](https://nodejs.org/) 22.12 or newer (npm 10+), and a current desktop
browser (Chrome, Edge, Firefox or Safari).

### Windows (PowerShell)

```powershell
git clone https://github.com/Dragontory/AirCanvas.git
cd AirCanvas
npm install
npm run setup:model
npm run dev
```

### macOS / Linux

```bash
git clone https://github.com/Dragontory/AirCanvas.git
cd AirCanvas
npm install
npm run setup:model
npm run dev
```

Then open the URL Vite prints (normally <http://localhost:5173>).

`npm run setup:model` downloads the 7.8 MB MediaPipe hand model once and verifies its SHA-256
checksum (the binary is not committed). After that everything works offline. Drawing works without
the model; only hand tracking needs it. Behind a proxy, download the URL in
`src/tracking/modelManifest.json` with a browser and run `npm run setup:model -- --from <file>`.

To build and serve an optimised production bundle:

```bash
npm run build
npm run preview
```

## Usage

Draw by clicking and dragging on the canvas with a mouse, pen or finger. Pick a tool from the
left rail, then adjust its size, opacity and colour in the inspector on the right. The inspector
also holds the canvas background and grid settings. Scroll to pan, hold Ctrl (⌘ on macOS) and
scroll to zoom, and hold Alt and scroll to rotate. The zoom and rotation controls sit at the
bottom right.

### Hand tracking

Press `C` or the camera button in the top bar and allow camera access. The preview window shows
the camera with a skeleton on each tracked hand; the **Hand tracking** tab of the side panel (also
opened by the tracking readout in the status bar) holds the camera, tracker, hand, performance,
landmark and recording sections. Use the camera on `http://localhost`: browsers block cameras on
plain-HTTP network addresses.

In the **Smoothing** section, choose the cursor filter and its strength. Turn on **Show cursor
trails** to compare the raw fingertip (white dots) with the filtered cursor (coloured curve).

### Drawing with your hands

With the camera on, hold up your index finger. A ring cursor follows it across the canvas. Pinch
thumb and index to draw with the current tool, and open them to stop. Hold up two fingers to
erase, or make a fist to grab and move the canvas. Press `G` for the gesture guide.

Hold an open palm still to open the **radial menu** at your fingertip. Point toward an item (it
lights up) and pinch to choose it; point at the centre and pinch to go back or close. Undo and
redo keep the menu open so you can repeat them.

With both hands in view, your **drawing hand** draws and the other one modifies. Pinch with both
hands to move, zoom and rotate the canvas as if holding it at two points. Pinch with the other
hand alone and move it up or down to change the brush size. To clear the canvas, show both open
palms for a second, then give a thumbs up (or make a fist to cancel). Clearing can be undone.

The **Gestures** section of the Hand tracking tab turns hand control on and off. It also shows the
live pinch ratio next to its thresholds, so you can set **Pinch sensitivity** for your hand. It
also adjusts the **Erase hold**, the **Menu hold**, the **Drawing hand** (right or left),
**Rotate with two hands**, and the **Reach** of the interaction region; smaller means less arm
movement. Mouse and hands can both be used, but only one at a time acts on the canvas.

### Keyboard shortcuts

| Action                              | Windows / Linux                  | macOS              |
| ----------------------------------- | -------------------------------- | ------------------ |
| Select / Hand                       | `V` / `H`                        | same               |
| Pen / Pencil / Marker / Highlighter | `P` / `N` / `M` / `I`            | same               |
| Eraser                              | `E`                              | same               |
| Line / Rectangle / Ellipse          | `L` / `R` / `O`                  | same               |
| Pan with any tool                   | hold `Space`, or middle-drag     | same               |
| Decrease / increase size            | `[` / `]`                        | same               |
| Undo                                | `Ctrl+Z`                         | `⌘Z`               |
| Redo                                | `Ctrl+Shift+Z` or `Ctrl+Y`       | `⌘⇧Z` or `⌘Y`      |
| Select all                          | `Ctrl+A`                         | `⌘A`               |
| Delete selection                    | `Delete` / `Backspace`           | `⌫`                |
| Nudge selection (Shift: 10 px)      | arrow keys                       | same               |
| Clear canvas (confirms)             | `Ctrl+Delete` / `Ctrl+Backspace` | `⌘⌫`               |
| Cancel current action, or deselect  | `Esc`                            | `Esc`              |
| Zoom in / out                       | `Ctrl+=` / `Ctrl+-`              | `⌘=` / `⌘-`        |
| Zoom at cursor                      | `Ctrl` + wheel, or pinch         | `⌘` + wheel        |
| Rotate canvas 15°                   | `,` / `.`, or `Alt` + wheel      | same / `⌥` + wheel |
| Reset view (100%, no rotation)      | `Ctrl+0`                         | `⌘0`               |
| Zoom to fit drawing                 | `Shift+1`                        | `⇧1`               |
| Toggle side panel                   | `Ctrl+\`                         | `⌘\`               |
| Start / stop the camera             | `C`                              | same               |
| Show / hide the gesture guide       | `G`                              | same               |
| Toggle fullscreen                   | `F`                              | `F`                |
| Shortcut reference                  | `?`                              | `?`                |

While drawing a shape, hold `Shift` to constrain it and `Alt` (`⌥`) to draw from the centre.

## Architecture

All processing happens in the browser. Hand tracking runs MediaPipe's Hand Landmarker via
WebAssembly (with an optional WebGL GPU delegate) in a Web Worker, so there is no server, no frame
streaming, and exactly one owner of the camera. The reasoning, including why a Python/FastAPI backend was considered and rejected, is in
[docs/architecture.md](docs/architecture.md).

```mermaid
flowchart LR
  Pointer["Pointer + wheel input<br/>mouse · pen · touch"] --> Engine
  Pointer --> View["View store<br/>zoom · pan · rotation"]
  Camera["Webcam"] -- "ImageBitmap" --> Worker["Tracking worker<br/>MediaPipe Hand Landmarker"]
  Worker -- "landmarks" --> Session["Hand session<br/>identity · hand model · cursor filters · gestures"]
  Session --> Preview["Camera preview + debug panel"]
  Session -- "gesture events + cursor" --> HandInput["Hand input<br/>region mapping · stroke conditioner"]
  HandInput --> Engine
  HandInput --> View
  Engine["Drawing engine<br/>document · commands · history · selection"] -- "change events" --> Renderer["Canvas renderer<br/>background · cache · previews · overlays"]
  View --> Renderer
  Engine -- "discrete snapshots" --> UI["React UI"]
  Store["Editor store<br/>tool · colour · canvas · panels"] --> Pointer
  Store --> UI
  Store --> Renderer
```

### Tech stack

| Area      | Technology                                                                         |
| --------- | ---------------------------------------------------------------------------------- |
| UI        | React 19, TypeScript 6 (strict), Tailwind CSS 4, Lucide icons, Inter (bundled)     |
| State     | Zustand 5 (UI state) + framework-free drawing engine (document state)              |
| Rendering | Canvas 2D: incremental bake cache, adaptive re-rasterisation under view transforms |
| Tooling   | Vite 8, ESLint 10 (type-aware), Prettier, Vitest 5, Testing Library, jsdom         |
| CI        | GitHub Actions on Ubuntu and Windows                                               |
| Tracking  | MediaPipe Tasks Vision 1.4 (WASM / WebGL) in a Web Worker, local model and runtime |
| Planned   | Three.js / React Three Fiber, IndexedDB, optional Python lab                       |

### Project structure

```
src/
  app/         Composition root, engine context, shortcut table
  math/        Vectors, affine and similarity transforms, bounds, polygons, seeded PRNG
  view/        View-transform operations: zoom/rotate at anchor, fit, adaptive grid spacing
  engine/      Stroke model, brushes, shapes, hit testing, commands, history, selection
  render/      Canvas renderer, background/grid, paths, pencil texture, HiDPI sizing
  input/       Tool sessions shared by mouse and hands; pointer and wheel input; hand input;
               radial menu geometry and controller
  gestures/    Gesture features, classifier, per-hand state machine, two-hand coordinator,
               interaction region, settings
  camera/      Camera manager, error classification, resolutions, video frame source
  tracking/    Tracking worker and its core, worker client, session, stats, privacy guard
  hands/       Landmark topology, hand model, identity tracking, cursor filtering, recordings
  signal/      Filters (EMA, One Euro, Kalman), presets, Catmull-Rom, RDP, stroke conditioner,
               synthetic benchmark
  state/       Zustand editor and view stores, tool model, palette, pointer readout
  components/  UI: layout, canvas, inspector, dialogs, primitives
  hooks/       Fullscreen, keyboard shortcuts, draft inputs, unload guard
  test/        Test setup, canvas stub, fake camera and worker, synthetic and real hand fixtures
docs/          Technical documentation; benchmarks/ holds generated results
scripts/       setup-model.mjs (model download with checksum), bench-filters.mjs (benchmark)
vite/          Vite plugin serving the MediaPipe WASM runtime locally
```

## Development

| Script                  | Purpose                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `npm run dev`           | Start the dev server with hot reload                               |
| `npm run setup:model`   | Download and verify the hand model                                 |
| `npm run bench:filters` | Regenerate the synthetic filter benchmark (`-- --check` to verify) |
| `npm test`              | Run the test suite once                                            |
| `npm run test:watch`    | Run tests in watch mode                                            |
| `npm run check`         | Typecheck, lint, format check and tests                            |
| `npm run build`         | Typecheck and build to `dist/`                                     |
| `npm run format`        | Format all files with Prettier                                     |

## Documentation

- [Architecture](docs/architecture.md): system design, tracking decision record, module boundaries
- [Drawing engine](docs/drawing-engine.md): data model, coordinate systems and view transform,
  smoothing, hit testing, compositing, caching
- [Computer vision](docs/computer-vision.md): camera, frame pipeline, landmarks, hand model,
  identity, metrics, privacy, assets and licences, recording format, Windows troubleshooting
- [Signal processing](docs/signal-processing.md): filters with derivations, Catmull-Rom and
  corners, RDP, benchmark methodology and caveats ([generated results](docs/benchmarks/filter-benchmark.md))
- [Gesture recognition](docs/gesture-recognition.md): features, classifier, hysteresis, state
  machine and timing, tracking loss, mirror mapping and interaction region, limitations
- [Testing](docs/testing.md): strategy, stubs, real-browser verification log
- [Roadmap](ROADMAP.md): iteration plan and progress

## Privacy

Webcam frames are processed in your browser and never uploaded; AirCanvas has no server. The
MediaPipe library contains a usage-metrics logger (it sends usage information, not images, to
Google about once a minute); AirCanvas blocks it inside the tracking worker and with a
`connect-src 'self'` Content-Security-Policy, and shows the number of blocked requests in the
panel. Landmark recordings are saved only when you choose to, and contain coordinates, not images.
Details: [docs/computer-vision.md](docs/computer-vision.md#privacy).

## Known limitations (iteration 6)

- **Gestures have not been tried in front of a physical webcam yet.** The classifier was checked
  against real MediaPipe output for five photos, but none of them shows a pinch. The pinch
  thresholds come from hand geometry and may need adjusting with **Pinch sensitivity**. The menu
  hold, two-hand gestures and thumbs-up/fist answers were checked only with synthetic hands.
- Two-hand zoom follows the ratio of the pinch distances, like touch pinch-zoom: pinches that
  start close together zoom quickly. Crossing your hands during a two-hand gesture turns the
  canvas around (switch off **Rotate with two hands** to avoid it).
- The smoothing presets were tuned on **synthetic** noise. They have not been checked against a
  physical webcam and may need retuning.
- Hand tracking has been verified with Chromium's fake camera (still photos), **not yet with a
  physical webcam**. Performance on real Windows hardware has not been measured.
- Drawings are not saved. The browser warns before you leave a page with strokes on it.
  Autosave arrives in iteration 7.
- No export yet (iteration 7).
- One implicit layer (layers arrive in iteration 7).
- Selections can be moved and deleted, but not yet scaled, rotated or recoloured.
- Two-finger touch pinch and rotate are not supported yet. Trackpad pinch works (as Ctrl + wheel),
  and so does the two-handed gesture zoom.
- On the dark background the highlighter reads as a muted tint over empty canvas. Its blend mode
  only changes how it treats ink underneath it.
- Very large drawings briefly show a scaled cached image while zooming, and re-render sharply once
  the view stops moving.

## Troubleshooting

- **`npm install` fails with an engine error:** upgrade to Node.js 22.12 or newer (`node --version`).
- **PowerShell says running scripts is disabled:** run
  `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, or use `npm.cmd` instead of `npm`.
- **Port 5173 is already in use:** Vite picks the next free port automatically; use the URL it prints.
- **Camera or tracking problems:** see the
  [Windows troubleshooting table](docs/computer-vision.md#windows-troubleshooting).

## License

No license has been chosen yet. Until one is added, all rights are reserved by the author.
