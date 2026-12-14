# Smart shape recognition

Smart shapes offers to replace a freehand stroke with the clean shape it resembles: a line,
circle, ellipse, rectangle, triangle or polygon (4–8 corners). It is **off by default**
(Properties → Smart shapes), it **only ever suggests**, and accepting is **one undoable step**.
Ordinary drawing is never converted on its own.

Code: `src/recognition/` (`fitting.ts` geometry, `shapeRecognition.ts` the classifier,
`shapeSuggestions.ts` the suggestion controller, `syntheticStrokes.ts` and `benchmark.ts` for
tests). Results on synthetic strokes: [benchmarks/shape-recognition.md](benchmarks/shape-recognition.md).

## 1. When a stroke is analysed

After every committed stroke (mouse, pen, touch or hand), if Smart shapes is on, the stroke is
analysed unless:

- it is an eraser stroke or already a shape;
- it is smaller than **24 CSS pixels on screen** (bounding-box diagonal at the current zoom), so
  dots and short ticks are ignored whatever the zoom level.

If it is recognised, a **dashed preview** of the shape appears over the stroke (the shape at the
stroke's own width, faint, under a dashed accent outline) with a chip: _Looks like a circle ·
Convert (Enter) · Keep (Esc)_. With hand control on, the chip also shows a thumbs-up icon.

| Accept                                                   | Keep the freehand stroke       |
| -------------------------------------------------------- | ------------------------------ |
| **Convert** button                                       | **Keep** button                |
| `Enter` (unless typing, or a control has keyboard focus) | `Esc`                          |
| Hold a **thumbs up** (hand control)                      | Start the next stroke          |
|                                                          | Wait 8 s                       |
|                                                          | Undo, erase or move the stroke |
|                                                          | Switch Smart shapes off        |

The thumbs-up binding is active only while a suggestion is on offer; drawing gestures keep
working meanwhile. While the radial menu or the clear confirmation is open, the chip is hidden
(and thumbs up answers the confirmation as before).

## 2. Conversion

`DrawingEngine.convertToShape(id, shape, label)` executes a `ReplaceStrokeCommand`: the stroke
keeps its **id, layer, brush, colour, width, opacity and start time**; its samples become the
shape's outline, stamped with the original stroke's duration (as a dragged shape would be). Undo
restores the original stroke object, samples and all. The step is labelled e.g. "Convert to
circle". Conversion is refused if the stroke changed or disappeared, sits on a locked or hidden
layer, or while a stroke or a move is in progress.

Circles, ellipses and rectangles become the existing exact shape kinds. Triangles and other
polygons use a new `polygon` shape (3–64 vertices, drawn with mitred joins), which is supported
by the renderer, hit testing, selection, SVG export and the project format (version 2).

## 3. The classifier

`analyzeStroke(points, { sensitivity, minSize, viewRotation })` returns the result, a reject
reason and every candidate it scored (used by tests and the benchmark).

### 3.1 Preparation

1. Remove repeated points; require at least 5 points and a bounding-box diagonal ≥ `minSize`.
2. **Resample** to 96 points evenly spaced along the path. Recognition then no longer depends on
   drawing speed (slow parts produce many samples, fast parts few).
3. **Smooth** with two passes of a [1 2 1]/4 kernel (ends fixed). This removes sample jitter
   that would otherwise inflate the path length and the measured turning.

### 3.2 Line

Fit a line by **total least squares** (principal axis of the points' covariance). Accept when:

- **straightness** = end-to-end distance ÷ extent along the line is high enough (a stroke that
  doubles back or closes up spans more than its chord), and
- **error** = RMS perpendicular distance ÷ end-to-end distance is below the threshold.

The ends are the stroke's first and last points projected onto the line. A line is checked first:
if it passes, nothing else is tried.

### 3.3 Closure and turning

A closed shape needs its ends to meet. The loop is cut where the two ends come **closest** (the
first and last 25% of the samples are searched), which trims both an overshoot past the start
and a short lead-in. The gap there must be at most the **closure** fraction of the path length,
and what remains must be at least 60% of the stroke.

The **total turning** of the loop (the sum of signed exterior angles) must be within 90° of
±360°. This rejects figure eights (≈ 0°), double loops (≈ 720°), spirals and scribbles before
any shape is fitted.

### 3.4 Circle and ellipse

The ellipse comes from the **area moments** of the closed outline (Green's theorem: centroid and
second moments of the enclosed region, not of the samples, so uneven sampling does not bias it).
The covariance's eigenvalues give the semi-axes `a = 2√λ₁`, `b = 2√λ₂` (exact for an ellipse)
and its eigenvectors the orientation.

- If `b/a` is at least the **circle ratio**, the stroke is offered as a circle, fitted by
  algebraic least squares (Kåsa: `x² + y² + Dx + Ey + F = 0`, solved by Cramer's rule in centred
  coordinates). Error = RMS of `|p − c| − r`.
- Otherwise it is an ellipse. Error = RMS of the radial distance to the ellipse.

Errors are divided by the bounding-box diagonal, so they are independent of size.

### 3.5 Polygons, triangles and rectangles

1. **Vertices:** Ramer–Douglas–Peucker on the closed loop (tolerance 4% of the diagonal), cut at
   the point farthest from the centroid and the point farthest from that, so the result does not
   depend on where drawing started.
2. **Pruning:** repeatedly drop a vertex that turns less than 25°, or, when a side is shorter
   than 12% of the longest, the gentler end of that side: a rounded corner seen as two.
3. **Refinement:** each side is fitted with a least-squares line through its samples, leaving out
   15% at each end (hands round corners off); corners are the intersections of neighbouring
   lines. Pruning is repeated on the refined corners.
4. **Cornerness:** for each vertex, the outline's turning within a window around it divided by
   the polygon's exterior angle there. A drawn corner concentrates its turning (≈ 1); a curve
   spreads it out. The mean must be ≥ 0.6 and every vertex ≥ 0.45. Without this check, a wobbly
   circle could pass as an octagon.
5. The polygon must be simple (no self-intersections), have an area of at least 3% of the
   diagonal squared, and no interior angle below 12°. 3–8 vertices are accepted.
6. A quadrilateral whose angles are all within the **right angle** tolerance of 90° is fitted as
   a **rectangle**: orientation from the length-weighted circular mean of the four side angles
   (averaging 4θ, so directions 90° apart agree), extents from the corners projected onto those
   axes, opposite sides averaged.

Error = RMS distance from each sample to the nearest polygon edge ÷ diagonal.

### 3.6 Choosing

Each candidate's **score** is its error divided by its kind's threshold (below 1 = acceptable).
The best candidate wins unless:

- its score is ≥ 1 (reject: _poor fit_), or
- the runner-up also fits and the best is not clearly better (best > 0.7 × runner-up): reject
  as _ambiguous_. A stroke halfway between a rounded square and a circle is left alone.

### 3.7 Snapping

Line directions, ellipse axes and rectangle sides within the **snap** tolerance of the screen's
horizontal or vertical are snapped onto it. The angles are measured on **screen**: with a
rotated canvas view, shapes snap to the screen's axes, not the drawing's.

## 4. Sensitivity

| Setting | Meaning                                                                         |
| ------- | ------------------------------------------------------------------------------- |
| Low     | Strict: only careful shapes; small gaps; rough rectangles become quadrilaterals |
| Medium  | Default                                                                         |
| High    | Accepts rougher shapes, wider gaps and less square corners                      |

The thresholds for each setting are listed in the generated
[benchmark](benchmarks/shape-recognition.md#thresholds). Tests check that the settings are
nested: whatever Low accepts, Medium accepts, and whatever Medium accepts, High accepts (on the
synthetic corpus).

## 5. Testing and benchmark

- `fitting.test.ts`: resampling, line and circle fits, ellipse moments (direction-independent),
  polygon helpers, turning numbers.
- `shapeRecognition.test.ts`: every kind × sizes 60/200/800 × four rotations × noise 0–2%, never
  the wrong kind and ≥ 98% recognised; 13 irregular strokes × 3 seeds recognised as nothing at
  every sensitivity; geometry accuracy (circle centre and radius, ellipse axes and angle,
  rectangle size and angle, triangle corners, line ends); snapping, including with a rotated view;
  overshoot and gaps; drawing direction and speed independence; reject reasons.
- `shapeSuggestions.test.ts`: offer, accept, undo/redo, withdrawal on each trigger, locked layer,
  on-screen size limit, rotated-view snapping.
- `npm run bench:shapes` regenerates [benchmarks/shape-recognition.md](benchmarks/shape-recognition.md);
  a test fails if the committed file is out of date.

The synthetic strokes are ideal shapes with three random low-frequency sinusoids added along the
normal (the "wobble", as a fraction of the shape's size), 0.6 units of Gaussian jitter per
sample, rounded corners and a 5–6% overshoot. The irregular set is a spiral, figure eight,
S curve, wave, zigzag, three-quarter arc, semicircle, L corner, lumpy blob, five-pointed star,
double loop, back-and-forth stroke and a scribble.

## 6. Limitations

- **Tuned on synthetic strokes only.** No set of real hand-drawn strokes (mouse or hand
  tracking) has been collected yet, so the thresholds may need adjusting for real drawing. The
  benchmark describes the synthetic corpus, not real-world accuracy.
- At high noise (≥ 3.5% wobble) some strokes are offered as a neighbouring kind: a rough
  rectangle as a quadrilateral, a small rough ellipse as an octagon, a small rough pentagon as
  a circle ([table](benchmarks/shape-recognition.md#wrong-kinds)). Nothing changes unless the
  suggestion is accepted.
- Stars and other concave polygons are deliberately not recognised (the star is in the
  irregular set). Arcs, rounded rectangles and regular-polygon snapping are not offered.
- A stroke that overlaps itself many times (going round a circle twice) is rejected rather than
  fitted.
- The suggestion applies to the last stroke only; there is no "recognise selection" command yet.
