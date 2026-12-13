# Drawing engine

This document describes how AirCanvas captures, stores, edits and renders strokes. It covers
what is implemented today; later iterations extend it (view transforms, layers, shapes, replay).

Source: `src/engine/`, `src/render/`, `src/input/`.

## 1. Data model

A drawing is an ordered list of immutable **strokes**. Array order is paint order.

```ts
interface StrokePoint {
  x: number; // world coordinates
  y: number; // world coordinates
  t: number; // ms since the stroke started
  pressure: number; // [0, 1]; 0.5 for devices that cannot measure it
}

interface Stroke {
  id: string; // RFC 4122 v4 UUID
  layerId: string; // single implicit layer until the layer system arrives
  startedAt: number; // Unix epoch ms
  brush: 'pen' | 'marker' | 'highlighter' | 'eraser';
  color: string; // '#rrggbb'
  width: number; // world units
  opacity: number; // [0, 1]
  points: StrokePoint[];
}
```

Why vectors and not pixels:

- **Undo is exact and cheap.** An edit adds or removes whole objects. No pixel snapshots are kept.
- **Resolution independence.** Strokes re-render crisply after resizing, on HiDPI screens and,
  later, at any zoom level and in SVG export.
- **Replay.** `startedAt` (absolute) plus per-sample `t` (relative) reconstruct the drawing's
  timeline at sample precision. Relative times keep numbers small and serialisation compact.
- **Re-processing.** Raw samples are preserved, so a better smoothing algorithm can be applied to
  old drawings.

The **eraser is also a stroke.** It is rendered with `destination-out` compositing (see §5), so
erasing is undoable, replayable and resolution-independent like any other edit.

## 2. Coordinate systems

| Space  | Unit            | Origin                    | Used by                  |
| ------ | --------------- | ------------------------- | ------------------------ |
| Client | CSS px          | Browser viewport top-left | `PointerEvent.clientX/Y` |
| Local  | CSS px          | Canvas element top-left   | Brush cursor overlay     |
| World  | world units     | Document origin           | Stored stroke samples    |
| Device | physical pixels | Backing-store top-left    | Canvas rasterisation     |

```
local  = client − elementRect.topLeft
world  = localToWorld(local)                      (identity in iteration 1)
device = diag(sx, sy) · world,  sx = backingWidth / cssWidth,  sy = backingHeight / cssHeight
```

Separate `sx` and `sy` absorb the rounding of fractional backing-store sizes, for example at 125%
Windows display scaling. Iteration 2 replaces the identity `localToWorld` with an affine view
transform (zoom, pan, rotation) and its exact inverse.

## 3. Input capture

`attachPointerDrawing` (`src/input/pointerDrawing.ts`) turns Pointer Events into engine calls.

- **Pointer capture** keeps a stroke alive when the pointer leaves the canvas mid-stroke.
- **One drawing pointer.** Extra touches are ignored rather than interleaved.
- **Coalesced events.** Browsers dispatch at most one `pointermove` per frame but may have received
  many hardware samples (pens and gaming mice report at 120–1000 Hz). `getCoalescedEvents()`
  recovers them all, which visibly smooths fast curves.
- **Style is read at stroke start**, so switching tools mid-stroke never changes the stroke in
  progress.
- **Cancellation.** `pointercancel` and `lostpointercapture` commit what was drawn. Escape cancels
  the stroke in progress without recording it.

### Distance-based decimation

`StrokeBuilder` stores a sample only if it is at least `d_min = 0.75` world units from the
previously _stored_ sample:

```
store pₙ  ⇔  ‖pₙ − p_last_stored‖ ≥ d_min
```

Measuring from the last stored sample, rather than the last input, is important. Many tiny steps
still produce samples once their sum reaches `d_min`, so slow, careful strokes are not flattened.
The final input sample is always kept, so the stroke ends exactly where the pointer lifted.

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
the convex hull of the samples (no overshoot), and tracing it is O(n) with no allocation, cheap
enough to redo every frame for the live stroke. A unit test checks the C¹ property on random
input by verifying that every join is the midpoint of its two neighbouring control points.

This step is purely geometric reconstruction. Noise filtering of hand-tracking input (One Euro
filter and others) arrives in iteration 4 and runs _before_ samples reach the engine.

## 5. Brushes and compositing

| Brush       | Default size | Default opacity | Cap   | Composite         |
| ----------- | ------------ | --------------- | ----- | ----------------- |
| Pen         | 4            | 100%            | round | `source-over`     |
| Marker      | 14           | 85%             | round | `source-over`     |
| Highlighter | 26           | 35%             | butt  | `source-over`     |
| Eraser      | 28           | 100% (strength) | round | `destination-out` |

