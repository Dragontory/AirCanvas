# Performance

AirCanvas sets four engineering targets: **30 fps or better**, **rendering independent of
tracking**, **low latency** and **stable memory**. This page explains how the app is built to meet
them, how each number in the developer performance panel is measured, and what was actually
measured, on which machine and under which conditions. Measurements were taken on one
development machine, in headless Chromium with software graphics and Chromium's fake camera.
**They are not measurements of a physical webcam, a real GPU or a Windows browser.** Run the
same tools on your own machine to get numbers that apply to it (see
[§6](#6-measuring-on-your-machine)).

## 1. Design: why drawing does not wait for tracking

```mermaid
flowchart LR
  Cam["Camera<br/>~30 fps"] -- "frame callback" --> Main1["Main thread<br/>copy frame (ImageBitmap)"]
  Main1 -- "transfer, if the worker is idle<br/>(latest frame wins)" --> Worker["Tracking worker<br/>MediaPipe Hand Landmarker"]
  Worker -- "landmarks" --> Main2["Main thread<br/>hand model · filters · gestures · hand input"]
  Main2 -- "engine changes" --> Render["Canvas renderer<br/>requestAnimationFrame, on demand"]
  Mouse["Mouse / pen"] --> Render
```

- **Inference runs in a Web Worker.** The main thread only copies the frame and receives
  landmarks, so a slow model makes hand detection slower, never the user interface.
- **Latest frame wins.** When the worker is still busy, new camera frames are skipped instead
  of queued, so delay cannot build up; the skipped frames are counted as _dropped_.
- **The canvas renders on demand**, once per animation frame at most and only when something
  changed. Committed strokes live in three cached layer bitmaps (below, active and above the
  active layer); a frame redraws only the live stroke, previews and overlays. While the view
  zooms or pans, the cached bitmaps are drawn transformed, and re-rasterised once the view has
  been still for 140 ms ([drawing-engine.md](drawing-engine.md)).
- **3D mode** loads Three.js only when first opened and renders the same way, on demand.

## 2. The developer performance panel

Open it with `Shift+P`, or **Settings → General → Performance panel**. It floats over the top
left of the canvas (strokes cannot be started underneath it); the chevron collapses it to one
summary line and the × hides it. Its state is remembered. **Copy as Markdown** copies the
current values with the browser and tracking details; **Rendering benchmark…** opens the
benchmark below; **How each value is measured** lists the definitions.

![The workspace with the performance panel at the top left: Tracking — camera 30 fps, hand detection 14 fps, inference 55 / 73 ms, gesture processing 0.2 / 0.3 ms, dropped frames 392 (57%); Latency — frame → hands 57 / 75 ms, capture → hands 62 / 79 ms, estimated processing latency 73 / 88 ms; Canvas — rendering idle, render time 0.2 / 0.4 ms, 11 strokes, 691 points, JS heap 9 MB. The camera preview shows the fake camera's photograph of two hands, both tracked as open palms](images/performance-panel-iteration-11.png)

<sub>Production build in headless Chromium (SwiftShader, CPU delegate), with Chromium's fake
camera playing a photograph of two hands. Not a physical webcam.</sub>

Tracking values are read every 500 ms from the tracking session, canvas values from a frame
monitor fed by the renderer, and the heap every second. Timings are shown as **median / 95th
percentile** over the most recent samples. A dash (—) means "not measured yet", for example
tracking values while the camera is off; "not reported" means the browser does not provide the
value; "idle" means the canvas has not drawn in the last second.

| Value                   | Definition (as shown in the panel)                                                                                                                                                                                                                              |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Camera                  | New camera frames per second, counted by the video frame callback.                                                                                                                                                                                              |
| Hand detection          | Tracker results per second. Lower than the camera rate when frames are skipped because the previous one is still being processed.                                                                                                                               |
| Inference               | Time MediaPipe spends on one frame (detectForVideo), measured inside the worker.                                                                                                                                                                                |
| Gesture processing      | Main-thread time from a tracker result to the end of the canvas response: hand identity, hand model, cursor filters, gesture state machines, two-hand rules and hand input.                                                                                     |
| Dropped frames          | Camera frames skipped because one was already being tracked (latest frame wins), as a share of all camera frames.                                                                                                                                               |
| Frame → hands           | From the video frame callback to the tracker result back on the main thread: copying the frame, transfer to the worker, waiting and inference.                                                                                                                  |
| Capture → hands         | From the capture time the browser reports for the frame to the tracker result (Chromium only).                                                                                                                                                                  |
| Est. processing latency | From capture (or the frame callback when no capture time is reported) to the first animation frame after the result was applied. Not end-to-end: camera exposure and driver buffering before capture, and compositing and display afterwards, are not included. |
| Canvas rendering        | Frames the visible canvas (2D or 3D) drew in the last second. The canvas draws on demand, so this is 0 while nothing changes.                                                                                                                                   |
| Render time             | Main-thread time to draw one canvas frame (JavaScript and canvas commands). GPU work and compositing happen later and are not included.                                                                                                                         |
| Strokes                 | Strokes in the drawing shown (2D or 3D).                                                                                                                                                                                                                        |
| Points                  | Samples stored in those strokes (shapes count their outline samples).                                                                                                                                                                                           |
| JS heap                 | JavaScript heap in use, as Chromium reports it (performance.memory, rounded by the browser). Not available in other browsers.                                                                                                                                   |

The definitions live in one place in the code (`METRIC_DEFINITIONS` in
`src/perf/performanceReport.ts`), which the panel, its Markdown export and the tests share.

### What "estimated processing latency" covers

```
 light hits   frame       frame       result on    first animation   pixels
 the sensor   captured    callback    main thread  frame after it    on screen
     |-----------|-----------|------------|--------------|----------------|
      not measured   [ Capture → hands ]     [ +wait for frame ]   not measured
                  [------- Est. processing latency -------------]
```

The estimate adds the time from capture to the tracker result (or, without a capture timestamp,
from the frame callback) and the wait until the next animation frame, by which the canvas has
drawn the change. It is measured for one result at a time. It does **not** include exposure and
buffering in the camera and driver, nor compositing and the display's own delay, which together
are commonly tens of milliseconds more; measuring those needs a high-speed camera filming
the hand and the screen together, which was not done.

## 3. Benchmarks

### In-app rendering benchmark

**Rendering benchmark…** (in the panel or Settings → General) draws four fixed, seeded scenes
with the real canvas renderer on a separate 960×540 canvas; the open drawing is not touched.
Each scene runs 10 warm-up frames and 240 measured animation frames:

| Scene                   | What changes every frame                                                           |
| ----------------------- | ---------------------------------------------------------------------------------- |
| Drawing a pen stroke    | a live pen stroke grows by two samples, over 1,500 committed strokes of 60 samples |
| Drawing a pencil stroke | the same with the textured pencil (drawn grain by grain)                           |
| Erasing                 | a pixel-eraser stroke, previewed on a copy of the layer cache                      |
| Zooming and panning     | the view zooms between 0.6× and 3× and pans, over 6,000 strokes on three layers    |

It reports the first frame (building the caches), the achieved frame rate, frame intervals, the
renderer's main-thread time per frame (median, 95th percentile, maximum), the share of frames
slower than 30 fps and the number of cache rebuilds. The frame rate cannot exceed the display's
refresh rate, and GPU work is not included in the render time.

### CPU timing benchmark (`npm run bench:cpu`)

Times the non-rendering hot paths in Node with the app's own code: the hand pipeline per frame
(the same work as _gesture processing_, driven by synthetic hands), shape recognition, saving and
opening a 5,000-stroke project, opening the example drawing and seeking in a replay. Results:
[benchmarks/cpu-timing.md](benchmarks/cpu-timing.md). Unlike the seeded filter and shape
benchmarks, these are wall-clock times, so the file is rewritten by each run and not checked by
the tests.

## 4. Measured results

### Environment

All browser measurements below: production build (`npm run build` + `vite preview`), headless
Chromium 160 (Playwright build) on **WSL2 (Ubuntu) on an Intel Core i9-12900HK laptop (20
threads, 8 GB RAM available to WSL)**, WebGL through **SwiftShader** (software, no GPU),
1440×860 window at device pixel ratio 1, driven by Playwright scripts outside the repository.
The camera was **Chromium's fake camera playing a still photograph of two hands** (MediaPipe's
`right_hands.jpg` as MJPEG) at 30 fps, 720p requested. With WebGL software-rendered, the
tracker's **Auto** setting chose the **CPU (WebAssembly)** delegate, as the app reported. Values
are from five runs on 2026-12-15, read from the panel after at least 12 s of tracking.

### Tracking (fake camera, CPU delegate)

| Value                   | Median, range over 5 runs | 95th percentile, range |
| ----------------------- | ------------------------: | ---------------------: |
| Camera                  |                    30 fps |                      — |
| Hand detection          |                 10–15 fps |                      — |
| Inference               |                  54–70 ms |               69–81 ms |
| Gesture processing      |                    0.2 ms |             0.3–0.6 ms |
| Dropped frames          |                   56–65 % |                      — |
| Frame → hands           |                  56–73 ms |               72–83 ms |
| Capture → hands         |                  61–85 ms |               77–98 ms |
| Est. processing latency |                  73–96 ms |              88–103 ms |

Inference on the CPU delegate takes longer than a camera frame interval (33 ms), so the tracker
keeps up with about every second or third frame and the rest are dropped by design. On a machine
where the GPU delegate runs on real graphics hardware, inference is expected to be faster; that
has **not** been measured. Gesture processing is about 0.2 ms in the browser against 30 µs in the
Node benchmark below: in the browser the same step also notifies the preview, cursor and
status-bar subscribers.

### Canvas rendering

While drawing with the mouse (small drawings, up to 11 strokes): render time **0.2–0.3 ms**
median, **0.3–0.6 ms** at the 95th percentile, with and without tracking running. The canvas
frame rate follows the input: Playwright's mouse events drove it at 29–60 fps, and it reads
"idle" when nothing changes. Just after the page loads, the first frames (building the caches)
are slower (1.2 ms median, 8.3 ms 95th percentile in one reading), and the rate once read
100 fps: resizes while the layout settles draw immediately instead of waiting for the next
animation frame.

In-app rendering benchmark, four runs (frame rate capped at 60 Hz by the headless browser):

| Scene                           | First frame |    Frame rate | Render p50 | Render p95 | Below 30 fps |
| ------------------------------- | ----------: | ------------: | ---------: | ---------: | -----------: |
| Drawing a pen stroke (1,500)    |  113–153 ms | 59.9–60.2 fps | 0.1–0.2 ms |     0.3 ms |           0% |
| Drawing a pencil stroke (1,500) |  107–141 ms |      59.9 fps | 0.1–0.2 ms |     0.3 ms |           0% |
| Erasing (1,500)                 |  107–161 ms | 59.5–59.9 fps | 1.3–1.4 ms | 2.0–2.7 ms |       0–0.8% |
| Zooming and panning (6,000)     |  420–557 ms |      59.9 fps |     0.1 ms | 0.2–0.3 ms |           0% |

The last run, exactly as copied from the dialog:

| Scene                                   | First frame | Frame rate | Interval p50 / p95 |      Render p50 / p95 / max | Below 30 fps | Cache rebuilds |
| --------------------------------------- | ----------: | ---------: | -----------------: | --------------------------: | -----------: | -------------: |
| Drawing a pen stroke (1,500 strokes)    |    120.4 ms |   59.9 fps |  16.7 ms / 17.2 ms | 0.20 ms / 0.30 ms / 0.40 ms |         0.0% |              0 |
| Drawing a pencil stroke (1,500 strokes) |    140.7 ms |   59.9 fps |  16.7 ms / 17.4 ms | 0.20 ms / 0.30 ms / 0.30 ms |         0.0% |              0 |
| Erasing (1,500 strokes)                 |    107.3 ms |   59.5 fps |  16.8 ms / 17.7 ms | 1.40 ms / 2.70 ms / 3.00 ms |         0.0% |              0 |
| Zooming and panning (6,000 strokes)     |    556.9 ms |   59.9 fps |  16.7 ms / 17.1 ms | 0.10 ms / 0.20 ms / 0.60 ms |         0.0% |              0 |

The zoom scene has no cache rebuilds because the view never stays still for 140 ms; a real zoom
re-rasterises once when it stops, which costs about as much as the first frame.

![The rendering benchmark dialog after a run in headless Chromium with SwiftShader: the benchmark canvas showing the 6,000-stroke scene, and a table with the four scenes' first-frame time, frame rate, render p50 / p95 and frames below 30 fps](images/rendering-benchmark-iteration-11.png)

### CPU timing (Node, same machine)

From [benchmarks/cpu-timing.md](benchmarks/cpu-timing.md) (Node 22.24.0; medians varied by under
10% over three runs, 95th percentiles by up to 50%):

| Operation                                        | Median  | p95     |
| ------------------------------------------------ | ------- | ------- |
| Hand pipeline per frame, one hand drawing        | 30 µs   | 97 µs   |
| Hand pipeline per frame, two hands zooming       | 32 µs   | 78 µs   |
| Shape recognition per stroke                     | 0.19 ms | 0.29 ms |
| Save a 5,000 × 100-sample project (10.9 MB JSON) | 182 ms  | 234 ms  |
| Open (parse and validate) that project           | 146 ms  | 269 ms  |
| Open the example drawing                         | 0.49 ms | 0.99 ms |
| Replay seek to a random time                     | 20 µs   | 58 µs   |

Autosave writes after a second of inactivity, so a 180 ms save of a very large drawing happens
between strokes, not during one.

### Memory

Main-thread JavaScript heap after a forced garbage collection (`--js-flags=--expose-gc`,
`--enable-precise-memory-info`), sampled about every 8 s for 3 minutes with the camera running:

| Run                                                        |  Start | After 3 min | Drawing at the end              |
| ---------------------------------------------------------- | -----: | ----------: | ------------------------------- |
| Camera only                                                | 7.2 MB |      7.7 MB | 11 strokes, unchanged           |
| Camera and continuous mouse drawing with an undo every 6th | 7.3 MB |      8.6 MB | 184 strokes, about 6,000 points |

In the camera-only run the heap grew 0.3 MB in the first minute and 0.2 MB in the next two;
in the drawing run it grew roughly with the drawing (undo history included). Three minutes is
too short to rule out a slow leak, and `performance.memory` covers only the page's main thread:
**the tracking worker's WebAssembly memory and GPU memory were not measured.**

## 5. Targets and results

| Target                            | Result in the environment above                                                                                                                                                                                           |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 30 fps or better                  | **Rendering: met with a wide margin** (60 fps, the display limit, in every benchmark scene; ≤ 2.7 ms per frame at the 95th percentile). **Hand detection: not met** on the CPU delegate (10–15 fps); unmeasured on a GPU. |
| Rendering independent of tracking | **Met by design and observed:** render time 0.2–0.3 ms with and without tracking; tracking slowness shows up as dropped camera frames, not as slower drawing.                                                             |
| Low latency                       | Estimated processing latency 73–96 ms median here, dominated by CPU inference. End-to-end (camera to screen) latency **was not measured**.                                                                                |
| Stable memory                     | Main-thread heap grew 0.5 MB in 3 minutes with the camera on and no drawing. Longer runs, worker memory and GPU memory **were not measured**.                                                                             |

## 6. Measuring on your machine

1. `npm run build` and `npm run preview` (the development server is slower), open the page in
   Chrome or Edge and press `Shift+P`.
2. Start the camera, hold a hand up for 15 seconds, draw a little, then **Copy as Markdown**.
3. Open **Rendering benchmark…**, keep the tab visible, **Run benchmark**, then **Copy as
   Markdown**.
4. `npm run bench:cpu` writes `docs/benchmarks/cpu-timing.md` with your machine's numbers.

The Markdown includes the browser, the WebGL renderer, the camera resolution and the tracker's
delegate, so results from different machines can be compared.

## 7. Not measured

- A **physical webcam**, a **real GPU** (the GPU delegate and hardware canvas), and **browsers on
  Windows**. The app was built and launched on Windows (see [testing.md](testing.md)), but not
  measured there.
- **End-to-end latency** (glass to glass).
- **3D mode frame rates** with large scenes; the panel reports them in 3D mode, but no 3D
  benchmark was run.
- Memory over hours, in the worker, and on the GPU.
- Firefox and Safari (`performance.memory` and capture timestamps are Chromium only).
