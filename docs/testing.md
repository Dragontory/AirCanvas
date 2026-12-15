# Testing

## Commands

```bash
npm test              # run all tests once (Vitest)
npm run test:watch    # watch mode
npm run check         # typecheck + lint + format check + tests (the full local quality gate)
npm run build         # typecheck + production build
npm run bench:filters # regenerate docs/benchmarks/filter-benchmark.md (-- --check to verify)
npm run bench:shapes  # regenerate docs/benchmarks/shape-recognition.md (-- --check to verify)
npm run bench:cpu     # time the CPU hot paths, write docs/benchmarks/cpu-timing.md (-- --print)
npm run lab:reference # regenerate lab/tests/data/reference.json (-- --check to verify)

cd lab && pytest      # the optional Python lab (see lab/README.md); ruff check . && mypy
```

## Strategy

| Layer          | Tooling                                                | What is verified                                                                                                                                                                                                                                         |
| -------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pure logic     | Vitest                                                 | Matrix/similarity maths, view operations, geometry, shapes, brushes, colour, shortcuts, stores                                                                                                                                                           |
| Property-style | Vitest + seeded PRNG (`mulberry32`)                    | Random round-trips, 10,000-step drift checks, reversed operation sequences                                                                                                                                                                               |
| Engine         | Vitest                                                 | Document batch ops, commands, layers, selection, transient move/erase, snapshot semantics                                                                                                                                                                |
| Rendering      | Vitest + recording canvas stub + fake timers           | Draw-call sequences, transform matrices, adaptive rebake policy, layer caches, overlays, HiDPI sizing                                                                                                                                                    |
| Input          | Vitest + jsdom `PointerEvent` / `WheelEvent`           | Coordinate mapping through the view, sessions per tool, wheel, modifiers, Escape, the shared input lock                                                                                                                                                  |
| Gestures       | Vitest + real fixtures + scripted synthetic sequences  | Classifier priorities and invariance, state-machine timing and loss handling, two-hand coordination, region and two-point transform maths, radial-menu targeting; sequences played through the real session and hand input controller onto a real engine |
| Hand model     | Vitest + synthetic hands + **real MediaPipe output**   | Joint angles, extension, palm normal/facing, pinch, identity assignment, recording format                                                                                                                                                                |
| Signal         | Vitest + seeded synthetic signals                      | Filter maths (step response, lag formulas, frame-rate independence, isotropy), spline and corner properties, RDP tolerance, incremental = batch conditioning, benchmark metrics and report freshness                                                     |
| Tracking       | Vitest + fake camera, fake worker, manual clock        | Camera errors and fallbacks, worker init/verify/fallback, latest-frame-wins, stalls, metrics, playback                                                                                                                                                   |
| Recognition    | Vitest + seeded synthetic strokes                      | Least-squares and moment fits, every shape kind over sizes, rotations and noise, irregular strokes never recognised, geometry accuracy, snapping, sensitivity nesting, suggestion lifecycle, benchmark freshness                                         |
| 3D             | Vitest + a fake `SpatialRenderer` (jsdom has no WebGL) | Camera and plane maths, ray tests, 3D engine and history, pointer/wheel/hand input, tube geometry and GLB structure (`GLTFExporter` needs no WebGL), format v3; the app with a fake renderer                                                             |
| Projects       | Vitest + `MemoryProjectStorage` + fake timers          | Format round trips and validation, migrations, autosave timing, recovery, storage failures, PNG/SVG export                                                                                                                                               |
| UI integration | Testing Library + user-event                           | Drawing, shapes, selection, view controls, Space-pan, background, eraser modes, dialogs, layers, drawings, export, camera preview, tracking panel, recording                                                                                             |
| Static         | `tsc` (strict), ESLint (type-aware), Prettier          | Types, hooks rules, consistent style                                                                                                                                                                                                                     |

Test files sit next to the code they test (`*.test.ts` / `*.test.tsx`). Shared helpers live in
`src/test/`:

- `setup.ts` installs jest-dom matchers, a `ResizeObserver` stub (jsdom has no layout engine) and
  the canvas stub.
- `canvasStub.ts` gives every `<canvas>` a **recording 2D context**. jsdom does not implement the
  Canvas API, so the stub records method calls and stores property writes. Rendering code then runs
  unmodified, and tests can assert on draw-call sequences, for example that a live eraser is
  previewed with a single composited `drawImage` rather than painted on top.
- `fixtures.ts` builds deterministic strokes, sample sequences and id generators.
- `syntheticHand.ts` builds anatomically plausible 21-landmark hands (image and world
  coordinates) from per-finger curl angles, rotations, position, scale and pinch gap, so hand-model
  and identity tests can state exactly what they feed in.
- `fakeMedia.ts` fakes `navigator.mediaDevices`: permission denial, arbitrary `DOMException`s,
  held requests (to test races), hidden labels before permission, `devicechange` and track `ended`.
- `gestureFixtures.ts` names synthetic poses (point, pinch, loose pinch, two fingers, fist, open
  palm, thumbs up, three) and builds **scripted gesture sequences**: steps of a pose held for a
  duration while the wrist moves, `null` steps for tracking gaps, low-confidence steps and an
  optional second hand. `gesturePlayback.ts` turns a sequence into a landmark recording and plays
  it through a real `HandTrackingSession` with a manual clock, frame by frame.
- `fakeTracking.ts` provides a fake tracking worker (answers `init` and frames, or holds them),
  a manually driven frame source and clock, and `fakeTrackingEnvironment()` that wires them into a
  real `HandTrackingSession`. The App integration tests render the real UI on top of it.
- `fixtures/landmarks/*.json` are **real** MediaPipe Hand Landmarker results for five MediaPipe
  test photos, captured through AirCanvas's own pipeline in Chromium
  ([provenance](../src/test/fixtures/landmarks/README.md)). Tests assert on interpreted results
  (which fingers are extended, palm orientation, hand count), not on raw coordinates.

Randomised tests use the seeded `mulberry32` generator from `src/math/random.ts`, so every run
tests the same cases and any failure reproduces exactly.

## Edge cases covered

- Pointer cancelled mid-stroke, listeners detached mid-stroke, secondary pointers during a stroke.
- Undo while a stroke is in progress (commit-then-undo, redo restores it).
- Clearing an empty canvas (rejected), clearing and restoring paint order.
- 1,000-stroke histories, history limits dropping old entries while keeping their effect.
- Shortcuts while typing in text fields (suppressed), auto-repeat (only for repeatable actions).
- Insecure contexts without `crypto.randomUUID` (UUID fallback).
- Invalid device pixel ratios and oversized displays (backing-store cap).
- Singular matrices (rejected), zoom clamping at both limits, rotation wrap-around after a full turn.
- Non-contiguous deletes restored in exact order; moves undone/redone 1,000 times without drift.
- Escape during a stroke, a move or a marquee; undo requested mid-drag; clicks that are not drags.
- Fast eraser sweeps (path sampled between events), eraser strokes never selectable.
- Pencil texture when `CanvasPattern` is unavailable (falls back to a flat colour).
- Camera: permission denied, no camera, camera busy, insecure context, no `mediaDevices`, a
  remembered device that disappeared (falls back to the default), a stream that arrives after a
  newer request (stopped), unplugging mid-session, device-list changes.
- Tracker: model missing, wrong size, wrong checksum, GPU delegate
  failing at start or at run time (falls back to the CPU with a reason), software-rendered WebGL
  (Auto skips the GPU), non-increasing timestamps, bitmaps closed on every path, a newer `init`
  superseding a slow one, messages from a terminated worker ignored, stalled frames abandoned.
- Hands: crossing paths, MediaPipe reporting hands in swapped order, brief dropouts and expiry,
  handedness flicker vs a persistent change, a large jump treated as a new hand; finger and palm
  measures unchanged by hand rotation and size.
- Recordings: every malformed field reported with its path (for example
  `frames[1].hands[0]: landmarks must be 63 numbers`), the frame cap, playback looping.
- Rate meter at very low rates (below one event per window) and timing history reset after a
  delegate change.
