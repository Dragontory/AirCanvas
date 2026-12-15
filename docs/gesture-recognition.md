# Gesture recognition

How AirCanvas turns hand landmarks into gestures, and gestures into drawing, erasing, panning,
menu choices and two-hand canvas control. The code lives in `src/gestures/` (pure and
framework-free) and `src/input/` (`handInput.ts` drives the canvas, `radialMenu.ts` is the menu).

Status: iteration 6. One hand draws, erases, pans and opens the radial menu (open palm held
still). With two hands: both pinching pans, zooms and rotates the canvas; the other hand alone
sets the brush size; both palms open asks to clear, answered with thumbs up or a fist.

## 1. Pipeline

```
camera frame ─► MediaPipe Hand Landmarker (worker) ─► HandObservation (21 image + 21 world landmarks)
   └─► identity tracking (stable ids) ─► cursor filtering (One Euro: fingertip and palm centre)
   └─► analyzeHand (finger bends, palm size, pinch distance)
   └─► gestureFeatures ─► classifyGesture (per frame, per hand)
   └─► ControlCoordinator: one GestureMachine per hand (timing, hysteresis, loss handling),
       roles (drawing hand / other hand), modes (normal, menu, confirm), two-hand rules
         = AnalyzedFrame.control: state, debounced gesture, hold progress, begin/end/trigger events
   └─► HandInputController: maps the cursors through the interaction region, runs the same tool
       sessions the mouse uses (src/input/toolSessions.ts), the two-hand view transform, the
       brush-size adjustment, the radial menu and the clear confirmation
```

The coordinator runs inside `HandTrackingSession`, so recordings played back from a file
drive gestures exactly like the live camera. Tests use this too: scripted gesture sequences
play through the real session, filters included.

## 2. Features: scale-free measurements

Every distance is divided by the **palm size**, the 3D wrist-to-middle-knuckle distance from
MediaPipe's world landmarks (metres). A hand twice as far from the camera looks half as big
in pixels, but its palm-normalised measurements do not change. No gesture threshold uses
raw pixels.

| Feature        | Definition                                                                                                                                            |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `extension`    | Per finger, 0 = curled to 1 = straight. Comes from the summed joint bend angles (`analyzeFinger`, iteration 3), so it ignores hand size and distance. |
| `pinchRatio`   | Thumb tip to index tip, divided by palm size.                                                                                                         |
| `indexReach`   | Index tip to palm centre, divided by palm size.                                                                                                       |
| `thumbUpAngle` | Angle between the thumb (MCP → tip) and image "up", in aspect-corrected image coordinates.                                                            |
| `confidence`   | The handedness score (see §8).                                                                                                                        |

### Why `indexReach` exists

A pinch is not just "thumb close to index". In a real fist the thumb tip rests against the
curled index finger. On the fist fixture (a real photo run through MediaPipe) the pinch ratio
is **0.32**, below the pinch threshold. Fingertip distance alone would read every fist as a
pinch, and making a fist to pan would draw a stroke.

The difference is where the index fingertip is. In a pinch the index finger is out, away from
the palm. In a fist it is tucked in. The measurements:

| Fixture (real MediaPipe output) | pinch ratio | index reach | classified as |
| ------------------------------- | ----------- | ----------- | ------------- |
| `fist`                          | 0.32        | 0.39        | fist          |
| `thumb_up`                      | 0.68        | 0.50        | thumbs up     |
| `pointing_up`                   | 0.83        | 1.12        | point         |
| `victory`                       | 0.94        | 1.08        | two fingers   |
| `right_hands` (open hands)      | 0.76–0.78   | 1.10        | open palm     |

A pinch requires `indexReach ≥ 0.6` while engaging. That sits between 0.39 (fist) and about
1.1 (extended index), with wide margins on both sides.

## 3. Classifier: priority rules

`classifyGesture(features, thresholds)` labels one frame. The rules are checked in order, and
the first match wins:

1. **Pinch**: `pinchRatio < pinch threshold` and `indexReach ≥ pinchMinReach`. Checked first
   because the other fingers may be in any pose while pinching.
2. **All four long fingers folded** (extension ≤ 0.45): **thumbs up** if the thumb is extended
   (≥ 0.55) and points within 50° of image-up; otherwise **fist**. An upside-down "thumbs up"
   is a fist.
