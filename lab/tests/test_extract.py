"""Extraction with the real model. Skipped unless MediaPipe is installed, the model has been
downloaded (``npm run setup:model``) and ``AIRCANVAS_LAB_IMAGES`` points to a folder with
MediaPipe's test photographs (see lab/README.md), so the core test run needs none of them."""

from __future__ import annotations

import importlib.util
import os
from pathlib import Path

import numpy as np
import pytest

from aircanvas_lab.extract import ExtractOptions, default_model_path, extract
from aircanvas_lab.recording import load_recording, parse_recording, save_recording, to_json

from .conftest import FIXTURE_NAMES, FIXTURES

MODEL = default_model_path()
IMAGES = (
    Path(os.environ.get("AIRCANVAS_LAB_IMAGES", ""))
    if os.environ.get("AIRCANVAS_LAB_IMAGES")
    else None
)

pytestmark = [
    pytest.mark.skipif(
        importlib.util.find_spec("mediapipe") is None, reason="mediapipe is not installed"
    ),
    pytest.mark.skipif(not MODEL.is_file(), reason="model missing: run npm run setup:model"),
    pytest.mark.skipif(IMAGES is None, reason="set AIRCANVAS_LAB_IMAGES to the test photographs"),
]

#: Largest difference in normalised image coordinates allowed between the Python (CPU) and
#: browser (GPU) results. Measured: at most 0.022 (thumb_up), so this leaves some margin.
IMAGE_TOLERANCE = 0.04


def _image(name: str) -> Path:
    assert IMAGES is not None
    path = IMAGES / f"{name}.jpg"
    if not path.is_file():
        pytest.skip(f"{path} not found")
    return path


@pytest.mark.parametrize("name", FIXTURE_NAMES)
def test_matches_the_browser_fixtures(name: str) -> None:
    recording = extract(_image(name), ExtractOptions(model_path=MODEL))
    browser = load_recording(FIXTURES / f"{name}.json")
    assert recording.source == "image"
    assert recording.tracker_model == "hand_landmarker.task (float16 v1)"
    assert (recording.frame_width, recording.frame_height) == (
        browser.frame_width,
        browser.frame_height,
    )
    hands = recording.frames[0].hands
    expected = browser.frames[0].hands
    assert len(hands) == len(expected)
    for hand in hands:
        # Pair each hand with the browser's hand nearest to its wrist.
        match = min(
            expected,
            key=lambda other: float(np.linalg.norm(other.landmarks[0, :2] - hand.landmarks[0, :2])),
        )
        assert hand.handedness == match.handedness
        difference = np.abs(hand.landmarks[:, :2] - match.landmarks[:, :2]).max()
        assert difference < IMAGE_TOLERANCE
    # The output survives the round trip through the recording format.
    assert to_json(parse_recording(to_json(recording))) == to_json(recording)


def test_extracts_a_video_with_timestamps(tmp_path: Path) -> None:
    import cv2

    frame = cv2.imread(str(_image("pointing_up")))
    video = tmp_path / "clip.avi"
    writer = cv2.VideoWriter(
        str(video), cv2.VideoWriter.fourcc(*"MJPG"), 30.0, (frame.shape[1], frame.shape[0])
    )
    for _ in range(12):
        writer.write(frame)
    writer.release()

    recording = extract(video, ExtractOptions(model_path=MODEL, every=2))
    assert recording.source == "video"
    assert len(recording.frames) == 6
    assert [frame.t for frame in recording.frames] == pytest.approx(
        [0, 66.7, 133.3, 200, 266.7, 333.3], abs=1.5
    )
    assert all(len(frame.hands) == 1 for frame in recording.frames)
    target = tmp_path / "clip.json"
    save_recording(recording, target)
    assert load_recording(target).frames[0].hands[0].handedness == "right"