- Filters: repeated and out-of-order timestamps, irregular intervals (5–125 ms), restarts after a
  gap, after time going backwards and after a settings change, a hand reappearing mid-motion.
- Curves: coincident control points, duplicate samples, one- and two-sample strokes, unevenly
  spaced samples (the uniform Catmull-Rom loop), jitter-sized segments not treated as corners,
  50,000-point RDP input.
- A stale benchmark report: the test suite fails if `docs/benchmarks/filter-benchmark.md` no
  longer matches the code.
- Gestures: a fist whose pinch ratio is below the pinch threshold (real fixture), an upside-down
  thumbs up, the extension dead band, a single-frame pinch, a pinch held across the engage
  threshold, gestures changing every frame, passing through two fingers on the way to an open
  palm, a pinch already formed when the hand appears or hand control is switched on, tracking
  gaps of 67, 300 and 700 ms mid-stroke, low-confidence frames, tracking stopping mid-stroke, two
  hands crossing, the controlling hand leaving, the mouse holding the canvas while a pinch starts,
  10 fps tracking.
- Two hands: the second pinch arriving before, just after (< 300 ms) or well after the first;
  either hand releasing first; one hand lost for 250 ms (resume) and 800 ms (end); hands crossing
  mid-transform; pinches closer than the minimum span; zoom at its limits; the dominant hand
  appearing mid-stroke (no role switch); both palms open (never the menu); a waving open palm
  (no menu); the pinch that chose a menu item still held when the menu closes; the hand leaving
  with the menu open; an empty canvas on a clear request.
- Layers: deleting the last or a locked layer (refused), deleting a layer with strokes and undoing
  it (strokes back at their original indices), clearing with a locked layer, drawing on a locked
  or hidden layer, locking or hiding a layer with selected strokes or with a stroke in progress,
  switching layers mid-stroke, undo removing the active layer, 32-layer limit, opacity-slider
  steps merged but never across an undo.
- Projects: files that are not JSON, not objects, another format, a hand-tracking recording, a
  newer version, a missing migration step; duplicate ids, strokes on missing layers, empty or
  over-long sample arrays, out-of-range values, unknown brushes, invalid shapes; a broken layer
  not cascading into its strokes; over-limit stroke counts; 5,000-stroke histories; unknown
  properties (ignored); names with characters Windows forbids in file names.
- Storage: a save failing (quota) and succeeding on retry, edits arriving while a save is in
  flight, a damaged stored record, no IndexedDB at all, a restore finishing after the user has
  started drawing, deleting the open drawing, an untouched new drawing (never stored).
- Export: nothing visible (images refused), hidden layers, exports larger than the browser canvas
  limits (scale reduced), XML special characters in names.

## Automated tests vs. real-browser verification

Automated tests run in **jsdom**, which has no rendering. They prove logic and draw-call
behaviour, not pixels. At the end of each iteration the app is also exercised in a real browser.
This table records what was checked and how.

| Iteration | Environment                                                                                | Verified                                                                                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1         | Headless Chromium (Playwright 1.66) against `npm run dev`, WSL2                            | Workspace renders; pen/marker/highlighter draw (pixel alpha sampled); eraser clears pixels and undo restores them; clear + undo; ink survives resize; 2× DPR backing store; no console errors |
| 2         | Headless Chromium (Playwright 1.66) against `npm run dev`, WSL2                            | See the iteration 2 log below                                                                                                                                                                 |
| 3         | Headless Chromium (Playwright 1.66), **fake camera** from still photos, WSL2               | See the iteration 3 log below. **No physical webcam was used.**                                                                                                                               |
| 4         | Headless Chromium (Playwright 1.66), synthetic recording + fake camera, WSL2               | See the iteration 4 log below. **No physical webcam was used.**                                                                                                                               |
| 5         | Headless Chromium (Playwright 1.66), synthetic gesture recording, WSL2                     | See the iteration 5 log below. **No physical webcam was used.**                                                                                                                               |
| 6         | Headless Chromium (Playwright 1.66), synthetic two-hand recording, WSL2                    | See the iteration 6 log below. **No physical webcam was used.**                                                                                                                               |
| 7         | Headless Chromium (Playwright 1.66), mouse input, real IndexedDB, WSL2                     | See the iteration 7 log below. Hand input not involved.                                                                                                                                       |
| 8         | Headless Chromium (Playwright 1.66), mouse input + **fake camera** from still photos, WSL2 | See the iteration 8 log below. **No physical webcam was used.**                                                                                                                               |

### Iteration 2 log (pixels read back with `getImageData`)

- **Ctrl + wheel zoom** at (300, 200) reached 232%. The ink under the anchor stayed there, and a
  stroke point 80 px to the right of it appeared at 80·s px. A pixel off the line was background.
- **Ctrl + 0** restored 100% with the ink back in place.
- **Space + drag** set the hand tool while held and moved the ink by exactly the drag offset.
  **Middle-button drag** moved it back.
- **`.` twice** showed the "Rotation 30°" indicator, and clicking it reset the rotation.
- **Pencil vs pen**, same colour and size, at DPR 2: the pen's red channel was constant (1
  distinct value over 100 px), while the pencil's ranged from 94 to 212 (69 distinct values).
- **Shapes:**
  - Shift + rectangle produced a square (ink on the right and bottom edges at the expected
    coordinates).
  - Alt + Shift ellipse was centred on the press point.
  - The undo label read "Undo draw shape".
- **Selection:**
  - Clicking a stroke gave "1 selected".
  - Dragging moved the ink (old location became background, new location inked), with an
    "Undo move" label.
  - Delete removed it, and Ctrl + Z restored it.
  - A marquee selected exactly the 2 shapes it touched, and Escape cleared the selection.
- **Stroke eraser** removed one whole stroke (5 → 4) with the label "Undo erase strokes".
- **Backgrounds:** the empty pixel was `[22, 23, 27, 255]` on dark, `[247, 247, 244, 255]` on
  light, and `[0, 0, 0, 0]` on transparent.
- **Zoom to fit** set 117% for the test drawing.
- **Console:** no errors. The only warning was Chromium's `willReadFrequently` hint, caused by the
  test harness's own repeated `getImageData` calls.

**Not verified in a real browser in this iteration:**

- the transformed-bitmap path for documents whose rebuild exceeds 6 ms (covered by unit tests
  only);
- trackpad pinch and real pen or touch hardware;
- Windows Chrome/Edge specifically: the checks ran in Linux headless Chromium under WSL2;
- that Ctrl + `=`/`-` is kept from the browser's page zoom on Windows. The handler calls
  `preventDefault`, which Chromium honours, but this was not observed on Windows.

### Iteration 3 log

Three kinds of evidence, kept separate:

**A. Automated tests (jsdom, no camera, no model).** 409 tests pass, including the five
real-landmark fixtures. They prove the logic, not live tracking quality.