3. **All four long fingers extended** (≥ 0.55): **open palm**.
4. **Index and middle extended, ring and pinky folded**: **two fingers**.
5. **Index extended, middle, ring and pinky folded**: **point**.
6. Otherwise **none**. This includes the dead band between 0.45 and 0.55, where a finger is
   neither clearly folded nor clearly extended. Ambiguous frames are not guessed.

The thumb's state is ignored for point and two fingers, because people hold their thumbs
differently.

| Threshold         | Engage | Release (while drawing) |
| ----------------- | ------ | ----------------------- |
| `pinchRatio <`    | 0.35   | 0.49 (= 0.35 × 1.4)     |
| `pinchMinReach ≥` | 0.6    | 0.5                     |
| `extended ≥`      | 0.55   | 0.55                    |
| `folded ≤`        | 0.45   | 0.45                    |
| `thumbUpMaxAngle` | 50°    | 50°                     |

The pinch threshold is the **Pinch sensitivity** slider (0.15–0.5). The release threshold
always follows it at ×1.4.

## 4. Hysteresis: why the pinch does not flicker

A pinch held at about the threshold jitters across it from frame to frame. One threshold would
start and stop the stroke many times a second. AirCanvas uses two:

- A stroke **starts** only when the ratio drops below **0.35**.
- A stroke that is drawing **continues** until the ratio rises above **0.49**.

Between the two, a pinch that is already drawing keeps drawing, but no new pinch can start.
The synthetic `loose-pinch` pose (4 cm gap, ratio 0.44) shows this. It reads as _point_ for a
hand that is not drawing and as _pinch_ for one that is. The tests check both.

The same idea applies to finger extension (the 0.45–0.55 dead band) and to timing (§5).

## 5. The state machine

`GestureMachine` turns one hand's per-frame labels into actions. Each tracked hand has its own
machine; §8 describes how the coordinator combines them. What a gesture does is set by the
machine's **bindings**, which the coordinator changes with the mode and the hand's role. The
drawing hand's normal bindings are pinch → draw, two fingers → erase, fist → pan, open palm →
menu, and, only while a shape suggestion is on offer, thumbs up → accept (§8).

States for one hand: `no-hand`, `hovering`, `drawing`, `erasing`, `panning`, `menu-open`,
`selecting`, `confirming`, `tracking-lost`. Two-hand states (`transforming`, `adjusting`) come
from the coordinator.

```
                 pinch ≥ 40 ms (armed, back-dated)         two fingers ≥ 200 ms   fist ≥ 120 ms
   no-hand ──► hovering ──────────────────────────► drawing   hovering ──► erasing   hovering ──► panning
                   ▲            gesture gone ≥ 60 ms   │          ▲                 │
                   └───────────────────────────────────┘          └─ released / switched (cooldown 150 ms)

   any state ── no reliable hand ──► tracking-lost ── back within 100 ms ──► continue the same action
                                         │ ── back within 500 ms ──► same gesture: a new stroke; otherwise hovering
                                         └─ gone 500 ms ──► no-hand (reset; the pinch must be re-formed)
```

| Timing              | Default | Purpose                                                                               |
| ------------------- | ------- | ------------------------------------------------------------------------------------- |
| `confirmMs`         | 40 ms   | A pinch must last about 2 frames: single-frame misclassifications do nothing.         |
| `eraseHoldMs`       | 200 ms  | Two fingers must be held (the **Erase hold** slider, 0–600 ms).                       |
| `panHoldMs`         | 120 ms  | A fist must be held.                                                                  |
| `releaseMs`         | 60 ms   | The active gesture must be gone this long before its action ends.                     |
| `switchCooldownMs`  | 150 ms  | After an action ends, a _different_ action cannot start.                              |
| `bridgeMs`          | 100 ms  | Tracking gaps this short are bridged: the stroke continues.                           |
| `lossTimeoutMs`     | 500 ms  | Beyond this, everything resets.                                                       |
| `displayDebounceMs` | 80 ms   | The displayed gesture name changes only after the new gesture has lasted this long.   |
| `minConfidence`     | 0.6     | Frames below this are treated as missing.                                             |
| `menuHoldMs`        | 700 ms  | An open palm must be held **still** (the **Menu hold** slider, 400–1500 ms).          |
| `stillTolerance`    | 0.35    | Palm movement (palm sizes) that restarts the menu hold: a waving hand never opens it. |
| `answerHoldMs`      | 400 ms  | Thumbs up (confirm) or fist (cancel) must be held to answer a prompt.                 |

