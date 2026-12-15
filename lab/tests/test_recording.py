from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

import pytest

from aircanvas_lab.recording import (
    RecordingFormatError,
    load_recording,
    parse_recording,
    save_recording,
    to_json,
)

from .conftest import FIXTURE_NAMES, FIXTURES


@pytest.mark.parametrize("name", FIXTURE_NAMES)
def test_reads_the_apps_recordings_and_writes_them_back_unchanged(name: str) -> None:
    text = (FIXTURES / f"{name}.json").read_text(encoding="utf-8")
    recording = parse_recording(text)
    assert recording.source == "image"
    assert recording.frames[0].hands
    assert recording.frames[0].hands[0].landmarks.shape == (21, 3)
    assert to_json(recording) == json.loads(text)


def test_round_trips_through_a_file(tmp_path: Path) -> None:
    recording = load_recording(FIXTURES / "right_hands.json")
    target = tmp_path / "copy.json"
    save_recording(recording, target)
    again = load_recording(target)
    assert to_json(again) == to_json(recording)
    assert len(again.frames[0].hands) == 2


def _valid() -> dict[str, Any]:
    data: dict[str, Any] = json.loads((FIXTURES / "fist.json").read_text(encoding="utf-8"))
    return data


def _broken(change: str) -> dict[str, Any]:
    data = copy.deepcopy(_valid())
    hand = data["frames"][0]["hands"][0]
    if change == "format":
        data["format"] = "something-else"
    elif change == "version":
        data["version"] = 2
    elif change == "source":
        data["source"] = "webcam"
    elif change == "size":
        data["frameSize"]["width"] = 0
    elif change == "landmarks":
        hand["landmarks"] = hand["landmarks"][:-1]
    elif change == "nan":
        hand["world"][0] = "x"
    elif change == "score":
        hand["score"] = 1.5
    elif change == "handedness":
        hand["handedness"] = "both"
    elif change == "time":
        data["frames"].append({"t": -1, "hands": []})
    return data


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ("format", "Not an AirCanvas landmark recording"),
        ("version", "Unsupported recording version 2"),
        ("source", 'source must be "camera", "image", "synthetic" or "video"'),
        ("size", "frameSize must have positive width and height"),
        ("landmarks", "frames[0].hands[0]: landmarks must be 63 numbers"),
        ("nan", "frames[0].hands[0]: world must be 63 numbers"),
        ("score", "frames[0].hands[0]: score must be a number in [0, 1]"),
        ("handedness", 'frames[0].hands[0]: handedness must be "left" or "right"'),
        ("time", "frames[1]: timestamps must not decrease"),
    ],
)
def test_rejects_invalid_recordings_like_the_app(change: str, message: str) -> None:
    with pytest.raises(RecordingFormatError, match=message.replace("[", r"\[").replace("]", r"\]")):
        parse_recording(_broken(change))


def test_accepts_the_video_source() -> None:
    data = _valid()
    data["source"] = "video"
    assert parse_recording(data).source == "video"


def test_rejects_non_json_text() -> None:
    with pytest.raises(RecordingFormatError, match="Not a JSON file"):
        parse_recording("{nope")
