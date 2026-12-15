# AirCanvas

**Draw beyond the screen.**

AirCanvas is a real-time drawing studio for the browser, built to be controlled with your hands
through an ordinary webcam. Everything runs locally: no accounts, no cloud inference, and webcam
frames never leave your machine.

[![CI](https://github.com/Dragontory/AirCanvas/actions/workflows/ci.yml/badge.svg)](https://github.com/Dragontory/AirCanvas/actions/workflows/ci.yml)

> **Project status: early development, iteration 9 of 11.** The 2D drawing studio works with
> mouse, pen and touch, with **layers**, **automatic saving in the browser** and **PNG, SVG and
> project-file export**. The webcam pipeline tracks up to two hands locally, and you can **draw,
> erase, pan, change tools and colours, undo and clear without touching the computer**. An **AR
> mode** draws over your live camera image, and optional **smart shapes** turn rough outlines
> into clean ones. New in iteration 9: a **3D mode** where you draw tubes in space on a drawing
> plane whose depth you control, turn the drawing around, and export it as a **GLB** model. Hand
> gestures, AR and 3D mode have been verified with real MediaPipe fixtures, still photos played
> as a fake camera and synthetic recordings, **not yet with a physical webcam**. See
> [ROADMAP.md](ROADMAP.md) for exactly what exists and what is next.

![AirCanvas in iteration 9, 3D mode: a wireframe house of white tubes with a blue door and a coral gable roof, seen from the three-quarter view above a ground grid with red, green and blue axes; to the right, the 3D cursor with its dashed drop line to the ground and a grid patch of the drawing plane; the inspector shows the tube size, colour, drawing depth and view presets](docs/images/workspace-iteration-9.png)

<sub>Screenshot of the running application (iteration 9, production build, headless Chromium with
software WebGL, 1440×860). The house was drawn with the mouse by a test script: the front and back
walls in the Front view at depths 0 and +3, the side edges in the Right view, then the view was
switched to Three-quarter. Its edges are deliberately hand-wobbly. Earlier screenshots, including
AR mode (iteration 8), are in [docs/images](docs/images).</sub>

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
- **Smart shapes** (optional, off by default): after you draw something close to a line,
  circle, ellipse, rectangle, triangle or polygon, a dashed preview offers the clean shape.
  `Enter`, **Convert** or a thumbs up accepts it as one undoable step; `Esc`, **Keep** or simply
  drawing on keeps your stroke. Low, Medium and High sensitivity; spirals, waves, scribbles and
  stars are left alone. Details: [docs/shape-recognition.md](docs/shape-recognition.md).
- **AR mode:** switch **Canvas | AR** in the top bar (or `A`) to draw over your live, mirrored
  camera image, with adjustable video opacity and an optional hand skeleton. **Freeze** the image
  (`Shift+F`) to keep drawing over a still. The ink is **screen-anchored**: it stays where you
  drew it on the screen and does not follow objects when the camera moves. Export **Camera and
  drawing** (composite PNG) or **Drawing only**. Details: [docs/ar-mode.md](docs/ar-mode.md).
- **3D mode:** switch to **3D** in the top bar (or `D`) to draw smooth tubes in a 3D scene
  with a ground grid and axes. Strokes land on a **drawing plane** whose depth you set with
  `Shift` + wheel, `PgUp`/`PgDn`, a slider or your other hand; the webcam is never asked how far
  away your hand is. Orbit (right-drag), pan (middle-drag), zoom, seven view presets, fit, reset
  and a turntable. Changing the depth while drawing draws into the depth. Export a **GLB** model
  or a PNG of the view. The 3D scene is saved with the drawing, separately from the canvas.
  Details: [docs/spatial-drawing.md](docs/spatial-drawing.md).
- **Selection:** click, Shift-click and marquee selection with hover highlight, drag to move,
  arrow-key nudging, Delete and select all. Every edit is undoable.
- **Canvas appearance:** dark, light, transparent or custom background, and a dots, lines or
  no-grid option. The grid adapts to the zoom level. The highlighter blends differently on light
  and dark backgrounds, so ink beneath it stays readable.
- **Smooth ink:** coalesced high-frequency pointer samples, distance-based decimation, and C¹-continuous
  midpoint Bézier curves.
- **Vector document:** every stroke keeps timestamped samples, pressure, brush, colour, width,
  opacity and layer, ready for replay, export and re-processing.
- **Layers:** up to 32. Create, rename, delete, reorder, hide, lock and set opacity in the Layers
  tab; new strokes go on the highlighted layer. Erasers only affect their own layer, and locked
  or hidden layers cannot be drawn on, selected or erased. Clear canvas spares locked layers.
- **Non-destructive eraser:** eraser strokes are vectors composited with `destination-out`, so erasing is undoable.
- **Undo/redo:** a command-pattern history covering drawing, erasing, clearing (with
  confirmation) and layer changes. Dragging the opacity slider is one undo step.
- **Your work is kept:** the drawing is saved automatically in the browser (IndexedDB) a second
  after each change, when you switch tabs and when you close the page; a reload or crash reopens
  it. The save state is shown next to the drawing's name, which you can edit.
- **Drawings:** a list of recent drawings with thumbnails (`Ctrl+O`): start a new one, reopen,
  delete, or import a project file. Damaged or unsupported files are rejected with a list of
  what is wrong.
- **Export** (`Ctrl+Shift+E`): PNG at 1×, 2× or 4×, transparent PNG, SVG (vector paths, one group
  per layer), in AR mode a camera-and-drawing composite, and the editable project file (versioned JSON, documented in
  [docs/project-format.md](docs/project-format.md)).
- **Colour:** a curated palette, the system colour picker, hex entry and recent colours.
- **Fast rendering:** committed strokes are cached in three layer caches (below, active, above),
  and only live strokes and previews are redrawn. Cache rebuilds during zoom are adaptive. Frames are on demand via `requestAnimationFrame`, output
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
| Thumbs up   | Thumb up, fingers folded, hold   | Confirm (clearing the canvas), or accept a suggested shape  |
| Fist        | (while asked to confirm)         | Cancel                                                      |

#### Radial menu and two hands (iteration 6)

| With two hands                  | Action                                                          |
| ------------------------------- | --------------------------------------------------------------- |
| Pinch with both hands           | Pan, zoom and rotate the canvas, which stays under both pinches |
| Pinch with the other hand alone | Move it up or down to change the brush size                     |
| Both palms open, hold 1 s       | Ask to clear the canvas (thumbs up clears, fist cancels)        |

- **Radial menu:** opens at your fingertip and stays on screen. Pen, Colour (12 swatches), Redo,
  Size (six presets), Canvas (zoom, fit, reset, clear, AR mode, layers: new layer or switch
  layer; in AR mode freeze/resume instead of the view items), Tools (every other tool), Undo,
  Eraser.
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

Replay and timelapse · settings and calibration wizard · performance panel. Each item is scheduled in [ROADMAP.md](ROADMAP.md).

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

### Layers, saving and export

Open the **Layers** tab of the side panel. `+` adds a layer above the highlighted one, which is
where new strokes go. Click a layer to make it active and double-click it (or use the Name
field) to rename it. The eye hides a layer and the padlock locks it; the opacity slider, the
arrows and the bin below the list change the highlighted layer. If you try to draw on a locked
or hidden layer, a notice on the canvas offers to unlock or show it.

Drawings save themselves: click the name in the top bar to rename one, and watch the status
beside it (_Saving…_, _Saved_). `Ctrl+S` saves at once. The folder button (`Ctrl+O`) lists your
drawings; there you can start a new one, reopen or delete one, and import a project file. The
download button (`Ctrl+Shift+E`) exports the visible layers as PNG, transparent PNG or SVG, or
the whole drawing as an editable `.aircanvas.json` project file. Drawings live in this browser
profile only: export a project file as a backup or to move a drawing to another computer.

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

### AR mode

Click **AR** in the top bar (or press `A`). The camera starts if it is off, and your camera image
fills the canvas area, mirrored like the preview. Draw over it with the mouse or with your hands:
in AR mode the hand cursor sits exactly on your fingertip in the image. The view is fixed to the
image (no zooming or panning); **Canvas** brings back your canvas view. The **AR camera** section
of the inspector sets the video opacity and shows the hand skeleton. **Freeze** (`Shift+F`, the
chip at the top left, or the gesture menu) holds the current image so you can keep drawing over
a still; frozen images are kept in memory only and never saved. The export dialog then offers
**Camera and drawing** and **Drawing only**.

Ink in AR mode is anchored to the screen, not to the scene: if you move the camera, the image
moves under your drawing.

### 3D mode

Click **3D** in the top bar (or press `D`). The first time, the 3D renderer loads (a second or
less). Drag with the left button to draw: the stroke goes onto the **drawing plane**, shown as a
grid patch around the 3D cursor, with a dashed line down to the ground to show the height. Hold
`Shift` and scroll, or press `PgUp`/`PgDn`, to push the plane farther or pull it nearer; the
**Depth** value in the status bar and the slider in Properties show where it is.

Depth is easiest to judge from the side. To draw a box, for example: press `1` for the Front
view and draw the front face, push the depth back (say to +3) and draw the back face, then press
`3` for the Right view and draw the connecting edges. Press `5` (Three-quarter), right-drag to
orbit, or press `T` to set the drawing turning on a turntable. Holding the pointer still while
changing the depth draws a line straight into the screen.

The tools in 3D are Pen, Marker, Eraser (it removes whole strokes) and Orbit. With hand tracking,
pinch to draw, make a fist to orbit, pinch with both hands to pan, zoom and turn, and pinch with
your other hand and move it up or down to change the depth. **Export** offers a **GLB** model
(1 unit = 10 cm), PNG views and the project file.

### Smart shapes

Turn on **Suggest shapes** in the Properties tab. Draw a rough circle, rectangle, triangle,
polygon or straight line; when it is recognised, a dashed preview and a chip appear. Press
`Enter`, click **Convert** or hold a thumbs up to replace your stroke with the clean shape (undo
brings your stroke back). Press `Esc`, click **Keep**, or just keep drawing to leave it as it
is. **Sensitivity** decides how rough a shape may be.

### Keyboard shortcuts

| Action                                | Windows / Linux                  | macOS              |
| ------------------------------------- | -------------------------------- | ------------------ |
| Select / Hand                         | `V` / `H`                        | same               |
| Pen / Pencil / Marker / Highlighter   | `P` / `N` / `M` / `I`            | same               |
| Eraser                                | `E`                              | same               |
| Line / Rectangle / Ellipse            | `L` / `R` / `O`                  | same               |
| Pan with any tool                     | hold `Space`, or middle-drag     | same               |
| Decrease / increase size              | `[` / `]`                        | same               |
| Undo                                  | `Ctrl+Z`                         | `⌘Z`               |
| Redo                                  | `Ctrl+Shift+Z` or `Ctrl+Y`       | `⌘⇧Z` or `⌘Y`      |
| Select all                            | `Ctrl+A`                         | `⌘A`               |
| Delete selection                      | `Delete` / `Backspace`           | `⌫`                |
| Nudge selection (Shift: 10 px)        | arrow keys                       | same               |
| Clear canvas (confirms)               | `Ctrl+Delete` / `Ctrl+Backspace` | `⌘⌫`               |
| Save now                              | `Ctrl+S`                         | `⌘S`               |
| Drawings (new, open, import)          | `Ctrl+O`                         | `⌘O`               |
| Export                                | `Ctrl+Shift+E`                   | `⌘⇧E`              |
| Cancel current action, or deselect    | `Esc`                            | `Esc`              |
| Zoom in / out                         | `Ctrl+=` / `Ctrl+-`              | `⌘=` / `⌘-`        |
| Zoom at cursor                        | `Ctrl` + wheel, or pinch         | `⌘` + wheel        |
| Rotate canvas 15°                     | `,` / `.`, or `Alt` + wheel      | same / `⌥` + wheel |
| Reset view (100%, no rotation)        | `Ctrl+0`                         | `⌘0`               |
| Zoom to fit drawing                   | `Shift+1`                        | `⇧1`               |
| Toggle side panel                     | `Ctrl+\`                         | `⌘\`               |
| Start / stop the camera               | `C`                              | same               |
| Canvas / AR mode                      | `A`                              | same               |
| Canvas / 3D mode                      | `D`                              | same               |
| Freeze / resume the camera image (AR) | `Shift+F`                        | `⇧F`               |
| Accept / keep a suggested shape       | `Enter` / `Esc`                  | same               |
| Show / hide the gesture guide         | `G`                              | same               |
| Toggle fullscreen                     | `F`                              | `F`                |
| Shortcut reference                    | `?`                              | `?`                |

While drawing a shape, hold `Shift` to constrain it and `Alt` (`⌥`) to draw from the centre.

In 3D mode the same keys undo, redo, clear, export, zoom (`Ctrl` `=`/`-`), reset (`Ctrl+0`),
fit (`Shift+1`) and turn the view (`,` `.`), and these are added:

| Action (3D mode)                         | Keys                                  |
| ---------------------------------------- | ------------------------------------- |
| Pen / Marker / Eraser / Orbit            | `P` / `M` / `E` / `H`                 |
| Drawing plane farther / nearer           | `PgUp` / `PgDn`, or `Shift` + wheel   |
| Front / Right / Top / Three-quarter view | `1` / `3` / `7` / `5` (row or numpad) |
| Turntable on / off                       | `T`                                   |
| Orbit / pan                              | right-drag / middle-drag              |
| Zoom / turn around the vertical axis     | wheel / `Alt` + wheel                 |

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
  Pointer -- "committed stroke" --> Shapes["Shape suggestions<br/>recogniser · preview"]
  HandInput -- "committed stroke" --> Shapes
  Shapes -- "convert (undoable)" --> Engine
  Camera -- "video" --> AR["AR mode<br/>backdrop · freeze · view lock"]
  AR --> View
  Pointer --> Spatial["3D mode<br/>orbit camera · drawing plane · 3D engine"]
  HandInput --> Spatial
  Spatial -- "lazy-loaded" --> Three["Three.js renderer<br/>tubes · grid · cursor · GLB export"]
  Spatial -- "changes" --> Projects
  Engine["Drawing engine<br/>layers · document · commands · history · selection"] -- "change events" --> Renderer["Canvas renderer<br/>background · layer caches · previews · overlays"]
  Engine -- "changes" --> Projects["Project manager<br/>autosave · recovery · export"]
  Projects <--> DB[("IndexedDB")]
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
| Rendering | Canvas 2D: three layer caches, adaptive re-rasterisation under view transforms     |
| 3D        | Three.js 0.187 (plain, lazy-loaded), GLB via `GLTFExporter`                        |
| Storage   | IndexedDB (drawings, thumbnails); versioned JSON project format; SVG/PNG export    |
| Tooling   | Vite 8, ESLint 10 (type-aware), Prettier, Vitest 5, Testing Library, jsdom         |
| CI        | GitHub Actions on Ubuntu and Windows                                               |
| Tracking  | MediaPipe Tasks Vision 1.4 (WASM / WebGL) in a Web Worker, local model and runtime |
| Planned   | Optional Python lab                                                                |

### Project structure

```
src/
  app/         Composition root, engine/project/tracking contexts, shortcut table, hand menu
  math/        Vectors, affine and similarity transforms, bounds, polygons, seeded PRNG
  view/        View-transform operations: zoom/rotate at anchor, fit, adaptive grid spacing
  engine/      Layers and strokes, brushes, shapes, hit testing, commands, history, selection
  render/      Canvas renderer, layer compositing, background/grid, paths, pencil texture,
               HiDPI sizing
  recognition/ Shape recognition: fits, classifier, suggestions, synthetic strokes, benchmark
  ar/          AR mode: frame geometry, view lock, freeze, composite export
  spatial/     3D mode: orbit camera, drawing plane, 3D document and engine, sessions, input,
               thumbnail; three/ holds the Three.js renderer, tube meshes and GLB export
  project/     Project format and validation, IndexedDB storage, autosave and recovery,
               PNG/SVG export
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
  components/  UI: layout, canvas, inspector, layers, project, dialogs, primitives
  hooks/       Fullscreen, keyboard shortcuts, draft inputs, saving on page hide/close
  test/        Test setup, canvas stub, fake camera and worker, synthetic and real hand fixtures
docs/          Technical documentation; benchmarks/ holds generated results
scripts/       setup-model.mjs (model download with checksum), bench-filters.mjs and
               bench-shapes.mjs (generated benchmarks)
vite/          Vite plugin serving the MediaPipe WASM runtime locally
```

## Development

| Script                  | Purpose                                                             |
| ----------------------- | ------------------------------------------------------------------- |
| `npm run dev`           | Start the dev server with hot reload                                |
| `npm run setup:model`   | Download and verify the hand model                                  |
| `npm run bench:filters` | Regenerate the synthetic filter benchmark (`-- --check` to verify)  |
| `npm run bench:shapes`  | Regenerate the shape-recognition benchmark (`-- --check` to verify) |
| `npm test`              | Run the test suite once                                             |
| `npm run test:watch`    | Run tests in watch mode                                             |
| `npm run check`         | Typecheck, lint, format check and tests                             |
| `npm run build`         | Typecheck and build to `dist/`                                      |
| `npm run format`        | Format all files with Prettier                                      |

## Documentation

- [Architecture](docs/architecture.md): system design, tracking decision record, module boundaries
- [Drawing engine](docs/drawing-engine.md): data model and layers, coordinate systems and view
  transform, smoothing, hit testing, compositing, layer caches
- [Projects, storage and export](docs/project-format.md): file format, validation and
  migrations, autosave and recovery, PNG and SVG export
- [Computer vision](docs/computer-vision.md): camera, frame pipeline, landmarks, hand model,
  identity, metrics, privacy, assets and licences, recording format, Windows troubleshooting
- [Signal processing](docs/signal-processing.md): filters with derivations, Catmull-Rom and
  corners, RDP, benchmark methodology and caveats ([generated results](docs/benchmarks/filter-benchmark.md))
- [Gesture recognition](docs/gesture-recognition.md): features, classifier, hysteresis, state
  machine and timing, tracking loss, mirror mapping and interaction region, limitations
- [Shape recognition](docs/shape-recognition.md): fits, classifier, thresholds, suggestion UI,
  limitations ([generated results](docs/benchmarks/shape-recognition.md))
- [AR mode](docs/ar-mode.md): screen anchoring, frame geometry and view lock, hands in AR,
  freeze, export
- [Spatial drawing](docs/spatial-drawing.md): 3D scene, drawing plane and depth control, tubes,
  camera, hands in 3D, GLB export, limitations
- [Testing](docs/testing.md): strategy, stubs, real-browser verification log
- [Roadmap](ROADMAP.md): iteration plan and progress

## Privacy

Webcam frames are processed in your browser and never uploaded; AirCanvas has no server. The
MediaPipe library contains a usage-metrics logger (it sends usage information, not images, to
Google about once a minute); AirCanvas blocks it inside the tracking worker and with a
`connect-src 'self'` Content-Security-Policy, and shows the number of blocked requests in the
panel. Landmark recordings are saved only when you choose to, and contain coordinates, not images.
Drawings are stored in your browser's IndexedDB and leave it only when you export them.
In AR mode, frozen camera images stay in memory and are never saved; a camera image is written to
a file only when you choose the **Camera and drawing** export.
Details: [docs/computer-vision.md](docs/computer-vision.md#privacy).

## Known limitations (iteration 9)

- **3D mode is untested with a physical webcam and a real GPU.** It was verified in headless
  Chromium with software WebGL (SwiftShader), with the mouse and with synthetic hand recordings.
  The frame rate with large scenes has not been measured. Depth is never measured from the
  hand: it is set explicitly, and judging it needs a second view (there are no shadows).
- In 3D, strokes cannot be selected, moved or recoloured, the eraser removes whole strokes, and
  there are no layers or shapes. GLB files were checked by parsing them, not yet in Blender or
  another viewer.

- **AR mode is screen-anchored.** Ink stays where it was drawn on the screen; nothing tracks
  the scene, so if the camera moves the image moves under the drawing. AR mode has been tried
  only with Chromium's fake camera (still photos), **not with a physical webcam**, so the delay
  between the live video and the hand cursor is unmeasured.
- **Smart shapes were tuned on synthetic strokes.** The thresholds come from generated strokes
  with controlled wobble ([results](docs/benchmarks/shape-recognition.md)); they have not been
  measured on a corpus of real mouse, pen or hand-drawn shapes. Suggestions are off by default
  and never applied without confirmation. Stars, arrows and other concave outlines are not
  recognised, and a very rough rectangle may be offered as a quadrilateral.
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
- Drawings are stored in this browser profile only. Browsers may delete site data under storage
  pressure, and clearing site data deletes them: export a project file to keep a backup.
- Two tabs editing the same drawing overwrite each other's saves (the last save wins).
- The undo history is not saved: after a reload or reopening a drawing, earlier steps cannot be
  undone. Hiding and locking layers are not undo steps.
- SVG export: the pencil's grain becomes flat colour, and highlighters use CSS blend modes,
  which some vector editors ignore. Exported SVGs were checked in Chromium only.
- While strokes are being dragged, they are drawn above all layers until released.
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
