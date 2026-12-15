# Projects, storage and export

How AirCanvas keeps drawings: the project file format, how files are validated and migrated,
how drawings are stored in the browser (autosave and recovery), and how images are exported.
Code: `src/project/`.

## 1. Goals

- **Never lose work.** The open drawing is saved automatically in the browser, and a reload or a
  crash reopens it.
- **Everything needed to rebuild the artwork**, and nothing else: layers, strokes with their
  timestamps, canvas settings, the view, and (version 4) the edit timeline that replay plays
  back. The undo history and tool preferences are not part of a drawing.
- **One format** for the database and for files, checked the same way on every read, so a damaged
  database record is reported like a damaged file and never crashes the editor.
- **Readable and editable** JSON that can still be diffed and repaired by hand.
- **Forward-compatible**: versioned, with a migration path, and tolerant of unknown properties.

## 2. File structure (format version 4)

Files are UTF-8 JSON, conventionally named `<drawing name>.aircanvas.json`.

```json
{
  "format": "aircanvas/project",
  "version": 4,
  "generator": "AirCanvas",
  "name": "Harbour study",
  "createdAt": "2026-12-14T09:58:01.112Z",
  "modifiedAt": "2026-12-14T10:02:47.530Z",
  "canvas": {
    "background": "dark",
    "customBackground": "#24304a",
    "grid": "dots",
    "mode": "3d"
  },
  "view": { "scale": 1, "rotation": 0, "tx": 0, "ty": 0 },
  "activeLayerId": "layer-4f0c…",
  "layers": [
    { "id": "layer-base", "name": "Layer 1", "visible": true, "locked": true, "opacity": 0.5 },
    { "id": "layer-4f0c…", "name": "Waves", "visible": true, "locked": false, "opacity": 1 }
  ],
  "strokes": [
    {
      "id": "9b1…",
      "layerId": "layer-base",
      "brush": "marker",
      "color": "#f26b5b",
      "width": 14,
      "opacity": 0.85,
      "startedAt": 1765706281112,
      "points": [252, 376, 0, 0.5, 262.5, 375, 16.6, 0.5]
    },
    {
      "id": "c07…",
      "layerId": "layer-base",
      "brush": "pen",
      "color": "#f5a524",
      "width": 4,
      "opacity": 1,
      "startedAt": 1765706283020,
      "shape": {
        "kind": "ellipse",
        "center": { "x": 810, "y": 230 },
        "halfWidth": 50,
        "halfHeight": 50,
        "rotation": 0
      },
      "duration": 412
    },
    {
      "id": "e51…",
      "layerId": "layer-4f0c…",
      "brush": "pen",
      "color": "#5aa9f5",
      "width": 4,
      "opacity": 1,
      "startedAt": 1765706290511,
      "shape": {
        "kind": "polygon",
        "points": [
          { "x": 300, "y": 80 },
          { "x": 380, "y": 210 },
          { "x": 220, "y": 210 }
        ]
      },
      "duration": 930
    }
  ],
  "spatial": {
    "view": {
      "target": { "x": 0, "y": 2, "z": 0 },
      "distance": 11,
      "azimuth": 0.7853981633974483,
      "elevation": 0.5235987755982988
    },
    "depth": 1.5,
    "strokes": [
      {
        "id": "3f2…",
        "color": "#f4f4f5",
        "width": 0.04,
        "opacity": 1,
        "startedAt": 1765706301200,
        "points": [-1.5, 0.5, 0, 0, -1.5, 3, 0, 450.2, 1.5, 3, 0, 890.7]
      },
      {
        "id": "8aa…",
        "color": "#f26b5b",
        "width": 0.04,
        "opacity": 1,
        "startedAt": 1765706309874,
        "points": [-1.5, 3, -1.5, 0, 0, 4.5, -1.5, 380]
      }
    ]
  }
}
```

The header is indented; each layer and each stroke (2D or 3D) is one line. Pretty-printing everything would put
every sample number on its own line, multiplying the size and making the file unreadable.

### Fields

