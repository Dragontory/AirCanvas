# AR drawing mode

AR mode draws over your live camera image. Switch with **Canvas | AR** in the top bar, the `A`
key, or **Canvas → AR mode** in the gesture menu.

> **Anchoring: ink is screen-anchored.** A stroke stays where you drew it _on the screen_ (on the
> camera image's rectangle). It does **not** follow objects when the camera or the scene moves:
> AirCanvas does no scene tracking. Nothing in this mode should be described as world-anchored.

Code: `src/ar/` (`arFrame.ts` geometry, `arMode.ts` view lock, `arStore.ts` freeze and video
registry, `arExport.ts` composite export), `src/components/ar/` (backdrop and status),
`src/app/drawingModeActions.ts`.

## 1. What you see

From back to front:

1. black;
2. the camera image, shown **whole** (contain-fit, letterboxed when the viewport has another
   aspect ratio), **mirrored** when the preview is mirrored (Hand tracking → Camera), at the
   **video opacity** (10–100%, Properties → AR camera);
3. or, while frozen, the frozen still in its place;
4. the optional **hand skeleton** (Properties → AR camera → Show hand skeleton), drawn over the
   image with the same mapping as the video;
5. the drawing, on the same canvas and layers as Canvas mode, with a transparent background and
   no grid;
6. overlays: hand cursor, shape suggestion, notices.

A chip at the top left shows **Live** or **Frozen** with Freeze/Resume. Without a camera image it
is replaced by a card that explains why and offers **Start camera**; during a landmark-recording
playback it says that there is no camera image.

## 2. Geometry: the AR frame and the locked view

The drawing is held in a fixed **AR frame** of world units: 1280 units wide, `1280 / aspect`
tall, centred on the world origin, where `aspect` is the camera image's width/height (from the
camera's reported settings, else the requested resolution).

Entering AR mode **locks the view** so the frame covers exactly the camera image on screen:

```
rect  = largest rectangle of the camera's aspect inside the viewport, centred
scale = rect.width / 1280,  rotation = 0,  translation = centre of rect
```

The lock refits when the window is resized or the camera's aspect ratio changes, and while
locked every user view change (wheel, zoom buttons, shortcuts, the hand tool, two-hand pinch)
does nothing. The status bar says _View fixed to the camera image_ instead of showing zoom
controls. The Canvas-mode view is remembered and restored on the way out. `viewStore.lock` keeps
it, and `selectDrawingView` returns it, so autosave stores the canvas view, never the fixed AR
view; refitting the AR view is not a change to the drawing.

Because the frame keeps its width, the same ink appears over the same part of the image after a
window resize. If the camera's aspect ratio changes, the frame's height changes and ink near the
top and bottom edges moves relative to the image.

Ink can be drawn over the letterbox bars with the mouse; it is outside the frame and therefore
not part of AR exports.

## 3. Hands in AR mode

In Canvas mode the interaction region (a part of the camera image) is stretched over the whole
canvas. In AR mode the **whole camera image maps one-to-one onto its rectangle on screen**, so
the hand cursor sits exactly on your fingertip in the video (mirrored like the video). The
interaction region setting is not used in AR mode.

All drawing gestures work as in Canvas mode. Two-hand pan/zoom/rotate does nothing while the view
is locked. The gesture menu's **Canvas** submenu shows **Freeze image / Resume image**, **Clear
canvas**, **Canvas mode** and **Layers** instead of the zoom items.

## 4. Freeze and resume

**Freeze** (`Shift+F`, the chip, Properties → AR camera, or the gesture menu) copies the current
camera frame into an in-memory canvas at the camera's resolution and shows it instead of the
live video. Hand tracking keeps running, so you can keep drawing over the still. **Resume**
discards the still. Leaving AR mode also discards it.

**The still is never saved with the drawing, never written to IndexedDB and never sent
anywhere.** It leaves memory only if you export "Camera and drawing".

## 5. Starting the camera

Choosing AR from the top bar, the `A` key or the gesture menu starts the camera if it is off
(the browser asks for permission the first time). A drawing that was **saved in AR mode** reopens
in AR mode **without** starting the camera: the canvas shows _The camera is off_ with a **Start
camera** button. Pages should not switch a camera on by themselves after a reload.

## 6. Export

In AR mode the export dialog offers:

| Format                 | Contents                                                                                                                                             |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Camera and drawing** | PNG the size of the AR frame: black, the camera image (frozen still, or the current live frame) at its on-screen opacity and mirroring, then the ink |
| **Drawing only**       | Transparent PNG of the AR frame: the ink, without the camera image                                                                                   |
| **SVG vector**         | The ink as vectors, `viewBox` = the AR frame, no background                                                                                          |
| **AirCanvas project**  | The editable drawing (no camera image)                                                                                                               |

Raster exports use the usual 1×/2×/4× scale (1× = 1280 px wide). If there is no camera image when
the dialog opens, it warns that the composite's background will be black. Hidden layers are
never exported. Ink outside the frame is cropped.

## 7. Saving

The mode is saved with the drawing (`canvas.mode`, project format version 2; see
[project-format.md](project-format.md)). Video opacity and the skeleton switch are app
settings, not part of the drawing: since iteration 10 they are remembered in the browser's settings
record (`localStorage`), not in the project. Strokes are stored in world units, so the same drawing can be viewed
in either mode.

## 8. Verification and limitations

Verified in headless Chromium with a fake camera that played MediaPipe's Apache-2.0 test photos
(details in [testing.md](testing.md), iteration 8). Not verified with a physical webcam.

- **Screen-anchored only.** Moving the camera moves the image under the ink.
- The camera image is drawn by the browser's `<video>` element; the composite export samples
  the frame at the moment of export, which may differ by a frame from what was on screen.
- The camera image is a separate element behind the transparent drawing canvas, so highlighter
  ink cannot multiply with it: over the video it shows as a translucent tint (the composite
  export draws it the same way).
- The floating camera preview stays available in AR mode; close or minimise it if it covers the
  image.
