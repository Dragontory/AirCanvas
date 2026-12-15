from __future__ import annotations

from typing import Any

import pytest

from aircanvas_lab.features import PALM_LANDMARKS, hand_features
from aircanvas_lab.recording import load_recording

from .conftest import FIXTURES


def test_palm_landmarks_match_the_app(reference: dict[str, Any]) -> None:
    assert list(PALM_LANDMARKS) == reference["palmLandmarks"]


def test_hand_features_match_the_app(reference: dict[str, Any]) -> None:
    for entry in reference["features"]:
        recording = load_recording(FIXTURES / entry["fixture"])
        hands = recording.frames[0].hands
        assert len(hands) == len(entry["hands"])
        for hand, expected in zip(hands, entry["hands"], strict=True):
            features = hand_features(hand, recording.frame_width, recording.frame_height)
            assert hand.handedness == expected["handedness"]
            assert features.palm_size == pytest.approx(expected["palmSize"], rel=1e-9)
            assert features.pinch_distance == pytest.approx(expected["pinchDistance"], rel=1e-9)
            assert features.pinch_ratio == pytest.approx(expected["pinchRatio"], rel=1e-9)
            assert features.image_palm_size == pytest.approx(expected["imagePalmSize"], rel=1e-9)
            assert features.palm_center.tolist() == pytest.approx(expected["palmCenter"], rel=1e-9)


def test_pinch_ratio_alone_cannot_tell_a_fist_from_a_pinch() -> None:
    # Open-finger photos are well above the app's release threshold (0.35 × 1.4), but in the
    # fist the thumb lies across the index finger and the ratio drops below the engage
    # threshold (0.35). This is why the app also requires the index finger to be reaching.
    ratios: dict[str, list[float]] = {}
    for name in ("right_hands", "thumb_up", "pointing_up", "victory", "fist"):
        recording = load_recording(FIXTURES / f"{name}.json")
        for hand in recording.frames[0].hands:
            features = hand_features(hand, recording.frame_width, recording.frame_height)
            ratios.setdefault(name, []).append(features.pinch_ratio)
    assert all(
        ratio > 0.35 * 1.4 for name, values in ratios.items() if name != "fist" for ratio in values
    )
    assert ratios["fist"][0] < 0.35