Design points:

- **Priorities through timing.** Drawing is the most common action, so it confirms fastest.
  Erasing is destructive and the two-finger pose is passed through on the way to an open hand,
  so it needs the longest hold. A progress arc around the cursor shows holds of 100 ms or more.
- **Back-dating.** The confirmation delay must not shorten strokes. `begin` carries the time the
  pinch was first seen, and the input controller starts the stroke from a ~400 ms history of
  cursor positions. Erase and pan start where their hold completed, and nothing is erased
  during the hold.
- **Cooldown.** Pinch → two fingers → fist, with each pose briefly passed through, cannot chain
  into draw → erase → pan. Rapidly changing gestures do nothing (tested with a 30 fps cycle
  through five poses).
- **Re-arming (latching).** A pinch already formed when the hand appears (or when hand control
  is turned on) does not draw. The held gesture is _latched_ and acts only after a frame
  without it, so the user must open and re-close their fingers. The same latch applies whenever
  the coordinator takes an action away (`abandon`): after a menu choice, after a two-hand
  transform, and on a mode change. The cursor says "Open the pinch, then pinch to draw". This
  prevents a stroke starting from wherever the hand happens to re-enter the camera's view.
- **Display synchronisation.** When an action begins or ends, the displayed gesture snaps to
  the gesture that caused it. The label never contradicts the state (no "Drawing · Point").
  This was found in the browser run and is covered by a test.

## 6. Tracking loss

"Drawing must never continue across extended tracking loss":

| Gap                          | What happens                                                                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ≤ 100 ms (one or two frames) | Bridged: the stroke continues, and the line spans the gap (short enough to be the line the user meant).                                                       |
| 100–500 ms                   | The stroke **ends** when the gap passes 100 ms. If the hand returns still pinching, a **new** stroke starts at the new position, with no line across the gap. |
| > 500 ms                     | Full reset. When the hand returns, a pinch must be re-formed (§5).                                                                                            |

Frames whose confidence is below 0.6 count as missing. Stopping the camera or playback, or
switching hand control off, ends any action and commits strokes drawn so far.

## 7. From gesture to canvas

### Tool sessions shared with the mouse

The canvas has one implementation of "press, drag, release" per tool,
`src/input/toolSessions.ts`. Mouse, pen and touch input (`canvasInput.ts`) and hand input
(`handInput.ts`) both call it. A pinch is a **press with the current tool**:

| Gesture     | Acts as                                                                                                                |
| ----------- | ---------------------------------------------------------------------------------------------------------------------- |
| Pinch       | The current tool: brushes draw, shape tools drag out shapes, select selects or moves, the hand tool pans.              |
| Two fingers | The eraser, with the eraser's size and mode (pixel or whole-stroke), whatever tool is selected.                        |
| Fist        | Pan. The grip follows the filtered **palm centre**, not the fingertip, because the fingertip moves as the fist closes. |

An `InputLock` lets one device act at a time. A pinch cannot take over a mouse stroke, and the
mouse cannot interrupt a pinch stroke. The cursor shows "Mouse in use".

### Mirror mapping and the interaction region

The cursor is the filtered index fingertip. It is mapped through the **displayed** image:
flipped horizontally when the preview is mirrored (the default). Moving your hand to your right
moves the cursor right, as in a mirror.

Users should not need to reach the edges of the camera's view, where tracking is worst. The
**interaction region** is a rectangle in the displayed image that maps onto the whole canvas
viewport:

- It has the **viewport's aspect ratio**, so the mapping is a uniform scale and circles drawn
  in the air stay circles.
- Its size is **Reach** (default 70%, 30–100%) times the largest such rectangle that fits in the
  camera image. With a 16:9 camera and a 1128 × 788 canvas, 70% reach means about 50% of the
  image width.
- **Centre on my hand** moves it so the hand's current resting position maps to the canvas
  centre. It is clamped inside the image.
- The preview draws it as a dashed box.

For a point `p` in displayed coordinates and region `r`:
`viewport = ((p.x − r.x) / r.width × W, (p.y − r.y) / r.height × H)`. Points outside the
region map outside the viewport. The canvas cursor is then pinned to the edge and drawn dashed.

