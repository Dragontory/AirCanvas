# Drawing engine

This document describes how AirCanvas captures, stores, edits and renders strokes, and how the
canvas view (zoom, pan, rotation) maps between screen and document. It covers what is
implemented today. The 3D mode has its own document and engine, described in
[spatial-drawing.md](spatial-drawing.md); it shares only the command history
(`src/engine/history.ts`, generic over the document type) with this engine.

Source: `src/math/`, `src/view/`, `src/engine/`, `src/render/`, `src/input/`.

## 1. Data model

A drawing is an ordered list of **layers** and an ordered list of immutable **strokes**. Layer
order is stacking order (index 0 is the bottom); stroke order is paint order within each layer.

```ts
interface StrokePoint {
  x: number; // world coordinates
  y: number; // world coordinates
  t: number; // ms since the stroke started
  pressure: number; // [0, 1]; 0.5 for devices that cannot measure it
}

interface Stroke {
  id: string; // RFC 4122 v4 UUID
  layerId: string; // the layer the stroke belongs to
  startedAt: number; // Unix epoch ms
  brush: 'pen' | 'pencil' | 'marker' | 'highlighter' | 'eraser';
  color: string; // '#rrggbb'
  width: number; // world units
  opacity: number; // [0, 1]
  points: StrokePoint[]; // freehand samples, or a shape's sampled outline
  shape?: ShapeDescriptor; // exact geometry for line / rectangle / ellipse / polygon strokes
}

interface Layer {
  id: string;
  name: string;
  visible: boolean; // hidden layers are not drawn, exported, selected or erased
  locked: boolean; // locked layers cannot be drawn on, erased, selected or deleted
  opacity: number; // [0, 1], applied to the layer as a whole
}

type ShapeDescriptor =
  | { kind: 'line'; start: Vec2; end: Vec2 }
  | {
      kind: 'rectangle' | 'ellipse';
      center: Vec2;
      halfWidth: number;
      halfHeight: number;
      rotation: number; // radians
    }
  | { kind: 'polygon'; points: Vec2[] }; // 3–64 vertices, closed (from shape recognition)
```

Why vectors and not pixels:

- **Undo is exact and cheap.** An edit adds, removes or replaces whole objects. No pixel
  snapshots are kept.
- **Resolution independence.** Strokes re-render crisply at any zoom, on HiDPI screens and, later,
  in SVG export.
- **Replay.** `startedAt` (absolute) plus per-sample `t` (relative) reconstruct the drawing's
  timeline at sample precision.
- **Re-processing.** Raw samples are preserved, so a better smoothing algorithm can be applied to
  old drawings.

The **eraser is also a stroke.** It is rendered with `destination-out` compositing (§6), so erasing
is undoable, replayable and resolution-independent like any other edit.

**Shapes are strokes too.** A rectangle is a pen stroke whose `shape` holds the exact geometry and
whose `points` hold a sampled outline: 4 corners for a rectangle, 64 samples for an ellipse, the
two endpoints for a line, the vertices for a polygon. Rendering uses the exact geometry (true
`ellipse()` arcs, mitred rectangle and polygon corners). Polygons are not a drawing tool: they
come from [shape recognition](shape-recognition.md), which can replace a freehand stroke with a
shape stroke. Hit testing, bounds and selection use the outline, so every tool that works
on strokes works on shapes without special cases.

### Layers

Strokes of all layers share one list (which also records the order they were made in), and each
stroke names its layer. Keeping strokes in one list means every existing stroke operation —
selection, hit testing, move, delete — works across layers unchanged; a layer is a grouping
used by the renderer and by the rules below.

- **The active layer** receives new strokes. The engine stamps the layer when a stroke _begins_,
  and switching layers first commits an open stroke, so a stroke can never straddle two layers.
- **Locked or hidden layers** refuse new strokes (`beginStroke` returns false; the canvas shows
  a notice with a one-click Unlock/Show). Their strokes are excluded from selection, the stroke
  eraser and Select all (`engine.editableStrokes()`), and locking or hiding a layer prunes them
  from the current selection. Clear canvas removes strokes on unlocked layers only. A locked
  layer cannot be deleted; the last layer can never be deleted.
