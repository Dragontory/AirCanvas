# Signal processing

How AirCanvas turns noisy fingertip positions into a steady cursor and smooth strokes: the
filters, the curve and simplification algorithms, how they were evaluated, and what that
evaluation does **not** show. Results tables are generated; see
[benchmarks/filter-benchmark.md](benchmarks/filter-benchmark.md).

Code: `src/signal/` (filters, presets, curves, stroke conditioner, benchmark) and
`src/hands/handCursor.ts` (per-hand cursor filtering).

## 1. Where it sits in the pipeline

```mermaid
flowchart LR
  Tracker["Tracking worker<br/>21 landmarks per hand"] --> Identity["Hand identity<br/>(stable ids)"]
  Identity --> Cursor["HandCursorTracker<br/>one filter per hand"]
  Cursor --> Overlay["Preview overlay<br/>raw vs filtered trails"]
  Cursor --> Gestures["Gesture engine<br/>(state machine)"]
  Gestures --> HandInput["Hand input<br/>region mapping"]
  HandInput --> Conditioner["StrokeConditioner<br/>Catmull-Rom + corners"]
  Conditioner --> Engine["Drawing engine"]
```

The filtered cursor drives the preview overlay (iteration 4) and, since iteration 5, hand drawing.
The gesture engine decides when a stroke begins and ends
([gesture-recognition.md](gesture-recognition.md)). Hand input maps the cursor into viewport
pixels and conditions it there (2 px spacing, corners between segments of at least 6 px). Stable
points go to the drawing engine, and the provisional tail is drawn by the hand-cursor layer.

## 2. Units and coordinates

MediaPipe reports landmarks in normalised image coordinates: x ∈ [0, 1] across the width and
y ∈ [0, 1] down the height. On a 16:9 camera, 0.01 in x is 1.78 times as far as 0.01 in y.

Filters run in **image-height units (H)**: the point (x · W/H, y), where W/H is the aspect ratio.
This makes the space isotropic, so a speed in H/s means the same thing in every direction. The
One Euro speed term depends on that (section 4). It also keeps the parameters independent of the
camera resolution. After filtering, x is divided by the aspect ratio again.

Benchmark distances are reported in **pixels of a 720p image** (1 H = 720 px), the most common
webcam resolution.

## 3. Filter interface and restarts

```ts
interface SignalFilter {
  filter(value: readonly number[], timeMs: number): number[];
  reset(): void;
}
```

Every filter uses the **actual** interval Δt between samples. Tracking delivers 10–30 results per
second with irregular gaps, because the latest-frame-wins pipeline drops frames when inference is
busy. A filter written for a fixed rate would smooth differently at every frame rate. A repeated or
out-of-order timestamp returns the previous estimate unchanged.

The `HandCursorTracker` keeps one filter per hand id and **restarts** it:

- after a gap longer than **250 ms** (`resetGapMs`), so the cursor never glides across a tracking
  loss from where the hand was to where it reappears;
- when time goes backwards, for example when a recording loops;
- when the smoothing settings change (all hands);
- when the identity tracker assigns a new id, for example after a jump too large to be the same
  hand.

A restarted filter outputs its first sample unchanged.

## 4. Filters

### 4.1 Exponential moving average (EMA)

The continuous first-order low-pass τ·dy/dt = x − y, discretised exactly for an input held
constant over each interval:

```
y_k = y_{k−1} + α (x_k − y_{k−1}),   α = 1 − e^{−Δt/τ}
```

Because (1 − α(Δt))² = 1 − α(2Δt), two steps of Δt give the same result as one step of 2Δt. The
response does not depend on the frame rate, and a test checks this.

**Lag.** For a ramp x = v·t sampled every Δt, let e_k = x_k − y_k. Then
e_k = (1 − α)(e_{k−1} + vΔt). Its steady state is e = vΔt (1 − α)/α, so the output trails by

```
L = Δt / (e^{Δt/τ} − 1) ≈ τ − Δt/2
```

At τ = 60 ms and 30 fps, L = 44.9 ms. The benchmark measures 44.1–44.8 ms; the difference comes
from its ±2 ms timing jitter.

**Noise.** For white noise of standard deviation σ, the output variance is σ²·α/(2 − α). At
τ = 60 ms and 30 fps that is 0.52 σ, a 48% reduction, which is exactly what the benchmark measures.