**AR mode** replaces the region by the camera image's own rectangle on screen
(`HandMapping.imageRect`, the contain-fitted video): `viewport = (R.x + p.x · R.width, R.y +
p.y · R.height)`. The cursor then sits on the fingertip in the video, which is the point of AR
mode; Reach and Centre on my hand have no effect there ([ar-mode.md](ar-mode.md#3-hands-in-ar-mode)).

### Removing the release hook

Opening a pinch moves the fingertip. The last ~100 ms of a stroke would otherwise end in a
hook. While the state machine flags frames as **tentative** (the active gesture's pose is not
currently seen, but the release debounce has not finished), the input controller holds their
samples back:

- If the gesture **ends**, the held samples are dropped.
- If it **continues**, they are committed.
- Samples are never held back longer than 150 ms (`MAX_RETRACT_MS`). A long loose pinch loses
  at most 150 ms of ink.

When tracking is lost instead, the held samples are kept: they were drawn on purpose.

### Smooth strokes at tracking rate

Hand samples arrive at about 30 Hz, compared with 60–240 Hz for a mouse. Freehand strokes go
through the stroke conditioner from iteration 4: centripetal Catmull-Rom in viewport pixels,
2 px spacing, corners kept between segments of at least 6 px. Stable points go to the drawing
engine. The provisional tail is drawn by the cursor layer, so ink keeps up with the finger
without later re-shaping committed points.

### Cursor

The hand cursor has its own transparent canvas layer above the drawing, so it updates without
redrawing the drawing. It shows:

- a ring the size of the acting brush at the current zoom (a small pointer while the menu or a
  prompt is open, or during a two-hand transform);
- a filled centre while drawing, and four arrows while panning;
- the other hand as a small ring (filled while it pinches), joined to the drawing hand by a
  dashed line with a midpoint dot during a two-hand transform;
- the progress arc for holds (erase, pan, menu, clear, confirm, cancel; on both hands for clear);
- the provisional stroke tail;
- hints: re-arming, tracking loss, "Mouse in use", what a hold will do, and the brush size
  while it is being adjusted.

## 8. Two hands: roles, modes and the coordinator

`ControlCoordinator` (`src/gestures/coordinator.ts`) runs one `GestureMachine` per hand and
decides what each hand's gestures mean.

**Roles.** The **drawing hand** is the user's dominant hand (the **Drawing hand** setting, right
by default) when it is visible, otherwise whichever hand is. The other hand is the **modifier**.
Roles change only while nothing is happening: a stroke never moves between hands, and a hand
keeps its role while briefly out of view. A hand that loses its role has its held gesture
latched (§5).

**Modes.** The app sets the mode from what is on screen:

| Mode      | Drawing hand                                                                                                                    | Other hand                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `normal`  | pinch draw, two fingers erase, fist pan, open palm (still) menu; thumbs up accepts a shape suggestion (only while one is shown) | pinch → transform or brush size |
| `menu`    | pinch chooses the highlighted item                                                                                              | nothing                         |
| `confirm` | thumbs up confirms, fist cancels                                                                                                | nothing                         |

The thumbs-up accept is not a mode: `setAcceptGesture(true)` adds `thumbs-up → confirm` to the
normal bindings while a [shape suggestion](shape-recognition.md) is on screen, so drawing keeps
working. Held for the 400 ms answer hold, it sends a `confirm` trigger; hand input accepts the
suggestion when no prompt is open.

Every mode change ends any canvas action and latches held gestures, so the pinch that chose a
menu item cannot start a stroke, and a fist that cancels cannot start panning. If the drawing
hand leaves while a menu or prompt is open, the coordinator asks for it to close (`dismiss`).

**Two-hand rules** (normal mode):

| Situation                                           | Result                                                                                                          |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Both hands pinch                                    | `transform` begins (pan, zoom, rotate; §9).                                                                     |
| Drawing hand pinched < 300 ms before the other hand | The stroke ends as `cancelled`: it was the start of the two-hand pinch, so nothing is committed.                |
| Drawing hand pinched ≥ 300 ms before                | The stroke is kept (`switched`), then the transform begins.                                                     |
| Either hand lets go                                 | The transform ends; **both** pinches are latched, so the remaining pinch neither draws nor resizes.             |
| One hand briefly out of view (≤ 500 ms)             | The transform freezes. If the hand returns still pinching, it continues, re-anchored so nothing jumps.          |
| One hand gone > 500 ms                              | The transform ends (`lost`).                                                                                    |
| Other hand pinches alone for 250 ms                 | `adjust`: moving it up or down changes the brush size (below).                                                  |
| Both palms open for 1 s                             | A clear request (§10). While the other hand shows an open palm, the drawing hand's palm does not open the menu. |

Brush size while adjusting: `size = size₀ · 2^(rise / (0.25 · canvas height))`, where `rise` is
how far the other hand's fingertip moved up since the adjustment began; it is clamped and
rounded to the tool's range. Moving a quarter of the canvas height doubles or halves the size.

## 9. Two-hand transform maths

The view is a similarity transform `screen = s·R(θ)·world + t` (see
`docs/drawing-engine.md`). When the transform starts, the coordinator records the view `V₀ =
(s₀, θ₀, t₀)` and the two pinch points `a₀, b₀` (screen px). Every frame, with current points
`a, b`:

```
m₀ = (a₀ + b₀)/2        m = (a + b)/2              midpoints
d₀ = b₀ − a₀            d = b − a                  spans
k  = |d| / |d₀|                                    zoom factor (1 if either span < 40 px)
Δθ = wrap(∠d − ∠d₀), then dead zone: sign(Δθ)·max(0, |Δθ| − 4°)   (0 if rotation is off)
s  = clamp(s₀·k, 0.1, 20)    θ = θ₀ + Δθ
t  = (s/s₀)·R(Δθ)·(t₀ − m₀) + m
```

The world point under the starting midpoint stays under the current midpoint. Proof: that
point is `w = V₀⁻¹(m₀)`, so `s₀R(θ₀)w = m₀ − t₀`; then
`V(w) = (s/s₀)R(Δθ)(m₀ − t₀) + t = m`. Without clamping or the dead zone, a similarity is fixed
by two point pairs, so **both pinch points stay pinned** to the canvas: it behaves like
grabbing a sheet with two hands.

**No drift.** The view is always computed from `V₀` and the starting points, never by adding
per-frame increments. Returning the hands to where they started restores `V₀` exactly; a test
checks this after 10,000 random frames. When a briefly lost hand returns, the transform is
re-anchored (new `V₀`, new start points), so the canvas does not jump to where the hand would
have been.

The dead zone is continuous (rotation grows from 0 at 4°), so it does not snap. It stops the
small twists of a zoom gesture from rotating the canvas. **Rotate with two hands** can be
switched off.

## 10. Radial menu and the clear confirmation

**Opening.** An open palm held still for 700 ms opens the menu, centred on the index fingertip
and moved inward so the whole menu (labels included) stays on screen. While the palm is held,
the cursor shows the progress arc and "Hold still for the menu". Accidental opening is limited
in four ways:

- the palm must be still (it restarts if the palm moves more than 0.35 palm sizes);
- the hold is long;
- two open palms never open it;
- after the menu closes, the palm must drop before it can open the menu again.

**Choosing.** Items sit on a ring of radius 112 px, clockwise from the top. The highlighted item
is chosen by **direction** from the centre, not by touching it. A small movement (about 50–120 px)
reaches any item, which limits arm fatigue. Within 46 px of the centre, the centre is
targeted: it goes back in a submenu and closes the menu at the top level. Further than about
290 px, nothing is targeted. Sector and centre boundaries have hysteresis (7°, 8 px), so jitter
on a boundary does not flicker. A pinch chooses the item that was highlighted **when the pinch
started**: closing the fingers moves the fingertip, so the item under the end of the pinch may
be a different one. The menu keeps 600 ms of target history for this.

**Closing.** The menu closes when an item is chosen, from the centre, with Escape, with a mouse
press outside it, after 12 s without the highlight changing, or when the hand leaves. Undo,
redo and zoom keep it open, so they can be repeated. Items are buttons, so the menu also works
with a mouse.

| Item   | Does                                                                                    |
| ------ | --------------------------------------------------------------------------------------- |
| Pen    | Selects the pen                                                                         |
| Colour | Submenu: the 12 palette colours (switches to the pen if the tool does not use colour)   |
| Redo   | Redo (stays open; disabled when unavailable)                                            |
| Size   | Submenu: six sizes spread logarithmically over the current tool's range                 |
| Canvas | Submenu: zoom in, fit drawing, clear canvas…, reset view, zoom out, other modes, layers |
| Tools  | Submenu: pencil, marker, highlighter, line, rectangle, ellipse, select, hand            |
| Undo   | Undo (stays open; disabled when unavailable)                                            |
| Eraser | Selects the eraser                                                                      |

**Clearing.** Both palms open for 1 s (or **Canvas → Clear canvas…** in the menu) shows a
confirmation card at the top of the canvas, without blocking it. A thumbs up held for 400 ms
clears; a fist held for 400 ms cancels; the card's buttons work with the mouse. The button
being held fills up as the hold builds. Escape, 10 s without an answer, or the hand leaving
cancels. Clearing is undoable. An empty canvas shows "Nothing to clear" instead of asking.

## 11. 3D mode

In [3D mode](spatial-drawing.md) the recogniser, state machine and coordinator are unchanged;
only what the actions do is different. `spatialHandOptions` (`src/spatial/spatialHands.ts`)
plugs three seams of `HandInputController`: the session a gesture starts, the two-hand
transform and the second hand's adjustment.

| Gesture                           | Canvas                                 | 3D                                                               |
| --------------------------------- | -------------------------------------- | ---------------------------------------------------------------- |
| Pinch                             | Draw with the current tool             | Draw on the drawing plane (Orbit tool: orbit)                    |
| Two fingers                       | Erase (pixel or stroke mode)           | Erase whole 3D strokes (ray vs tube)                             |
| Fist                              | Pan                                    | Orbit the camera                                                 |
| Both hands pinch                  | Pan, zoom, rotate the canvas           | Pan, zoom, turn the camera about the vertical axis               |
| Other hand pinches, moves up/down | Brush size, ×2 per quarter view height | **Drawing depth**, 2 units per quarter view height, up = farther |
| Open palm held still              | Radial menu                            | 3D radial menu (Scene submenu instead of Canvas)                 |
| Both palms, then thumbs up        | Clear the canvas                       | Clear the 3D scene                                               |

- **Depth is never taken from the landmarks.** The drawing hand's cursor is a 2D point (the
  interaction region maps it onto the viewport, as on the canvas). It becomes a 3D point where
  the camera ray through it meets the drawing plane. MediaPipe's `z` is relative to the wrist
  and not metric, so it is ignored. Depth changes only when the other hand pinches and moves,
  or by keyboard, wheel or slider, and the hand cursor shows the value (`Depth +1.50`).
