# Computer vision: camera, hand tracking and hand model

This document describes how AirCanvas turns webcam frames into tracked, interpreted hands
(iteration 3). Gesture recognition, filtering and drawing with the hands build on it in later
iterations and are **not** described here yet.

Everything runs in the browser on the user's machine. Frames never leave the device; see
[Privacy](#8-privacy).

## 1. Pipeline overview

```mermaid
flowchart LR
  Cam["Webcam<br/>getUserMedia"] --> Vid["Hidden tracking &lt;video&gt;<br/>requestVideoFrameCallback"]
  Vid -- "ImageBitmap (transferred)" --> Worker
  subgraph Worker["Web Worker"]
    HL["MediaPipe Hand Landmarker<br/>WASM · CPU or WebGL"]
  end
  Worker -- "21 image + 21 world landmarks per hand<br/>handedness · inference time" --> Session
  Session["HandTrackingSession<br/>identity · hand model · metrics · recorder"] --> Live["LiveValue&lt;AnalyzedFrame&gt;"]
  Live --> Overlay["Preview overlay (rAF)"]
  Live --> Panel["Debug panel (sampled 4–10 Hz)"]
  Cam --> Preview["Preview &lt;video&gt; (display only)"]
```

| Stage           | Module                                                       | Thread       |
| --------------- | ------------------------------------------------------------ | ------------ |
| Camera          | `src/camera/cameraManager.ts`, `cameraErrors.ts`             | main         |
| Frame source    | `src/camera/videoFrameSource.ts`                             | main         |
| Frame transport | `src/tracking/trackerClient.ts`                              | main         |
| Inference       | `src/tracking/handTracker.worker.ts`, `trackerWorkerCore.ts` | worker       |
| Identity        | `src/hands/handIdentity.ts`                                  | main         |
| Hand features   | `src/hands/handModel.ts`                                     | main         |
| Orchestration   | `src/tracking/handTrackingSession.ts`                        | main         |
| Recording       | `src/hands/recording.ts`, `src/tracking/recordingPlayer.ts`  | main         |
| UI              | `src/components/tracking/*`, `src/render/handOverlay.ts`     | main (React) |
| Privacy guard   | `src/tracking/networkGuard.ts`, CSP in `vite.config.ts`      | worker, HTTP |

The worker logic (`trackerWorkerCore.ts`) and the session take their dependencies (camera, worker,
clock, frame source, bitmap factory) as parameters, so the whole pipeline is unit-tested with fakes
and no camera.

## 2. Camera

`CameraManager` owns the `MediaStream`.

- **Constraints.** `ideal` width, height and 30 fps from the resolution presets (480p 640×480,
  720p 1280×720, 1080p 1920×1080; default 720p). `ideal` lets the browser pick the closest mode the
  camera supports; the panel shows the size and rate actually delivered (`track.getSettings()`).
  Without a chosen device it asks for `facingMode: 'user'`; with one it asks for `deviceId: exact`.
- **One stream at a time.** The old stream is stopped before a new one is requested, because many
  Windows camera drivers allow only one open stream. A generation counter discards streams that
  arrive after a newer request (they are stopped immediately).
- **Device fallback.** If a remembered device is gone (`NotFoundError` /
  `OverconstrainedError`), the manager retries the default camera and says so in the panel.
- **Disconnect.** A video track `ended` event (camera unplugged, or taken by another app) becomes a
  `disconnected` error with a retry button. `devicechange` refreshes the device list.
- **Labels.** Browsers hide device labels until permission is granted, so the list falls back to
  "Camera 1", "Camera 2", … until the first stream opens.

Errors are classified from the `DOMException` name into permission denied, not found, in use,
disconnected, insecure context, unsupported, and unknown, each with Windows-specific advice (see
[Troubleshooting](#windows-troubleshooting)).

## 3. Frame pipeline

The tracker reads frames from its own hidden `<video>` element (1×1 px, transparent), not from the
preview, so hiding, minimising or resizing the preview never stops tracking. This was verified in
Chromium: with the preview hidden the camera still delivered 30 fps and tracking continued.

1. **New-frame callback.** `requestVideoFrameCallback` fires once per decoded camera frame and
   reports `captureTime` where the browser provides it (Chromium does for cameras). Browsers
   without it fall back to `requestAnimationFrame` plus a `currentTime` check.
2. **Latest frame wins.** `TrackerClient` keeps **at most one frame in flight**. A frame that
   arrives while the worker is busy is **dropped and counted**, never queued, so latency cannot
   build up when inference is slower than the camera. Frames that arrive while the model is still
   loading are not counted as drops.
3. **Zero-copy transfer.** The frame becomes an `ImageBitmap`, which is _transferred_ (not copied)
   to the worker. The worker always closes it, including on errors.
4. **Stall guard.** If no answer arrives within 5 s, the in-flight frame is abandoned and counted
   as stalled, so one lost message cannot freeze tracking. (The first GPU inference on a software
   renderer was measured at about 3 s, which is why the limit is not lower.)
5. **Timestamps.** MediaPipe's video mode requires strictly increasing timestamps. The worker uses
   the frame's timestamp, or the previous one + 1 ms if the clock did not advance.

### Inference device (delegate)

| Setting  | Behaviour                                                                            |
| -------- | ------------------------------------------------------------------------------------ |
| **Auto** | GPU (WebGL) delegate, unless WebGL is software-rendered; CPU (WebAssembly) otherwise |
| GPU      | GPU delegate even when software-rendered                                             |
| CPU      | WebAssembly (XNNPACK) only                                                           |

Both GPU choices fall back to the CPU if the GPU delegate fails to start, and the worker also
switches to the CPU if a GPU inference throws (for example a lost WebGL context). The panel shows
why the GPU is not in use.

**Why Auto checks for software rendering.** In headless Chromium, WebGL runs on SwiftShader (a CPU
emulation of a GPU). There, the GPU delegate measured **556 ms** median inference against **70 ms**
for the CPU delegate on the same frames. The same happens on real machines whose GPU driver is
blocklisted (Chrome's `chrome://gpu` then reports WebGL as software-only). The worker reads the
WebGL renderer name (`WEBGL_debug_renderer_info`) and treats SwiftShader, llvmpipe, lavapipe,
softpipe and Microsoft Basic Render Driver as software.

## 4. Landmarks and coordinate systems

MediaPipe Hand Landmarker returns, per hand, 21 landmarks in two coordinate systems plus a
handedness label and score.

```
        8   12  16  20          0 wrist          1–4  thumb  (CMC, MCP, IP, tip)
        |   |   |   |                            5–8  index  (MCP, PIP, DIP, tip)
        7   11  15  19                           9–12 middle
   4    6   10  14  18                           13–16 ring
   |    5---9---13--17                           17–20 pinky
   3   /            |
    2 /             |
     1------0-------
```

| System                       | Units and axes                                                                              | Used for                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------- |
| **Image** (`landmarks`)      | x, y ∈ [0, 1] across the _unmirrored_ camera image, y down; z is relative depth (wrist ≈ 0) | Positions on screen, overlay, identity       |
| **World** (`worldLandmarks`) | Metres, origin at the hand's geometric centre; x right, y down, z away from the camera      | Angles, palm normal, pinch (scale-invariant) |

**Handedness.** MediaPipe's documentation for the current Tasks API says that "Left" and "Right"
refer to the person's own hands, and that a _mirrored_ input image inverts them. AirCanvas feeds
the unmirrored camera image, so it uses the labels as returned: **there is no left/right swap**.
This was confirmed on MediaPipe's `right_hands.jpg` test photo, where both hands come back as
"Right".

**Mirroring is display-only.** All computation uses the unmirrored image coordinates. The preview
and overlay are mirrored when "Mirror preview" is on (the default, so the preview behaves like a
mirror). Verified in Chromium: the overlay position of hand #1 mirrored plus unmirrored summed to
0.998 of the frame width (1.0 is exact).

## 5. Hand model (`analyzeHand`)

All angles use world landmarks, so they do not depend on distance from the camera or on the image
aspect ratio.

### Joint bend and finger extension

The bend at a joint is the angle between the incoming and outgoing bones,
`θ = atan2(|a × b|, a · b)` (numerically stable for small and near-π angles). 0 means straight.

| Finger        | Joints summed | Straight (rad) | Curled (rad) |
| ------------- | ------------- | -------------- | ------------ |
| Thumb         | MCP, IP       | 0.25           | 1.6          |
| Index – pinky | MCP, PIP, DIP | 0.35           | 3.4          |

`extension = clamp(1 − (Σθ − straight) / (curled − straight), 0, 1)`; a finger is **extended** when
`extension ≥ 0.5`. The gesture classifier does not use this single threshold. It uses a dead
band instead: extended ≥ 0.55, folded ≤ 0.45, undecided between
([gesture-recognition.md](gesture-recognition.md#3-classifier-priority-rules)).

On real MediaPipe output for MediaPipe's test photos, the extended sets are exactly: thumbs-up →
{thumb}, pointing up → {index}, victory → {index, middle}, fist → {} and an open hand → all five
(`src/hands/realLandmarks.test.ts`).

### Palm centre, normal and orientation

- **Palm centre:** the centroid of wrist and the four finger MCPs (landmarks 0, 5, 9, 13, 17), in
  image and world coordinates.
- **Palm normal:** `n = normalize((indexMCP − wrist) × (pinkyMCP − wrist))`, negated for the left
  hand so that `n` always points out of the palm.
- **Palm facing:** `−n.z` ∈ [−1, 1]. Positive means the palm faces the camera. The panel labels
  > 0.35 "Palm to camera", < −0.35 "Back to camera", otherwise "Side-on". Measured on the test
  > photos: backs of hands −0.87; thumbs-up, pointing, victory and fist +0.81 to +0.97.

### Pinch

`pinchDistance` is the world distance between the thumb tip (4) and index tip (8), in metres.
`pinchRatio = pinchDistance / palmSize`, where `palmSize` is the world distance wrist → middle MCP
(about 7 cm on the test photos). The ratio does not change with hand size or distance from the
camera, which makes it the input for the pinch-to-draw thresholds (engage below 0.35, release above
0.49; see [gesture-recognition.md](gesture-recognition.md#4-hysteresis-why-the-pinch-does-not-flicker)).
The overlay draws a dashed thumb–index link when the ratio drops below 0.45.

## 6. Stable hand identity

MediaPipe returns hands in no stable order, so `HandIdentityTracker` assigns persistent ids
(#1, #2, …; never reused within a session).

1. **Position:** the palm centroid in image coordinates with x scaled by the aspect ratio, so
   horizontal and vertical distances are comparable.
2. **Prediction:** each track's position is extrapolated with its last velocity for the time since
   it was seen, capped at 100 ms (long gaps make velocity meaningless).
3. **Cost:** distance to the prediction, plus **0.2** when the observed handedness disagrees with
   the track's smoothed handedness.
4. **Assignment:** an exact minimum-cost assignment (depth-first search over at most 2 × 2 hands)
   where leaving an observation unmatched costs the **gate, 0.35**. A pair is matched only if that
   is cheaper than treating both as new or lost.
5. **Loss and reacquisition:** an unmatched track stays for **600 ms**. A hand that reappears near
   it within that time gets its old id back (`reacquired`); after that the track expires.
6. **Handedness smoothing:** `p(right) ← 0.8 · p + 0.2 · observed`, and the label changes only when
   `p` crosses 0.6 or 0.4 (hysteresis), so a single misclassified frame does not flip it.

Tests cover crossing hands, swapped MediaPipe order, brief dropouts, expiry and handedness flicker.

## 7. Metrics and what they mean

The Performance section reports only what is measured, as median and 95th percentile over the last
120 results. Timing history restarts whenever the tracker restarts (for example after changing the
inference device), so figures never mix two devices.

| Metric          | Definition                                                                                      |
| --------------- | ----------------------------------------------------------------------------------------------- |
| Camera fps      | New-frame callbacks per second                                                                  |
| Tracking fps    | Results per second (slow rates are measured from the last two results)                          |
| Inference       | `detectForVideo` duration inside the worker                                                     |
| Frame → hands   | From the new-frame callback on the main thread to the result back on the main thread            |
| Capture → hands | From the browser-reported `captureTime` to the result (Chromium only; otherwise "not reported") |
| Dropped         | Frames skipped because a frame was already in flight (latest frame wins)                        |
| Stalled         | Frames abandoned after the 5 s stall guard                                                      |

**These are not end-to-end latency.** None of them includes camera exposure and driver buffering
before `captureTime`, the time until the result is drawn, or display scan-out. True motion-to-photon
latency needs external measurement (for example a high-speed camera) and is not claimed anywhere.

The **developer performance panel** (`Shift+P`, added in iteration 11) shows the same values and
two more that the session measures: **gesture processing** (main-thread time from a result to
the end of the canvas response) and an **estimated processing latency** (from capture, or the
frame callback, to the first animation frame after the result was applied; still not
end-to-end). Definitions and the iteration 11 measurements are in
[performance.md](performance.md).

### Measured in iteration 3 (not representative of real hardware)

Headless Chromium under WSL2, WebGL on SwiftShader, fake 720×382 camera at 30 fps fed from a still
photo with two hands. Real Windows laptops with a hardware GPU are expected to differ
substantially; measure on your own machine with the Performance section.

| Delegate                    | Tracking | Inference p50 / p95 | Frame → hands p50 / p95 | Capture → hands p50 / p95 |
| --------------------------- | -------- | ------------------- | ----------------------- | ------------------------- |
| CPU (Auto chose this)       | 10 fps   | 69.6 / 75.3 ms      | 72.2 / 79.1 ms          | 87.9 / 95.0 ms            |
| GPU on SwiftShader (forced) | 1.7 fps  | 556 / 2998 ms ¹     | 558 / 3000 ms           | 573 / 3019 ms             |

¹ The p95 includes the first GPU inference (shader compilation, about 3 s).

Model load (fetch, size and SHA-256 check, runtime start) took 434–549 ms in these runs.

## 8. Privacy

Webcam frames stay in the browser: they go from the camera to a `<video>` element and, as
`ImageBitmap`s, to a worker on the same page. AirCanvas has no server-side code and uploads
nothing.

**MediaPipe's usage metrics are blocked.** `@mediapipe/tasks-vision` 1.4.0 contains a metrics
logger that sends usage information (not images) to `https://odml.pa.googleapis.com/v1/log` about
once a minute. AirCanvas blocks it twice:

1. **In the worker**, before MediaPipe loads, `fetch` is wrapped so that any request to another
   origin is refused (`restrictFetchToOrigin`). The URL (without its query string) is reported and
   counted in the panel ("External requests blocked").
2. **By Content-Security-Policy** `connect-src 'self'`, sent by the Vite dev and preview servers,
   so the browser itself refuses cross-origin connections from the page and the worker.

Verified in Chromium: after 65 s of tracking the panel showed 1 blocked request to
`https://odml.pa.googleapis.com/v1/log`, and Playwright saw **no** request leave the page's origin.
When you host the production build elsewhere, send the same CSP header from that server.

Recordings contain landmark coordinates only, never images, and are saved only when you press
"Stop and save".

## 9. Assets and licences

| Asset                                       | Served from                          | Licence    | Committed? |
| ------------------------------------------- | ------------------------------------ | ---------- | ---------- |
| `@mediapipe/tasks-vision` 1.4.0 (JS)        | bundled into the worker by Vite      | Apache-2.0 | npm        |
| `vision_wasm_module_internal.{js,wasm}`     | `/mediapipe/` (from the npm package) | Apache-2.0 | npm        |
| `hand_landmarker.task` (float16, version 1) | `/models/` (`public/models/`)        | Apache-2.0 | **No**     |

- **WASM runtime.** A small Vite plugin (`vite/mediapipeAssets.ts`) serves the two runtime files
  straight from `node_modules` in development and copies them to `dist/mediapipe/` on build, so
  they always match the installed package version and never come from a CDN.
- **Model.** `npm run setup:model` downloads the model once from Google's model storage, checks its
  size (7,819,105 bytes) and SHA-256 (`fbc2a300…607cde1`, pinned in
  `src/tracking/modelManifest.json`), and installs it as `public/models/hand_landmarker.task`. The
  file is git-ignored. The worker checks the size and checksum again before every load. Offline or
  behind a proxy, download the URL in the manifest with a browser and run
  `npm run setup:model -- --from <file>`.
- **Model licence.** The MediaPipe documentation page for the model states no licence. The official
  model card it links to (`huggingface.co/litert-community/MediaPipe-HandLandmarker-Full`) states
  Apache-2.0 and cites Google's model card PDF; the PDF itself could not be read automatically when
  this was checked. The model card's byte size and checksum match the downloaded file.
- **Test fixtures** in `src/test/fixtures/landmarks/` are landmarks extracted from MediaPipe's
  Apache-2.0 test photos; the photos are not in the repository
  ([details](../src/test/fixtures/landmarks/README.md)).

## 10. Landmark recording format

Recordings (`aircanvas-landmarks-YYYY-MM-DDTHH-MM-SS.json`) replay in the app and double as test
fixtures. They are validated on load with precise error messages.

```jsonc
{
  "format": "aircanvas/hand-landmarks",
  "version": 1,
  "createdAt": "2026-12-13T18:23:57.000Z",
  "source": "camera", // "camera" | "image" | "synthetic"
  "frameSize": { "width": 720, "height": 382 },
  "tracker": { "model": "hand_landmarker.task (float16 v1)", "delegate": "CPU", "numHands": 2 },
  "frames": [
    {
      "t": 0, // ms since the first frame
      "hands": [
        {
          "handedness": "right",
          "score": 0.9241,
          "landmarks": [0.41231, 0.80112, 0 /* … 63 numbers: x0, y0, z0, x1, y1, … */],
          "world": [0.01523, 0.06311, 0.00412 /* … 63 numbers, metres */],
        },
      ],
    },
  ],
}
```

Numbers are rounded to 5 decimals (0.01 % of the frame; 10 µm in world space). Raw MediaPipe
handedness is stored, not the smoothed label, so playback goes through the identical analysis
path. A recording stops at 18,000 frames (10 minutes at 30 fps); a two-hand recording measured
about 2.2 KB per frame.

## 11. Limitations

- **Not yet tested with a physical webcam.** All live checks in this iteration used Chromium's
  fake camera fed with still photos. Motion blur, low light, real frame timing and Windows camera
  drivers are untested until you run it (see [testing.md](testing.md)).
- **Monocular depth.** z values are relative estimates from one camera. Nothing in AirCanvas
  presents them as metric depth.
- **The per-finger `extended` flag has no hysteresis**: a finger near half-bent can flicker
  between extended and not in the hand cards. The gesture classifier does not use the flag. It
  uses a dead band, and the state machine adds hold times
  ([gesture-recognition.md](gesture-recognition.md)).
- **Two hands maximum** (a deliberate setting; more hands cost more inference time).
- **Browser support.** Verified in Chromium only. Firefox and Safari have not been tested;
  `captureTime` is Chromium-specific, and the fallback frame source has not been exercised in a real
  browser.
- **Console noise.** MediaPipe logs internal messages (for example "Created TensorFlow Lite XNNPACK
  delegate for CPU" on `console.error`, and "Using NORM_RECT without IMAGE_DIMENSIONS…"). They come
  from the library and do not indicate a problem.

## Windows troubleshooting

| Symptom                                    | Fix                                                                                                                                                                                                       |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Camera access is blocked"                 | **Settings → Privacy & security → Camera**: turn on _Camera access_ and _Let apps access your camera_ (and _Let desktop apps…_). Then allow the camera for the site via the icon left of the address bar. |
| "The camera is in use"                     | Close Teams, Zoom, OBS, Discord or the Windows Camera app, then press Try again.                                                                                                                          |
| "No camera found"                          | Check the device in Device Manager; some laptops have a camera privacy switch or an Fn key.                                                                                                               |
| Camera unavailable over the network        | Browsers allow cameras only on secure origins. `http://localhost` works; `http://192.168.x.x` does not. Use localhost, or serve over HTTPS.                                                               |
| "The hand-tracking model is not installed" | Run `npm run setup:model`, then reload. Behind a proxy: download the URL from `src/tracking/modelManifest.json` and run `npm run setup:model -- --from <file>`.                                           |
| "GPU not used: WebGL is software-rendered" | Your GPU driver is blocklisted or hardware acceleration is off (`chrome://settings/system`). Update the driver, or keep Auto, which uses the faster CPU path.                                             |
| Tracking is slow                           | Try **Inference: GPU** and **CPU** and compare the Performance figures; choose **Hands: One** if you only need one hand; improve lighting. Lower resolutions reduce frame-copy work (not measured).       |
| `npm run setup:model` checksum failure     | The download was corrupted or altered. Run it again; the script replaces a bad file.                                                                                                                      |