**Trade-off.** The EMA is linear and time-invariant, so its delay is the same at every speed. In
distance, the lag grows with speed: 44.7 ms at 1 H/s is 32 px behind the finger at 720p. More
smoothing means more lag everywhere.

### 4.2 One Euro filter (default)

From Casiez, Roussel and Vogel, "1€ Filter: A Simple Speed-based Low-pass Filter for Noisy Input
in Interactive Systems", CHI 2012. Jitter is most visible when the hand is nearly still, and lag
is most visible when it moves fast, so the filter's cutoff rises with speed.

```
r     = 2π f_c Δt,     α(f_c) = r / (r + 1)              (first-order low-pass, backward Euler)
v_k   = (x_k − x_{k−1}) / Δt                             (speed from consecutive raw samples)
v̂_k   = v̂_{k−1} + α(d_cutoff) (v_k − v̂_{k−1})            (smoothed velocity)
f_c   = minCutoff + β · |v̂_k|
y_k   = y_{k−1} + α(f_c) (x_k − y_{k−1})
```

**Vectors.** AirCanvas filters (x, y) as one vector. |v̂| is the Euclidean norm of the smoothed
velocity, so both axes share one cutoff. With a cutoff per axis, a diagonal stroke would be
smoothed differently from a horizontal one, and the cursor would bend towards the axis that moves
faster. A test checks that motion at 45° lags exactly as much as horizontal motion.

**Speed from raw samples.** The original reference implementations take differences of
consecutive raw samples. Some later ports take the difference between the new sample and the
previous _estimate_. On a ramp that difference is vΔt + lag·v, which overstates the speed by the
factor 1 + L/Δt. That raises the cutoff for the wrong reason. AirCanvas uses raw samples, and a
test checks that a 3 H/s ramp yields a 3 H/s estimate.

**Seeded speed (a deliberate deviation).** The reference implementation starts the speed estimate
at 0, then low-passes towards the true speed. After a restart mid-motion, such as a hand that
reappears after a dropout, that makes the filter treat the hand as still and lag behind it.
AirCanvas uses the first interval's speed directly (derivative α = 1 for that interval). Measured
with the benchmark, the error in the 150 ms after a 400 ms dropout falls from 7.90 px (unseeded)
to 4.58 px, with jitter reduction and lag unchanged (one-off run of `measureFilter`, same synthetic
setup).

**Parameters.** Speeds are in H/s, so β is in Hz per H/s. The presets fix β = 20 and
d_cutoff = 1.5 Hz, and the strength slider moves minCutoff from 3 Hz down to 0.15 Hz
(geometrically; 0.67 Hz at 50%). On a ramp the steady-state lag of a first-order low-pass is
Δt(1 − α)/α, and with α = r/(r + 1) that is exactly Δt/r = 1/(2π f_c), whatever the frame rate. At
1 H/s the cutoff is 0.67 + 20 = 20.7 Hz, which gives a lag of 7.7 ms. The benchmark measures 7.6 ms.

β was chosen with a sweep at minCutoff 0.67 Hz and d_cutoff 1.5 Hz. This was a one-off run of
`measureFilter` on the benchmark's synthetic data, 30 seeds:

| β   | Jitter reduction | Lag at 0.25 / 1 / 3 H/s (ms) | Zigzag max deviation (px) | Quick-move overshoot (px) | After dropout (px) |
| --- | ---------------: | ---------------------------: | ------------------------: | ------------------------: | -----------------: |
| 10  |              69% |              50 / 14.8 / 5.1 |                      5.78 |                      1.17 |               7.34 |
| 15  |              67% |              36 / 10.1 / 3.4 |                      3.76 |                      1.41 |               5.59 |
| 20  |              65% |               28 / 7.6 / 2.6 |                      3.18 |                      1.55 |               4.58 |
| 30  |              62% |               19 / 5.1 / 1.7 |                      3.09 |                      1.76 |               3.50 |

β = 20 is the knee. The zigzag deviation is already below the raw signal's 3.62 px, and lag at
drawing speeds is under 8 ms. Going to β = 30 improves shape very little and gives up more jitter
reduction.