- **Two-hand camera** (`twoHandOrbit`, `src/spatial/orbitView.ts`): as on the canvas, the view
  is computed from the gesture's start, never accumulated. Moving the midpoint of the hands
  pans in the camera's plane at the target's distance. The distance is divided by the ratio of
  the hand spans, so spreading zooms in, as touch pinch-zoom does. Twisting the hands turns the
  azimuth. **Rotate with two hands** off keeps the angle fixed. Below a 40 px starting span the
  zoom is not applied.
- **No stroke during a turntable:** drawing, erasing or a two-hand gesture stops the turntable,
  because the drawing plane turns with the camera.
- The status bar names the 3D meanings: _Orbiting_ (fist) and _Drawing depth_ (other hand's
  pinch).
- Tested with synthetic gesture sequences through the real `HandInputController`
  (`src/spatial/spatialHands.test.ts`) and with a synthetic landmark recording played back in
  the browser ([testing.md](testing.md), iteration 9 log). **Not tried with a physical webcam.**

## 12. Calibration and tracking sensitivity

### Tracking sensitivity

**Sensitivity** (Low, Medium, High; Hand tracking → Hand tracker, or Settings) sets MediaPipe's
three confidence floors together (`minHandDetectionConfidence`, `minHandPresenceConfidence`,
`minTrackingConfidence`): 0.7, 0.5 (the library default) and 0.3. High finds hands in dim
light or at steep angles, but may also follow things that are not hands; Low ignores uncertain
detections. It changes what the tracker reports, not the gesture thresholds above. The tracker
options are updated without restarting the camera.

