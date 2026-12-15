# AirCanvas

**Draw beyond the screen.**

AirCanvas is a real-time drawing studio for the browser, built to be controlled with your hands
through an ordinary webcam. Everything runs locally: no accounts, no cloud inference, no paid
APIs and no GPU required, and webcam frames never leave your machine.

[![CI](https://github.com/Dragontory/AirCanvas/actions/workflows/ci.yml/badge.svg)](https://github.com/Dragontory/AirCanvas/actions/workflows/ci.yml)

> **Project status: version 1.0, all 11 planned iterations complete.** A full 2D drawing studio
> (mouse, pen, touch; layers; autosave; PNG, SVG and project export), local **two-hand tracking**
> with gestures for drawing, erasing, panning, menus, zoom and clearing, an **AR mode** over the
> live camera, a **3D mode** with GLB export, **replay and timelapse video**, persistent
> **settings** with a **calibration wizard**, a **developer performance panel** with in-app
> benchmarks, and an optional **Python lab** for offline analysis.
>
> **How it was verified:** 926 automated tests and 45 lab tests; scripted runs of the production
> build in headless Chromium, with Chromium's fake camera (still photographs of hands, a test
> pattern) and synthetic landmark recordings standing in for a webcam; and a clean install,
> test run, build and launch **on Windows**. It has **not yet been used with a physical webcam**:
> gesture thresholds, smoothing and performance on real cameras and GPUs are unverified. See
> [Known limitations](#known-limitations) and [docs/testing.md](docs/testing.md).

| Mouse drawing                                                                                                                                                                        | Hand gestures (synthetic landmarks)                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ![Drawing with the mouse: a white wave, a coral loop and an amber sun with rays appear stroke by stroke, then an undo and a redo](docs/images/demo-mouse-drawing.gif)                | ![Hand control from a synthetic landmark recording: a pinch draws a white stroke, the open-palm radial menu switches the colour to coral, a second stroke is drawn, then both hands pinch and spread to zoom and rotate the canvas, the brush size changes, both palms and a thumbs up clear the canvas, and the menu's undo brings the strokes back. The camera preview shows the two synthetic hand skeletons](docs/images/demo-gestures-synthetic.gif) |
| **3D mode**                                                                                                                                                                          | **Replay**                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ![3D mode: three coloured rings at increasing depth and a yellow wave between them, orbited step by step around the vertical axis over a ground grid](docs/images/demo-3d-orbit.gif) | ![The replay player rebuilding the bundled example drawing "Harbour at dusk" stroke by stroke at 4× speed](docs/images/demo-replay.gif)                                                                                                                                                                                                                                                                                                                   |

<sub>Recorded from the production build in headless Chromium (software WebGL), frame by frame with
Playwright, and labelled in each GIF. The gesture GIF plays a **generated** landmark recording
through the real tracking pipeline; it is not a webcam capture. The 3D GIF orbits in fixed
right-drag steps because the software renderer was too slow to film the turntable live. More
screenshots are in [docs/images](docs/images).</sub>

## Features

### Drawing studio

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

### Hand tracking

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

### Cursor smoothing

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

### Hands-free drawing

| Gesture     | How                              | Action                                                      |
| ----------- | -------------------------------- | ----------------------------------------------------------- |
| Point       | Index finger up                  | Move the cursor                                             |
| Pinch       | Thumb and index together         | Draw, or press with the current tool (shapes, select, hand) |
| Two fingers | Index and middle up, hold 200 ms | Erase, with the eraser's size and mode                      |
| Fist        | Close your hand, hold 120 ms     | Grab and pan the canvas                                     |
| Open palm   | All fingers up, held still 0.7 s | Open the radial menu: point at an item, pinch to choose     |
| Thumbs up   | Thumb up, fingers folded, hold   | Confirm (clearing the canvas), or accept a suggested shape  |
| Fist        | (while asked to confirm)         | Cancel                                                      |

### Radial menu and two hands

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

### Replay, settings and calibration

- **Replay:** watch how a drawing was made (`Shift+R`), stroke by stroke at the speed it was
  drawn, including undo and redo, erasing, moves, shape conversions and layer changes, each with
  a short caption. Play and pause, restart, scrub, 0.5×–16× speed, **skip idle time**, an
  optional cursor and a progress readout. Replay runs on its own copy and never changes the
  drawing. The edit history it needs is saved with the drawing (project format version 4);
  older drawings replay their strokes in drawing order.
- **Timelapse video:** record the replay as a 15 s, 30 s or 1 min WebM (or MP4, depending on the
  browser) video at 720p or 1080p with the browser's own `MediaRecorder`. Recording runs in real
  time and can be cancelled.
- **Example drawing:** **Drawings → Open example** opens _Harbour at dusk_, a small drawing whose
  history includes every kind of replayed change, so you can try replay straight after cloning.
- **Settings** (`Ctrl+,` or the gear): theme (dark, light or system), camera, resolution, mirror,
  tracking sensitivity, landmark visibility, drawing hand, pinch threshold, hold durations,
  drawing region, smoothing, the performance panel and single-key shortcuts. All settings are
  **saved in this browser** and restored next time; **Reset to defaults** is one click.
- **Calibration wizard** (optional, skippable, repeatable): camera position, open hand, pinch,
  release, comfortable drawing area, then a cursor test. It measures your pinch and your reach
  and shows the result before you save it. Offered once when the camera first starts.
- **Graceful camera errors:** a blocked, missing, busy or unplugged camera, or a browser without
  camera support, gets a plain explanation and a **Try again** (also inside the wizard).

### Performance panel and benchmarks

- **Developer performance panel** (`Shift+P`, or Settings → General): camera, hand detection
  and canvas frame rates, inference, gesture-processing and render times, dropped frames,
  frame → hands and capture → hands times, an estimated processing latency, stroke and point
  counts and the JavaScript heap. Every value has a written definition in the panel, timings
  are medians and 95th percentiles, unmeasured values show a dash, and **Copy as Markdown**
  exports a report. The latency estimate is labelled as processing only, not end-to-end.
- **Rendering benchmark** (from the panel or Settings): four fixed scenes drawn by the real
  renderer on a separate canvas (live pen and pencil strokes over 1,500 strokes, erasing, and
  zooming over 6,000 strokes), with frame rates, render-time percentiles and cache rebuilds.
- **CPU benchmark** (`npm run bench:cpu`): the hand pipeline per frame, shape recognition,
  saving and opening a 5,000-stroke project, and replay seeking, timed in Node.
- **Measured results**, the environment they were measured in, and what was not measured:
  [docs/performance.md](docs/performance.md).

### Python lab (optional)

- **Extract** hand landmarks from video files or images with MediaPipe's Python package and the
  same model, into the app's recording format, which the app plays back.
- **Evaluate** the app's cursor filters on a recording (roughness, lag, plots of the fingertip
  and pinch ratio). The filters and hand measurements are NumPy ports **checked against values
  computed by the app's TypeScript code**.
- Typed (mypy strict), linted (ruff) and tested (pytest), with a CI job. Not needed to use the
  app. Details: [lab/README.md](lab/README.md).

## Quick start

**Requirements:** [Node.js](https://nodejs.org/) **22.22.2 or newer** (22 LTS), 24.15 or newer,
or 26 and later, with the npm it includes (the test tools set this minimum, and installs stop
with an engine error on older versions); a current desktop browser (Chrome or Edge: the app was
tested in Chromium; Firefox and Safari have not been tried); and a webcam for hand tracking.

### Windows (PowerShell)

```powershell
git clone https://github.com/Dragontory/AirCanvas.git
cd AirCanvas
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1 -Start
```

`scripts\setup.ps1` checks Node.js and npm, runs `npm ci`, downloads and verifies the hand model,
and with `-Start` launches the app. `-CheckOnly` only checks the prerequisites, `-SkipModel`
skips the model, and `-WithLab` (plus `-WithMediaPipe`) also sets up the Python lab in
`lab\.venv`. The same by hand:

```powershell
npm ci
npm run setup:model
npm run dev
```

### macOS / Linux / WSL

```bash
git clone https://github.com/Dragontory/AirCanvas.git
cd AirCanvas
bash scripts/setup.sh --start      # or: npm ci && npm run setup:model && npm run dev
```

Then open the URL Vite prints (normally <http://localhost:5173>).

`npm run setup:model` downloads the 7.8 MB MediaPipe hand model once and verifies its SHA-256
checksum (the binary is not committed). After that everything works offline. Drawing works without
the model; only hand tracking needs it. Behind a proxy, download the URL in
`src/tracking/modelManifest.json` with a browser and run `npm run setup:model -- --from <file>`.

To build and serve an optimised production bundle (faster, and what the measurements used):

```bash
npm run build
npm run preview      # http://localhost:4173
```

### From clone to drawing with your hands

1. Run the setup above and open the app. Draw with the mouse to check the canvas.
2. Press `C` (or the camera button) and allow camera access. Your hands appear with a skeleton in
   the preview window.
3. Accept the one-minute **calibration** offer (or later: Settings → Calibration).
4. Hold up your index finger to move the ring cursor; **pinch** thumb and index to draw.
5. Press `G` for the gesture guide, `A` for AR mode, `D` for 3D mode and `Shift+R` to replay.

A 90-second walkthrough for showing it to others: [docs/demo.md](docs/demo.md).

## Usage

Draw by clicking and dragging on the canvas with a mouse, pen or finger. Pick a tool from the
left rail, then adjust its size, opacity and colour in the inspector on the right. The inspector
also holds the canvas background and grid settings. Scroll to pan, hold Ctrl (⌘ on macOS) and
scroll to zoom, and hold Alt and scroll to rotate. The zoom and rotation controls sit at the
bottom right.

### Drawing modes

| Mode   | Switch                        | What you draw on                                                 | Exports                                                       |
| ------ | ----------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------- |
| Canvas | **Canvas** (or `A`/`D` again) | an infinite 2D canvas with layers, zoom, pan and rotation        | PNG, transparent PNG, SVG, project                            |
| AR     | **AR** or `A`                 | the live, mirrored camera image (screen-anchored ink, freezable) | camera-and-drawing PNG, transparent drawing PNG, SVG, project |
| 3D     | **3D** or `D`                 | a drawing plane in a 3D scene, at a depth you choose             | GLB model, PNG of the view (opaque or transparent), project   |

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

### Replay and timelapse

Click the replay button in the top bar (**Replay drawing**, `Shift+R`) in Canvas or AR mode. The
replay fills the window and starts playing. `Space` plays and pauses, `Home` restarts, `End`
jumps to the end and `←` `→` skip 5 seconds; drag the scrubber to go anywhere. **Skip idle time**
shortens every pause to half a second, and **Show cursor** shows where the pen was. `Esc` or the
back arrow returns to your drawing, unchanged.

**Export video…** records the replay as a video file: choose the length and size and press
**Record video**. Recording happens in real time (a 30-second video takes 30 seconds), and the
file is downloaded when it finishes. To try it without drawing, open **Drawings** (`Ctrl+O`) →
**Open example**. Details: [docs/replay.md](docs/replay.md).

### Settings and calibration

Open **Settings** with the gear in the top bar or `Ctrl+,`. **General** holds the theme, the
performance panel, the rendering benchmark and **Reset to defaults…**; **Camera & tracking** and **Hands & gestures**
hold the same controls as the side panel's Hand tracking tab; **Keyboard** can turn off
single-key shortcuts (useful with speech input or if keys trigger by accident; shortcuts with
`Ctrl`/`⌘` keep working). Every change is saved in this browser at once.

The **calibration wizard** (Settings → Calibration, or **Calibrate for my hand…** in the Gestures
section) takes about a minute with the camera on: position yourself, show an open hand, pinch,
let go, trace your comfortable area with your index finger, then point at five targets. Each step
can be skipped, and the whole wizard too. At the end it shows the drawing hand, the pinch
threshold and the drawing region it measured; **Save calibration** applies them, and they can
still be changed by hand. Hand input does not draw while the wizard is open.

### Smart shapes

Turn on **Suggest shapes** in the Properties tab. Draw a rough circle, rectangle, triangle,
polygon or straight line; when it is recognised, a dashed preview and a chip appear. Press
`Enter`, click **Convert** or hold a thumbs up to replace your stroke with the clean shape (undo
brings your stroke back). Press `Esc`, click **Keep**, or just keep drawing to leave it as it
is. **Sensitivity** decides how rough a shape may be.

### Performance panel

Press `Shift+P` (or Settings → General → **Performance panel**). The panel sits at the top left
of the canvas; collapse it with its chevron or hide it with ×. Start the camera to fill in the
tracking values. **How each value is measured** lists the definitions, **Copy as Markdown**
copies a report, and **Rendering benchmark…** runs the four benchmark scenes (keep the tab
visible while it runs, about 17 seconds). Strokes cannot be started under the panel, so hide
it while drawing in that corner.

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
| Replay drawing (Canvas / AR)          | `Shift+R`                        | `⇧R`               |
| Settings                              | `Ctrl+,`                         | `⌘,`               |
| Show / hide the performance panel     | `Shift+P`                        | `⇧P`               |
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

In the replay player: `Space` play/pause, `Home` restart, `End` end, `←` / `→` 5 seconds back or
forward, `Esc` close. Single-key shortcuts (those without `Ctrl`/`⌘`/`Alt`) can be switched off
in Settings → Keyboard.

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
streaming, and exactly one owner of the camera. The reasoning, including why a Python/FastAPI
backend was considered and rejected, is in [docs/architecture.md](docs/architecture.md).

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
  Engine -- "timeline" --> Replay["Replay<br/>player · timelapse recorder"]
  Projects <--> DB[("IndexedDB")]
  View --> Renderer
  Engine -- "discrete snapshots" --> UI["React UI"]
  Store["Editor store<br/>tool · colour · canvas · panels"] --> Pointer
  Store --> UI
  Store --> Renderer
  Settings["Settings store<br/>localStorage"] --> Session
  Session -- "timings" --> Perf["Performance panel<br/>rates · timings · counts"]
  Renderer -- "frame times" --> Perf
  Three -- "frame times" --> Perf
  Session -.->|"landmark recordings (JSON)"| Lab["Python lab (offline)<br/>extract · evaluate · plots"]
```

### Tech stack

| Area      | Technology                                                                           |
| --------- | ------------------------------------------------------------------------------------ |
| UI        | React 19, TypeScript 6 (strict), Tailwind CSS 4, Lucide icons, Inter (bundled)       |
| State     | Zustand 5 (UI state) + framework-free drawing engine (document state)                |
| Rendering | Canvas 2D: three layer caches, adaptive re-rasterisation under view transforms       |
| 3D        | Three.js 0.187 (plain, lazy-loaded), GLB via `GLTFExporter`                          |
| Tracking  | MediaPipe Tasks Vision 1.4 (WASM / WebGL) in a Web Worker, local model and runtime   |
| Storage   | IndexedDB (drawings), localStorage (settings); versioned JSON project format         |
| Export    | PNG, SVG, GLB, project JSON; timelapse video via the browser's `MediaRecorder`       |
| Tooling   | Vite 8, ESLint 10 (type-aware), Prettier, Vitest 5, Testing Library, jsdom           |
| Lab       | Python 3.11+, NumPy, Matplotlib, MediaPipe and OpenCV (optional); pytest, ruff, mypy |
| CI        | GitHub Actions: app on Ubuntu and Windows, lab on Ubuntu and Windows                 |

### Project structure

```
src/
  app/         Composition root, engine/project/tracking contexts, shortcut table, hand menu
  math/        Vectors, affine and similarity transforms, bounds, polygons, seeded PRNG
  view/        View-transform operations: zoom/rotate at anchor, fit, adaptive grid spacing
  engine/      Layers and strokes, brushes, shapes, hit testing, commands, history, selection
  render/      Canvas renderer, layer compositing, background/grid, paths, pencil texture,
               HiDPI sizing
  replay/      Replay script and player, replay surface, timelapse recording, example drawing
  settings/    App settings store, persisted settings record, localStorage persistence, theme
  calibration/ Calibration wizard state machine and measurements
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
  perf/        Frame monitor, metric definitions and reports, rendering and CPU benchmarks
  state/       Zustand editor and view stores, tool model, palette, pointer readout
  components/  UI: layout, canvas, inspector, layers, project, dialogs, replay, settings,
               tracking, spatial, perf, primitives
  hooks/       Fullscreen, keyboard shortcuts, draft inputs, saving on page hide/close
  test/        Test setup, canvas stub, fake camera and worker, synthetic and real hand
               fixtures, reference data for the lab
lab/           Optional Python lab: aircanvas_lab package, tests, pinned requirements
docs/          Technical documentation; benchmarks/ holds generated results, images/ screenshots
scripts/       setup.ps1 / setup.sh (one-step setup), setup-model.mjs (model download with
               checksum), bench-*.mjs (benchmarks), make-example.mjs (example drawing),
               make-lab-reference.mjs (lab reference data)
public/        examples/ holds the generated example drawing; models/ receives the hand model
vite/          Vite plugin serving the MediaPipe WASM runtime locally
```

## Configuration

Almost everything is configured in the app, in **Settings** (`Ctrl+,`): theme, camera and
resolution, mirroring, tracking sensitivity and inference device, landmarks, drawing hand,
pinch threshold, hold durations, drawing region, smoothing, the performance panel and
single-key shortcuts. Settings are stored in this browser's `localStorage` under
`aircanvas:settings` (**Reset to defaults…** clears them); drawings are stored in IndexedDB
(database `aircanvas`). Nothing is configured through environment variables.

| What                    | Where                                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Hand model file and URL | `src/tracking/modelManifest.json` (pinned size and SHA-256); `npm run setup:model -- --from <file>` installs a downloaded copy  |
| Tracker defaults        | `src/tracking/protocol.ts` (`DEFAULT_TRACKER_OPTIONS`: two hands, confidences 0.5)                                              |
| Gesture thresholds      | `src/gestures/settings.ts` and `src/gestures/classifier.ts` (initial values; users adjust them in the app)                      |
| Smoothing ranges        | `src/signal/smoothing.ts` (`SMOOTHING_RANGES`, tuned with `npm run bench:filters`)                                              |
| Dev server port         | `npm run dev -- --port 3000`; the camera needs `localhost` or HTTPS, so avoid `--host` on a network address without HTTPS       |
| Content Security Policy | `vite.config.ts` sets `connect-src 'self'` for the dev and preview servers; set the same header if you host the build elsewhere |

## Development

| Script                  | Purpose                                                              |
| ----------------------- | -------------------------------------------------------------------- |
| `npm run dev`           | Start the dev server with hot reload                                 |
| `npm run setup:model`   | Download and verify the hand model                                   |
| `npm run check`         | Typecheck, lint, format check and tests: the full local quality gate |
| `npm test`              | Run the test suite once (`npm run test:watch` to watch)              |
| `npm run build`         | Typecheck and build to `dist/` (`npm run preview` serves it)         |
| `npm run format`        | Format all files with Prettier                                       |
| `npm run bench:filters` | Regenerate the synthetic filter benchmark (`-- --check` to verify)   |
| `npm run bench:shapes`  | Regenerate the shape-recognition benchmark (`-- --check` to verify)  |
| `npm run bench:cpu`     | Time the CPU hot paths on this machine (`-- --print` to only print)  |
| `npm run example`       | Regenerate the bundled example drawing (`-- --check` to verify)      |
| `npm run lab:reference` | Regenerate the lab's reference data (`-- --check` to verify)         |

## Testing

```bash
npm run check        # typecheck + lint + format check + 926 tests (Vitest, jsdom)
npm run build        # production build
cd lab && pytest     # optional Python lab: 39 core tests (+6 with MediaPipe and photos)
```

- **Unit and integration tests** cover the math, drawing engine, renderer (with a recording
  canvas stub), project format and storage, filters, hand model, gestures (with real MediaPipe
  landmarks from five photographs and synthetic hands), the tracking session with a fake
  worker and camera, AR, 3D, replay, settings, calibration, the performance panel and the
  benchmarks' logic, and the full app (React Testing Library).
- **Generated files are checked against their generators**: the filter and shape benchmarks,
  the example drawing and the lab's reference data fail the test suite when out of date.
- **Real-browser checks** of the production build were run in headless Chromium with
  Playwright scripts kept outside the repository; the fake camera and synthetic landmark
  recordings stood in for a webcam. Each iteration's results, including defects they found,
  are logged in [docs/testing.md](docs/testing.md).
- **CI** runs the static checks, the tests and the build on Ubuntu and Windows, and the lab's
  checks on both.

## Performance

Measured on one machine (WSL2 on an Intel Core i9-12900HK laptop, headless Chromium with software
WebGL, Chromium's fake camera, CPU inference). Full method, definitions and caveats:
[docs/performance.md](docs/performance.md).

| Measure                                           | Result                        |
| ------------------------------------------------- | ----------------------------- |
| Canvas frame rate in the rendering benchmark      | 59.5–60.2 fps (display limit) |
| Render time per frame, live stroke over 1,500     | 0.1–0.2 ms median, 0.3 ms p95 |
| Render time per frame, zoom/pan over 6,000        | 0.1 ms median, ≤ 0.3 ms p95   |
| Hand detection rate (CPU delegate, 30 fps camera) | 10–15 fps                     |
| MediaPipe inference per frame (CPU, WebAssembly)  | 54–70 ms median               |
| Gesture processing per result                     | 0.2 ms median                 |
| Estimated processing latency (not end-to-end)     | 73–96 ms median               |
| Main-thread heap over 3 min, camera on            | 7.2 → 7.7 MB                  |

Rendering met the 30 fps target with a wide margin; hand detection did not on the software CPU
path, which is why camera frames are dropped instead of queued. Physical webcams, real GPUs,
Windows browsers and end-to-end latency have **not** been measured: use `Shift+P`, the
rendering benchmark and `npm run bench:cpu` on your machine.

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
- [Replay and timelapse](docs/replay.md): the edit timeline, replay timing and idle skipping,
  playing without touching the drawing, timeline storage, timelapse video, the example drawing
- [Performance](docs/performance.md): design for real time, metric definitions, benchmarks,
  measured results and targets ([CPU timing](docs/benchmarks/cpu-timing.md))
- [Python lab](lab/README.md): landmark extraction, filter evaluation, tests
- [Demo walkthrough](docs/demo.md): a 90-second script
- [Testing](docs/testing.md): strategy, stubs, real-browser verification log
- [Roadmap](ROADMAP.md): iteration plan, progress and decision log

## Privacy

Webcam frames are processed in your browser and never uploaded; AirCanvas has no server. The
MediaPipe library contains a usage-metrics logger (it sends usage information, not images, to
Google about once a minute); AirCanvas blocks it inside the tracking worker and with a
`connect-src 'self'` Content-Security-Policy, and shows the number of blocked requests in the
panel. Landmark recordings are saved only when you choose to, and contain coordinates, not images.
Drawings are stored in your browser's IndexedDB and leave it only when you export them.
Settings (including the calibration result and the chosen camera's per-site id) are kept in
`localStorage`. The optional Python lab also runs offline; it reads video files you give it and
writes landmark coordinates only. Timelapse videos are made from the drawing, never from the camera.
In AR mode, frozen camera images stay in memory and are never saved; a camera image is written to
a file only when you choose the **Camera and drawing** export.
Details: [docs/computer-vision.md](docs/computer-vision.md#8-privacy).

## Known limitations

- **No physical webcam has been used yet.** Hand tracking, gestures, AR, 3D hand input and
  calibration were verified with real MediaPipe output for five photographs, Chromium's fake
  camera (still photographs and a test pattern) and synthetic landmark recordings. Gesture
  thresholds, the smoothing presets and the calibration's measurements may need adjusting with
  real hands, lighting and cameras.
- **Performance was measured in one environment only** (headless Chromium on WSL2, software
  WebGL, CPU inference; see [docs/performance.md](docs/performance.md)). Real GPUs, Windows
  browsers, end-to-end latency, 3D frame rates and long sessions are unmeasured.
- **On Windows**, a clean copy was installed with `scripts/setup.ps1`, tested (`npm run check`),
  built and launched with Windows Chrome; drawing and hand tracking were not exercised there.
- The **performance panel** covers the top-left corner of the canvas while it is shown.
- The **Python lab's video extraction** was tried on clips made from a still photograph, not on
  a real video of a moving hand, and the lab was run on Linux only.
- **Timelapse videos have no seek index.** `MediaRecorder` WebM files play from start to end
  but some players cannot seek in them or show their length; remux with
  `ffmpeg -i in.webm -c copy out.webm` if needed. Recording runs in real time, and was checked in
  Chromium only. The video's frame rate depends on the machine keeping up.
- Replay covers the 2D drawing. The 3D scene, view changes and tool choices are not replayed.
  Drawings saved in project format 3 or older replay their strokes in drawing order, without their
  erasing, undo or layer changes.
- The light theme changes the app's interface, not drawings: a drawing's own background stays as
  chosen.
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
- Drawings are stored in this browser profile only. Browsers may delete site data under storage
  pressure, and clearing site data deletes them: export a project file to keep a backup.
- Two tabs editing the same drawing overwrite each other's saves (the last save wins).
- The undo history is not saved: after a reload or reopening a drawing, earlier steps cannot be
  undone (replay still shows them). Hiding and locking layers are not undo steps.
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

- **`npm ci` fails with `EBADENGINE`:** your Node.js is older than the test tools need. Install
  the current Node.js LTS (22.22.2 or newer) from <https://nodejs.org/> and open a new terminal;
  `node --version` shows what you have. `scripts/setup.ps1 -CheckOnly` checks this for you.
- **PowerShell says running scripts is disabled:** run the setup script as shown
  (`powershell -ExecutionPolicy Bypass -File scripts\setup.ps1`), or run
  `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, or use `npm.cmd` instead of `npm`.
- **The model download fails** (proxy or firewall): download the URL in
  `src/tracking/modelManifest.json` with a browser, then `npm run setup:model -- --from <file>`.
- **Port 5173 is already in use:** Vite picks the next free port automatically; use the URL it prints.
- **The camera works but the cursor lags:** open the performance panel (`Shift+P`). If _Hand
  detection_ is far below _Camera_, inference is the bottleneck: try **Inference: GPU** (Hand
  tracking → Hand tracker), a lower resolution, or closing other heavy tabs.
- **Camera or tracking problems:** see the
  [Windows troubleshooting table](docs/computer-vision.md#windows-troubleshooting).
- **Python lab:** see [lab/README.md](lab/README.md#install) (MediaPipe wheels, `libgles2` on
  minimal Linux).

## Future improvements

- Testing with physical webcams on a range of Windows laptops, and tuning the gesture
  thresholds and smoothing presets on recordings of real hands.
- End-to-end latency measurement (a high-speed camera filming the hand and the screen).
- World-anchored AR (tracking the scene so ink stays on objects when the camera moves).
- Selecting, transforming and recolouring 3D strokes; layers in 3D; replay of the 3D scene.
- Scaling, rotating and recolouring selections in 2D; two-finger touch gestures.
- A corpus of real hand-drawn shapes for the shape recogniser.
- Saving the undo history with the drawing.
- Firefox and Safari verification, including timelapse MP4 in Safari.

## License

No license has been chosen yet. Until one is added, all rights are reserved by the author.