**What the slider can and cannot do.** With β = 20, the noise in the speed estimate itself raises
the cutoff at rest above minCutoff. The slider therefore moves the One Euro filter between 47% and
72% jitter reduction, a narrower range than the EMA's, while lag at 1 H/s stays between 6.8 and
7.8 ms. One Euro also smooths less while moving by design: with the lag removed, its error at
1 H/s is 1.65 px against the EMA's 0.99 px. That is the trade the filter makes. Moving jitter is
hard to see, and lag is easy to feel.

### 4.3 Constant-velocity Kalman filter (for comparison)

Each axis has the state s = [p, v]ᵀ and is filtered independently with identical parameters, which
keeps the filter isotropic. The model is constant velocity driven by white-noise acceleration of
spectral density q:

```
F = | 1  Δt |      Q = q | Δt³/3  Δt²/2 |      H = [1  0],   R = σ²
    | 0   1 |            | Δt²/2  Δt    |
```

Q follows from integrating the process noise through the dynamics. With G = [0, 1]ᵀ and
F(τ)G = [τ, 1]ᵀ:

```
Q = ∫₀^Δt F(τ) G q Gᵀ F(τ)ᵀ dτ = q ∫₀^Δt [[τ², τ], [τ, 1]] dτ
```

Each step runs the usual predict and update:

```
s⁻ = F s,   P⁻ = F P Fᵀ + Q
K  = P⁻ Hᵀ / (H P⁻ Hᵀ + R),   s = s⁻ + K (z − H s⁻),   P = (I − K H) P⁻
```

The implementation stores the three distinct entries of the symmetric P. On the first sample the
position is set to the measurement and P = diag(σ², 1 (H/s)²). q is in H²/s³, σ = 0.002 H, and the
strength slider moves q from 0.3 down to 0.001 H²/s³.

**Behaviour.** At a fixed rate this converges to an α-β tracker. It has **no lag at constant
velocity**, which the benchmark confirms at −0.1 to 0.0 ms. The price is overshoot on sudden
changes. After a quick move stops, the velocity estimate carries the cursor on: 32.8 px at 50%
strength, against 3.0 px for the raw signal. To track constant velocity it must also trust a
velocity estimated from noisy differences, so its jitter reduction is weak: 29% at 50%. Stronger
settings (lower q) smooth more but overshoot more, up to 46 px.

The filter is offered for comparison, which is what the roadmap asks for, and it is not
recommended for drawing. Better motion models, such as constant acceleration or interacting
multiple models, are out of scope.

### 4.4 Summary at the default strength

From [the generated report](benchmarks/filter-benchmark.md) (synthetic data, 30 seeds):

| Filter   | Jitter reduction | Lag at 1 H/s | Zigzag max deviation | Quick-move overshoot | After dropout |
| -------- | ---------------: | -----------: | -------------------: | -------------------: | ------------: |
| Raw      |               0% |       ≈ 0 ms |              3.62 px |              3.02 px |       2.03 px |
| EMA      |              48% |      44.7 ms |              9.98 px |              1.25 px |      10.21 px |
| One Euro |              65% |       7.6 ms |              3.18 px |              1.55 px |       4.58 px |
| Kalman   |              29% |      −0.1 ms |             10.93 px |             32.78 px |       1.86 px |

One Euro is the default because it is the only filter that improves jitter, shape and overshoot
together, at single-digit lag.

## 5. Cursor overlay

With **Show cursor trails** on (Hand tracking tab → Smoothing), the preview draws the last second
of each hand's cursor:

- **Raw:** white dots joined by a thin line, one dot per tracker result.
- **Filtered:** a 2.5 px curve in the hand's colour that fades with age, ending in a ring at the
  current filtered position. The trail goes through the stroke conditioner (section 6) in screen
  pixels, so the overlay also shows how a hand stroke will be drawn.

Mirroring applies to the display only, as for the skeleton.

## 6. Stroke conditioning: curves through sparse samples

Pointer input arrives at 60–240 Hz, so the engine's midpoint quadratic smoothing (see
[drawing-engine.md](drawing-engine.md)) has dense input. Hand tracking delivers about 30 samples
per second, so a fast stroke has only a few samples per curve:

- straight segments look faceted;
- midpoint quadratics cut inside curves and do not pass through the samples.

