# Spatial (3D) drawing

3D mode draws tubes in a three-dimensional scene that you can turn around, view from any side
and export as a GLB model. Switch with **Canvas | AR | 3D** in the top bar, the `D` key, or
**Canvas → 3D** in the gesture menu.

> **Depth is chosen, never measured.** A single webcam cannot tell how far your hand is from the
> screen. MediaPipe's landmark `z` only says how far each finger joint is in front of or behind
> the wrist, roughly scaled to the hand: it is not a distance from the camera, and AirCanvas does
> not use it. You decide where in depth a stroke goes by moving a **drawing plane** with the
> mouse wheel, the keyboard, a slider or your other hand. The cursor then lands on that plane.

Code: `src/spatial/` (camera, plane, document, engine, sessions, input, thumbnail),
`src/spatial/three/` (Three.js renderer, tube meshes, GLB export: the only files that import
`three`), `src/components/spatial/SpatialViewport.tsx`, `src/components/inspector/SpatialSection.tsx`,
`src/components/dialogs/SpatialExportDialog.tsx`, `src/app/spatialHandMenu.ts`,
`src/app/spatialMode.ts`.

## 1. The scene

- **Coordinates:** right-handed, **Y up**, ground at `y = 0`. The ground grid is 20 × 20 units
  centred on the origin, and the axes are drawn as lines: X red, Y green (5 units high) and Z
  blue, pointing towards the default camera. The grid and axes can be hidden
  (Properties → Scene).
- **Units:** scene units have no fixed size on screen. In GLB files one unit is **10 cm**, so the
  grid is a 2 m square in a model viewer.
- **Camera:** an orbit camera (perspective, 40° vertical field of view) described by a **target**,
  a **distance** (1–80 units) and two angles: **azimuth** (0 = looking from +Z) and **elevation**
  (±89°). Like the 2D view, it is stored as these parameters rather than as a matrix, so turning
  it never accumulates error, and it is saved with the drawing. The default view looks at
  `(0, 2, 0)` from 11 units away, 12° above the horizon.
