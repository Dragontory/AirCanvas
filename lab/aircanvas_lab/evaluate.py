"""Offline evaluation of the cursor filters on a landmark recording.

A real recording has no ground truth (nobody knows where the fingertip "really" was), so the
measures here compare each filter with the raw tracker output rather than with the truth:

* **Roughness** (px): RMS of the second difference ``p[i+1] − 2·p[i] + p[i−1]`` of the cursor
  over consecutive frames. Smooth motion has a small second difference; frame-to-frame jitter
  has a large one. Reported in pixels of the recorded frame.
* **Roughness reduction**: ``1 − filtered / raw``.
* **Lag** (ms): the delay τ that best aligns the filtered cursor with the raw one, i.e. that
  minimises the RMS distance between ``filtered(t)`` and ``raw(t − τ)`` (raw interpolated
  linearly, τ searched from −50 to 300 ms in 1 ms steps). It only means something while the hand
  moves: check ``median_speed`` (frame heights per second).

For metrics against a known truth (synthetic motion with simulated noise) see the app's filter
benchmark, ``npm run bench:filters`` and ``docs/benchmarks/filter-benchmark.md``.
"""

from __future__ import annotations

import math
from collections.abc import Iterable
from dataclasses import dataclass
from itertools import pairwise
from pathlib import Path

import numpy as np

from .features import INDEX_TIP, hand_features
from .filters import SMOOTHING_KINDS, SmoothingKind, apply_filter, create_filter
from .recording import FloatArray, RecordedHand, Recording

#: As in the app (``DEFAULT_HAND_CURSOR_OPTIONS.resetGapMs``): a longer gap restarts the filter.
RESET_GAP_MS = 250.0
#: The app's default pinch threshold and release factor (``src/gestures``).
PINCH_THRESHOLD = 0.35
PINCH_RELEASE_FACTOR = 1.4


@dataclass(frozen=True)
class Track:
    """One hand followed through a recording."""

    #: (N,) frame times in ms.
    times: FloatArray
    #: (N, 2) index-fingertip cursor in frame heights (x scaled by the aspect ratio, as the app).
    cursor: FloatArray
    #: (N,) pinch ratio of the same hand.
    pinch_ratio: FloatArray
    #: The recorded hands, in order.
    hands: tuple[RecordedHand, ...]


def follow_hand(recording: Recording) -> Track:
    """Follows one hand: the first hand seen, then in each frame the hand whose fingertip is
    nearest the previous one. (The app's identity tracker also uses handedness and palm
    position; this is a simpler stand-in for analysis.) Frames without hands are skipped."""
    aspect = recording.aspect
    times: list[float] = []
    cursor: list[FloatArray] = []
    pinch: list[float] = []
    hands: list[RecordedHand] = []
    previous: FloatArray | None = None
    for frame in recording.frames:
        if not frame.hands:
            continue

        def tip(hand: RecordedHand) -> FloatArray:
            return np.array([hand.landmarks[INDEX_TIP, 0] * aspect, hand.landmarks[INDEX_TIP, 1]])

        if previous is None:
            hand = frame.hands[0]
        else:
            reference = previous
            hand = min(frame.hands, key=lambda h: float(np.linalg.norm(tip(h) - reference)))
        previous = tip(hand)
        times.append(frame.t)
        cursor.append(previous)
        pinch.append(hand_features(hand, recording.frame_width, recording.frame_height).pinch_ratio)
        hands.append(hand)
    return Track(
        times=np.asarray(times, dtype=np.float64),
        cursor=np.asarray(cursor, dtype=np.float64).reshape(-1, 2),
        pinch_ratio=np.asarray(pinch, dtype=np.float64),
        hands=tuple(hands),
    )


def segments(times: FloatArray, gap_ms: float = RESET_GAP_MS) -> list[slice]:
    """Runs of samples with no gap longer than ``gap_ms``."""
    if len(times) == 0:
        return []
    breaks = np.flatnonzero(np.diff(times) > gap_ms) + 1
    edges = [0, *breaks.tolist(), len(times)]
    return [slice(start, end) for start, end in pairwise(edges)]


def run_filter(kind: SmoothingKind, strength: float, track: Track) -> FloatArray:
    """Filters the cursor like the app: one filter per hand, restarted after a long gap."""
    output = np.empty_like(track.cursor)
    for part in segments(track.times):
        signal_filter = create_filter(kind, strength)
        output[part] = apply_filter(signal_filter, track.cursor[part], track.times[part])
    return output


def roughness(points: FloatArray, times: FloatArray) -> float:
    """RMS second difference over consecutive samples within segments (input units)."""
    values: list[FloatArray] = []
    for part in segments(times):
        chunk = points[part]
        if len(chunk) >= 3:
            values.append(np.linalg.norm(chunk[2:] - 2 * chunk[1:-1] + chunk[:-2], axis=1))
    if not values:
        return math.nan
    joined = np.concatenate(values)
    return float(np.sqrt(np.mean(joined**2)))


