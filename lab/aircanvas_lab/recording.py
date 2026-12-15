"""The AirCanvas landmark recording format (``aircanvas/hand-landmarks``, version 1).

Mirrors ``src/hands/recording.ts``: the same fields, the same validation rules and the same
rounding, so files written here open in the app (Hand tracking → Playback) and files saved by
the app load here. Recordings contain landmarks only, never images.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal, cast

import numpy as np
from numpy.typing import NDArray

FORMAT = "aircanvas/hand-landmarks"
VERSION = 1
LANDMARK_COUNT = 21
#: Coordinates are stored with 5 decimals (0.02 px of a 1920 px frame; 0.01 mm in world units).
DECIMALS = 5

Handedness = Literal["left", "right"]
SourceKind = Literal["camera", "image", "synthetic", "video"]
Delegate = Literal["GPU", "CPU"]

SOURCES: tuple[SourceKind, ...] = ("camera", "image", "synthetic", "video")

FloatArray = NDArray[np.float64]


class RecordingFormatError(ValueError):
    """The data is not a valid AirCanvas landmark recording."""


@dataclass(frozen=True)
class RecordedHand:
    handedness: Handedness
    #: Handedness confidence in [0, 1].
    score: float
    #: (21, 3) normalised image coordinates: x and y in [0, 1] of the frame, z relative depth.
    landmarks: FloatArray
    #: (21, 3) world coordinates in metres, centred near the hand.
    world: FloatArray


@dataclass(frozen=True)
class RecordedFrame:
    #: Milliseconds since the first frame.
    t: float
    hands: tuple[RecordedHand, ...]


@dataclass(frozen=True)
class Recording:
    created_at: str
    source: SourceKind
    frame_width: int
    frame_height: int
    tracker_model: str
    tracker_delegate: Delegate | None
    num_hands: int
    frames: tuple[RecordedFrame, ...]

    @property
    def duration_ms(self) -> float:
        return self.frames[-1].t if self.frames else 0.0

    @property
    def aspect(self) -> float:
        """Frame width / height."""
        return self.frame_width / self.frame_height


def _is_number(value: object) -> bool:
    return (
        isinstance(value, int | float)
        and not isinstance(value, bool)
        and math.isfinite(float(value))
    )


def _points(values: object, where: str, name: str) -> FloatArray:
    if (
        not isinstance(values, list)
        or len(values) != LANDMARK_COUNT * 3
        or not all(_is_number(value) for value in values)
    ):
        raise RecordingFormatError(f"{where}: {name} must be {LANDMARK_COUNT * 3} numbers")
    return np.asarray(values, dtype=np.float64).reshape(LANDMARK_COUNT, 3)


def _hand(value: object, where: str) -> RecordedHand:
    if not isinstance(value, dict):
        raise RecordingFormatError(f"{where}: expected an object")
    handedness = value.get("handedness")
    if handedness not in ("left", "right"):
        raise RecordingFormatError(f'{where}: handedness must be "left" or "right"')
    score = value.get("score")
    if not _is_number(score) or not 0 <= float(cast(float, score)) <= 1:
        raise RecordingFormatError(f"{where}: score must be a number in [0, 1]")
    return RecordedHand(
        handedness=cast(Handedness, handedness),
        score=float(cast(float, score)),
        landmarks=_points(value.get("landmarks"), where, "landmarks"),
        world=_points(value.get("world"), where, "world"),
    )


def parse_recording(data: object) -> Recording:
    """Validates parsed JSON (or JSON text) and returns the recording.

    Raises :class:`RecordingFormatError` describing the first problem, with the same messages
    as the app.
    """
    if isinstance(data, str):
        try:
            data = json.loads(data)
        except json.JSONDecodeError as error:
            raise RecordingFormatError("Not a JSON file") from error
    if not isinstance(data, dict):
        raise RecordingFormatError("Expected a JSON object")
    if data.get("format") != FORMAT:
        raise RecordingFormatError("Not an AirCanvas landmark recording")
    version = data.get("version")
    if type(version) is not int or version != VERSION:
        raise RecordingFormatError(f"Unsupported recording version {version}")
    created_at = data.get("createdAt")
    if not isinstance(created_at, str):
        raise RecordingFormatError("createdAt must be a string")
    source = data.get("source")
    if source not in SOURCES:
        raise RecordingFormatError('source must be "camera", "image", "synthetic" or "video"')
    size = data.get("frameSize")
    if (
        not isinstance(size, dict)
        or not _is_number(size.get("width"))
        or not _is_number(size.get("height"))
        or size["width"] <= 0
        or size["height"] <= 0
    ):
        raise RecordingFormatError("frameSize must have positive width and height")
    tracker = data.get("tracker")
    if (
        not isinstance(tracker, dict)
        or not isinstance(tracker.get("model"), str)
        or tracker.get("delegate") not in ("GPU", "CPU", None)
        or not _is_number(tracker.get("numHands"))
    ):
        raise RecordingFormatError("tracker must have model, delegate and numHands")
    frames_value = data.get("frames")
    if not isinstance(frames_value, list):
        raise RecordingFormatError("frames must be an array")
    frames: list[RecordedFrame] = []
    previous = -math.inf
    for index, frame in enumerate(frames_value):
        where = f"frames[{index}]"
        if (
            not isinstance(frame, dict)
            or not _is_number(frame.get("t"))
            or not isinstance(frame.get("hands"), list)
        ):
            raise RecordingFormatError(f"{where}: expected {{ t, hands }}")
        t = float(frame["t"])
        if t < previous:
            raise RecordingFormatError(f"{where}: timestamps must not decrease")
        previous = t
        hands = tuple(
            _hand(hand, f"{where}.hands[{hand_index}]")
            for hand_index, hand in enumerate(frame["hands"])
        )
        frames.append(RecordedFrame(t=t, hands=hands))
    return Recording(
        created_at=created_at,
        source=cast(SourceKind, source),
        frame_width=int(size["width"]),
        frame_height=int(size["height"]),
        tracker_model=cast(str, tracker["model"]),
        tracker_delegate=cast(Delegate | None, tracker["delegate"]),
        num_hands=int(tracker["numHands"]),
        frames=tuple(frames),
    )


def load_recording(path: str | Path) -> Recording:
    return parse_recording(Path(path).read_text(encoding="utf-8"))


def _flat(points: FloatArray) -> list[float]:
    return [round(float(value), DECIMALS) for value in points.reshape(-1)]


def to_json(recording: Recording) -> dict[str, Any]:
    """The JSON object the app reads, rounded like the app writes it."""
    return {
        "format": FORMAT,
        "version": VERSION,
        "createdAt": recording.created_at,
        "source": recording.source,
        "frameSize": {"width": recording.frame_width, "height": recording.frame_height},
        "tracker": {
            "model": recording.tracker_model,
            "delegate": recording.tracker_delegate,
            "numHands": recording.num_hands,
        },
        "frames": [
            {
                "t": round(frame.t, 1),
                "hands": [
                    {
                        "handedness": hand.handedness,
                        "score": round(hand.score, 4),
                        "landmarks": _flat(hand.landmarks),
                        "world": _flat(hand.world),
                    }
                    for hand in frame.hands
                ],
            }
            for frame in recording.frames
        ],
    }


def save_recording(recording: Recording, path: str | Path) -> None:
    """Writes compact JSON, like the app's recorder."""
    text = json.dumps(to_json(recording), separators=(",", ":"))
    Path(path).write_text(text, encoding="utf-8")
