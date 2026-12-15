"""Synthetic recordings for tests: a real hand pose moved along a known path."""

from __future__ import annotations

from collections.abc import Callable

import numpy as np

from aircanvas_lab.features import INDEX_TIP
from aircanvas_lab.recording import RecordedFrame, RecordedHand, Recording, load_recording

from .conftest import FIXTURES

WIDTH = 640
HEIGHT = 480


def moving_hand_recording(
    path: Callable[[float], tuple[float, float]],
    duration_ms: float = 3000,
    interval_ms: float = 1000 / 30,
    noise: float = 0.0,
    seed: int = 7,
) -> Recording:
    """The "pointing up" hand translated so its index tip follows ``path(t)`` (normalised image
    coordinates), with optional Gaussian noise (normalised units) on the whole hand."""
    template = load_recording(FIXTURES / "pointing_up.json").frames[0].hands[0]
    random = np.random.default_rng(seed)
    frames: list[RecordedFrame] = []
    for index in range(int(duration_ms / interval_ms) + 1):
        t = index * interval_ms
        x, y = path(t)
        offset = np.array([x, y, 0.0]) - template.landmarks[INDEX_TIP] * np.array([1, 1, 0])
        offset[2] = 0
        jitter = random.normal(0, noise, size=2) if noise > 0 else np.zeros(2)
        landmarks = template.landmarks + offset + np.array([jitter[0], jitter[1], 0.0])
        hand = RecordedHand(
            handedness="right", score=0.99, landmarks=landmarks, world=template.world
        )
        frames.append(RecordedFrame(t=round(t, 1), hands=(hand,)))
    return Recording(
        created_at="2026-12-15T00:00:00.000Z",
        source="synthetic",
        frame_width=WIDTH,
        frame_height=HEIGHT,
        tracker_model="synthetic",
        tracker_delegate=None,
        num_hands=2,
        frames=tuple(frames),
    )