def estimate_lag(
    filtered: FloatArray,
    raw: FloatArray,
    times: FloatArray,
    taus_ms: Iterable[float] = range(-50, 301),
) -> float:
    """The delay τ (ms) minimising RMS |filtered(t) − raw(t − τ)| (see the module docstring)."""
    best_tau = math.nan
    best_error = math.inf
    parts = [part for part in segments(times) if part.stop - part.start >= 3]
    for tau in taus_ms:
        squared: list[FloatArray] = []
        for part in parts:
            t = times[part]
            shifted = t - tau
            inside = (shifted >= t[0]) & (shifted <= t[-1])
            if not inside.any():
                continue
            x = np.interp(shifted[inside], t, raw[part, 0])
            y = np.interp(shifted[inside], t, raw[part, 1])
            estimate = filtered[part][inside]
            squared.append((estimate[:, 0] - x) ** 2 + (estimate[:, 1] - y) ** 2)
        if not squared:
            continue
        error = float(np.sqrt(np.mean(np.concatenate(squared))))
        if error < best_error:
            best_error = error
            best_tau = float(tau)
    return best_tau


def median_speed(track: Track) -> float:
    """Median fingertip speed in frame heights per second, over consecutive samples."""
    speeds: list[FloatArray] = []
    for part in segments(track.times):
        dt = np.diff(track.times[part]) / 1000
        steps = np.linalg.norm(np.diff(track.cursor[part], axis=0), axis=1)
        valid = dt > 0
        speeds.append(steps[valid] / dt[valid])
    joined = np.concatenate(speeds) if speeds else np.empty(0)
    return float(np.median(joined)) if len(joined) else math.nan


@dataclass(frozen=True)
class FilterEvaluation:
    kind: SmoothingKind
    strength: float
    roughness_px: float
    roughness_reduction: float
    lag_ms: float


def evaluate(
    recording: Recording,
    configurations: Iterable[tuple[SmoothingKind, float]] | None = None,
) -> tuple[Track, list[FilterEvaluation]]:
    """Runs each filter configuration (default: every kind at strength 0.5) on the recording."""
    track = follow_hand(recording)
    if len(track.times) < 3:
        raise ValueError("The recording needs at least 3 frames with a hand")
    if configurations is None:
        configurations = [(kind, 0.5) for kind in SMOOTHING_KINDS]
    pixels = recording.frame_height
    raw_roughness = roughness(track.cursor, track.times)
    results: list[FilterEvaluation] = []
    for kind, strength in configurations:
        filtered = run_filter(kind, strength, track)
        value = roughness(filtered, track.times)
        results.append(
            FilterEvaluation(
                kind=kind,
                strength=strength,
                roughness_px=value * pixels,
                roughness_reduction=1 - value / raw_roughness if raw_roughness > 0 else math.nan,
                lag_ms=estimate_lag(filtered, track.cursor, track.times),
            )
        )
    return track, results


def format_table(recording: Recording, track: Track, results: list[FilterEvaluation]) -> str:
    """A Markdown table of the results."""
    lines = [
        f"Recording: {recording.source}, {recording.frame_width}×{recording.frame_height}, "
        f"{len(recording.frames)} frames, {len(track.times)} with a hand, "
        f"{recording.duration_ms / 1000:.1f} s; median fingertip speed "
        f"{median_speed(track):.2f} frame heights/s.",
        "",
        "| Filter | Strength | Roughness (px) | Roughness reduction | Lag vs raw (ms) |",
        "| --- | ---: | ---: | ---: | ---: |",
    ]
    for result in results:
        lines.append(
            f"| {result.kind} | {result.strength:.2f} | {result.roughness_px:.2f} | "
            f"{result.roughness_reduction * 100:.0f}% | {result.lag_ms:.0f} |"
        )
    return "\n".join(lines)


def plot_evaluation(
    track: Track,
    configurations: Iterable[tuple[SmoothingKind, float]],
    path: str | Path,
    frame_height: int,
) -> None:
    """Saves a PNG: fingertip x and y over time (raw and filtered) and the pinch ratio."""
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    seconds = (track.times - track.times[0]) / 1000
    figure, axes = plt.subplots(3, 1, figsize=(10, 8), sharex=True, layout="constrained")
    for axis_index, label in enumerate(("x", "y")):
        axis = axes[axis_index]
        axis.plot(
            seconds,
            track.cursor[:, axis_index] * frame_height,
            ".",
            color="0.55",
            markersize=3,
            label="raw",
        )
        for kind, strength in configurations:
            if kind == "off":
                continue
            filtered = run_filter(kind, strength, track)
            axis.plot(
                seconds,
                filtered[:, axis_index] * frame_height,
                linewidth=1.2,
                label=f"{kind} {strength:g}",
            )
        axis.set_ylabel(f"fingertip {label} (px)")
        axis.grid(alpha=0.3)
    axes[0].legend(loc="upper right", fontsize="small")
    axes[2].plot(seconds, track.pinch_ratio, color="C3", linewidth=1.2)
    axes[2].axhline(PINCH_THRESHOLD, color="0.3", linestyle="--", linewidth=0.8)
    axes[2].axhline(
        PINCH_THRESHOLD * PINCH_RELEASE_FACTOR, color="0.3", linestyle=":", linewidth=0.8
    )
    axes[2].set_ylabel("pinch ratio")
    axes[2].set_xlabel("time (s)")
    axes[2].grid(alpha=0.3)
    axes[2].set_title(
        "Pinch ratio with the app's default engage (dashed) and release (dotted) thresholds",
        fontsize="small",
    )
    figure.savefig(path, dpi=110)
    plt.close(figure)