### The calibration wizard

`CalibrationRun` (`src/calibration/calibrationRun.ts`) is a pure state machine fed the session's
analysed frames, timed by the frames' own timestamps (so a recording plays through it exactly as
a camera does). Each step needs its condition to **hold** for a while; lapses shorter than
200 ms are bridged, so one bad frame does not restart a hold. A finished step pauses 700 ms so
the "Got it" is visible. Every step can be skipped, and so can the whole wizard.

| Step                   | Condition (and hold)                                                                   | Measured                                                              |
| ---------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 1. Position the camera | palm length 7–36% of the image height, palm centre at least 8% from the edges (800 ms) | nothing; hints say "move closer", "move back" or "towards the middle" |
| 2. Show an open hand   | the classifier's open palm, facing the camera (1 s)                                    | the drawing hand (its handedness) and the median open pinch ratio _o_ |
| 3. Pinch               | pinch ratio below 0.55 _o_ (700 ms)                                                    | median pinch ratio while closed, _c_                                  |
| 4. Release the pinch   | pinch ratio above halfway from _c_ to _o_ (500 ms)                                     | median pinch ratio while released, _r_                                |
| 5. Comfortable area    | 5 s of tracing with the index finger (time with a hand in view)                        | the drawing region                                                    |
| 6. Try the cursor      | rest 300 ms on each of five targets, mapped through the measured region                | nothing; it checks the result                                         |

