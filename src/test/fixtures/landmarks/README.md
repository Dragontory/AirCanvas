# Real landmark fixtures

Hand landmarks produced by the real MediaPipe Hand Landmarker (`hand_landmarker.task`, float16
v1, GPU delegate) running inside AirCanvas's own tracking pipeline. They are stored in the
AirCanvas recording format (`src/hands/recording.ts`) and contain **landmarks only, no images**.

| File               | Source image (MediaPipe test data) | Content                           |
| ------------------ | ---------------------------------- | --------------------------------- |
| `right_hands.json` | `right_hands.jpg`                  | Two right hands, backs to camera  |
| `thumb_up.json`    | `thumb_up.jpg`                     | Thumbs-up                         |
| `pointing_up.json` | `pointing_up.jpg`                  | Index finger pointing up          |
| `victory.json`     | `victory.jpg`                      | Index and middle fingers extended |
| `fist.json`        | `fist.jpg`                         | Closed fist                       |

## How they were made

The source photographs are MediaPipe's own test images
(`https://storage.googleapis.com/mediapipe-assets/<name>.jpg`, Apache-2.0, from the MediaPipe
project). Each image was fed to headless Chromium as a **fake camera**
(`--use-file-for-fake-video-capture`), so the frames went through the same path a webcam does:
`<video>` → `ImageBitmap` → tracking worker → MediaPipe. The first frame with hands was saved
with the in-app recorder.

These are still photographs, not a physical webcam, so they test landmark interpretation on real
model output, not live tracking quality. The images themselves are not included in the repository.

Regenerating them gives values that can differ in the last decimals between GPU and CPU
delegates; tests therefore assert on interpreted results (extended fingers, palm orientation),
not on raw coordinates.
