# 90-second demo walkthrough

A script for showing AirCanvas in about a minute and a half, live or as a screen recording. It
uses only features that exist in this release. No demo video is included in the repository; the
GIFs in the README were recorded in a headless browser and are labelled with how they were made.

## Before you start (5 minutes)

1. Build and serve the production bundle, which is faster than the development server:
   `npm run build` then `npm run preview`, and open <http://localhost:4173> in Chrome or Edge.
2. Light your face and hands from the front, sit about an arm's length from the webcam, and keep
   a plain background behind your hands if you can.
3. Start the camera (`C`) and run the **calibration wizard** once (Settings → Calibration). It
   takes about a minute and is remembered.
4. Rehearse the gestures once. While rehearsing, record the gesture part with **Hand tracking →
   Recording → Record landmarks** (coordinates only, no images). If the camera fails during the
   demo, **Play a recording…** in the same section plays it through the same pipeline; it loops
   until **Stop playback**.
5. Start from a new, empty drawing (**Drawings** → **New drawing**), close the side panel's
   extra sections you do not need, and hide the performance panel (`Shift+P`) until the end.
6. If you record the screen, remember the recording shows your camera image: AirCanvas itself
   never stores or uploads it, but your screen recorder does.

## The walkthrough

| Time      | Do                                                                                                                          | Say                                                                                                                       |
| --------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 0:00–0:08 | Show the empty workspace.                                                                                                   | "AirCanvas is a drawing studio you control with your hands, through an ordinary webcam. Everything runs in this browser." |
| 0:08–0:18 | Draw two quick strokes with the mouse, change colour, `Ctrl+Z`.                                                             | "It is a complete drawing app first: brushes, layers, undo, export."                                                      |
| 0:18–0:35 | Press `C`. Point with your index finger to move the ring cursor, pinch to draw a wave, open to stop.                        | "The hand model runs locally, in a worker. Pinch to draw, open to stop."                                                  |
| 0:35–0:45 | Hold an open palm still: the radial menu opens. Point at **Colour**, pinch, point at a swatch, pinch. Draw a second stroke. | "An open palm opens a menu. Pointing chooses a direction, pinching selects."                                              |
| 0:45–0:55 | Bring in the other hand, pinch with both and pull them apart, then turn them slightly.                                      | "Two hands pan, zoom and rotate the canvas, as if holding it at two points."                                              |
| 0:55–1:05 | Press `A` for **AR**: draw around an object in the camera image with a pinch. Press `A` again.                              | "AR mode draws straight over the camera image. The ink is anchored to the screen."                                        |
| 1:05–1:15 | Press `D` for **3D**: draw a ring, press `PgUp` a few times, draw another, press `5` and `T` to turn the scene.             | "In 3D the strokes become tubes on a drawing plane. Depth is set explicitly, not guessed from the camera."                |
| 1:15–1:25 | Back in Canvas (`D`), press `Shift+R` and set the speed to 8×.                                                              | "Every drawing can be replayed stroke by stroke, and exported as a timelapse video."                                      |
| 1:25–1:30 | Press `Esc`, then `Shift+P` to show the performance panel.                                                                  | "And the developer panel shows measured frame rates and timings, each with its definition."                               |

## If something goes wrong

- **No camera image or a camera error:** the app explains the problem and offers **Try again**.
  Play your rehearsal recording instead (Hand tracking → Recording → **Play a recording…**).
- **The pinch does not engage or releases too early:** adjust **Pinch sensitivity** in Hand
  tracking → Gestures, or rerun the calibration.
- **The cursor feels laggy:** lower the **Smoothing** strength, or check the performance panel:
  if _Hand detection_ is far below _Camera_, the machine is busy; close other heavy tabs.
- **A stray stroke:** `Ctrl+Z`, or open the menu and choose Undo.

## Shorter versions

- **30 seconds:** mouse strokes, then camera on and a pinch-drawn stroke, then `Shift+R` replay.
- **Without a camera:** draw with the mouse, open **Drawings → Open example** and replay it, show
  3D mode with the mouse, and play a landmark recording to show hand control.
