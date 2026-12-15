# AirCanvas lab (optional)

Offline Python tools around AirCanvas's hand-landmark recordings. **You do not need any of this to
use AirCanvas**: the app tracks hands in the browser. The lab is for looking at the data:

- **extract** landmarks from a video file or an image with the same MediaPipe model the app uses,
  into the app's recording format (playable in the app with Hand tracking → Recording → **Play a recording…**);
- **evaluate** the app's cursor filters (Off, EMA, One Euro, Kalman) on a recording: roughness
  and lag tables, and plots of the fingertip and the pinch ratio;
- **info** summarises a recording.

The filters and hand measurements are NumPy/Python ports of the app's TypeScript code, and the
tests check them against values computed by that code, so the lab cannot quietly drift from
the app.

Everything runs on your machine; nothing is uploaded. Recordings contain landmark coordinates,
never images.

## Install

Python 3.11 or newer. From the repository folder:

```powershell
# Windows (PowerShell): creates lab\.venv; add -WithMediaPipe for extraction from video
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1 -WithLab -WithMediaPipe
lab\.venv\Scripts\aircanvas-lab --help
```

```bash
# macOS / Linux / WSL
bash scripts/setup.sh --with-lab --with-mediapipe
lab/.venv/bin/aircanvas-lab --help
```

Or by hand, in `lab/`:

```bash
python -m venv .venv
. .venv/bin/activate            # Windows: .venv\Scripts\Activate.ps1
pip install -r requirements.txt            # NumPy, Matplotlib, pytest, ruff, mypy (pinned)
pip install -r requirements-mediapipe.txt  # optional: MediaPipe (with OpenCV), for extraction
pip install -e . --no-deps
```

**Extraction** also needs the model file, which `npm run setup:model` downloads to
`public/models/hand_landmarker.task` (the lab finds it there; `--model` points elsewhere).
MediaPipe 1.4.0 publishes wheels for Windows (x64, ARM64), macOS (ARM64) and Linux (x86-64,
ARM64). On a minimal Linux or WSL installation, MediaPipe's library also needs the OpenGL ES
library (`sudo apt install libgles2` on Ubuntu); without it, importing the landmarker fails with
`libGLESv2.so.2: cannot open shared object file`.

## Use

```bash
aircanvas-lab extract hands.mp4 -o hands.json          # any video OpenCV can read
aircanvas-lab extract photo.jpg -o photo.json          # one frame, image mode
aircanvas-lab extract long.mp4 -o part.json --every 2 --max-frames 300

aircanvas-lab info hands.json
aircanvas-lab evaluate hands.json --plot hands.png
aircanvas-lab evaluate hands.json --filter one-euro:0.3 --filter one-euro:0.8 --filter kalman
```

`extract` runs the Hand Landmarker in video mode (tracking from frame to frame, as in the app)
with the app's defaults: two hands, detection, presence and tracking confidence 0.5. Timestamps
come from the video file. Recordings made from video are marked `"source": "video"`; the app
accepts them (a test checks its parser, and an extracted clip was played back in the app).
Record your own clips with your own camera; private captures belong outside the repository
(`captures/`, `recordings/` and `lab/out/` are ignored by Git).

Example `evaluate` output, from a 7.6-second synthetic recording made with the app's test
fixtures (generated hand poses with no noise, so the "roughness" here comes from the sudden
pose changes in the script, not from tracking jitter):

```
| Filter | Strength | Roughness (px) | Roughness reduction | Lag vs raw (ms) |
| --- | ---: | ---: | ---: | ---: |
| off | 0.50 | 29.84 | 0% | 0 |
| ema | 0.50 | 10.25 | 66% | 22 |
| one-euro | 0.50 | 26.04 | 13% | 5 |
| kalman | 0.50 | 14.51 | 51% | 12 |
```

### What the numbers mean

A recording has no ground truth, so `evaluate` compares each filter with the raw tracker output:

- **Roughness** (pixels of the recorded frame): the root mean square of the second difference
  `p[i+1] − 2·p[i] + p[i−1]` of the cursor over consecutive frames. Jitter makes it large;
  steady motion keeps it small. Real fast moves also count, so it is most informative on
  recordings of a hand held still or moving slowly.
- **Lag vs raw** (ms): the delay that best aligns the filtered cursor with the raw cursor
  (searched from −50 to 300 ms). It only means something while the hand moves; the line above
  the table states the recording's median fingertip speed.
