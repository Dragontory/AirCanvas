# Replay and timelapse

How AirCanvas plays back the making of a drawing: the edit timeline it records, how a replay is
timed and rendered without touching the drawing, how timelapse videos are recorded, and the
bundled example drawing. Code: `src/engine/timeline.ts`, `src/replay/`,
`src/components/replay/`.

## 1. What is replayed

**Replay drawing** in the top bar (`Shift+R`, 2D modes only) opens a full-window player:

- play and pause (`Space`), restart (`Home`), jump to the end (`End`), ±5 s (`←` `→`);
- a scrubber over the whole replay with the elapsed time and a percentage;
- speeds 0.5×, 1×, 2×, 4×, 8× and 16×;
- **Skip idle time** (on by default) and **Show cursor** (a ring where the pen is);
- a caption for anything that is not plain drawing: _Undo · Draw stroke_, _Erase strokes_,
  _Move_, _Hide layer_, _Layer opacity_, _Add layer_ and so on.

Everything that changed the drawing plays back as it happened: strokes appear sample by sample at
the speed they were drawn, stroke-eraser and selection deletions remove strokes, pixel-eraser
strokes cut ink, undo and redo take strokes away and put them back, moves slide, shape
conversions swap the stroke, and layer changes (add, delete, reorder, rename, hide, lock,
opacity) apply when they happened. Closing the player (`Esc` or the back arrow) returns to the
untouched drawing.

## 2. The edit timeline

The stroke list of a drawing says what is there now, not how it got there: an undone stroke, an
erased stroke or a stroke before it was moved is gone. Replay therefore needs a record of
changes. Two designs were considered:

| Option                                                    | Problem                                                                                                                                               |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Replay strokes in `startedAt` order                       | Loses erasing by stroke, undo, redo, moves, shape conversions and layer changes; this is only the fallback for old files                              |
| Record **commands** (the undo history) and replay those   | Every command type would need a replay path and a stable serialised form; anything that edits the document outside a command would be missed silently |
| Record **document changes** with their cause (**chosen**) | None of the above: five primitive changes cover everything, and replaying needs no knowledge of commands                                              |

`TimelineRecorder` (`src/engine/timeline.ts`) listens to the document. Each change becomes a
`TimelineEvent { time, cause, op }`:

- `op` is one of `add` (a stroke at a position in the paint order), `restore` (strokes put back
  at their positions, i.e. an undone deletion), `remove`, `move` (ids plus an offset),
  `replace` (new versions of strokes with the same ids, e.g. converted to a shape) and `layers`
  (the whole new layer list).
- `cause` is `do`, `undo` or `redo` plus the edit's label, which the recorder takes from the
  command history (it is a `HistoryRunObserver`). It is what the captions show.
- `time` is the wall clock in milliseconds.

The recorder keeps **references** to stroke objects, not copies: strokes are immutable, and the
undo history holds most of them anyway, so the timeline costs little memory. A move is recognised
by comparing an updated stroke with the version last seen, and stored as an offset rather than a
second copy of the stroke. Beyond 100,000 events the oldest tenth is folded into the timeline's
**start** (the document before the first remaining event), which bounds memory for very long
sessions.

`timelineContents(timeline)` applies all events to the start and must give exactly the current
drawing. The tests check that for random editing sessions (drawing, erasing, moving, undo/redo
runs, layer edits, clearing) and for every prefix, and `checkTimeline` checks it every time a
drawing is read from a file or the browser's storage (§5).

What the timeline does not contain: view changes (zoom, pan, rotate), tool and colour choices,
the 3D scene, and the live cursor between strokes. Hiding and locking layers are not undo steps
but they are timeline events (cause `do`, labels _Hide layer_, _Lock layer_), because they change
what the drawing looks like.

## 3. Timing: from real time to replay time

`buildReplayScript` (`src/replay/replayScript.ts`) places every event on a replay clock. It is
pure data, built once when the player opens.