- **Erasers cut only their own layer**, because each layer is rendered in isolation (§8).
- Visibility and locking are **view state**, not edits: they are saved with the project but not
  recorded in the undo history. Name, opacity, order, adding and deleting are undoable.
- At most 32 layers. New layers are inserted directly above the active one and named
  "Layer N", N being one more than the highest number in use.

See [`project-format.md`](project-format.md) for how layers and strokes are saved.

## 2. Coordinate systems and the view transform

| Space  | Unit            | Origin                    | Used by                                  |
| ------ | --------------- | ------------------------- | ---------------------------------------- |
| Client | CSS px          | Browser viewport top-left | `PointerEvent.clientX/Y`                 |
| Screen | CSS px          | Canvas element top-left   | Input, overlays, marquee, brush cursor   |
| World  | world units     | Document origin           | Stored strokes; everything in the engine |
| Device | physical pixels | Backing-store top-left    | Canvas rasterisation                     |

```
screen = client − elementRect.topLeft
screen = V(world)    = s · R(θ) · world + t           (the view)
world  = V⁻¹(screen) = (1/s) · R(−θ) · (screen − t)
device = D · screen,  D = diag(sx, sy),  sx = backingWidth / cssWidth,  sy = backingHeight / cssHeight

R(θ) = | cos θ  −sin θ |
       | sin θ   cos θ |
```

Separate `sx` and `sy` absorb the rounding of fractional backing-store sizes, for example at 125%
Windows display scaling.

### Why a similarity, stored as parameters

The view `V` is a **similarity transform**: uniform scale `s`, rotation `θ` and translation `t`.
It is stored as the four numbers `{ scale, rotation, tx, ty }` (`src/math/similarity.ts`), not as a
general 2×3 matrix, for three reasons:

1. **No drift.** Composing many matrix products accumulates floating-point error. A matrix that
   was a pure zoom and rotation slowly acquires shear and non-uniform scale. Parameters cannot
   represent shear, so the view stays a similarity forever.
2. **Exact, cheap inverse.** `V⁻¹` is itself a similarity with scale `1/s`, rotation `−θ` and
   translation `−(1/s)·R(−θ)·t`. There is no determinant and no division by a near-zero value.
3. **Readable state.** Zoom percentage and rotation angle are read directly from the state.

For drawing, the similarity is converted to a Canvas matrix in `[a, b, c, d, e, f]` order
(`src/math/affine.ts`, which also provides exact multiplication and inversion):

```
[a b c d e f] = [s·cos θ, s·sin θ, −s·sin θ, s·cos θ, tx, ty]
```

### View operations (`src/view/viewTransform.ts`)

All operations are pure functions that return a new view.

**Zoom and rotate around an anchor.** To zoom toward the cursor, the world point under the
cursor must stay under the cursor. Let `a` be the anchor in screen space and `w = V⁻¹(a)` the
world point under it. Choose the new scale (or rotation) and solve for the translation that maps
`w` back onto `a`:

```
a = s′ · R(θ′) · w + t′    ⇒    t′ = a − s′ · R(θ′) · w
```

Wheel zoom multiplies the scale by `e^(−k·Δ)` with `k = 0.0035`. This is multiplicative, so
zooming in and back out by the same wheel distance returns exactly to the start. `Δ` is clamped
to ±60 px per event, so one coarse mouse-wheel notch zooms by at most about 23%. Zoom is
clamped to 10%–2000%. Buttons and keyboard shortcuts zoom by √2, so two presses double the
scale.

**Keyboard rotation snaps.** `,` and `.` rotate to the next multiple of 15° in the chosen
direction, `θ′ = (round(θ/15°) ± 1)·15°`. Repeated presses land exactly on 15°, 30°, … with no
accumulated error. Rotation is normalised to (−π, π].

**Fit to content.** The content bounds are rotated into the current view orientation and measured
there, and the scale is chosen so that the extent fits the viewport minus 48 px of padding:
`s = min(W_avail / w_rot, H_avail / h_rot)`. The bounds' centre is then anchored at the viewport
centre. The current rotation is preserved.