| Field           | Type / values                                                                                                                                                              | Required | Default                       |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ----------------------------- |
| `format`        | `"aircanvas/project"`                                                                                                                                                      | yes      | —                             |
| `version`       | positive integer; this build reads ≤ 4                                                                                                                                     | yes      | —                             |
| `generator`     | string (informational)                                                                                                                                                     | no       | —                             |
| `name`          | string; whitespace collapsed, ≤ 80 characters                                                                                                                              | no       | `"Untitled drawing"`          |
| `createdAt`     | ISO 8601 date                                                                                                                                                              | no       | time of import                |
| `modifiedAt`    | ISO 8601 date                                                                                                                                                              | no       | `createdAt`                   |
| `canvas`        | `background` ∈ dark, light, transparent, custom; `customBackground` hex; `grid` ∈ dots, lines, none; `mode` ∈ canvas, ar, 3d                                               | no       | dark, `#24304a`, dots, canvas |
| `view`          | similarity `{ scale > 0, rotation (rad), tx, ty }`; scale clamped to the zoom range. Always the Canvas-mode view, also for drawings saved in AR mode (whose view is fixed) | no       | identity                      |
| `activeLayerId` | id of a layer                                                                                                                                                              | no       | top layer                     |
| `layers`        | 1–32 layers, bottom first                                                                                                                                                  | yes      | —                             |
| `strokes`       | ≤ 200,000 strokes in paint order                                                                                                                                           | yes      | —                             |
| `spatial`       | the 3D scene (version 3), see [below](#3d-scene)                                                                                                                           | no       | empty scene, default view     |
| `timeline`      | the edit timeline for replay (version 4), see [below](#edit-timeline-version-4)                                                                                            | no       | none (replay in stroke order) |

**Layer**: `id` (non-empty, unique), `name` (string; empty becomes "Layer N"), `visible` and
`locked` (booleans), `opacity` ∈ [0, 1].

**Stroke**: `id` (non-empty, unique), `layerId` (an existing layer), `brush` ∈ pen, pencil, marker,
highlighter, eraser, `color` (hex), `width` ∈ (0, 1000], `opacity` ∈ (0, 1], `startedAt` (epoch
milliseconds), and either:

- `points`: freehand samples as a flat list `[x, y, t, pressure, x, y, t, pressure, …]` — world
  units, milliseconds since `startedAt`, pressure ∈ [0, 1] — at least one sample; or
- `shape` + `duration`: a line `{kind, start, end}`, a rectangle/ellipse
  `{kind, center, halfWidth, halfHeight, rotation}`, or (version 2) a polygon `{kind, points}`
  with 3–64 vertices (recognised triangles and polygons), and the milliseconds the drag took
  (for a converted stroke: the duration of the freehand stroke it replaced).

### 3D scene

`spatial` holds the 3D mode's scene ([spatial-drawing.md](spatial-drawing.md)), independent of
the layers and 2D strokes:

- `view`: the orbit camera, `{ target: { x, y, z }, distance > 0, azimuth, elevation }` with the
  angles in radians. On load the distance is clamped to 1–80, the elevation to ±89° and the
  azimuth wrapped to (−π, π].
- `depth`: the drawing plane's depth in scene units, clamped to ±10.
- `strokes`: 3D strokes in drawing order, each with `id` (non-empty, unique across 2D and 3D
  strokes), `color` (hex), `width` (the tube diameter, in (0, 2] scene units), `opacity`
  ∈ (0, 1], `startedAt` (epoch milliseconds) and `points`, a flat list
  `[x, y, z, t, x, y, z, t, …]` in scene units (Y up) and milliseconds since `startedAt`, with at
  least one sample.

3D strokes count towards the same limits as 2D strokes (200,000 strokes per list, 10,000,000
samples in total). The camera of the 2D canvas (`view`) and of the 3D scene are saved separately,
so switching modes never changes the other's view. While the turntable is turning, the 3D view is
not saved on every frame; it is saved when the turntable stops.

Strokes of all layers share one list, which is also the order in which they were made; within a
layer it is the paint order (an eraser only affects strokes before it in its own layer).

### Edit timeline (version 4)

`timeline` records how the 2D drawing was made, for replay ([replay.md](replay.md)). It is
written after `spatial`, with one archived stroke and one event per line:

```json
"timeline": {
  "origin": 1797240600530,
  "start": {"layers":[{"id":"layer-base","name":"Layer 1","visible":true,"locked":false,"opacity":1}],"strokes":[]},
  "strokes": [
    {"id":"ex-10","layerId":"layer-ex-6","brush":"pen","color":"#4ea8f5","width":5,"opacity":1,"startedAt":1797240619684,"points":[…]},
    …
  ],
  "events": [
    {"t":0,"l":"Rename layer","op":"layers","layers":[{"id":"layer-base","name":"Sky","visible":true,"locked":false,"opacity":1}]},
    {"t":2300,"l":"Draw shape","op":"add","s":"ex-1","i":0},
    …
    {"t":20371,"l":"Draw stroke","op":"add","s":0,"i":8},
    {"t":20908,"c":"undo","l":"Draw stroke","op":"remove","ids":["ex-10"]},
    …
    {"t":79921,"l":"Move","op":"move","ids":["ex-16","ex-17","ex-18","ex-19"],"dx":-90,"dy":10},
    …
  ]
}
```

(Excerpt of the bundled example drawing, `public/examples/harbour-at-dusk.aircanvas.json`.
Stroke `ex-10` was drawn and undone, so it is in the archive and referenced as `0`.)

- `origin`: the wall-clock time (epoch milliseconds) of the first event. Event times `t` are
  whole milliseconds after it.
- `start`: the drawing when recording began: its layers and its strokes as references. It is
  empty for a drawing made in version 4, and holds the strokes that existed when a drawing from
  an older version was first opened.
- `strokes`: the **archive**, holding only stroke versions that are no longer in the drawing
  (erased, undone, moved since, or replaced by a shape), in the same form as `strokes` above.
- `events`: `t`, `l` (the edit's label, shown as the replay caption), `c` (`"undo"` or
  `"redo"`, absent for an ordinary edit), `op` and its data:

| `op`      | Data                                                          | Meaning                                                             |
| --------- | ------------------------------------------------------------- | ------------------------------------------------------------------- |
| `add`     | `s` stroke reference, `i` index in the paint order            | a stroke drawn, or put back by undo/redo                            |
| `restore` | `s` list of stroke references, `i` list of indices            | strokes put back at their positions (an undone deletion)            |
| `remove`  | `ids`                                                         | strokes erased, deleted, cleared or undone                          |
| `move`    | `ids`, `dx`, `dy` (world units, rounded to 1/100)             | strokes moved                                                       |
| `replace` | `s` list of stroke references                                 | new versions of strokes with the same ids (shape convert)           |
| `layers`  | `layers`, the complete new layer list (same form as `layers`) | any layer change: add, delete, reorder, rename, hide, lock, opacity |

A **stroke reference** is a string, the id of a stroke in the drawing's `strokes` (when the event
refers to that exact version), or a number, an index into the timeline's `strokes` archive. So
no stroke is stored twice: in the example drawing the timeline adds 6 archived strokes and 29
one-line events to 18 strokes.

**Reading.** The timeline is auxiliary: a problem in it never stops the drawing from opening.
It is parsed with the same stroke and layer checks as the drawing, counted towards the same
limits (the archive shares the 10,000,000-sample budget), then **replayed and compared with the
drawing** (same layers, same strokes in the same order, coordinates within 0.5 world units). If
anything is wrong, or the result differs (for example after hand-editing `strokes` without the
timeline), the timeline is dropped and the open or import notice says: "The drawing's edit
history could not be used (…). Replay shows its strokes in the order they were drawn." Recording
then starts afresh from the drawing as opened.

## 3. Encoding decisions

- **Flat sample arrays.** `{"x":…,"y":…,"t":…,"pressure":…}` objects repeat four keys per sample;
  a flat list of numbers is about 2.5× smaller and parses faster.
- **Rounding.** x and y are rounded to 1/100 world unit (a tenth of a pixel even at the maximum
  20× zoom), `t` to 0.1 ms, pressure to 0.001, widths to 0.01, opacities to 0.001. 3D
  coordinates and the 3D camera target are rounded to 0.001 scene units (0.1 mm in a GLB) and 3D
  widths to 0.0001; the camera's distance and angles are kept at full precision, so a saved
  view matches a preset exactly. Rounding is
  idempotent, so `serialize(parse(serialize(p)))` equals `serialize(p)` byte for byte (tested).
- **Shapes are stored exactly.** The sampled outline that hit-testing uses is not saved; it is
  rebuilt from the descriptor on load, so an edited file cannot make the outline disagree with the
  shape.
- **Fixed key order**, so files written by the same version diff cleanly.

## 4. Validation

`parseProject` (`src/project/projectFormat.ts`) checks the whole structure before anything is
loaded and throws a `ProjectFormatError` that lists every problem with its location, up to 12:

```
This project file is damaged or was edited incorrectly (2 problems).
layers[0].opacity: expected a number between 0 and 1
strokes[0].brush: unsupported brush "spray" (expected pen, pencil, marker, highlighter, eraser)
```

- A layer rejected for one property still registers its id, so its strokes are not reported a
  second time as "refers to a layer that does not exist".
- Clear messages for common mistakes: a file that is not JSON (with the parser's position), JSON
  that is not a project (its `format` is quoted), a hand-tracking recording opened by mistake
  ("To play it, use Play a recording… in Hand tracking → Recording"), and a file from a **newer** version ("saved by a newer
  version of AirCanvas (format version 5). This version can open format 4 and older").
- **Limits** keep a hostile or damaged file from exhausting memory: 200 MB per file, 200,000
  strokes, 10,000,000 samples, 32 layers.
- **Unknown properties are ignored**, so a file from a newer version that only adds optional data
  still opens. Optional sections fall back to defaults (table above).
- The same validation runs when a drawing is read back from IndexedDB.

## 5. Versioning and migrations

`version` is an integer that increases whenever the format changes incompatibly. Reading a file
runs `migrateProject`, which applies the migrations in `PROJECT_MIGRATIONS` one version at a time
(`n → n + 1`) until the data is current, then validates the result. The pipeline itself is also
tested with injected migrations (sequence, no-op for current data, missing step).

| Version | Changes                                                           | Migration from the previous version                                                        |
| ------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 1       | First published format (iteration 7)                              | —                                                                                          |
| 2       | `polygon` shapes; `canvas.mode` (`canvas` or `ar`) (iteration 8)  | none needed: version 1 files are valid version 2 files; a missing `mode` reads as `canvas` |
| 3       | `spatial` (the 3D scene); `canvas.mode` may be `3d` (iteration 9) | none needed: a version 2 file has no `spatial` and opens with an empty 3D scene            |
| 4       | `timeline` (the edit timeline for replay) (iteration 10)          | none needed: a version 3 file has no timeline; replay shows its strokes in drawing order   |

A version 1 build refuses version 2 files with the "newer version" message rather than dropping
polygon strokes, a version 2 build refuses version 3 files rather than dropping the 3D scene,
and a version 3 build refuses version 4 files rather than dropping the edit timeline (which a
version 3 build would not write back). Saving always writes the current version. Rules for future changes:

1. Bump `PROJECT_VERSION` and add the migration from the previous version.
2. Keep every old migration: a v1 file must open in any later version.
3. Add a fixture of the old version to the tests.

## 6. Storage in the browser

### Layout

IndexedDB database `aircanvas` (schema version 1) with two object stores, written together in one
transaction per save:

| Store       | Key            | Value                                                                                      |
| ----------- | -------------- | ------------------------------------------------------------------------------------------ |
| `summaries` | `id` (keyPath) | name, created/modified times, stroke and layer counts, thumbnail (WebP data URL, ≤ 240 px) |
| `files`     | project id     | the project file object (section 2)                                                        |

Listing recent drawings reads only `summaries`. The id of the drawing to reopen is kept in
`localStorage` (`aircanvas.lastProject`). Nothing leaves the browser profile.

### Autosave and recovery

`ProjectManager` (`src/project/projectManager.ts`):

- Every change to the drawing — strokes, layers, name, background, grid — increments a revision
  counter and schedules a save **1 s after the last change**, or at most **8 s** after the first
  unsaved change while edits keep coming, so continuous drawing still saves.
- A save captures the state synchronously and writes it in one transaction; edits made during
  the write are saved by a follow-up. The status next to the drawing name shows _Saving…_,
  _Saved_, _Not saved — Retry_ (with the error, e.g. a full disk) or _Not stored_ (no IndexedDB).
- The page saves immediately when it is hidden (tab switch, minimise) or closed, and the browser
  asks for confirmation on leaving only while a change is not yet stored.
- View changes (pan, zoom, rotate) are saved lazily and never count as unsaved work.
- On start, the last open drawing is restored and a _Restored “name”_ message is shown. A
  restore never replaces strokes drawn before it finished. A damaged record is reported and an
  empty drawing is started instead.
- An untouched new drawing is not stored, so the list never fills with empty entries.
- New, Open and Import first flush any pending save. Deleting the open drawing starts a new one.
- Import always creates a new drawing (the file is not linked), frames the artwork in the view,
  and saves it at once.

### Not saved

- The undo history (it belongs to the editing session; opening a drawing starts a fresh history).
  The edit timeline _is_ saved, so replay still shows undone steps, but they cannot be undone
  again after reopening.
- Tool settings and colours (preferences, not artwork).
- Smart shapes settings, AR video opacity and the skeleton switch: they are app settings, kept
  separately in `localStorage` (`aircanvas:settings`, see [architecture.md](architecture.md#5-state-ownership)).
- A frozen AR camera image (privacy: camera images are never stored; see
  [ar-mode.md](ar-mode.md#4-freeze-and-resume)).

### Limitations

- Browsers may evict site data under storage pressure, and clearing site data deletes drawings.
  Export a project file to keep a backup.
- Two tabs editing the same drawing overwrite each other's saves (last write wins).
- The IndexedDB adapter is verified in headless Chromium, not unit-tested (section 8).

## 7. Export

Export dialog (top bar → Export, `Ctrl+Shift+E`). Hidden layers and fully transparent layers are
never exported; the grid is a drawing aid and is never exported. Image exports cover the visible
ink plus a 24-unit margin.

| Format            | Content                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------- |
| PNG image         | Layers composited exactly as on screen, over the canvas background; 1×, 2× or 4× world units |
| Transparent PNG   | The same without the background (alpha preserved); file name ends in `(transparent).png`     |
| SVG vector        | Resolution-independent paths, one group per layer (also an Inkscape layer)                   |
| AirCanvas project | The project file of section 2                                                                |

In AR mode the image formats change: **Camera and drawing** (composite PNG), **Drawing only**
(transparent PNG) and SVG all cover the AR frame (the camera image's area) instead of the ink's
bounds. See [ar-mode.md](ar-mode.md#6-export).

**Raster size limits.** Browsers refuse or silently blank very large canvases, so the scale is
reduced if the image would exceed 8,192 px on a side or 40 megapixels; the dialog shows the final
size and says when it was reduced.

**SVG details.**

- Freehand strokes are traced by the same code that draws them on the canvas (midpoint quadratic
  Béziers), through an SVG path sink; rectangles and polygons are exact closed paths with mitred
  corners; ellipses are two elliptical arcs; taps are dots of the brush's cap shape.
- Each layer group has the layer's opacity and `isolation: isolate`, so blending and erasing stay
  within the layer as on the canvas.
- **Erasers become luminance masks.** On the canvas an eraser (`destination-out` with opacity _a_)
  multiplies the alpha of ink beneath it by (1 − _a_). In SVG the ink drawn so far is wrapped in a
  group masked by a white rectangle with the eraser painted black at opacity _a_; the mask's
  luminance there is 1 − _a_, the same factor. Ink drawn after the eraser stays outside the masked
  group and is not cut. Consecutive erasers share one mask; an eraser with nothing beneath it is
  dropped.
- Highlighters use CSS `mix-blend-mode` (`multiply` on light backgrounds, `screen` on dark), which
  browsers honour and some editors ignore.
- The pencil's grain is procedural canvas texture and is exported as flat colour.

## 8. Tests

| Area                 | File                                                                 | What is covered                                                                                                                                                         |
| -------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Format               | `src/project/projectFormat.test.ts`                                  | round trips (incl. polygons and AR mode), idempotent rounding, shapes, 5,000-stroke history, defaults, invalid files and modes, version 1 files, migrations, file names |
| Edit timeline        | `src/project/timelineFormat.test.ts`, `src/engine/timeline.test.ts`  | round trip with causes and times, each stroke stored once, damaged or mismatched timelines dropped with a note, version 3 files, random sessions                        |
| Storage and autosave | `src/project/projectManager.test.ts`                                 | debounce and maximum wait, in-flight edits, failures and retry, recovery, damaged records, new/open/delete, import/export                                               |
| Export               | `src/project/export.test.ts`                                         | bounds, raster limits, background, SVG structure, Béziers, arcs, masks, escaping                                                                                        |
| Layers in the engine | `src/engine/drawingEngine.layers.test.ts`, `document.layers.test.ts` | commands, undo, locking, hiding, clearing, loading                                                                                                                      |
| Layer rendering      | `src/render/canvasRenderer.layers.test.ts`                           | cache groups, incremental drawing, opacity without rebuilds, isolation                                                                                                  |
| UI                   | `src/app/App.projects.test.tsx`                                      | Layers panel, locked-layer notice, autosave status, reload recovery, Drawings dialog, rejected import, Export dialog                                                    |

The `IndexedDbProjectStorage` adapter has no unit test: jsdom has no IndexedDB, and adding the
`fake-indexeddb` dev dependency was not approved in this session. It is exercised with real
IndexedDB in headless Chromium (`docs/testing.md`, iteration 7 log), and the manager logic above
it is fully tested against `MemoryProjectStorage`.