`StrokeConditioner` replaces both.

### 6.1 Centripetal Catmull-Rom

Each segment between samples P1 and P2 is a cubic determined by P0…P3. Its knots are spaced by
chord length to the power α:

```
t_{i+1} = t_i + |P_{i+1} − P_i|^α,   α = 0.5 (centripetal)
```

Yuksel, Schaefer and Keyser (2011) showed that α = 0.5 guarantees no cusps and no self-intersections
within a segment, and keeps the curve close to its control polygon. The uniform variant (α = 0)
forms loops when samples are unevenly spaced, which is common when a hand slows down for a turn.
A test reproduces such a loop with α = 0 and shows that α = 0.5 avoids it.

Points are evaluated with the Barry–Goldman pyramidal formulation. Each A is a linear
interpolation between neighbouring control points, each B between neighbouring A's, and C between
the two B's:

```
A_j = lerp(P_{j−1}, P_j) over [t_{j−1}, t_j]          (j = 1, 2, 3)
B_1 = lerp(A_1, A_2) over [t_0, t_2],   B_2 = lerp(A_2, A_3) over [t_1, t_3]
C   = lerp(B_1, B_2) over [t_1, t_2]
```

The curve passes through every sample and is C¹ at the joins. Coincident samples, where a knot
interval is 0, are guarded with an ε, and exact duplicate positions are skipped on input.

**Endpoints.** The first and last segments have no outer neighbour, so a phantom point
P₋₁ = 2P₀ − P₁ is used: P₁ reflected through P₀.

**Densification.** Each segment is evaluated at ⌈chord / maxSpacing⌉ steps, capped at
`maxStepsPerSegment`. The defaults are 2 px and 32 steps. Time and pressure are interpolated
linearly along the segment.

### 6.2 Corner preservation

A spline through a sharp turn rounds it off and overshoots. A sample counts as a **corner** when:

- the turning angle there (the angle between incoming and outgoing direction, computed with
  `atan2` of the cross and dot products) is at least **55°**; and
- both neighbouring segments are at least `minCornerSegment` long (1.5 px by default).

The second condition matters. When the hand is nearly still, jitter produces tiny segments
pointing in random directions. Treating each of those as a corner would make ink look jagged.

At a corner, the segments on either side use a phantom point in place of the neighbour across the
corner. The curve arrives along the incoming chord and leaves along the outgoing chord, so the
corner stays sharp.

### 6.3 Incremental output

Segment k, from sample k to k + 1, depends on samples k − 1 … k + 2. Corner flags at k and k + 1
depend on the same samples. As soon as sample k + 2 exists, segment k is **final**. Each `push`
returns:

- `stable`: newly finalised points, appended exactly once;
- `tail`: a provisional curve from the last stable point to the newest sample, recomputed on every
  update.

The displayed curve always reaches the newest sample, so conditioning adds **no display lag**.
Only the shape of the last segment or two can change as samples arrive. Tests check that the
incremental output equals the batch output exactly.

### 6.4 Results

Noise-free 30 Hz samples of known paths (mean / max distance to the true path, px at 720p):

| Path                                | Straight segments | Midpoint quadratic | Centripetal CR | CR + corners |
| ----------------------------------- | ----------------: | -----------------: | -------------: | -----------: |
| Circle r = 0.15 H at 2.4 H/s        |       2.44 / 3.68 |        3.57 / 5.27 |    0.31 / 2.26 |  0.31 / 2.26 |
| Zigzag, a sample on every corner    |       0.00 / 0.00 |        0.08 / 2.55 |    0.16 / 1.51 |  0.00 / 0.00 |
| Zigzag, corners between samples (7) |       0.18 / 3.85 |        0.26 / 4.32 |    0.19 / 2.91 |  0.16 / 3.62 |