**Two-point transform (two-hand gestures).** `twoPointView(V₀, [a₀, b₀], [a, b])` returns the
view that keeps the canvas pinned under two moving points: the midpoint carries the same world
point, the scale follows the distance ratio and the rotation follows the angle of `b − a`
(with an optional dead zone). It is always computed from the view and points at the start of the
gesture, so it cannot drift. The derivation is in
[gesture-recognition.md](gesture-recognition.md#9-two-hand-transform-maths).

**Tests.** Unit tests check:

- screen ↔ world round-trips for random views;
- that an anchored world point stays fixed through 10,000 interleaved zoom and rotate steps;
- that a random sequence of 1,000 zoom, rotate and pan operations, reversed exactly, returns
  to the identity within 1e-9;
- that 15° snapping wraps after a full turn;
- the fit maths, including rotated content;
- that the two-point transform pins both points, and restores the starting view exactly after
  10,000 random frames.

### Where the view lives

The view state is in a framework-agnostic Zustand store (`src/state/viewStore.ts`). The renderer
and the input layer read it imperatively, and React components subscribe only to the values
they show (the zoom percentage and the rotation in degrees). Panning therefore never re-renders
the inspector or the tool rail.

**View lock (AR mode).** `lockView(transform)` fixes the view and remembers the previous one;
while locked, every user operation (`panBy`, `zoomBy`, `zoomTo`, `rotateBy`, `stepRotation`,
`resetRotation`, `resetView`, `fitTo`) is ignored, and `setTransform` (used when a drawing is
opened) updates only the remembered view. `unlockView()` returns to the remembered view.
`selectDrawingView` is the view that belongs to the drawing (the remembered one while locked);
autosave stores that. See [ar-mode.md](ar-mode.md#2-geometry-the-ar-frame-and-the-locked-view).

## 3. Input (`src/input/toolSessions.ts`, `canvasInput.ts`, `handInput.ts`)

Every press starts one **session** chosen by the active tool. The session receives all moves
until release, so tools never interfere with each other mid-gesture. Sessions live in
`toolSessions.ts` and take device-independent samples (viewport position, time, pressure).
Mouse, pen and touch (`canvasInput.ts`) and hand gestures (`handInput.ts`, a pinch is a press)
drive the same sessions. An `InputLock` lets only one device hold a session at a time, because
the engine has a single in-progress stroke.

| Tool                               | Session           | Notes                                                   |
| ---------------------------------- | ----------------- | ------------------------------------------------------- |
| Pen, pencil, marker, highlighter   | `draw`            | Freehand samples, mapped through `V⁻¹`                  |
| Eraser (pixel mode)                | `draw`            | An eraser stroke                                        |
| Eraser (stroke mode)               | `erase`           | Marks whole strokes along the path; deletes on release  |
| Line, rectangle, ellipse           | `shape`           | Drag in screen space, then map the shape to world space |
| Select, pressing on a stroke       | `select` → `move` | Becomes a move after 3 px of travel                     |
| Select, pressing on empty canvas   | `marquee`         | Live rectangle selection                                |
| Hand, Space held, or middle button | `pan`             | Translates the view by the pointer delta                |

- **Pointer capture** keeps a session alive when the pointer leaves the canvas.
- **One active pointer.** Extra touches are ignored rather than interleaved.
- **Coalesced events.** Browsers dispatch at most one `pointermove` per frame but may have
  received many hardware samples (pens and gaming mice report at 120–1000 Hz).
  `getCoalescedEvents()` recovers them all, which visibly smooths fast curves.
- **Style is read at the start of a session**, so tool changes never alter a stroke in progress.
- **Escape** cancels the session in progress: a stroke is discarded, a move snaps back, a marquee
  restores the previous selection. The listener runs in the capture phase and marks the event
  handled, so the global Escape shortcut (deselect) does not also fire.
- **Wheel.** Ctrl/⌘ + wheel zooms at the cursor. Browsers report trackpad pinch as a Ctrl + wheel
  event, so pinch zoom uses the same path. Alt + wheel rotates (one 100 px notch = 15°). A plain
  wheel pans, and Shift pans horizontally. Deltas in lines or pages are normalised to pixels first.
  The listener is non-passive, so it can prevent the browser's page zoom.

### Shapes are dragged in screen space

The drag is evaluated in **screen** coordinates and the resulting shape is mapped into world
space with `V⁻¹`. As a result:

- a rectangle drawn on a rotated canvas stays aligned with the screen. Its world-space
  `rotation` absorbs `−θ`;
- Shift-snapping of lines to 15° uses on-screen angles, which is what the user sees;
- the anchor is stored in world space, so it stays put if the view changes mid-drag.

Modifiers are re-evaluated on every move and when Shift or Alt is pressed or released without
moving. Shift constrains to a square, a circle or a 15° line. Alt draws from the centre. A press
without a drag (< 3 px) creates nothing.

### Distance-based decimation

`StrokeBuilder` stores a freehand sample only if it is at least `d_min = 0.75` world units from
the previously _stored_ sample:

```
store pₙ  ⇔  ‖pₙ − p_last_stored‖ ≥ d_min
```

Measuring from the last stored sample, not the last input, means many tiny steps still produce
samples once their sum reaches `d_min`, so slow, careful strokes are not flattened. The final
input sample is always kept.

## 4. Path smoothing: midpoint quadratic Bézier

Connecting samples with straight segments shows a corner at every sample. Instead, each interior
sample pᵢ becomes the **control point** of a quadratic Bézier between neighbouring midpoints:

```
mᵢ = (pᵢ + pᵢ₊₁) / 2
Bᵢ(t) = (1−t)² mᵢ₋₁ + 2t(1−t) pᵢ + t² mᵢ,    t ∈ [0, 1]
```

**Continuity.** The derivative of a quadratic Bézier at its end is 2(P₂ − P₁), and at its start
2(P₁ − P₀). At the join mᵢ:

```
B′ᵢ(1)   = 2(mᵢ − pᵢ)   = pᵢ₊₁ − pᵢ
B′ᵢ₊₁(0) = 2(pᵢ₊₁ − mᵢ) = pᵢ₊₁ − pᵢ
```

The derivatives are equal, so the curve is **C¹-continuous**: no kinks. The curve stays inside
the convex hull of the samples (no overshoot), and tracing it is O(n) with no allocation.

This suits pointer input at 60–240 Hz. Hand tracking is different. Its noise is filtered _before_
samples reach the engine. And at about 30 samples per second, midpoint quadratics cut visibly
inside fast curves, so hand strokes will be densified by a centripetal Catmull-Rom spline with
corner preservation instead. See [signal-processing.md](signal-processing.md) for both, with a
measured comparison.

## 5. Geometry: hit testing and selection (`src/engine/geometry.ts`)

Strokes are treated as **polylines** through their stored points, closed for rectangles and
ellipses. The rendered Bézier lies within the polyline's convex hull and departs from it by much
less than a stroke width, so polyline distance is an accurate hit test.

**Point to segment distance.** Project p onto the line through a and b, clamp to the segment, and
measure:

```
u = clamp( ((p − a) · (b − a)) / ‖b − a‖², 0, 1 )
d = ‖p − (a + u·(b − a))‖
```

**Hit test.** A stroke is hit when `min dᵢ ≤ width/2 + tolerance`. The tolerance is 6 **screen**
pixels converted to world units (`6 / s`), so strokes are equally easy to click at any zoom.
A bounding-box rejection runs first. Box bounds include half the width and are cached per
immutable stroke object in a `WeakMap`.

**Click selection** picks the topmost hit, scanning paint order from the top. Eraser strokes are
never selectable: they are cuts, not objects.

**Marquee selection** maps the four corners of the screen rectangle through `V⁻¹`. With a rotated
view the world-space region is a rotated quadrilateral. A stroke is selected when its centreline
touches the region: either one of its vertices is inside (even–odd ray casting) or one of its
segments crosses one of the region's edges. The crossing test uses orientation signs,
`cross(b − a, c − a)`, plus a collinear-overlap check. A large ellipse that merely surrounds a
small marquee is therefore not selected, because the marquee never touches its outline.

**Stroke eraser** samples the eraser path between pointer events every `radius / 2` world units,
so a fast sweep cannot skip a thin stroke. A stroke is marked when any sample lies within
`width/2 + radius` of its centreline. Strokes whose bounding box does not meet the path's
bounding box are rejected before any exact test.

## 6. Brushes and compositing

| Brush       | Default size | Default opacity | Cap   | Composite                                  |
| ----------- | ------------ | --------------- | ----- | ------------------------------------------ |
| Pen         | 4            | 100%            | round | `source-over`                              |
| Pencil      | 3            | 90%             | round | `source-over`, grain pattern               |
| Marker      | 14           | 85%             | round | `source-over`                              |
| Highlighter | 26           | 35%             | butt  | `multiply` (light bg) / `screen` (dark bg) |
| Eraser      | 28           | 100% (strength) | round | `destination-out`                          |

Shapes use the pen brush with their own remembered size (default 4) and opacity. Rectangles use
mitred joins.

**One path, one `stroke()` call.** Canvas rasterises a path's outline as a union, so a translucent
stroke that crosses itself does not get darker where it overlaps. Separate strokes do stack.

**Eraser maths.** With `destination-out`, `α_result = α_dest · (1 − α_src)`. At strength 1 the ink
under the eraser becomes fully transparent. The background is painted separately beneath the
stroke layer (§8), so erasing reveals it rather than painting a colour.

**Pencil grain.** A 64×64 tileable alpha-noise texture is generated once from a fixed seed
(Mulberry32 PRNG). Most texels are 150–255 alpha, with about 14% at 70 where the "paper" shows
through. Per colour, the texture is tinted (fill with the colour, then `destination-in` with the
grain) and used as a repeating `CanvasPattern` stroke style, with the pattern cached per context
and colour. Patterns follow the context transform, so the grain is **anchored in world space**:
overlapping pencil strokes share one paper texture, and it scales with zoom like real paper. The
fixed seed makes rendering deterministic, which matters for replay and export. If patterns are
unavailable, the pencil falls back to a flat colour.

**Highlighter blending.** On light paper a highlighter should darken what it covers:
`multiply` (C = C_b·C_s) keeps ink beneath it dark and lets overlapping passes deepen. On a dark
background `multiply` would blacken light ink, so `screen` (C = C_b + C_s − C_b·C_s) is used
instead, which keeps light ink beneath it bright. The mode is chosen from the background's WCAG
relative luminance (< 0.18 counts as dark). Changing it triggers a cache rebuild. Over empty
areas of the stroke layer both modes reduce to ordinary alpha blending, which is why a
highlighter on an empty dark canvas reads as a muted tint: only ink underneath it is affected
differently.

### Logarithmic size control

The size slider maps its position v ∈ [0, 1] exponentially, because perceived size differences
are roughly proportional to size (Weber–Fechner):

```
s(v) = s_min · (s_max / s_min)^v           v(s) = ln(s / s_min) / ln(s_max / s_min)
```

The `[` and `]` shortcuts scale by ×1.15, changing by at least one unit. Brush sizes are in
**world units**, so a 4-unit pen looks 8 px wide at 200% zoom. The brush cursor is drawn at
`size × s` to match.

## 7. Editing: commands, selection and transient edits

Edits are **commands** with exact inverses (`apply` / `revert`), managed by a linear history
(default limit 500):

| Command                | apply                                                     | revert                                                   |
| ---------------------- | --------------------------------------------------------- | -------------------------------------------------------- |
| `AddStrokeCommand`     | insert stroke on top                                      | remove it by id                                          |
| `ClearCanvasCommand`   | remove the strokes of unlocked layers (same ones on redo) | re-insert them at their original indices                 |
| `DeleteStrokesCommand` | remove strokes, remembering `(stroke, index)`             | re-insert in ascending index order: exact original order |
| `MoveStrokesCommand`   | replace strokes with translated copies                    | restore the **original objects**                         |
| `AddLayerCommand`      | insert a layer at a stacking index                        | remove it                                                |
| `DeleteLayerCommand`   | remove the layer's strokes, then the layer                | re-insert the layer, then its strokes at their indices   |
| `EditLayerCommand`     | set name and/or opacity                                   | restore only the properties it changed                   |
| `MoveLayerCommand`     | move a layer to a stacking index                          | move it back                                             |
| `ReplaceStrokeCommand` | replace a stroke by a new one with the same id            | restore the **original object**                          |

- **Merging.** A command may absorb the next one (`Command.merge`). Opacity changes of the same
  layer less than 1 s apart merge, so dragging the opacity slider through fifty values is undone
  with one Undo. Merging never happens across an undo (the redo stack must be empty).
- **Loading** a drawing replaces layers and strokes in one `replace-all` change and resets the
  history: undoing past a load would mix two drawings.

- **Batch document operations** (`removeStrokes`, `insertStrokes`, `updateStrokes`) emit one change
  event each, so deleting 500 strokes triggers one cache rebuild, not 500.
- **Deleting non-contiguous strokes.** They are removed from the highest index down, so earlier
  indices stay valid, and re-inserted in ascending order, so each recorded index is correct at
  the moment of insertion.
- **Moves revert to the originals** rather than applying the opposite offset. Floating-point
  `(x + d) − d` is not always `x`, so after 1,000 undo/redo cycles a move still restores the
  identical stroke objects. A unit test checks this.
- **Converting a stroke to a shape** (`engine.convertToShape(id, shape, label)`, used by shape
  recognition) is a `ReplaceStrokeCommand`. The replacement keeps id, layer, style and start
  time, so selection, layer order and paint order are unchanged. It is refused while drawing or
  moving, for erasers and existing shapes, and on locked or hidden layers.
- **Arrow-key nudges** move by 1 screen pixel (10 with Shift) in screen directions. The offset is
  converted to world units with the inverse view's linear part, so the arrow keys move what
  you see in the direction you see it, at any zoom or rotation.

### Selection

The selection is a set of stroke ids held by the engine. It is pruned automatically when undo,
delete or clear removes strokes, so it can never refer to a missing stroke. Choosing a drawing or
shape tool clears it. The hand tool keeps it, so you can pan around a selection.

### Transient edits

Dragging a selection, or sweeping the stroke eraser, is a **transient edit**: a preview that is
not yet in the document. While it lasts:

- the affected strokes are **suppressed**, meaning excluded from the renderer's cache;
- they are redrawn on top each frame. Moving strokes are drawn with an extra translation; strokes
  marked for erasure are drawn as ghosts at 25% opacity;
- the document is untouched until release, when a single `MoveStrokesCommand` or
  `DeleteStrokesCommand` is executed. Escape, or an undo mid-drag, discards the preview without
  recording anything.

The engine exposes a `suppressionVersion` counter that changes only when the _set_ of suppressed
strokes changes. Updating a move offset therefore costs O(selected strokes) per frame and never
rebuilds the cache.

### How the data model supports replay and editing

Replay ([replay.md](replay.md)) needs no separate recording of input, only properties of the
data model that editing needed anyway:

- **Strokes carry their own timing.** Every sample has `t` (ms since the stroke started) and
  every stroke has `startedAt` and, for shapes, `duration`. A replay redraws each stroke at the
  speed it was made, sample by sample, from the document alone. Old drawings without an edit
  timeline replay this way, in `startedAt` order.
- **Strokes are immutable and identified by id.** Every edit replaces stroke objects instead of
  mutating them (a move creates translated copies; a shape conversion creates a new stroke with
  the same id). The edit timeline can therefore keep **references** to stroke versions instead
  of copies, and a version referenced by the timeline can never change underneath it.
- **All edits go through five document operations** (`insertStroke(s)`, `removeStrokes`,
  `updateStrokes`, `replaceLayers`, and loading). `TimelineRecorder` listens to those document
  changes rather than to commands, so a new command type is recorded correctly without any
  replay code, and the timeline's ops (`add`, `restore`, `remove`, `move`, `replace`, `layers`)
  are exactly what `applyTimelineOp` replays.
- **Commands restore exact indices and original objects** (see above). Undo is recorded as the
  document change it makes, with the cause `undo`; because inverses are exact, replaying the
  recorded changes reproduces the document bit for bit (tested on random sessions at every
  step, and on the example drawing after a file round trip within its 1/100-unit rounding).
- **Erasers are strokes.** Pixel erasing is a vector stroke composited with `destination-out`,
  so erasing replays progressively like drawing, and stroke erasing is a `remove`.
- **Edits that are not undo steps are still document changes.** Hiding or locking a layer is
  not undoable but it is a `layers` change, so replay shows it at the right moment.

The recorder adds a small cost to every edit (a map lookup per changed stroke to tell a move from
other updates) and memory for one event per change; stroke data itself is shared with the
document and the history. Loading a drawing suspends recording and starts the timeline from the
loaded state, or continues the timeline saved with it.

## 8. Rendering pipeline (`src/render/canvasRenderer.ts`)

Planes, composited bottom to top each frame:

```mermaid
flowchart TB
  BG["1 · Background<br/>colour + world-anchored grid"] --> Below
  Below["2a · Below cache<br/>layers under the active one, each with its opacity"] --> Active
  Active["2b · Active cache × active layer opacity<br/>+ live stroke or shape"] --> Above
  Above["2c · Above cache<br/>layers over the active one"] --> Transient
  Transient["3 · Transient edits<br/>moving strokes · erase ghosts"] --> Overlays
  Overlays["4 · Overlays<br/>hover · selection outlines + bounds · marquee"]
```

### Layer caches

Committed strokes are cached in **three** offscreen bitmaps, whatever the number of layers: the
visible layers _below_ the active layer, the _active_ layer, and the layers _above_ it. One
bitmap per layer would cost a full-screen buffer each (32 layers at 4K ≈ 1 GB); three are
enough because drawing, the only high-frequency edit, touches the active layer alone.

- **Isolation.** Each layer is rendered on its own (on a scratch bitmap) and then drawn into its
  group with `globalAlpha = opacity` (`compositeLayers` in `src/render/layerCompositing.ts`). An
  eraser's `destination-out` therefore only removes ink of its own layer, and a translucent
  layer's overlapping strokes do not show through each other. Highlighter blending also stays
  within the layer. The same function renders PNG exports.
- **Invalidation.** A stroke change invalidates only the cache that holds its layer. Layer
  changes are detected by comparing a signature per cache (visible layer ids and opacities): the
  active layer's opacity is applied when its cache is drawn, so dragging that slider costs no
  rebuild at all, while changing a layer below rebuilds only the below cache. Locking changes
  nothing visible and rebuilds nothing.
- **Live strokes** are drawn between the active and above caches. On a layer with opacity < 1,
  and for erasers, the stroke is previewed on a copy of the active cache that is then drawn with
  the layer's opacity, so the preview matches the committed result exactly.
- Below and above bitmaps are allocated only when needed (a single-layer drawing never has
  them).

| Event                         | Work                                          | Complexity              |
| ----------------------------- | --------------------------------------------- | ----------------------- |
| New sample while drawing      | schedule a frame (if not already scheduled)   | O(1)                    |
| Frame while drawing           | background + blit bake + trace live stroke    | O(pixels) + O(live pts) |
| Stroke committed on top       | rasterise that stroke onto the active cache   | O(stroke pts)           |
| Undo / delete / move / clear  | rebuild the affected caches on the next frame | O(their pts)            |
| Active layer opacity change   | redraw the frame                              | O(pixels)               |
| Other layer change            | rebuild the cache holding that layer          | O(its pts)              |
| Move preview update           | redraw selected strokes translated            | O(selected pts)         |
| View change, cheap document   | rebuild bake for the new view                 | O(all pts)              |
| View change, costly document  | draw the old bake through a transform         | O(pixels)               |
| View settles, costly document | one rebuild 140 ms after the last view change | O(all pts)              |
| Idle                          | nothing                                       | 0                       |

### The cache under view transforms

The caches are rasterised for one particular device transform `M_bake = D · V_bake` (all three
share it; a rebuild during a view change rebuilds all of them). When the view
changes to `V_now`, the old bitmap can still be shown in the right place by drawing it through

```
M = D · V_now · (D · V_bake)⁻¹
```

which maps bake pixels to their new screen positions. This is a single GPU-accelerated
`drawImage`, whatever the size of the document. Its cost is resolution: zooming in on a cached
bitmap magnifies its pixels.

The renderer chooses between the two strategies **adaptively**, from the measured duration of its
last full rebuild:

- **≤ 6 ms** (most documents): rebuild for every view change, so zooming is always perfectly sharp.
- **> 6 ms**: reuse the transformed bitmap while the view is moving, and schedule one rebuild for
  140 ms after the view stops changing.

Both thresholds are constructor options, and the clock is injectable. Unit tests drive both
paths with fake timers and assert the exact matrix used, for example that a 10 CSS px pan at
DPR 2 draws the bake with `[1, 0, 0, 1, 20, 0]`.

### Background and grid

The background is painted on the visible canvas, beneath the bake. Transparent mode paints
nothing, and a CSS checkerboard shows behind the canvas, so the canvas keeps true transparency
for future export. The grid is anchored in world space and adapts to zoom:

```
k = ⌈log₂(16 / (24 · s))⌉,    spacing = 24 · 2ᵏ world units
```

This keeps the on-screen spacing within [16, 32) px at every zoom. Successive levels differ by a
factor of two, so a coarser grid is a subset of the finer one and dots never jump sideways while
zooming. Grid points are generated incrementally, as `p(i, j) = o + i·u + j·v` with u and v the
screen-space images of one grid step, so there is no trigonometry per point. All dots are
batched into one path and one `fill()`, and the count is capped at 20,000 as a safety net. With
a rotated view the world-space bounds overshoot the screen, and off-screen dots are skipped. The
grid colour is chosen from the background's luminance.

### Other details

- **On-demand frames.** Input, engine and view changes only mark the canvas dirty.
  `requestAnimationFrame` coalesces any number of changes into at most one frame per display
  refresh, and an idle canvas does no work.
- **Live eraser preview.** An eraser cannot be previewed by painting on top. The active cache
  (through the current transform) is copied to a lazily allocated scratch canvas, the eraser is
  applied there, and the result is shown with the layer's opacity.
- **Transient strokes** (being moved or about to be stroke-erased) are drawn above every layer
  for the duration of the edit, with their layer's opacity applied per stroke.
- **Overlays** use a line width of `1.5 / s` world units, so outlines stay 1.5 px on screen at any
  zoom. The selection's bounding box is drawn in device space with a dashed line. A shape
  suggestion (`setShapePreview`) is drawn as the shape at the stroke's width (35% opacity) under
  a 2 px dashed accent outline.
- **Transparent background (AR mode).** With background colour `null` and no grid, the canvas
  stays transparent where there is no ink, so the camera `<video>` behind it shows through.
- **Backing store.** Sized to `css × devicePixelRatio` and capped at 16.7 MP (Safari's canvas
  limit). Monitor DPR changes are detected through a `(resolution: Ndppx)` media query.

### Known costs and planned improvements

- A full rebuild is O(document). For very large drawings, iteration 11 will evaluate tiling and
  periodic bitmap checkpoints, and the performance panel will expose `renderStats` (rebuild
  count, last rebuild time, transformed frames), which the renderer already collects.
- When a document exceeds the rebuild budget, the transformed bitmap is blurry when zoomed far in
  until the settle rebuild runs.

## 9. Testing

Unit tests in `src/math/`, `src/view/`, `src/engine/`, `src/render/` and `src/input/` cover:

- **Maths and view:** matrix and similarity round-trips, composition order, the view drift and
  reversibility properties above, and fit and grid-spacing invariants.
- **Geometry:** hit testing (caps, dots, closed shapes), marquee intersection (vertex inside,
  crossing only, enclosing ellipse not selected), shape construction with Shift and Alt, and
  ellipse samples satisfying the ellipse equation.
- **Engine:** document batch operations and exact order restoration, delete and move
  commands (including 1,000 undo/redo cycles without drift), selection pruning on undo, the
  transient move and stroke-erase lifecycles, and layers (add/delete/rename/reorder/opacity with
  undo, merged slider steps, locked and hidden rules, layer-aware clear, loading).
- **Renderer:** rebuild policy under view changes with fake timers, transform matrices,
  suppression during moves, highlighter-blend rebuilds, overlays, and layer caches (stacking
  order and alpha of each cache, incremental drawing above other layers, opacity changes without
  rebuilds, per-cache invalidation, hidden layers, translucent-layer previews, isolation).
- **Input:** coordinate mapping through the view, wheel interpretation, pan via the hand tool
  and the middle button, shapes, click, Shift-click and marquee selection, move and cancel, and
  the stroke eraser.

See [`testing.md`](testing.md).
