"""Landmark extraction from video files and images with MediaPipe's Hand Landmarker.

This is the same model the app runs in the browser (``public/models/hand_landmarker.task``,
fetched and checked by ``npm run setup:model``), run here through MediaPipe's Python package on
the CPU. Results are close to the browser's but not identical (different delegate and image
decoding): on MediaPipe's five test photographs the normalised coordinates differed from the
browser fixtures by at most 0.022 of the frame. The output is an AirCanvas landmark recording
that the app can play back (Hand tracking → Playback).

Requires the optional ``mediapipe`` extra: ``pip install -e ".[mediapipe]"``.
"""

from __future__ import annotations

import hashlib
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any

import numpy as np

from .recording import (
    LANDMARK_COUNT,
    Handedness,
    RecordedFrame,
    RecordedHand,
    Recording,
    SourceKind,
)

if TYPE_CHECKING:
    from numpy.typing import NDArray

#: The model file the app downloads (src/tracking/modelManifest.json).
MODEL_SHA256 = "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1"
MODEL_LABEL = "hand_landmarker.task (float16 v1)"
IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}


class ExtractionError(RuntimeError):
    """The input could not be read or MediaPipe is unavailable."""


@dataclass(frozen=True)
class ExtractOptions:
    model_path: Path
    #: As in the app (``DEFAULT_TRACKER_OPTIONS``).
    num_hands: int = 2
    min_hand_detection_confidence: float = 0.5
    min_hand_presence_confidence: float = 0.5
    min_tracking_confidence: float = 0.5
    #: Process every n-th video frame (1 = all).
    every: int = 1
    #: Stop after this many processed frames (None = no limit).
    max_frames: int | None = None


def default_model_path() -> Path:
    """``public/models/hand_landmarker.task`` in the AirCanvas checkout containing the lab."""
    return Path(__file__).resolve().parents[2] / "public" / "models" / "hand_landmarker.task"


def model_label(path: Path) -> str:
    """The app's label for the pinned model, or the file name for any other model."""
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    return MODEL_LABEL if digest == MODEL_SHA256 else f"{path.name} (sha256 {digest[:12]}…)"


def _require_mediapipe() -> Any:
    try:
        import mediapipe
    except ImportError as error:  # pragma: no cover - depends on the environment
        raise ExtractionError(
            'MediaPipe is not installed. Install the extra: pip install -e ".[mediapipe]"'
        ) from error
    return mediapipe


def _hands(result: Any) -> tuple[RecordedHand, ...]:
    hands: list[RecordedHand] = []
    for index, landmarks in enumerate(result.hand_landmarks):
        world = result.hand_world_landmarks[index]
        category = result.handedness[index][0] if result.handedness[index] else None
        label = (category.category_name or "").lower() if category is not None else ""
        handedness: Handedness = "left" if label == "left" else "right"
        image = np.array([[p.x, p.y, p.z] for p in landmarks], dtype=np.float64)
        metres = np.array([[p.x, p.y, p.z] for p in world], dtype=np.float64)
        if image.shape != (LANDMARK_COUNT, 3) or metres.shape != (LANDMARK_COUNT, 3):
            continue
        hands.append(
            RecordedHand(
                handedness=handedness,
                score=float(category.score) if category is not None else 0.0,
                landmarks=image,
                world=metres,
            )
        )
    return tuple(hands)


def _check(options: ExtractOptions) -> None:
    """Fails early, before reading any input, if MediaPipe or the model is missing."""
    _require_mediapipe()
    if not options.model_path.is_file():
        raise ExtractionError(
            f"Model not found at {options.model_path}. Run `npm run setup:model` in the "
            "AirCanvas folder, or pass --model."
        )