**One path, one `stroke()` call.** Canvas rasterises a path's outline as a union, so a translucent
stroke that crosses itself does not get darker where it overlaps, as with one pass of a real
marker. Separate strokes do stack, which is the desired behaviour.

**Eraser maths.** With `destination-out`, the resulting alpha is

```
α_result = α_dest · (1 − α_src)
```

At strength 1 the ink under the eraser becomes fully transparent. At strength 0.5 it keeps half
its alpha. Strokes live on a transparent canvas above a CSS background, so erasing reveals the
background rather than painting a colour over the ink.

**Taps.** A single-sample stroke is painted as the cap shape (a disc for round caps, a square for
flat caps), because zero-length paths render inconsistently across browsers.

### Logarithmic size control

Perceived size differences are roughly proportional to size (Weber–Fechner), so the size slider
maps its position v ∈ [0, 1] exponentially:

```
s(v) = s_min · (s_max / s_min)^v           v(s) = ln(s / s_min) / ln(s_max / s_min)
```

The slider midpoint is the geometric mean √(s_min · s_max), and 2→4 px gets as much travel as
40→80 px. The `[` and `]` shortcuts scale size by ×1.15, with a minimum step of one unit so small
sizes never get stuck through rounding.

## 6. Editing: command history

Edits are **commands** with exact inverses (`apply` / `revert`), managed by a linear undo/redo
history:

| Command              | apply                        | revert                               |
| -------------------- | ---------------------------- | ------------------------------------ |
| `AddStrokeCommand`   | insert stroke on top         | remove it by id                      |
| `ClearCanvasCommand` | remember strokes, remove all | restore them in original paint order |

- Executing a new command discards the redo stack.
- Commands hold references to immutable strokes, not copies, so a deep history costs little memory
  beyond the strokes themselves. The default limit is 500 entries. Older edits become permanent.
- Undo while a stroke is in progress first commits the stroke, so the undo removes it _and_
  leaves it available to redo.
- The engine batches document and history notifications, so the UI only ever sees one consistent
  snapshot per operation.

## 7. Rendering pipeline

`CanvasRenderer` (`src/render/canvasRenderer.ts`) keeps two levels of cache:

```mermaid
flowchart LR
  Commit["stroke committed"] -->|draw once| Bake[("Bake canvas<br/>(all committed strokes)")]
  Undo["undo / clear"] -->|invalidate| Bake
  Bake -->|drawImage| Display["Visible canvas"]
  Live["live stroke samples"] -->|re-trace each frame| Display
```

| Event                    | Work                                        | Complexity              |
| ------------------------ | ------------------------------------------- | ----------------------- |
| New sample while drawing | schedule a frame (if not already scheduled) | O(1)                    |
| Frame while drawing      | blit bake + trace live stroke               | O(pixels) + O(live pts) |
| Stroke committed         | rasterise that stroke onto the bake         | O(stroke pts)           |
| Undo / clear / restore   | rebuild bake on the next frame              | O(all pts)              |
| Resize / DPR change      | resize buffers, rebuild bake, render now    | O(all pts)              |
| Idle                     | nothing                                     | 0                       |

- **On-demand frames.** Input only marks the canvas dirty, and `requestAnimationFrame` coalesces
  any number of samples into at most one render per display refresh.
- **Live eraser preview.** An eraser cannot be previewed by painting on top. While erasing, the
  bake is copied to a lazily allocated scratch canvas, the live eraser is applied there and the
  result is shown.
- **Backing store.** Buffers are sized to `css × devicePixelRatio` for sharp HiDPI output. Total area
  is capped at 16.7 MP (Safari's canvas limit), lowering the effective ratio on enormous
  displays rather than failing to draw. Moving the window to a monitor with a different scale
  factor is detected through a `(resolution: Ndppx)` media query.

### Known costs and planned improvements

- Undo rebuilds the bake in O(document). For very large drawings, iteration 11 will evaluate
  periodic bitmap checkpoints so that undo replays only recent strokes.
- With zoom and pan (iteration 2) the bake must be re-rasterised when the view changes. The plan is
  to transform the cached bitmap during interaction and re-rasterise once the view settles.

## 8. Testing

Covered by unit tests in `src/engine/*.test.ts` and `src/render/*.test.ts`: decimation, document
mutations and events, undo/redo round-trips (including 1,000-stroke histories), snapshot
stability and batching, path continuity, brush ranges and slider mapping, backing-store sizing,
and the renderer's incremental-vs-full rebake behaviour via a recording canvas stub. See
[`testing.md`](testing.md).