The pinch and release conditions are relative to the person's own open hand, not to the
gesture thresholds being calibrated, so a hand whose pinch the current threshold misses can
still be calibrated.

The wizard follows one hand: the same tracked id while it stays in view, otherwise a hand of
the chosen handedness, otherwise the largest palm, so a second hand passing by does not take
over.

**Pinch threshold.** From the closed ratio _c_ and the released ratio _r_ (both in palm sizes):

- start at a third of the way from _c_ to _r_, `c + (r − c) / 3`, nearer the pinch so a
  half-closed hand does not draw;
- keep the release point (threshold × 1.4, §4) below 90% of _r_, so a relaxed hand always
  releases: `min(…, 0.9 r / 1.4)`;
- if that leaves less than `1.2 c + 0.02`, pinch and release were too alike to separate. The
  step is repeated with the notice "Pinch and open looked too alike…";
- clamp to the slider's range, 0.15–0.5.

In the synthetic browser run, _c_ = 0.11 and _r_ = 0.97 gave 0.40 (shown as 0.40 in the summary;
the default is 0.35).

**Drawing region.** The traced fingertip positions are reduced to their 5th–95th percentile box,
so a stray sample does not stretch it. The region (§7, which keeps the viewport's aspect ratio)
is the largest one that fits in that box, centred on it. A trace narrower than 12% of the image
in both directions is rejected ("That area was small…") and the step repeats.

Nothing changes until **Save calibration** on the summary, which applies the drawing hand, the
pinch threshold and the region through the same session methods as the settings controls, and
stores when it was done. Skipped steps keep the current values. While the wizard is open the
canvas ignores hand input. It is offered once, the first time the camera goes live, and can be
repeated from Settings → Calibration or the Gestures section.

**Verification.** `src/calibration/calibrationRun.test.ts` walks synthetic frames through every
step, the retries and skipping; `src/app/App.settings.test.tsx` and `App.gestures.test.tsx`
check the dialog, the camera errors and that a calibration pinch never draws. In Chromium, a
synthetic 17.5 s landmark recording played through the real tracking pipeline completed steps
1–5 and produced the summary above; the cursor test and the camera view were seen with
Chromium's fake camera (a test pattern without hands). **It has not been tried with a real hand
in front of a webcam**, so whether 700 ms holds and the measured thresholds suit real hands is
unverified.

## 13. Limitations and what is not yet verified

- **No physical-camera verification of the gesture engine yet.** The thresholds come from five
  real MediaPipe fixtures (§2) and synthetic hands. None of the fixtures is a real _pinch_. The
  pinch engage threshold (0.35) and release threshold (0.49) were chosen from geometry: a 1 cm
  fingertip gap is about 0.11 palm sizes and 4 cm is about 0.44. They have not been measured on
  real pinches. The **Pinch sensitivity** slider and its live ratio readout are there so users
  can tune it.
- **Confidence is a proxy.** The MediaPipe Tasks API exposes no per-hand presence score, so the
  handedness score stands in for it. On the real fixtures it ranged from 0.93 to 0.98. A badly
  tracked hand does not necessarily get a low handedness score, so the 0.6 floor catches only
  the worst frames. The time-based loss handling (§6) is the main safeguard.
- **Start tick.** The synthetic browser run showed a ~2 px tick at the start of a stroke begun
  at the exact instant a fast movement stopped: the filter is still settling. Real hands
  decelerate before pinching. The size of this effect on real hands is unmeasured.
- **Pinch-induced cursor motion.** Closing the thumb onto the index finger moves the index tip
  slightly. Back-dating starts the stroke where the pinch began, which helps. The motion during
  the closing frames is still part of the stroke.
- **Two-hand zoom is sensitive when the pinches start close together.** The zoom factor is
  the ratio of the pinch distances, as with touch pinch-zoom. Starting 60 px apart and spreading
  to 250 px zooms about 4×. The 40 px minimum span only guards against the degenerate case.
- **Crossing hands mid-transform** keeps both roles (the identity tracker holds the ids). The
  hands' line then points the other way, so with rotation on the canvas turns by about 180°:
  that is the pinned-points behaviour, but it is abrupt. Switch rotation off if this gets in
  the way.
- **Menu holds and answer holds are untested on real hands.** The 700 ms still hold, the
  stillness tolerance and the thumbs-up/fist answers (including thumbs up to accept a shape)
  were checked only on synthetic poses.
- **Lighting, skin tones, gloves, motion blur and hands at the image edge** are untested
  beyond the fixtures. The tracker's own limits apply (see `docs/hand-tracking.md`).

## 14. Tests

| What                                                                                                                                                                                                                                                                                                                                                             | Where                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Classifier on the real fixtures, synthetic poses, size and distance invariance, left hands, hysteresis, dead band                                                                                                                                                                                                                                                | `src/gestures/classifier.test.ts`                          |
| State machine: confirmation, back-dating, single-frame noise, holds, cooldown, rapid switching, loss bridging, splitting, re-arming, low confidence, 10 fps, label/state consistency                                                                                                                                                                             | `src/gestures/gestureMachine.test.ts`                      |
| Region maths: corners, uniform scale, clamping, mirroring                                                                                                                                                                                                                                                                                                        | `src/gestures/interactionRegion.test.ts`                   |
| Bindings, still menu hold, answer holds, select back-dating, hold restart on rebinding, abandon + latch                                                                                                                                                                                                                                                          | `src/gestures/gestureMachine.test.ts`                      |
| Coordinator: roles (dominant hand, left-handed, no switch mid-stroke), transform start, 300 ms grace cancel, release latch, **one-hand dropout** freeze/resume/timeout, brush size, menu (still vs moving palm), two-palm clear, menu/confirm modes, dismiss                                                                                                     | `src/gestures/coordinator.test.ts`                         |
| **Similarity-transform maths**: identity, both points pinned, pan, dead zone, rotation off, zoom clamp, minimum span, no drift over 10,000 frames                                                                                                                                                                                                                | `src/view/viewTransform.test.ts`                           |
| Radial menu: layout, edge clamping, targeting and hysteresis, choice at pinch start, keep-open items, nested levels and back, timeout                                                                                                                                                                                                                            | `src/input/radialMenu.test.ts`, `src/app/handMenu.test.ts` |
| Session: control published per frame, enable/disable, threshold, **two hands crossing**, dominant hand and hand-over, centre on hand                                                                                                                                                                                                                             | `src/tracking/handTrackingSession.gestures.test.ts`        |
| Canvas: pinch draws (back-dated, densified), release hook dropped, erase (both modes), fist pans, loss splits strokes, re-arm, stop mid-stroke, shape tool, mouse lock; two-hand transform pins the pinches, grace cancel, **hands crossing**, brush size, menu by hand, fresh pinch after choosing, dismiss on hand loss, clear confirm/cancel/nothing to clear | `src/input/handInput.test.ts`                              |
| 3D: pinch draws on the plane at the chosen depth, mirrored mapping, tube width, other-hand depth, fist orbit, two-hand zoom, two-finger erase, turntable stop                                                                                                                                                                                                    | `src/spatial/spatialHands.test.ts`                         |
| Calibration: walkthrough with measurements, too-alike and small-trace retries, skip all, second hand, threshold and region helpers                                                                                                                                                                                                                               | `src/calibration/calibrationRun.test.ts`                   |
| UI: pinch draws through the whole app, Gestures panel (incl. drawing hand, rotation, menu hold), guide, hand cards, menu (open by palm, mouse choice, submenu, Escape), clear prompt (cancel, clear)                                                                                                                                                             | `src/app/App.gestures.test.tsx`                            |

The scripted sequences (`src/test/gestureFixtures.ts`) move synthetic hands through poses at
30 fps, including gaps, low-confidence frames and a second hand. `src/test/gesturePlayback.ts`
plays them through a real `HandTrackingSession`.
