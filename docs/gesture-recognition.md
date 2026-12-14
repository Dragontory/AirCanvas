# Gesture recognition

How AirCanvas turns hand landmarks into gestures, and gestures into drawing, erasing and panning.
The code lives in `src/gestures/` (pure and framework-free) and `src/input/handInput.ts` (which
drives the canvas).

Status: iteration 5. Point, pinch, two-finger erase and fist pan act on the canvas. Open palm
and thumbs up are recognised and shown, but they have no action yet. The radial menu, confirm
and two-hand gestures come in iteration 6.

## 1. Pipeline

```
camera frame ─► MediaPipe Hand Landmarker (worker) ─► HandObservation (21 image + 21 world landmarks)
   └─► identity tracking (stable ids) ─► cursor filtering (One Euro: fingertip and palm centre)
   └─► analyzeHand (finger bends, palm size, pinch distance)
   └─► gestureFeatures ─► classifyGesture (per frame, per hand)
   └─► GestureMachine (controlling hand only: timing, hysteresis, loss handling)
         = AnalyzedFrame.control: state, debounced gesture, hold progress, begin/end events
   └─► HandInputController: maps the cursor through the interaction region and runs the
       same tool sessions the mouse uses (src/input/toolSessions.ts)
```

The gesture machine runs inside `HandTrackingSession`, so recordings played back from a file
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

`GestureMachine` turns the per-frame labels into actions for one hand, the **controller**: the
longest-tracked visible hand, which is the lowest id. The controller keeps control while
briefly out of view, so a stroke never jumps to the other hand.

States: `no-hand`, `hovering`, `drawing`, `erasing`, `panning`, `tracking-lost`. The spec's
`menu-open`, `selecting` and `transforming` states arrive with their gestures in iteration 6.

```
                 pinch ≥ 40 ms (armed, back-dated)         two fingers ≥ 200 ms   fist ≥ 120 ms
   no-hand ──► hovering ──────────────────────────► drawing   hovering ──► erasing   hovering ──► panning
                   ▲            gesture gone ≥ 60 ms   │          ▲                 │
                   └───────────────────────────────────┘          └─ released / switched (cooldown 150 ms)

   any state ── no reliable hand ──► tracking-lost ── back within 100 ms ──► continue the same action
                                         │ ── back within 500 ms ──► same gesture: a new stroke; otherwise hovering
                                         └─ gone 500 ms ──► no-hand (reset; the pinch must be re-formed)
```

| Timing              | Default | Purpose                                                                             |
| ------------------- | ------- | ----------------------------------------------------------------------------------- |
| `confirmMs`         | 40 ms   | A pinch must last about 2 frames: single-frame misclassifications do nothing.       |
| `eraseHoldMs`       | 200 ms  | Two fingers must be held (the **Erase hold** slider, 0–600 ms).                     |
| `panHoldMs`         | 120 ms  | A fist must be held.                                                                |
| `releaseMs`         | 60 ms   | The active gesture must be gone this long before its action ends.                   |
| `switchCooldownMs`  | 150 ms  | After an action ends, a _different_ action cannot start.                            |
| `bridgeMs`          | 100 ms  | Tracking gaps this short are bridged: the stroke continues.                         |
| `lossTimeoutMs`     | 500 ms  | Beyond this, everything resets.                                                     |
| `displayDebounceMs` | 80 ms   | The displayed gesture name changes only after the new gesture has lasted this long. |
| `minConfidence`     | 0.6     | Frames below this are treated as missing.                                           |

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
- **Re-arming.** A pinch already formed when the hand appears (or when hand control is turned
  on) does not draw. The machine is armed only by a frame that is not a pinch, so the user must
  open and re-close their fingers. The cursor says "Open the pinch, then pinch to draw". This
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

- a ring the size of the acting brush at the current zoom;
- a filled centre while drawing, and four arrows while panning;
- the progress arc for holds;
- the provisional stroke tail;
- hints for re-arming, tracking loss and "Mouse in use".

## 8. Limitations and what is not yet verified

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
- **One controlling hand.** The second hand is tracked and labelled but has no action until the
  two-hand gestures in iteration 6.
- **Lighting, skin tones, gloves, motion blur and hands at the image edge** are untested
  beyond the fixtures. The tracker's own limits apply (see `docs/hand-tracking.md`).

## 9. Tests

| What                                                                                                                                                                                 | Where                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| Classifier on the real fixtures, synthetic poses, size and distance invariance, left hands, hysteresis, dead band                                                                    | `src/gestures/classifier.test.ts`                   |
| State machine: confirmation, back-dating, single-frame noise, holds, cooldown, rapid switching, loss bridging, splitting, re-arming, low confidence, 10 fps, label/state consistency | `src/gestures/gestureMachine.test.ts`               |
| Region maths: corners, uniform scale, clamping, mirroring                                                                                                                            | `src/gestures/interactionRegion.test.ts`            |
| Session: control published per frame, enable/disable, threshold, **two hands crossing**, controller hand-over, centre on hand                                                        | `src/tracking/handTrackingSession.gestures.test.ts` |
| Canvas: pinch draws (back-dated, densified), release hook dropped, erase (both modes), fist pans, loss splits strokes, re-arm, stop mid-stroke, shape tool, mouse lock               | `src/input/handInput.test.ts`                       |
| UI: pinch draws through the whole app, Gestures panel, guide (button, `G`, close), hand cards                                                                                        | `src/app/App.gestures.test.tsx`                     |

The scripted sequences (`src/test/gestureFixtures.ts`) move synthetic hands through poses at
30 fps, including gaps, low-confidence frames and a second hand. `src/test/gesturePlayback.ts`
plays them through a real `HandTrackingSession`.