- **The 3D document is separate from the 2D drawing.** The canvas, its layers and its history stay
  untouched; the 3D scene has its own strokes and its own undo history. Both are saved in the
  same project (format v3, [project-format.md](project-format.md#3d-scene)), together with the
  current mode. Undo, redo, clear, export and the status bar act on whichever mode is shown.

## 2. The drawing plane

Every stroke is drawn on an invisible plane. The pointer (or hand cursor) is cast as a ray from
the camera through the screen point, and the ink goes where that ray meets the plane
(`src/spatial/drawingPlane.ts`).

- **Orientation:** while the camera looks roughly horizontally (|elevation| ≤ 50°), the plane is
  **vertical and faces the camera's heading**. Orbiting sideways turns it with the view, but
  looking slightly up or down does not tilt it, so strokes stay upright. From steeply above or
  below, the plane lies **flat**, parallel to the ground.
- **Depth:** the plane passes through the camera target, moved along its normal by the
  **drawing depth**, between −10 and +10 units. Positive is **farther from the camera**, negative
  nearer. In the front view, depth `d` is the plane `z = −d`; in the right view, it is
  `x = −d`.
- The plane's orientation is fixed when a stroke starts, so it cannot change under the pen. Its
  depth is read again for every sample.

### Controlling the depth

| Control                                | Effect                                                                                |
| -------------------------------------- | ------------------------------------------------------------------------------------- |
| `Shift` + wheel                        | One notch = 0.25 units; scrolling up (away from you) is farther                       |
| `PgUp` / `PgDn` (repeat by holding)    | Farther / nearer by 0.25 units                                                        |
| Properties → Drawing depth             | Slider, −10 to +10 in 0.25 steps                                                      |
| Status bar `−` / `+`, **Depth** button | Step, or reset to 0                                                                   |
| Other hand: pinch and move up/down     | Up is farther: 2 units per quarter of the view's height, from where the pinch started |

The spec suggested several ways to control depth. Four are implemented: the non-dominant hand, an
explicit control (slider and keys), the mouse wheel fallback, and the line of sight described
below. **Calibrated changes in apparent palm size are not implemented.** The apparent size of a
palm also changes when the hand turns or the fingers spread, and at webcam resolution it is
noisy. A control that moves the plane while you are only rotating your wrist would not be
predictable. The second hand's pinch gives the same freedom, but the depth only changes when you
ask.

### Drawing into the depth

Because the depth is read for every sample, changing it **while drawing** pulls the stroke along
the depth. If the pointer holds still and the depth changes, the stroke runs exactly along the
camera ray through the pointer: it looks like a dot from the front and like a line from the
side. A new sample is taken whenever the pointer moves 0.75 px _or_ the depth changes. When the
depth changes and the pointer has not moved, the last pointer position is re-used at once. A test
checks that all such samples lie on one camera ray (`spatialInput.test.ts`), and the browser log
does too ([testing.md](testing.md)).

### Seeing where you are

- **3D cursor:** a ball the size of the tube, where the next stroke would start. A dashed **drop
  line** runs to the ground with a dot there, to show the height.
- **Plane patch:** with a drawing tool, a 4 × 4-unit grid patch of the plane is shown around the
  cursor. It shows the plane's orientation, and its perspective shows the depth. Toggle it in
  Properties → Scene → Drawing plane.
- **Views:** depth is easiest to judge by looking from the side. The workflow that worked best
  in testing: draw the front outline in the **Front** view (`1`), press `3` for the **Right**
  view, then draw the depth edges with the depth set to where they belong.

## 3. Strokes

A 3D stroke keeps its samples as `(x, y, z, t)` with a colour, diameter and opacity
(`src/spatial/types.ts`). The engine (`spatialEngine.ts`) drops samples closer than 0.002 units
to the previous one. It records draw, erase and clear as commands in a generic
`CommandHistory`, which is shared with the 2D engine.

- **Tubes:** each stroke is rendered as a tube along a **centripetal Catmull-Rom** curve through
  every sample. Centripetal parametrisation makes no loops or overshoot at uneven spacing. The
  tube has 3 segments per sample (at most 3000), a 10-sided cross-section and round caps; a single
  sample becomes a ball. The material is a PBR `MeshStandardMaterial` in the stroke's colour, with
  its opacity.
- **Diameter:** brush size × 0.01 units (size 4 → 0.04 units), clamped to 0.005–2 units. The
  inspector and status bar show the diameter (`⌀`) instead of pixels.
- **Tools:** Pen, Marker (each with its own size and opacity, as in 2D), Eraser and Orbit (the
  hand tool). Other 2D
  tools are not offered in 3D. If one is selected when entering 3D, the Pen is selected instead.
- **Eraser:** removes whole strokes. A stroke is hit when the ray through the pointer passes
  within its tube radius plus 6 px (measured at the stroke's distance). The path between pointer
  samples is tested every 4 px, so a fast swipe still hits. Strokes under the eraser fade while
  you hold it; one erase gesture is one undo step.
- **Live stroke:** while you draw, finished 48-sample chunks of the tube are built once and only
  the tail is rebuilt, so long strokes stay cheap to update.

## 4. Camera controls

| Input                              | Action                                        |
| ---------------------------------- | --------------------------------------------- |
| Left drag                          | Draw (or erase, or orbit with the Orbit tool) |
| Right drag                         | Orbit (half a turn per viewport width)        |
| Middle drag                        | Pan                                           |
| Wheel / trackpad pinch             | Zoom towards the target                       |
| `Alt` + wheel                      | Turn around the vertical axis (15° per notch) |
| `Ctrl` `=` / `Ctrl` `-`            | Zoom in / out                                 |
| `,` / `.`                          | Turn 15°                                      |
| `1` / `3` / `7` / `5`              | Front / Right / Top / Three-quarter view      |
| `Ctrl+0`, **Reset view**           | Default view                                  |
| `Shift+1`, **Fit drawing**         | Frame the whole drawing                       |
| `T`, Properties → View → Turntable | Turn the scene slowly (one turn per 15 s)     |

The view presets are Front, Back, Left, Right, Top, Bottom and Three-quarter (45° around, 30° up).
They keep the target and distance and change only the angles. The view keys match the physical
key, either the digit row or the numpad, so they work on AZERTY keyboards too. The status bar
names the current view (a preset, _Default view_ or _Custom view_).

Drawing or erasing stops the turntable, so the plane never turns under the pen. A turning view
is not saved on every frame: the view is saved once the turntable stops.

## 5. Hands in 3D

Hand control uses the same gestures as on the canvas (see
[gesture-recognition.md](gesture-recognition.md#11-3d-mode)), with 3D meanings:

| Gesture                                       | In 3D                                                      |
| --------------------------------------------- | ---------------------------------------------------------- |
| Pinch                                         | Draw on the drawing plane (or press with the current tool) |
| Two fingers                                   | Erase whole strokes                                        |
| Fist                                          | Grab and orbit the camera                                  |
| Pinch with both hands                         | Pan (midpoint), zoom (spread) and turn (twist) the camera  |
| Pinch with the other hand alone, move up/down | Move the drawing plane farther / nearer                    |
| Open palm, held still                         | The 3D radial menu                                         |
| Both palms open, then thumbs up               | Clear the 3D scene (undoable)                              |

The status bar shows _Orbiting_ for the fist and _Drawing depth_ while the other hand sets the
depth, and the hand cursor shows the depth value. The **3D radial menu** has Pen, Colour, Redo,
Size, **Scene** (zoom in/out, fit, reset view, the seven views, turntable, clear the 3D scene,
back to Canvas), Tools (Marker, Orbit), Undo and Eraser.

As in 2D, the two-hand view is computed from where the gesture started, so moving your hands
back restores it exactly. Twisting both hands like a steering wheel turns the scene about the
vertical axis, and **Rotate with two hands** (Hand tracking → Gestures) switches that off.

## 6. Export

**Export** (`Ctrl+Shift+E`) in 3D offers:

- **GLB 3D model** (`.glb`): one mesh per stroke, with the same tube geometry as the viewport and
  a PBR material of its colour and opacity, inside a group named _Drawing_ that is scaled to
  0.1 m per unit. The grid, axes and cursor are not exported. It uses Three.js's `GLTFExporter`
  and needs no WebGL.
- **3D view as PNG**, 1× or 2× the viewport size: the current view with its background, grid and
  axes, without the cursor.
- **3D view, transparent PNG**: only the strokes, on a transparent background.
- **Project file** (`.aircanvas.json`): the 2D drawing and the 3D scene.

A drawing's thumbnail in the Drawings list shows the 3D scene when the drawing was saved in 3D
mode, or when it has 3D strokes and an empty canvas. The thumbnail is drawn with Canvas 2D from the saved view (`spatialThumbnail.ts`), so
saving needs no WebGL.

## 7. Loading and fallbacks

- Three.js is **loaded on first use**. The renderer, Three.js and its add-ons are in separate
  chunks (about 41 + 200 + 352 kB, 150 kB gzipped) that the browser requests only when you
  first open 3D mode. The 2D studio does not download them.
- Each renderer gets its own fresh `<canvas>`. A WebGL context that was lost can never be reused,
  and React's development double-mount would otherwise hand the second renderer a dead canvas.
- Without WebGL (unsupported, disabled, or the context lost), the viewport says so and offers
  **Back to Canvas**. The 3D strokes stay in the document and are still saved.

## 8. Limitations

- **Not verified with a physical webcam.** Hand gestures in 3D were tested with synthetic
  landmark recordings: unit tests, plus a recording played back in the browser. Comfort and
  precision of drawing in depth by hand are unknown.
- **Not verified on a real GPU.** Browser tests ran on SwiftShader (software WebGL). Frame rate
  with many or long strokes has not been measured.
- **Depth judgement needs a second view.** From one viewpoint, a stroke's depth is ambiguous.
  The plane patch, the drop line and the side views help, but there are no shadows or depth fog.
- Strokes cannot be selected, moved, recoloured or edited after drawing; the eraser removes
  whole strokes. There are no layers in 3D, and no 3D shapes or smart-shape suggestions.
- GLB files were checked by parsing their structure (meshes, scale, positions), and have not been
  opened in Blender or another external viewer.
- The undo history is not saved, as in 2D.