1. **Activity periods** are made from the events and the drawing time of strokes. A stroke's span
   comes from its own sample times (`t`, milliseconds from `startedAt`); a shape's from its stored
   `duration`.
2. **Pauses** between activity periods are kept or shortened. With **Skip idle time**, every
   pause longer than 500 ms lasts exactly 500 ms. Without it, a pause keeps its real length up to
   30 s, so a break of hours between two sessions does not leave a blank replay.
3. Real time maps to replay time **piecewise-linearly**: inside an activity period one real
   millisecond is one replay millisecond, so at 1× a stroke is drawn exactly as fast as it was
   made. The speed control then scales the whole clock.
4. 400 ms of empty canvas lead in, and the finished drawing holds for 1.5 s at the end.

Each `ReplayStep { at, drawFrom, cause, op }` applies one event at replay time `at`. For a stroke
that was drawn, `drawFrom` is when its first sample appears: from there the stroke grows sample
by sample (freehand) or along its span (shapes grow evenly from nothing to the final shape).
`stepsUntil(script, time)` finds the number of steps due at a time by binary search.

The example drawing (§7) shows the effect. Its edits span 86 s, including a 42 s break. With
every pause kept (the break capped at 30 s) the replay lasts 75.5 s; with **Skip idle time**,
34.2 s (both read from the player in the browser, `docs/testing.md`).

## 4. Playing without touching the drawing

`ReplayPlayer` (`src/replay/replayPlayer.ts`) owns a **separate `DrawingEngine`**. It loads the
script's start into it and applies steps with `applyTimelineOp`; the project's engine, history
and autosave are never involved. The tests compare the original engine's document, history and
timeline before and after a replay (seeking back and forth, scrubbing, playing to the end), and
the browser check confirms the drawing's stroke count and saved file are unchanged.

**Seeking** must be fast at any position. The player keeps a **checkpoint** (a copy of the
document contents) every 64 steps. To seek backwards it restores the nearest earlier checkpoint
and applies at most 63 steps; seeking forwards applies only the steps in between. A stroke being
drawn is not inserted into the document until it is complete: its visible part is shown through
the engine's **preview stroke** (the same path the live pen uses), so the layer caches are not
rebuilt on every frame of a long stroke.

The player publishes a `ReplayFrame { time, cursor, caption }`. The cursor follows the sample
being drawn and lingers 350 ms after a stroke ends; captions stay on screen for 1.4 s.

`ReplaySurface` (`src/replay/replaySurface.ts`) draws the player's engine with the ordinary
`CanvasRenderer`, using a fitted view (`FittedView`) that frames **everything that is ever on the
canvas during the replay**, including strokes that are later erased or undone, with 40 px of
padding. The cursor ring and caption pill are painted by an **overlay painter** after the
renderer's own overlays, at device resolution. The canvas background is the drawing's.

## 5. Saving the timeline (project format version 4)

