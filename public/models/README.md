# Local model files

This folder holds the MediaPipe hand-tracking model. The model is a binary, so it is **not
committed**: `npm run setup:model` downloads it once and verifies its SHA-256 checksum. After that
AirCanvas runs fully offline.

| File                   | Source                                                 | Licence    |
| ---------------------- | ------------------------------------------------------ | ---------- |
| `hand_landmarker.task` | MediaPipe Hand Landmarker, float16, version 1 (Google) | Apache-2.0 |

The pinned URL, byte size and checksum live in `src/tracking/modelManifest.json`. See
[docs/computer-vision.md](../../docs/computer-vision.md#assets-and-licences) for details.