When a corner falls _between_ samples, no method can know exactly where it was. Plain Catmull-Rom
then has the lowest maximum, and corner detection the lowest mean. The full table is in the
[report](benchmarks/filter-benchmark.md#curves-through-sparse-samples).

## 7. Simplification: Ramer–Douglas–Peucker

`simplifyIndices(points, tolerance, keep)` keeps the endpoints, finds the point furthest from the
chord, keeps it if it is further than the tolerance, and repeats on both halves. The
implementation uses an explicit stack, so long strokes cannot overflow the call stack. It runs in
O(n log n) typically and O(n²) in the worst case.

Indices in `keep` (corners) split the polyline into ranges that are simplified independently, so
corners are never removed or moved. `simplifyStroke` applies this to timed samples and returns the
original sample objects, with exact timestamps and pressures.

Guarantee (tested on random strokes): every removed point lies within the tolerance of the
simplified segment between its kept neighbours. On the benchmark's conditioned spiral of 3190
points, tolerances of 0.25 / 0.5 / 1 / 2 px keep 113 / 94 / 57 / 48 points.

Simplification is still not applied. Hand strokes are stored as the conditioner's densified
output, about one point per 2 screen pixels: a stroke across a 1,000 px canvas stores about 500
points. Storing a simplified form is deferred to iteration 7, where projects are saved and their
size matters.

## 8. Benchmark methodology

`npm run bench:filters` regenerates
[`docs/benchmarks/filter-benchmark.md`](benchmarks/filter-benchmark.md) in about a second.
`npm run bench:filters -- --check` exits with status 1 when the file is stale. A test in
`src/signal/benchmark/benchmark.test.ts` compares the committed file with a fresh render, so the
published numbers cannot drift from the code.

- **Ground truth.** Each scenario is an exact function of time: still, straight lines at 0.25 / 1
  / 3 H/s, a circle, a circle with 20% of frames dropped, a 90° zigzag, a quick 0.4 H move in
  150 ms (minimum-jerk profile), and a line with a 400 ms dropout.
- **Sampling.** 30 fps with uniform ±2 ms timing jitter, plus white Gaussian noise
  (Box–Muller) of σ = 0.002 H per axis. A seeded `mulberry32` generator makes every run identical.
  Figures are means over 30 seeds.
- **Restarts.** Filters restart after gaps longer than 250 ms, as in the app.
- **Lag.** The delay τ that minimises the RMS distance between the estimate at t and the truth at
  t − τ. It is found with a 10 ms grid over −100…400 ms, then golden-section search.
- **Path error.** Exact distance to the true path (analytic for the circle, point-to-polyline for
  the zigzag), so timing does not affect shape metrics.
- Every metric is defined at the end of the report.

### Caveats

- **The noise is a model.** Real landmark noise is correlated from frame to frame. It depends on
  pose, lighting, motion blur and the camera, includes occasional jumps, and adds physiological
  tremor (roughly 8–12 Hz). White Gaussian noise is a reasonable first approximation, not a
  measurement. The noise-sensitivity table shows how results move at σ/2 and 2σ.
- **No webcam has been measured yet.** The only real MediaPipe data available so far is still
  photos through Chromium's fake camera (iteration 3). There the index-tip position varied by
  σ ≈ 0.0002–0.0005 H (0.14–0.34 px at 720p) over 60 frames of the same still photo. That shows the model's own
  frame-to-frame variation on a static image. It says nothing about sensor noise or hand tremor.
  The presets may need retuning on physical webcams. See
  [testing.md](testing.md#iteration-4-log).
- **Processing lag only.** "Lag" here is the filter's delay relative to its input. It excludes
  camera exposure and transport, inference time and display. Those are measured separately as
  pipeline timings ([computer-vision.md](computer-vision.md)), and true end-to-end latency has not
  been measured.
- **30 fps assumed.** Real tracking runs at 10–30 fps with dropped frames. The 20%-drop circle
  covers part of that.

## 9. References

- G. Casiez, N. Roussel, D. Vogel. _1€ Filter: A Simple Speed-based Low-pass Filter for Noisy
  Input in Interactive Systems._ CHI 2012.
- C. Yuksel, S. Schaefer, J. Keyser. _Parameterization and applications of Catmull–Rom curves._
  Computer-Aided Design 43(7), 2011.
- P. J. Barry, R. N. Goldman. _A recursive evaluation algorithm for a class of Catmull–Rom
  splines._ SIGGRAPH 1988.
- U. Ramer (1972); D. Douglas, T. Peucker (1973): polyline simplification.
- Y. Bar-Shalom, X. R. Li, T. Kirubarajan. _Estimation with Applications to Tracking and
  Navigation_, 2001: discrete white-noise-acceleration model.