The timeline is saved with the drawing, both in project files and in the browser's storage (they
share one format). The file layout is in
[project-format.md](project-format.md#edit-timeline-version-4). In short:

- Event times are stored relative to an `origin`, rounded to whole milliseconds.
- Strokes are **not repeated**: an event refers to a stroke by its id when that exact version is
  still in the drawing, or by an index into the timeline's own `strokes` archive, which holds
  only versions that are gone (erased, undone, moved since, or replaced by a shape). For the
  example drawing that is 6 archived strokes for 18 in the drawing.
- On reading, the timeline is replayed and compared with the drawing (`checkTimeline`, same
  layers, same strokes in the same order, coordinates within 0.5 world units because files round
  coordinates to 1/100). A timeline that is damaged or does not lead to the drawing is **dropped
  with a note** ("The drawing's edit history could not be used (…). Replay shows its strokes in
  the order they were drawn."); the drawing itself always opens.

**Older drawings** (format 3 and earlier) have no timeline. When one is opened, recording starts
from what was opened, and the replay shows the strokes that already existed in drawing order
(`startedAt`), each at its recorded speed, followed by everything done since. The player's header
says so ("The first N strokes were saved before edit history was kept and appear in drawing
order").

## 6. Timelapse video

**Export video…** in the player opens _Export timelapse video_: length 15 s, 30 s or 1 min, size
720p (5 Mbit/s) or 1080p (8 Mbit/s). The cursor is recorded when the player's **Show cursor**
switch is on.

- A hidden canvas at the chosen size gets its own `ReplayPlayer` and `ReplaySurface`, so the
  video is independent of the window size and of the visible player.
- `canvas.captureStream(30)` feeds a `MediaRecorder`. The format is the first one the browser
  supports of WebM VP9, WebM VP8, WebM and MP4 (`MediaRecorder.isTypeSupported`). Browsers
  without `MediaRecorder` or `captureStream` get an explanation instead of the button.
- The replay is driven at `max(1, replay length / video length)` times real speed, so a short
  drawing is never sped up past real time, followed by a 1.5 s hold on the finished drawing. A
  transparent canvas background is recorded on the app's dark grey (`#16171b`), since video has
  no transparency.
- **Recording runs in real time**: a 1-minute video takes a minute. Progress is shown and the
  recording can be cancelled. The file is saved as `<drawing name> (timelapse).webm` (or `.mp4`).

**Limitation:** `MediaRecorder` writes WebM files without a duration or seek index. They play
from start to end in Chromium (the only browser they were checked in), but some players show no
duration and cannot seek in them until the file is remuxed (for example `ffmpeg -i in.webm -c copy out.webm`). Fixing that in the
browser would need a WebM muxer dependency, which was not added.

## 7. The bundled example drawing

`public/examples/harbour-at-dusk.aircanvas.json` lets someone who has just cloned the repository
try replay without drawing anything: **Drawings → Open example** imports it as a new drawing
(the original file is never changed), and a notice points to **Replay drawing**.

The file is **generated, not hand-written or recorded**: `src/replay/exampleDrawing.ts` draws it
through the real `DrawingEngine` with a manual clock and a seeded random generator, so the file
is reproducible and its timeline is exactly what the app would record. It is meant to exercise
every kind of replayed change: shapes and freehand strokes on three layers (Sky, Sea, Boat), an
undo and redraw, a scribble cut by the pixel eraser, a bird removed by the stroke eraser, a
moved boat, a hidden and shown layer, a layer opacity change and a 42-second break.

```bash
npm run example             # regenerate public/examples/harbour-at-dusk.aircanvas.json
npm run example -- --check  # fail if the committed file is out of date
```

A test (`src/replay/exampleDrawing.test.ts`) also fails when the committed file differs from what
the generator produces, opens it through the normal import path, and replays it to the saved
drawing.

## 8. Tests

| Area              | File                                 | What is covered                                                                                                                                          |
| ----------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Recording         | `src/engine/timeline.test.ts`        | every op kind and cause, random sessions replayed at every prefix, folding, drawings without a timeline, `checkTimeline`                                 |
| File format       | `src/project/timelineFormat.test.ts` | round trip with causes and times, each stroke stored once, damaged timelines dropped with a note, version 3 files                                        |
| Script and player | `src/replay/replay.test.ts`          | timing and idle skipping, framing bounds, reconstruction of old drawings, exact rebuild at random seeks, the original never mutated, cursor and captions |
| Example           | `src/replay/exampleDrawing.test.ts`  | committed file up to date, opens cleanly, exercises every op kind, replays to the saved drawing, idle skipping                                           |
| UI                | `src/app/App.replay.test.tsx`        | opening the example (and a missing one), the player's controls and keys, the drawing intact after closing, the export dialog without `MediaRecorder`     |
| Real browser      | `docs/testing.md`, iteration 10 log  | scrubbing pixels, speeds, idle skipping, captions, a recorded WebM decoded frame by frame                                                                |

jsdom has neither `MediaRecorder` nor `captureStream`, so the recording itself is verified only
in Chromium (iteration 10 log), not by the unit tests.
