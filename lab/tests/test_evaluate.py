from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import pytest

from aircanvas_lab.evaluate import (
    estimate_lag,
    evaluate,
    follow_hand,
    plot_evaluation,
    roughness,
    segments,
)
from aircanvas_lab.recording import RecordedFrame, Recording

from .synthetic import HEIGHT, WIDTH, moving_hand_recording


def line(t: float) -> tuple[float, float]:
    """Constant speed: 0.2 frame widths per second to the right."""
    return 0.2 + 0.2 * t / 1000, 0.5


def test_follow_hand_uses_the_index_fingertip_in_frame_heights() -> None:
    recording = moving_hand_recording(line, duration_ms=1000)
    track = follow_hand(recording)
    assert len(track.times) == len(recording.frames)
    assert track.cursor[0, 0] == pytest.approx(0.2 * WIDTH / HEIGHT)
    assert track.cursor[0, 1] == pytest.approx(0.5)


def test_follow_hand_keeps_to_the_nearest_hand() -> None:
    near = moving_hand_recording(line, duration_ms=200)
    far = moving_hand_recording(lambda t: (0.9, 0.1), duration_ms=200)
    frames = tuple(
        RecordedFrame(t=a.t, hands=(b.hands[0], a.hands[0]) if index > 0 else a.hands)
        for index, (a, b) in enumerate(zip(near.frames, far.frames, strict=True))
    )
    mixed = Recording(**{**near.__dict__, "frames": frames})
    track = follow_hand(mixed)
    assert np.all(track.cursor[:, 1] == pytest.approx(0.5))


def test_segments_split_at_long_gaps() -> None:
    times = np.array([0, 33, 66, 400, 433, 466, 499.0])
    assert [(part.start, part.stop) for part in segments(times)] == [(0, 3), (3, 7)]


def test_roughness_is_zero_for_uniform_motion_and_grows_with_noise() -> None:
    times = np.arange(30, dtype=np.float64) * 33.0
    straight = np.column_stack([np.linspace(0, 1, 30), np.zeros(30)])
    assert roughness(straight, times) == pytest.approx(0, abs=1e-12)
    noisy = straight + np.random.default_rng(1).normal(0, 0.01, straight.shape)
    assert roughness(noisy, times) > 0.01


def test_estimate_lag_finds_a_known_delay() -> None:
    times = np.arange(0, 3000, 1000 / 30)
    raw = np.column_stack([np.sin(times / 300), np.cos(times / 400)])
    delayed = np.column_stack([np.sin((times - 50) / 300), np.cos((times - 50) / 400)])
    assert estimate_lag(delayed, raw, times) == pytest.approx(50, abs=1)


def test_ema_lags_by_the_theoretical_amount_and_kalman_does_not_lag_at_constant_speed() -> None:
    recording = moving_hand_recording(line)
    _, results = evaluate(recording, [("ema", 0.5), ("kalman", 0.5), ("off", 0.5)])
    ema, kalman, off = results
    tau = 20 * 9**0.5  # the app's EMA time constant at strength 0.5 (20 → 180 ms, geometric)
    dt = 1000 / 30
    assert ema.lag_ms == pytest.approx(dt / (math.exp(dt / tau) - 1), abs=1.5)
    assert abs(kalman.lag_ms) <= 3
    assert off.lag_ms == 0
    assert off.roughness_reduction == pytest.approx(0)


def test_filters_reduce_roughness_on_a_noisy_recording() -> None:
    recording = moving_hand_recording(line, noise=0.002)
    _, results = evaluate(recording)
    by_kind = {result.kind: result for result in results}
    assert by_kind["off"].roughness_reduction == pytest.approx(0)
    for kind in ("ema", "one-euro", "kalman"):
        assert by_kind[kind].roughness_reduction > 0.5, kind


def test_needs_enough_frames() -> None:
    recording = moving_hand_recording(line, duration_ms=40)
    with pytest.raises(ValueError, match="at least 3 frames"):
        evaluate(recording)


def test_plot_writes_a_png(tmp_path: Path) -> None:
    recording = moving_hand_recording(line, noise=0.002)
    track = follow_hand(recording)
    target = tmp_path / "plot.png"
    plot_evaluation(track, [("off", 0.5), ("one-euro", 0.5)], target, recording.frame_height)
    assert target.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"