**B. Real MediaPipe in Chromium with a fake camera.** Chromium was started with
`--use-fake-device-for-media-stream --use-file-for-fake-video-capture=<photo>.mjpeg`, so a still
photo (MediaPipe's Apache-2.0 test images) arrived through `getUserMedia` like a webcam and went
through the real pipeline: `<video>` → `ImageBitmap` → worker → MediaPipe WASM. Results:

- **Assets:** the dev server served the WASM runtime byte-identical to the npm package (its
  SHA-256 matches the hash embedded in the loader) and the model at 7,819,105 bytes. An unknown
  `/mediapipe/` file returns 404. The CSP header is present on the page and the worker script.
- **Tracking:** `right_hands.jpg` gave two hands, ids #1 and #2, both "Right" (scores 0.92–0.96),
  palm facing −0.82 to −0.89 (backs to camera), all fingers extended, palm size about 6.9 cm. The
  other photos gave the expected extended fingers (thumb only, index only, index + middle, none)
  with palm facing +0.81 to +0.97.
- **Delegates:** Auto detected SwiftShader and chose the CPU, and the panel said why. Measured
  inference p50/p95 of 69.6/75.3 ms on the CPU vs 556/2998 ms with the GPU forced (software
  WebGL). See [computer-vision.md](computer-vision.md#measured-in-iteration-3-not-representative-of-real-hardware).
  These numbers describe this virtual environment only.
- **Latest frame wins:** with inference slower than the camera, 60–80% of frames were dropped and
  counted, and the latency stayed bounded (frame → hands p95 79 ms on the CPU).
- **Preview:** the overlay drew both skeletons. Mirrored and unmirrored positions of hand #1
  summed to 0.998 of the width. With the preview hidden, the camera stayed at 30 fps and tracking
  continued. Landmark numbers render when enabled.
- **Recording:** 6 s produced 60 frames of two hands (format, version, frame size and tracker
  metadata present); "Stop and save" downloaded it; loading it played back with 2 hands.
- **Keyboard:** `C` stopped the camera and removed the hidden tracking `<video>`.
- **Privacy:** after 65 s of tracking the panel showed 1 blocked request to
  `https://odml.pa.googleapis.com/v1/log`; Playwright observed no request leaving the origin.
- **Console:** only MediaPipe's own log lines (for example "Created TensorFlow Lite XNNPACK
  delegate for CPU", printed with `console.error` by the library), no application errors.
- **Model setup script:** `--check` with the model missing exits 1; `--from` installs a verified
  copy; re-running skips a verified copy; a corrupted 1,000-byte file was replaced by a fresh
  download that verified.

**C. Physical webcam: not verified.** Real-camera behaviour (frame timing, motion blur, lighting,
Windows drivers and permission prompts, hardware GPU performance, unplugging a USB camera) still
needs a manual check on Windows. Suggested checklist:

1. `npm run setup:model`, `npm run dev`, open <http://localhost:5173> in Chrome or Edge.
2. Press `C`; allow the camera; check the preview is mirrored and both hands get skeletons.
3. Hand tracking tab: note the tracker line (GPU or CPU) and the Performance figures; try
   Inference GPU vs CPU.
4. Cross your hands, hide one behind your back for under and over a second; check the ids.
5. Pinch thumb and index: the dashed link appears and the pinch ratio drops.
6. Record 10 s, save, stop the camera, play the file back.
7. Hide the preview and check the status bar still reports tracking.
8. Unplug a USB camera (or open it in another app) and check the error message and Try again.
9. Leave it running for over a minute and check "External requests blocked" counts up.

### Iteration 4 log

**A. Automated tests (jsdom, no camera).** 466 tests pass (57 new). They cover:

- the filters: EMA step response, frame-rate independence and the exact ramp-lag formula; One
  Euro jitter reduction, speed-dependent lag, isotropy, speed from raw samples, seeding and
  timestamps; Kalman zero lag at constant velocity, stability with irregular intervals, and resets;
- centripetal Catmull-Rom (interpolation, no loop where the uniform variant loops), corners, and
  RDP (the tolerance guarantee on random strokes, forced keeps);
- the stroke conditioner (passes through every sample, spacing, incremental output = batch
  output, sharp corners);
- the presets, the per-hand cursor tracker (restarts, trails, aspect ratio), the session, the
  overlay trails (on/off, mirrored) and the Smoothing UI;
- the benchmark: metric unit tests, the expected trade-offs between filters, and the committed
  report matching a fresh render.

`npm run bench:filters -- --check` reports the file up to date (0.9 s).

**B. Real application in headless Chromium (1440×860, `npm run dev`).**

- **Defaults:** the Smoothing section shows One Euro and "Min cutoff 0.67 Hz · β 20.0 · speed
  cutoff 1.5 Hz".
- **Synthetic recording:** a 150-frame landmark recording was generated with the app's own
  `LandmarkRecorder`: a synthetic hand tracing a figure eight, with σ = 0.003 H of noise. It is
  not committed. Loaded with **Recording file**, it played back through the live pipeline, and the
  preview drew the raw dots and the filtered curve.
- **Filter switching:** switching filters and moving the slider changed the readout ("Time
  constant 180 ms" for EMA at 100%, "Acceleration noise 0.0010 H²/s³ …" for Kalman at 100%).
  **Off** hid the slider and showed "Raw landmark positions".
- **Screenshots, inspected by eye:** with One Euro the filtered curve covered the raw dots; with
  Kalman it swung outside them at the turns (the overshoot the benchmark predicts).
- **Trails off:** turning trails off removed the trail pixels. White pixels fell from 324 to 182
  and hand-colour pixels from 3,863 to 2,269; what remained was the skeleton.
- **Fake camera:** with the iteration 3 still photo `pointing_up.jpg`, real MediaPipe on the CPU
  tracked one hand at 10 fps, and the filtered-cursor ring sat on the index fingertip.
- **Errors and privacy:** no page errors, and no requests left the origin.

**C. Physical webcam: not verified.** The presets were tuned on synthetic noise only; see
[signal-processing.md](signal-processing.md#caveats). Suggested checklist:

1. Start the camera; open Hand tracking → Smoothing; keep **Show cursor trails** on.
2. Hold the index finger still. The white dots scatter, and the coloured ring should stay steady.
   Compare Off, EMA, One Euro and Kalman.
3. Draw quick circles and a zigzag in the air. With One Euro the curve should stay close behind
   the dots; EMA trails visibly; Kalman overshoots corners.
4. Move the strength slider from 0% to 100% and watch the jitter/lag trade-off.
5. Hide the hand for more than a quarter of a second and bring it back elsewhere. No line should
   join the old and new positions.
6. Optionally record a still hand and some fast strokes (Recording → Record) to retune the
   presets later.

### Iteration 5 log

**A. Automated tests (jsdom, no camera).** 539 tests pass (73 new). They cover:

- the classifier on all five real MediaPipe fixtures and on every synthetic pose; invariance to
  hand size, distance and handedness; pinch hysteresis; the dead band;
- the state machine, frame by frame at 30 fps (and 10 fps): confirmation and back-dating, holds
  and their progress, release debounce, switch cooldown, rapid switching, every tracking-loss
  case, re-arming, resets, and the label never contradicting the state;
- the interaction region (corner mapping, uniform scale, clamping, mirroring);
- the session (control per frame, hand control on and off, threshold changes, two hands
  crossing, controller hand-over, centre on hand);
- the hand input controller on a real engine: strokes start where the pinch started and are
  densified; the release hook is dropped; pixel and whole-stroke erasing; fist panning; loss
  splitting strokes; re-arming; committing when tracking stops; a rectangle drawn by pinching;
  the mouse lock;
- the cursor layer and the preview (region box, debounced gesture label);
- the UI: a pinch drawing a stroke through the whole app (status bar "Drawing · Pinch", then
  "1 stroke"), the Gestures section, the gesture guide (button, `G`, close) and hand cards.

The pointer-input tests from iterations 1–2 passed unchanged after the tool sessions were moved
out of `canvasInput.ts`.

**B. Real application in headless Chromium (1440×860, `npm run dev`).** A 228-frame (7.6 s)
landmark recording was generated with the app's `LandmarkRecorder` from a scripted sequence:

1. point, then pinch along a wave;
2. point, then pinch along a straight line;
3. two fingers held and swept down;
4. a fist moved up and to the side;
5. an open palm.

It is not committed. Loaded with **Recording file**, it played through the live pipeline:

- **States**, sampled from the status bar every 40 ms: Hovering · Point → Drawing · Pinch →
  Hovering · Point → Drawing · Pinch → Hovering · Point → Hovering · Two fingers → Erasing · Two
  fingers → Hovering · Point → Panning · Fist → Hovering · Open palm.
- **Label fix.** The first run also showed "Drawing · Point" and "Hovering · Fist" for a frame or
  two: the 80 ms label debounce lagged the state. The label now snaps to the gesture behind each
  transition, which removed both (and a test now covers it).
- **Result:** 3 strokes at the end of the first pass (wave, line, eraser stroke).
- **Screenshots, inspected by eye:** both strokes were smooth. The eraser cut a gap in the line.
  The fist moved the whole drawing with the hand (up and to the left). The preview showed the
  dashed region box and "#1 R · Pinch". The Gestures readout showed "Pinch 0.11 / on < 0.35,
  off > 0.49".
- **Start tick:** zooming in showed a ~2 px tick at the start of the second stroke. The script
  stops the hand dead at the instant the pinch starts, and the One Euro filter is still settling
  then. It is documented as a limitation.
- **Cursor layer:** drawn while the hand is in view (143 opaque pixels). Empty after **Stop
  playback**.
- **Gesture guide:** opened with `G`.
- **Errors and privacy:** no page errors. No requests left the origin. The only console message
  was a `getImageData` performance hint caused by the test driver's own pixel readback.

The screenshot in the README (`docs/images/workspace-iteration-5.png`) is from this run. It shows
synthetic playback, not a camera.

**C. Physical webcam: not verified.** No gesture has been performed in front of a real camera.
The pinch thresholds in particular are unmeasured on real pinches (see
[gesture-recognition.md](gesture-recognition.md#13-limitations-and-what-is-not-yet-verified)).
Suggested checklist (Windows, Chrome or Edge, a well-lit room):

1. Start the camera. Open Hand tracking → Gestures and check that **Hand control** is on. Press
   `G` for the guide.
2. Hold up your index finger. The ring cursor should follow it like a mirror, and the status bar
   should read "Hovering · Point".
3. Pinch thumb and index and draw a circle. The stroke should start where the pinch closed, stay
   round, and end without a hook when you open your fingers. Watch the live **Pinch** ratio: note
   your typical values when pinched and when open, and adjust **Pinch sensitivity** if needed.
4. Pinch slowly and hold the fingers almost touching. It should not flicker between drawing and
   hovering.
5. Hold up two fingers. The progress arc should fill (200 ms), then erasing starts. Flick
   through two fingers on the way to an open hand: nothing should be erased.
6. Make a fist and move it. The canvas should follow the hand. Opening the fist ends the pan.
7. While drawing, move the hand out of view and back in. No line should join the two positions.
   After more than half a second, the hand needs a fresh pinch.
8. Show both hands, then cross them while drawing. The stroke should stay with the first hand.
9. Try **Reach** and **Centre on my hand**. The dashed box in the preview should move, and the
   whole canvas should stay reachable without stretching.
10. Draw with the mouse while pinching. The mouse stroke should not be interrupted ("Mouse in
    use").

### Iteration 6 log

**A. Automated tests (jsdom, no camera).** 598 tests pass (59 more than iteration 5; one session
test was rewritten for dominant-hand roles). New coverage:

- **similarity-transform maths** (`twoPointView`): identity, both pinch points pinned, pan, the
  rotation dead zone (continuous, no snap), rotation off, zoom clamping about the midpoint, the
  minimum span, and **no drift**: after 10,000 random frames, returning the hands restores the
  starting view;
- the per-hand machine's bindings, still menu hold, answer holds, back-dated selection, hold
  restart on rebinding, and `abandon` with latching;
- the coordinator: dominant-hand roles (left-handed too), no role switch mid-stroke, transform
  start in either order, the 300 ms grace cancel, release latching, **one-hand dropout** (freeze,
  resume, timeout), brush-size adjustment, menu (still vs moving palm), two-palm clear without
  the menu, menu and confirm modes, dismissal when the hand leaves;
- the radial menu: layout, edge clamping, direction targeting with hysteresis, choosing what was
  targeted at the pinch start, keep-open items, nested levels and back, idle timeout; and the
  app's menu tree (tools, sizes, colours, undo/redo, view);
- the hand input controller with two hands on a real engine: the transform keeps the canvas
  pinned to the pinches and draws nothing, a fresh stroke is discarded when the second hand
  joins, an older one is kept, **hands crossing** keep one uninterrupted transform, brush size,
  the menu chosen by hand (and the choosing pinch never draws), dismissal on hand loss, clear
  confirmed by thumbs up, cancelled by fist, and "nothing to clear";
- the UI: the menu opened by palm and used with the mouse (including a submenu and Escape), the
  clear prompt answered by mouse, and the new Gestures settings.

**B. Real application in headless Chromium (1440×860, `npm run dev`).** A 465-frame (15.5 s)
two-hand landmark recording was generated from a scripted sequence with the app's
`LandmarkRecorder` (not committed) and played through the live pipeline. Status-bar states,
sampled every 30 ms:

1. a pen stroke ("Drawing · Pinch", 1 stroke);
2. an open palm held still: the menu opened about 700 ms later ("Menu · Open palm", 8 items);
3. pointing up-right highlighted **Colour**, a pinch opened the 12-colour submenu, pointing
   down-right highlighted **Coral**, and a pinch chose it and closed the menu;
4. the next pinch was blocked until re-formed ("Hovering · Pinch"), then drew a coral stroke
   (2 strokes);
5. both hands pinching and spreading: "Two-hand transform · Pinch"; the view zoomed and turned
   (10°); no stroke was added;
6. the left hand pinching and rising alone: "Brush size · Point"; the pen went from 4 to 6 px;
7. both palms open: after about 1.1 s the "Clear the canvas?" card appeared, with no menu; a
   held thumbs up cleared the canvas (0 strokes);
8. an open palm again: the menu; pointing left highlighted **Undo**, and a pinch restored both
   strokes with the menu still open; pointing back to the centre ("Close") and pinching closed
   it.

The first run used a script that aimed at Ink instead of Coral (image x units are wider than y
units); the menu correctly chose what was highlighted. Screenshots were inspected by eye: the
menu ring, highlight and caption; the dashed line between the hands during the transform; the
brush ring with "Brush size 5 px"; the confirmation card with pointer cursors for both hands.
One defect was found and fixed: the empty-canvas hint showed through under the menu caption.
There were no page errors, and no requests left the origin.

The README screenshot (`docs/images/workspace-iteration-6.png`) is from this run. It shows
synthetic playback, not a camera.

**C. Physical webcam: not verified.** No two-hand gesture, menu or confirmation has been
performed in front of a real camera. Suggested checklist (Windows, Chrome or Edge, both hands in
view):

1. Hold an open palm still. The arc should fill and the menu should open at your fingertip. Wave
   the open hand instead: the menu should not open.
2. Point toward **Colour**, pinch, point toward a colour, pinch. The menu should close. The next
   stroke needs a fresh pinch and uses that colour.
3. Open the menu, choose **Undo** a few times (it stays open), then point at the centre and pinch
   to close it. Open it again and lower your hand out of view: it should close.
4. Pinch with both hands and move them apart, together, and twist. The canvas should stay under
   both pinches. Let go with one hand: nothing should be drawn by the other.
5. Start a stroke and, within a third of a second, pinch with the other hand. The stroke should
   disappear and the transform start. Start a longer stroke first: it should be kept.
6. Pinch with the non-drawing hand only and move it up and down. The brush ring and "Brush size"
   label should follow.
7. Show both open palms for a second. The confirmation should appear (never the menu). Make a
   fist to cancel; repeat and give a thumbs up to clear; undo with the menu or Ctrl+Z.
8. Switch **Drawing hand** to Left and repeat step 2 with the left hand.
9. During a two-hand transform, briefly hide one hand. The canvas should freeze, then continue
   without jumping when the hand returns.

### Iteration 7 log

**A. Automated tests (jsdom).** 703 tests pass (105 more than iteration 6):

| File                                       | Tests | Covers                                                                                                                                                      |
| ------------------------------------------ | ----: | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/project/projectFormat.test.ts`        |    22 | round trips (byte-identical re-serialisation, shapes, 5,000 strokes / 200,000 samples), defaults, every invalid-file case above, migrations, file names     |
| `src/project/projectManager.test.ts`       |    18 | debounce (1 s) and maximum wait (8 s), in-flight edits, failure and retry, recovery, damaged records, new/open/delete, import, export, unsaved-changes flag |
| `src/project/export.test.ts`               |    16 | bounds and margins, raster size limits, background vs transparent, SVG structure, Béziers, arcs, eraser masks, blend modes, escaping                        |
| `src/engine/drawingEngine.layers.test.ts`  |    20 | layer commands with undo/redo, merging, active layer rules, locked and hidden layers, clear, selection pruning, loading                                     |
| `src/engine/document.layers.test.ts`       |     5 | document layer operations and their validation                                                                                                              |
| `src/render/canvasRenderer.layers.test.ts` |     8 | cache groups and their alpha, incremental drawing, opacity without rebuilds, per-cache invalidation, isolation                                              |
| `src/app/App.projects.test.tsx`            |    12 | Layers panel, locked-layer notice, save status, recovery after a remount, Drawings dialog, rejected import, Export dialog                                   |
| `src/app/handMenu.test.ts` (+2)            |     6 | Layers submenu; Clear disabled when every stroke is on a locked layer                                                                                       |
| `src/utils/relativeTime.test.ts`           |     2 | "edited … ago" labels                                                                                                                                       |

The `IndexedDbProjectStorage` adapter is **not unit-tested**: jsdom has no IndexedDB and adding
the `fake-indexeddb` dev dependency was not approved in this session. Part B exercises it with
real IndexedDB.

**B. Real application in headless Chromium (1440×860, `npm run dev`, mouse input).** A
Playwright script drew a scene, used every Layers control, reloaded the page and downloaded every
export. Canvas pixels were read back with `getImageData`; downloaded files were decoded.

1. **Per-layer erasing.** A coral marker band on Layer 1, blue pen strokes on a new layer
   "Waves" crossing it. Over the band, a blue stroke pixel read 78,168,245. After a pixel-eraser
   stroke on Waves along that blue line, the same pixel read 209,94,81: the blue was removed and
   the coral band beneath, on Layer 1, was intact.
2. **Opacity.** Layer 1 at 50%: the band pixel read 116,59,54, the coral blended halfway with
   the background.
3. **Lock.** With Layer 1 locked and active, the canvas notice appeared and a drag drew nothing
   (7 strokes before and after).
4. **Autosave and recovery.** The top bar showed "Saved". After a page reload: name "Harbour
   study", 7 strokes, layers "Waves, 5 strokes" and "Layer 1, 2 strokes, locked", the band pixel
   115,58,53 (50% opacity kept), and the "Restored" message.
5. **PNG 2×:** 1394×864, valid PNG signature, colour type 6 (RGBA), corner pixel 22,23,27 (the
   dark background). **Transparent PNG 1×:** 697×432, corner alpha 0, saved as
   `Harbour study (transparent).png`.
6. **SVG** (4,185 bytes): one eraser mask, layer groups "Layer 1" and "Waves", `opacity="0.5"` on
   Layer 1, the circle as two arcs; loaded as an image in the browser it rendered at 697×432.
7. **Project JSON:** `aircanvas/project` version 1 with 2 layers and 7 strokes. New drawing → 0
   strokes; importing the downloaded file → 7 strokes with the same layers.
8. **Invalid import** (bad layer opacity, unknown brush): the alert listed exactly those 2
   problems.
9. **Drawings dialog:** two entries (the original and the imported copy) with thumbnails. In
   IndexedDB: object stores `files` and `summaries`, 2 summaries with WebP thumbnails.
10. Console: no errors; one Chrome warning about repeated `getImageData` readbacks, caused by
    the verification script's own pixel reads. No request left the origin.

Defects found and fixed during this run:

- Opaque and transparent PNG exports had the same file name, so the second download replaced
  the first. Transparent exports now end in `(transparent).png`.
- A layer rejected for one bad property also produced "refers to a layer that does not exist"
  for each of its strokes. Rejected layers now still register their ids.
- In the screenshots, the lock icon of a locked layer was hard to tell from an unlocked one; it
  is now drawn in the accent colour.

The README screenshot (`docs/images/workspace-iteration-7.png`) is from this run: mouse input in
headless Chromium.

**C. Not verified.**

- Opening exported SVGs in other editors (Inkscape, Illustrator, Figma); only Chromium rendered
  them.
- Storage eviction, a full disk and very large drawings in a real browser (the quota path is
  unit-tested with an injected error).
- Windows browsers: this run used Chromium on WSL2; CI runs the unit tests on Windows.
- Choosing a layer from the gesture menu with a physical webcam (unit-tested; the menu itself
  was verified with synthetic playback in iteration 6).

### Iteration 8 log

**A. Automated tests (jsdom).** 783 tests pass (80 more than iteration 7):

| File                                       | Tests | Covers                                                                                                                                                                                                                                                |
| ------------------------------------------ | ----: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/recognition/fitting.test.ts`          |    13 | resampling, total-least-squares line, Kåsa circle, ellipse from area moments (direction-independent), polygon area and helpers, turning number                                                                                                        |
| `src/recognition/shapeRecognition.test.ts` |    20 | the synthetic corpus (6 kinds × 3 sizes × 4 rotations × 3 noise levels × 3 seeds), irregular strokes, sensitivity nesting, geometry accuracy, snapping (also in a rotated view), overshoot and gaps, direction and speed independence, reject reasons |
| `src/recognition/shapeSuggestions.test.ts` |    11 | offer and accept as one undoable step, every withdrawal trigger, on-screen size limit, rotated view, locked layer, `convertToShape` refusals                                                                                                          |
| `src/recognition/benchmark.test.ts`        |     1 | `docs/benchmarks/shape-recognition.md` matches the generator                                                                                                                                                                                          |
| `src/ar/arFrame.test.ts`, `arMode.test.ts` |    11 | frame and letterbox geometry, the locked view maps the frame onto the image, refits, restore, a drawing view set while locked, freeze store                                                                                                           |
| `src/ar/arExport.test.ts`                  |     5 | composite size and draw order, opacity and mirroring, contain-fit of another aspect, no camera image, SVG cropped to the frame                                                                                                                        |
| `src/app/App.shapes.test.tsx`              |     4 | off by default; suggestion chip, Enter, Convert, Escape, Keep, next stroke, switching off; undo label                                                                                                                                                 |
| `src/app/App.ar.test.tsx`                  |     5 | mode selector starts the camera, backdrop, locked view and status bar, inspector, `A` key, camera-off card, opacity and skeleton, AR export formats                                                                                                   |
| `src/project/projectFormat.test.ts` (+2)   |    24 | polygon round trip, AR mode, invalid polygons and modes, version 1 files                                                                                                                                                                              |
| `src/project/projectManager.test.ts` (+1)  |    19 | mode saved and restored; the canvas view (not the fixed AR view) is saved                                                                                                                                                                             |
| others (+11)                               |       | thumbs-up accept binding (coordinator, hand input), AR image mapping, AR hand-menu items, `A`/`Shift+F` shortcuts, polygon hit testing                                                                                                                |

**B. Real application in headless Chromium (1440×860, `npm run dev`).** Mouse strokes were drawn
with Playwright. For AR mode, Chromium's fake camera played MediaPipe's Apache-2.0 test photos
(`right_hands.jpg`: two open hands; `pointing_up.jpg`: one pointing hand) as MJPEG through
`getUserMedia`, so the real tracking pipeline ran on still images.

1. **Smart shapes (Canvas mode).** With Suggest shapes on, deliberately wobbly mouse strokes
   were offered as: circle (accepted with Enter: undo label "Undo convert to circle"),
   rectangle (accepted with Convert), triangle (Enter), hexagon (kept with Escape: undo label
   stayed "Undo draw stroke"), line (Enter). A partial arc and a sine wave got no suggestion. (A
   scripted spiral started outside the canvas and was never drawn; spirals are covered by the
   unit tests only.) A screenshot showed the converted shapes as exact outlines.
2. **AR mode.** Clicking **AR** started the camera; the video (720×382 from the fake device)
   showed contain-fitted at 1128×598 px, mirrored (`-scale-x-100`), and the status bar showed
   "View fixed to the camera image". The hand cursor sat on the tracked fingertips of the photo.
   Earlier Canvas-mode ink appeared over the image at the AR frame's scale.
3. **Opacity and skeleton.** Video opacity 50% set the backdrop's opacity to 0.5; the skeleton
   overlay lined up with both hands in the image (screenshot in the README).
4. **Freeze.** `Shift+F` showed "Frozen" and a still of 720×382; `Shift+F` again returned to
   "Live".
5. **Exports in AR.** "Camera and drawing": 1280×679 PNG (the frame for the camera's aspect),
   fully opaque, the mirrored still at 50% under the ink, matching the screen. "Drawing only":
   1280×679, 860,018 transparent and 9,102 opaque pixels. SVG: `viewBox="-640 -339.56 1280
679.11"`.
6. **Smart shapes in AR mode** (`pointing_up` feed): a wobbly circle got the "Circle
   recognised" chip; Enter converted it ("Undo convert to circle").
7. **Back to Canvas** with `A`: the backdrop disappeared and the canvas view returned.
8. **Production build** (`vite preview`, the new `vendor` chunk): AR mode and tracking ran
   ("Tracking · 1 hand · 13 fps") with no errors.
9. Console: MediaPipe's own WASM log lines (as in earlier iterations); no application errors. No
   request left the origin.

Not defects, but noted while testing: with the `right_hands` feed both open palms are "held",
which correctly opened the hand clear-confirmation and therefore hid the shape chip (prompts
take precedence). One scripted stroke started on the floating camera preview and drew nothing,
as intended for a window above the canvas.

The README screenshot (`docs/images/workspace-iteration-8.png`) is from this run. The hands are
MediaPipe's test photo played as a fake camera, not a person in front of a webcam.

**C. Not verified.**

- **Physical webcam:** AR mode, freezing, the skeleton overlay and the thumbs-up accept were
  never tried with a real camera or real hands (in particular the real latency between the
  video and the hand cursor in AR).
- **Real hand-drawn strokes:** the recogniser's thresholds are tuned on synthetic strokes; no
  corpus of real mouse or hand-tracked drawings was recorded.
- Windows browsers (this run used Chromium on WSL2; CI runs the unit tests on Windows).
- Front cameras whose resolution changes after start (the frame refit is unit-tested only).

### Iteration 9 log

**A. Automated tests (jsdom).** 859 tests pass (76 more than iteration 8):

| File                                      | Tests | Covers                                                                                                                                                                                          |
| ----------------------------------------- | ----: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/math/vec3.test.ts`                   |     3 | ray–segment distance against a brute-force search on random cases, crossing/point/behind cases, parallel lines                                                                                  |
| `src/spatial/orbitView.test.ts`           |    13 | camera basis (orthonormal, right-handed), projection round trip, orbit direction, clamping and wrapping, pan keeps content under the pointer, presets, fit, two-hand orbit with no drift        |
| `src/spatial/spatialEngine.test.ts`       |    14 | drawing plane (vertical, flat, depth sign, misses, clamp), commit/undo/redo, spacing, snapshot stability, erase and clear as one step, load, ray hits on tubes and single samples, scene bounds |
| `src/spatial/spatialInput.test.ts`        |    13 | tool and size mapping, drawing on the plane, **drawing into the depth** and along the line of sight, orbit/pan buttons, erase, wheel zoom/depth/orbit, Escape, input lock, misses, turntable    |
| `src/spatial/spatialHands.test.ts`        |     6 | synthetic gesture sequences through the real `HandInputController`: pinch draws at the chosen depth, other-hand depth, fist orbit, two-hand zoom, two-finger erase, turntable stops             |
| `src/spatial/three/exportGlb.test.ts`     |     5 | tube radius and caps, single sample, translucency, a **valid GLB** parsed back (one mesh and material per stroke, 0.1 scale), empty scene                                                       |
| `src/spatial/spatialThumbnail.test.ts`    |     3 | empty scene, strokes projected from the saved camera and fitted in the image, a single sample as a dot                                                                                          |
| `src/app/App.spatial.test.tsx`            |     8 | the whole app with a fake renderer: draw/undo separate from 2D, orbit, eraser, keys, switches, clear only the 3D scene, cursor, GLB and PNG export, WebGL failure card, saved v3 with thumbnail |
| `src/app/spatialUi.test.ts`               |     4 | 3D radial menu layout and actions, tools, mode attach (tool fallback, turntable stop), shortcut routing                                                                                         |
| `src/project/projectFormat.test.ts` (+3)  |    27 | 3D rounding round trip, layout, invalid scenes (exact issue list), version 3, v2 files open with an empty scene                                                                                 |
| `src/project/projectManager.test.ts` (+3) |    22 | 3D scene autosaved, restored and reset; turntable saved only when it stops; thumbnail choice                                                                                                    |
| `src/app/shortcuts.test.ts` (+1)          |    18 | `D`, `T`, PgUp/PgDn (repeat), view keys by physical key (row and numpad)                                                                                                                        |

jsdom has no WebGL, so no automated test renders Three.js pixels: the renderer is exercised only
in the browser runs below.

**B. Real application in headless Chromium (1440×860), software WebGL.** WebGL ran on
SwiftShader ("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)"),
not on a GPU. A Playwright script (33 checks) ran against `npm run dev` and again against the
production build (`vite preview`); **33/33 passed on both**.

1. **Lazy loading.** No Three.js chunk was requested in Canvas mode; it loaded on clicking **3D**
   (about 0.45 s on the dev server).
2. **Views and depth.** Keys `1`/`3`/`5`/`7` showed Front, Right, Three-quarter and Top in the
   status bar. Twelve `Shift` + wheel notches gave **Depth +3.00**; PgUp/PgDn stepped by 0.25
   (down to −1.50).
3. **A house drawn with the mouse** (10 strokes): front and back walls in the Front view at
   depths 0 and +3, a door in blue, a coral gable roof, the side edges in the Right view at
   depths ±1.5, the ridge at depth 0. Seen from Three-quarter, Top and an orbited view,
   it reads as a house in 3D (screenshots checked by eye; the README image is from this run).
4. **Line of sight.** With the mouse button held and the pointer still, eight PgUp presses
   drew a stroke whose 9 samples (read from the exported project file) ran from z = 0 to −2
   with x/(11 − z) constant at −0.2909: exactly along the camera ray.
5. **Editing.** `Ctrl+Z` and `Ctrl+Shift+Z` undid and redid the last stroke; right-drag orbit
   changed the view to _Custom view_; **T** set the turntable turning (the view left the Top
   preset); the eraser removed the door (9 strokes), and undo restored it. (That drawing stops
   the turntable is unit-tested, not checked in the browser.)
6. **Exports.** GLB: parsed in the script, 10 meshes in a _Drawing_ node scaled 0.1, POSITION z
   range −3.02…0.02 (the house's depth plus the tube radius), about 294 KB. View PNG at 2×:
   2256×1576. Transparent PNG: 2256×1576 with 3,496,944 fully transparent and 48,820 opaque pixels
   (the opaque PNG has none transparent). Project file: version 3, 11 spatial
   strokes.
7. **Persistence.** After a reload the drawing reopened in 3D with its 10 strokes; Canvas mode
   showed its own (empty) drawing; going back to 3D kept the scene.
8. **Hands (synthetic recording).** A 10.4 s recording of synthetic landmarks (312 frames, two
   hands; no camera) was played back in 3D mode on both builds. The status bar went through
   _Drawing · Pinch_ (stroke 1), _Drawing depth · Point_ while the other hand pinched and rose
   (**Depth +0.90**), stroke 2 at the new depth, _Orbiting · Fist_ (view became _Custom view_),
   _Two-hand transform · Pinch_, and _Menu · Open palm_ with the 3D radial menu (Pen, Colour,
   Redo, Size, Scene, Tools, Undo, Eraser).
9. Console: four ANGLE "GPU stall due to ReadPixels" performance warnings from the PNG
   snapshots; no errors. No request left the origin.

**Defects found by these runs and fixed in this iteration:**

- **Blank white 3D view on the dev server.** React's development double mount disposed the
  first renderer (which forces the WebGL context to be lost) and gave the second the same
  `<canvas>`, whose context could not be recreated ("Cannot read properties of null (reading
  'precision')"). Every renderer now creates its own canvas and removes it on dispose, and a
  lost context shows the WebGL fallback card. Unit tests could not catch this (no WebGL in
  jsdom).
- **Stepped edges when changing depth mid-stroke.** Depth changed in 0.25 steps but a new sample
  was taken only when the mouse moved, so depth edges looked like stairs. The last pointer
  sample is now re-used immediately when the depth changes, and a sample counts as new when
  the depth changed even if the pointer did not move (finding 4 above is the result).
- The status bar showed the 2D eraser's "28 px" size in 3D (the 3D eraser has no size); hidden.
- The opaque view PNG left out the grid and axes; only the transparent one does now.
- The gesture status said _Panning_ and _Brush size_ in 3D; it now says _Orbiting_ and _Drawing
  depth_.

**C. Not verified.**

- **Physical webcam:** drawing in 3D by hand, depth by the second hand, the 3D menu and two-hand
  orbit were tried only with synthetic landmarks.
- **Real GPU:** all rendering ran on SwiftShader; the frame rate with large scenes was not
  measured.
- GLB files in an external viewer (Blender, a glTF viewer): checked by parsing only.
- Windows browsers (this run used Chromium on WSL2; CI runs the unit tests on Windows).

### Iteration 10 log

**A. Automated tests (jsdom).** 911 tests pass (52 more than iteration 9):

| File                                          | Tests | Covers                                                                                                                                                                                                                                    |
| --------------------------------------------- | ----: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/engine/timeline.test.ts`                 |     6 | random editing sessions replayed to the same document **after every operation**, causes incl. undo/redo, moves as offsets, conversions as replacements, drawings without a timeline, folding                                              |
| `src/project/timelineFormat.test.ts`          |     4 | file round trip (causes, ms times, identical re-serialisation), each stroke stored once, damaged or mismatched timelines dropped with a note, version 3 files                                                                             |
| `src/replay/replay.test.ts`                   |     8 | timing and idle skipping, framing bounds, reconstruction of old drawings, **exact rebuild at random seeks**, the original engine never mutated, sample-by-sample preview, cursor, captions                                                |
| `src/replay/exampleDrawing.test.ts`           |     4 | committed example up to date with its generator, opens cleanly, exercises every op kind, replays to the saved drawing, idle skipping shortens it                                                                                          |
| `src/app/App.replay.test.tsx`                 |     5 | Open example (and a 404), the player (scrub, speed, skip idle, keys, Esc), the drawing intact afterwards, `Shift+R` only in 2D, no `MediaRecorder` in jsdom → explanation                                                                 |
| `src/calibration/calibrationRun.test.ts`      |     7 | full walkthrough with measurements, too-alike pinch retry, small-trace retry, skip all, a second hand, threshold and region helpers                                                                                                       |
| `src/settings/settings.test.ts`               |     8 | lenient reading (invalid fields keep defaults; missing, non-JSON or non-object records), restoring into the stores and session, saving once settled and on detach, unavailable or full storage, theme resolution, character-key detection |
| `src/app/App.settings.test.tsx`               |     9 | theme persisted across a remount, `Ctrl+,` and tab keys, single-key switch, performance overlay, reset, offer once, skip to summary, repeatable from Settings, blocked camera + Try again                                                 |
| `src/app/App.gestures.test.tsx` (+1)          |     8 | hand input does not draw while the calibration wizard uses the hands                                                                                                                                                                      |
| `src/project/projectFormat.test.ts` (changed) |    27 | version 4                                                                                                                                                                                                                                 |

`npm run example -- --check`, `npm run bench:filters -- --check` and `npm run bench:shapes --
--check` report their files up to date; `npm run check` and `npm run build` pass.

**B. Real-browser verification.** Production build (`npm run build` + `vite preview`), headless
Chromium 160 (Playwright build) with SwiftShader, 1440×860, driven by Playwright scripts outside the repository.
**No physical webcam was used.** Two kinds of input stood in for one, reported separately:
a **synthetic landmark recording** (generated hand poses played through the real tracking
pipeline via Hand tracking → Recording → Play a recording…) and **Chromium's fake camera**
(`--use-fake-device-for-media-stream`, a moving green test pattern that contains no hand).

_Replay and timelapse_ (17/17 checks, final run):

1. **Open example** imported _Harbour at dusk (example)_ with 18 strokes; the notice pointed to
   Replay.
2. The replay canvas had **0 ink pixels at 0:00**, 92,888 at mid-point and 117,038 at the end
   (pixels differing from the background, read with `getImageData`). Seeking back to the
   mid-point gave **exactly 92,888 again**.
3. **Skip idle time**: 34.2 s replay length, against 75.5 s with it off (the 42 s break capped at
   30 s).
4. At **16×** the replay reached its end (34,200 of 34,200 ms) after 2.14 s of wall time, and Play
   reappeared.
5. Captions seen while playing at 16× (sampled, so not every one is caught): _Rename layer_,
   _Add layer_, _Undo · Draw stroke_, _Move_, _Hide layer_, _Layer opacity_ (an earlier run also
   caught _Erase strokes_).
6. **Export video…** offered **WebM (VP9)**. A 15 s 720p recording showed 24% progress after 4 s
   and downloaded `Harbour at dusk (example) (timelapse).webm` (518 KB) after 16.6 s, with an
   EBML header (`1a45dfa3`).
7. The downloaded file, played back in a `<video>` element frame by frame
   (`requestVideoFrameCallback`), is **1280×720, 16.47 s** long; 419 frames were decoded (493 in
   an earlier run: the count depends on how well the software renderer kept up). The first frame
   has 0 ink pixels, the last 104,357; the last frame was looked at and shows the finished
   harbour.
8. The drawing still had 18 strokes after replay and export.

_Settings and calibration_ (20/20 checks):

1. Dark theme by default. **Light** applied at once (body background `rgb(236, 238, 242)`); the
   light workspace and dialogs were looked at in screenshots.
2. Turned off single-key shortcuts (then `M` did not select the Marker), turned on the
   performance overlay, set Sensitivity to High. After 600 ms the record in `localStorage` was
   653 bytes. **After a reload** all four were restored.
3. **Calibration from the synthetic recording** (17.5 s, 525 frames): steps 1–5 completed by
   themselves at 0.9, 2.6, 4.6, 6.2 and 11.9 s; step 6 (the cursor test) was skipped because the
   recording does not aim at the targets. Summary: drawing hand **Right**, pinch threshold
   **0.40 palm sizes** (pinched 0.11, relaxed 0.97), region **30% reach, centred at 42%, 37%**.
   **Save calibration** changed the stored pinch threshold from 0.35 to 0.397 and the reach from
   0.7 to 0.3, and Settings → Calibration then said "just now".
4. **Fake camera:** when the camera went live, the one-time **calibration offer** appeared;
   **Calibrate** opened the wizard showing the live (test-pattern) image and "Waiting for your
   hand…"; after skipping and reloading, starting the camera again did **not** offer it again.
5. Console: no errors in either run (two MediaPipe "Created TensorFlow Lite XNNPACK delegate"
   info lines, logged at error level by the library). Outgoing requests were not logged in these
   runs.

**Defects found by these runs and fixed in this iteration:**

- **The replay's last 62 ms could not be reached with the scrubber.** Its step is 100 ms and its
  maximum was the exact length (34,162 ms), so the browser snapped the end to 34,100. The
  maximum is now rounded up to a whole step; `App.replay.test.tsx` checks it.
- The speed buttons were squeezed into "0.5×1×2×4×8×16×"; they now have a fixed width.
- The calibration offer's buttons wrapped onto two lines and ran under the camera preview; the
  offer is now a compact card.
- In the cursor test, a finger outside the measured region showed no cursor and the status
  still said "Hold it there…". The cursor now waits at the edge as a hollow ring, and the status
  says the finger is outside the drawing region. Each step also has its own status text.
- The wizard used `performance.now()` for its holds, so a recording played faster than real time
  (as in tests) never completed a hold; it now uses the frames' own timestamps (found by
  `App.gestures.test.tsx`).

**C. Not verified.**

- **Physical webcam:** the wizard with a real hand, its measured thresholds and region on real
  hands, the performance overlay's numbers with a real camera (with the fake camera it shows
  camera and tracking rates on SwiftShader, which says nothing about real hardware).
- Camera **disconnects** during calibration and **permission denial** in a real browser prompt:
  covered by unit tests with a fake `mediaDevices` (`NotAllowedError`), not with a real prompt.
- **Timelapse in other browsers:** Firefox and Safari were not tried; MP4 output (Safari) is
  untested. Seeking in the WebM in external players was not tried.
- The **System** theme following an OS change while open: unit-tested with a fake
  `matchMedia`, not tried in a browser.
- Windows browsers (this run used Chromium on WSL2; CI runs the unit tests on Windows).

### Iteration 11 log

**A. Automated tests (jsdom).** 926 tests pass (15 more than iteration 10):

| File                                              | Tests | Covers                                                                                                                                                                                                                                                                              |
| ------------------------------------------------- | ----: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/perf/perf.test.ts`                           |    10 | frame monitor rates and percentiles, the renderer's `onFrame` timing, metric definitions and formatting (dashes, "not reported", "idle"), Markdown reports, seeded benchmark drawings, the benchmark runner on small scenes with a stubbed clock and animation frames, cancellation |
| `src/tracking/handTrackingSession.test.ts` (+1)   |    19 | gesture-processing time and the latency estimate at the next animation frame (exact values with a fake clock)                                                                                                                                                                       |
| `src/app/App.settings.test.tsx` (+1, 1 rewritten) |    10 | the performance panel: dashes before measuring, stroke count, definitions, collapse remembered, `Shift+P`; the rendering benchmark dialog leaves the drawing alone                                                                                                                  |
| `src/test/labReference.test.ts`                   |     2 | the Python lab's reference data is up to date with the TypeScript filters and hand measurements; the reference signal covers a dropout and a duplicate timestamp                                                                                                                    |
| `src/hands/recording.test.ts` (+1)                |    12 | recordings extracted from video (`"source": "video"`) are accepted, unknown sources rejected                                                                                                                                                                                        |
| `src/app/shortcuts.test.ts` (changed)             |    18 | `Shift+P` resolves to the performance panel                                                                                                                                                                                                                                         |

`npm run check`, `npm run build`, and `npm run example`, `bench:filters`, `bench:shapes` and
`lab:reference` with `-- --check` all pass. `npm run bench:cpu` checks that its synthetic hand
workloads do what they should (two strokes drawn; the view moved by the two-hand pinch) before
reporting times.

**B. Python lab.** 45 tests pass with Python 3.14.4 on Linux (WSL2) with MediaPipe 1.4.0; without
MediaPipe 39 pass and the 6 extraction tests skip. `ruff check`, `ruff format --check` and
`mypy --strict` are clean. The filter ports match the TypeScript outputs to a relative 1e-9 over 12
configurations; changing one constant (`ONE_EURO_DERIVATIVE_CUTOFF_HZ` 1.5 → 1.51) made two tests
fail, so the comparison is not vacuous. Python extraction of MediaPipe's five test photos differs
from the browser fixtures by at most 0.023 of the frame width or height. A 90-frame clip extracted
by the lab played back in the app.

**C. Real-browser verification.** Production build (`npm run build` + `vite preview`), headless
Chromium 160 (Playwright build) with SwiftShader, driven by Playwright scripts outside the
repository. **No physical webcam was used.** Inputs: Chromium's fake camera playing MediaPipe's
`right_hands.jpg` photograph (two hands) as MJPEG, the default fake-camera test pattern, and
synthetic landmark recordings played through the real pipeline (Hand tracking → Recording →
Play a recording…).

_Performance panel and benchmark_ (16/16 checks in each of three runs, two of them with a
3-minute heap soak): hidden by default, `Shift+P` shows it; tracking values show "—" before the
camera starts; stroke count and render time follow mouse drawing; with the fake camera, camera,
hand-detection, inference, gesture and latency values all appear; the definitions list is
shown; the rendering benchmark ran all four scenes and left the drawing unchanged; the panel and
its collapsed state survived a reload; no console errors (MediaPipe's own "Created TensorFlow
Lite XNNPACK delegate" INFO line excluded) and no requests to other hosts. Across the five runs
recorded in [performance.md](performance.md): camera 30 fps, hand detection 10–15 fps,
inference 54–70 ms median on the CPU delegate (chosen by Auto, as the app reported), estimated
processing latency 73–96 ms median. Heap soaks: 7.2 → 7.7 MB with the camera only, 7.3 →
8.6 MB while drawing 184 strokes. **Copy as Markdown** worked in the panel and the benchmark
(clipboard read back). After the dialog fix below, a screenshot at 1440×860 showed the whole
benchmark dialog, Close included.

_Release smoke test_ (20/20 checks): three mouse strokes, undo and redo; autosave and reload
restored the drawing and its name; PNG, transparent PNG, SVG (3 paths) and project (format 4)
exports; a new drawing, then importing the exported project; a synthetic two-hand recording
drew strokes, switched the colour to Coral through the radial menu, zoomed the canvas from 100%
to 550% with an 11° turn, cleared with both palms and a thumbs up, and undid the clear from the
menu; the fake camera started and both hands were tracked; AR mode showed the camera image, drew
over it and exported a 679 KB camera-and-drawing PNG; no console errors; no requests to other
hosts.

_Earlier iterations' scripts, rerun on this build_: settings and calibration 20/20 (iteration
10, with the performance panel's new label), 3D mode 27/27 (iteration 9), replay and timelapse
17/17 (iteration 10).

**D. Clean install.** The working tree, copied without `node_modules`, `dist`, the model and
Git data, was set up from scratch with `scripts/setup.sh` (`npm ci`, model download with
checksum), then `npm run check` (926 tests), `npm run build` and all `--check` scripts passed;
`scripts/setup.sh --with-lab` created `lab/.venv` from the pinned requirements and the lab's
checks passed; ESLint, Prettier and Vitest ignored the virtual environment.

**E. Windows.** In a copy under the Windows temporary folder (removed afterwards; the WSL
repository's `node_modules` was not touched): `scripts\setup.ps1` parses with Windows
PowerShell 5.1 and its `-CheckOnly` mode reported the machine's state correctly. With the
installed **Node 22.19.0, `npm ci` failed** (see the defects below); with a portable, checksum-
verified **Node 22.24.0**, `setup.ps1` installed everything and downloaded the model,
`npm run check` passed (926 tests) and `npm run build` succeeded. `vite preview` then served the
app and the model on Windows, and **Windows Chrome** (headless, a throwaway profile) rendered
the workspace ([screenshot](images/windows-launch-iteration-11.png)). Drawing, the camera and
hand tracking were not exercised on Windows.

**Defects found by these runs and fixed in this iteration:**

- **A clean install failed on Node.js 22.19.** `package.json` declared `node >=22.12.0`, but
  jsdom 31.3 (a test dependency) and its WHATWG packages require `^22.22.2 || ^24.15.0 ||
  > =26.0.0`, and `.npmrc`sets`engine-strict`, so `npm ci`stopped with`EBADENGINE`. The
declared range, both setup scripts (which now explain the problem before running `npm ci`)
  > and the README now state the real requirement.
- **The rendering benchmark's buttons were off screen** in an 860-pixel-high window once the
  results appeared. The dialog now scrolls when needed and its preview canvas is limited to 40%
  of the window height.
- **The CPU benchmark's two-hand workload never zoomed** (both hands started pinched, so the
  pinches were never formed); its sanity check caught this, and the sequence now starts with
  open hands.
- The message for a landmark recording opened as a drawing pointed to a "Hand tracking →
  Playback" section that does not exist; it now names **Play a recording…** in Hand tracking →
  Recording.

**Not verified in this iteration:**

- A physical webcam, a real GPU, and any browser on Windows beyond rendering the empty
  workspace.
- End-to-end latency, 3D-mode frame rates, memory over hours and in the worker.
- Firefox and Safari.
- The lab on Windows or macOS, and on a real video of a moving hand.
- The CI workflow's new lab job (it runs when the workflow next runs on GitHub).

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and on pull requests:

- **Static checks** (Ubuntu): `typecheck`, `lint`, `format:check`.
- **Tests and build** on **Ubuntu and Windows**: Windows is the primary target platform.
- **Python lab** on **Ubuntu and Windows** (Python 3.14): `ruff check`, `ruff format --check`,
  `mypy` and the core `pytest` suite (the extraction tests skip without MediaPipe).