- As in the app, the cursor is the index fingertip in units of the frame height, one hand is
  followed (the nearest to its previous position), and a gap longer than 250 ms restarts the
  filter.

The plot shows the fingertip's x and y over time (raw dots, filtered curves) and the pinch ratio
with the app's default engage (0.35) and release (0.49) thresholds.

For error against a known truth, use the app's synthetic benchmark (`npm run bench:filters`,
[results](../docs/benchmarks/filter-benchmark.md)).

### From Python

```python
from aircanvas_lab.recording import load_recording
from aircanvas_lab.evaluate import evaluate, format_table

recording = load_recording("hands.json")
track, results = evaluate(recording, [("one-euro", 0.5), ("kalman", 0.5)])
print(format_table(recording, track, results))
print(track.pinch_ratio.min(), track.pinch_ratio.max())
```

## Tests

```bash
cd lab
pytest              # 39 core tests; the 6 extraction tests skip without MediaPipe and photos
ruff check . && ruff format --check . && mypy
```

- `tests/data/reference.json` holds filter outputs and hand measurements **computed by the app's
  TypeScript code** (`npm run lab:reference`, from `src/test/labReference.ts`). The Python ports
  must match them to 1e-9. A test in the app's suite fails if the file is out of date, so
  changing a filter in TypeScript without regenerating it breaks the build.
- Recordings saved by the app (`src/test/fixtures/landmarks/`) are read and written back
  unchanged, and invalid files are rejected with the app's messages.
- **Extraction tests** compare the Python landmarks with the browser fixtures for MediaPipe's
  five test photographs, and extract a short video. They run when MediaPipe is installed, the
  model has been downloaded and `AIRCANVAS_LAB_IMAGES` names a folder holding the photographs
  (not included in the repository; Apache-2.0, from the MediaPipe project):

  ```bash
  mkdir -p ~/mediapipe-photos && cd ~/mediapipe-photos
  for name in right_hands thumb_up pointing_up victory fist; do
    curl -fLO "https://storage.googleapis.com/mediapipe-assets/$name.jpg"
  done
  sha256sum *.jpg   # compare with the list below
  cd - && AIRCANVAS_LAB_IMAGES=~/mediapipe-photos pytest
  ```

  ```
  43fa1cabf3f90d574accc9a56986e2ee48638ce59fc65af1846487f73bb2ef24  fist.jpg
  ecf8ca2611d08fa25948a4fc10710af9120e88243a54da6356bacea17ff3e36e  pointing_up.jpg
  4b5134daa4cb60465535239535f9f74c2842aba3aa5fd30bf04ef5678f93d87f  right_hands.jpg
  5d673c081ab13b8a1812269ff57047066f9c33c07db5f4178089e8cb3fdc0291  thumb_up.jpg
  84cb8853e3df614e0cb5c93a25e3e2f38ea5e4f92fd428ee7d867ed3479d5764  victory.jpg
  ```

CI (`.github/workflows/ci.yml`, job _Python lab_) runs ruff, mypy and the core tests on Ubuntu
and Windows with Python 3.14.

## What has been verified

- All 45 tests pass with Python 3.14.4 on Linux (WSL2): NumPy 2.5.5, Matplotlib 3.11.2,
  MediaPipe 1.4.0 (CPU), with `libgles2` supplied on WSL.
- **Extraction vs the browser:** on the five photographs, the Python (CPU) landmarks differ from
  the browser's (GPU delegate, as recorded in the fixtures) by at most **0.022 of the frame**
  (thumb_up; 0.021 on fist, under 0.01 on the other three), with the same handedness and hand
  count. The test allows 0.04.
- **Video extraction** was tested on clips made from one photograph: a 12-frame clip in the
  tests (every 2nd frame used: 6 frames, timestamps 0–333 ms, one hand in each), and a
  3-second, 90-frame clip of the photograph panned sideways, in which every frame had a hand.
  That recording played back in the app (**Play a recording…**: "Playback · 1 hand", no
  console errors), and `evaluate` measured the EMA's lag at 44 ms, as its theory predicts for
  strength 0.5 at 30 fps (44.9 ms). **It has not been tried on a real video of a moving hand.**
- The lab has not been run on Windows or macOS by hand. On Windows, `setup.ps1 -WithLab` was
  only run up to its Python check (the test machine has no Windows Python); the CI job covers
  the core tests on Windows once the workflow runs.