def _landmarker(options: ExtractOptions, video: bool) -> Any:
    from mediapipe.tasks.python import BaseOptions
    from mediapipe.tasks.python.vision import (
        HandLandmarker,
        HandLandmarkerOptions,
        RunningMode,
    )

    return HandLandmarker.create_from_options(
        HandLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=str(options.model_path)),
            running_mode=RunningMode.VIDEO if video else RunningMode.IMAGE,
            num_hands=options.num_hands,
            min_hand_detection_confidence=options.min_hand_detection_confidence,
            min_hand_presence_confidence=options.min_hand_presence_confidence,
            min_tracking_confidence=options.min_tracking_confidence,
        )
    )


def _mp_image(rgb: NDArray[np.uint8]) -> Any:
    mp = _require_mediapipe()
    return mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb))


def _video_frames(path: Path, every: int) -> Iterator[tuple[float, NDArray[np.uint8]]]:
    """Yields (timestamp ms, RGB frame) for every ``every``-th frame of a video file."""
    import cv2

    capture = cv2.VideoCapture(str(path))
    if not capture.isOpened():
        raise ExtractionError(f"Could not open the video {path}")
    fps = capture.get(cv2.CAP_PROP_FPS) or 0.0
    index = 0
    try:
        while True:
            ok, bgr = capture.read()
            if not ok:
                break
            if index % every == 0:
                position = capture.get(cv2.CAP_PROP_POS_MSEC)
                # Some containers report no position; fall back to the nominal frame rate.
                timestamp = position if position > 0 or index == 0 else index * 1000 / (fps or 30)
                yield float(timestamp), cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            index += 1
    finally:
        capture.release()


def extract_video(
    path: str | Path,
    options: ExtractOptions,
    on_progress: Callable[[int], None] | None = None,
) -> Recording:
    """Runs the landmarker in video mode (tracking between frames, as in the app)."""
    _check(options)
    source = Path(path)
    frames: list[RecordedFrame] = []
    size: tuple[int, int] | None = None
    first: float | None = None
    last_ms = -1
    with _landmarker(options, video=True) as landmarker:
        for timestamp, rgb in _video_frames(source, max(options.every, 1)):
            size = size or (rgb.shape[1], rgb.shape[0])
            # The landmarker needs strictly increasing integer timestamps.
            stamp = max(round(timestamp), last_ms + 1)
            last_ms = stamp
            first = stamp if first is None else first
            result = landmarker.detect_for_video(_mp_image(rgb), stamp)
            frames.append(RecordedFrame(t=float(stamp - first), hands=_hands(result)))
            if on_progress is not None:
                on_progress(len(frames))
            if options.max_frames is not None and len(frames) >= options.max_frames:
                break
    if size is None:
        raise ExtractionError(f"No frames could be read from {source}")
    return _recording("video", size, options, frames)


def extract_image(path: str | Path, options: ExtractOptions) -> Recording:
    """One frame from a still image, in image mode (as the app's fixtures were made)."""
    _check(options)
    import cv2

    bgr = cv2.imread(str(path))
    if bgr is None:
        raise ExtractionError(f"Could not read the image {path}")
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    with _landmarker(options, video=False) as landmarker:
        result = landmarker.detect(_mp_image(rgb))
    frame = RecordedFrame(t=0.0, hands=_hands(result))
    return _recording("image", (rgb.shape[1], rgb.shape[0]), options, [frame])


def extract(path: str | Path, options: ExtractOptions) -> Recording:
    """Chooses image or video mode from the file extension."""
    source = Path(path)
    if source.suffix.lower() in IMAGE_SUFFIXES:
        return extract_image(source, options)
    return extract_video(source, options)


def _recording(
    source: SourceKind,
    size: tuple[int, int],
    options: ExtractOptions,
    frames: list[RecordedFrame],
) -> Recording:
    return Recording(
        created_at=datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        source=source,
        frame_width=size[0],
        frame_height=size[1],
        tracker_model=model_label(options.model_path),
        tracker_delegate="CPU",
        num_hands=options.num_hands,
        frames=tuple(frames),
    )
