"""Cursor filters, ported line by line from ``src/signal/filters.ts`` and ``smoothing.ts``.

Every filter takes the sample time in milliseconds and adapts to the real interval between
samples. Positions are in image heights (the frame height is 1), so speeds are in heights per
second. ``tests/test_filters.py`` checks the ports against outputs of the TypeScript code
(``tests/data/reference.json``, written by ``npm run lab:reference``). Derivations:
``docs/signal-processing.md``.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal, Protocol

import numpy as np

from .recording import FloatArray

SmoothingKind = Literal["off", "ema", "one-euro", "kalman"]
SMOOTHING_KINDS: tuple[SmoothingKind, ...] = ("off", "ema", "one-euro", "kalman")


class SignalFilter(Protocol):
    def filter(self, value: Sequence[float], time_ms: float) -> list[float]: ...

    def reset(self) -> None: ...


class PassThroughFilter:
    def filter(self, value: Sequence[float], time_ms: float) -> list[float]:
        return list(value)

    def reset(self) -> None:
        pass


class EmaFilter:
    """Exponential moving average with α = 1 − exp(−Δt/τ) (exact first-order low-pass)."""

    def __init__(self, time_constant_ms: float) -> None:
        self.time_constant_ms = max(time_constant_ms, 0.0)
        self.estimate: list[float] | None = None
        self.last_time = 0.0

    def filter(self, value: Sequence[float], time_ms: float) -> list[float]:
        previous = self.estimate
        if previous is None or len(previous) != len(value):
            self.estimate = list(value)
            self.last_time = time_ms
            return list(value)
        dt = max(time_ms - self.last_time, 0.0)
        self.last_time = max(time_ms, self.last_time)
        alpha = 1.0 if self.time_constant_ms == 0 else 1 - math.exp(-dt / self.time_constant_ms)
        self.estimate = [e + alpha * (v - e) for e, v in zip(previous, value, strict=True)]
        return list(self.estimate)

    def reset(self) -> None:
        self.estimate = None


def one_euro_alpha(cutoff_hz: float, dt_seconds: float) -> float:
    r = 2 * math.pi * cutoff_hz * dt_seconds
    return r / (r + 1)


class OneEuroFilter:
    """The 1€ filter (Casiez, Roussel and Vogel, 2012): cutoff = min cutoff + β·|speed|.

    As in the app, the speed is the norm of the smoothed velocity of the raw samples, and the
    first interval seeds the speed estimate directly.
    """

    def __init__(self, min_cutoff_hz: float, beta: float, derivative_cutoff_hz: float) -> None:
        self.min_cutoff_hz = min_cutoff_hz
        self.beta = beta
        self.derivative_cutoff_hz = derivative_cutoff_hz
        self.estimate: list[float] | None = None
        self.previous_raw: list[float] = []
        self.velocity: list[float] = []
        self.velocity_known = False
        self.last_time = 0.0
        self.last_cutoff = min_cutoff_hz

    def filter(self, value: Sequence[float], time_ms: float) -> list[float]:
        previous = self.estimate
        if previous is None or len(previous) != len(value):
            self.estimate = list(value)
            self.previous_raw = list(value)
            self.velocity = [0.0] * len(value)
            self.velocity_known = False
            self.last_time = time_ms
            self.last_cutoff = self.min_cutoff_hz
            return list(value)
        dt = (time_ms - self.last_time) / 1000
        if dt <= 0:
            return list(previous)
        self.last_time = time_ms
        derivative_alpha = (
            one_euro_alpha(self.derivative_cutoff_hz, dt) if self.velocity_known else 1.0
        )
        self.velocity_known = True
        self.velocity = [
            smoothed + derivative_alpha * ((component - raw) / dt - smoothed)
            for component, raw, smoothed in zip(
                value, self.previous_raw, self.velocity, strict=True
            )
        ]
        self.previous_raw = list(value)
        cutoff = self.min_cutoff_hz + self.beta * math.hypot(*self.velocity)
        self.last_cutoff = cutoff
        alpha = one_euro_alpha(cutoff, dt)
        self.estimate = [e + alpha * (v - e) for e, v in zip(previous, value, strict=True)]
        return list(self.estimate)

    def reset(self) -> None:
        self.estimate = None
        self.velocity = []
        self.last_cutoff = self.min_cutoff_hz


@dataclass
class _Axis:
    position: float
    velocity: float
    pp: float
    pv: float
    vv: float


class KalmanFilter:
    """Constant-velocity Kalman filter per component, white-noise acceleration q (units²/s³)."""

    def __init__(
        self,
        acceleration_noise: float,
        measurement_noise: float,
        initial_velocity_std: float = 1.0,
    ) -> None:
        self.q = max(acceleration_noise, 0.0)
        self.r = max(measurement_noise, 1e-12) ** 2
        self.initial_velocity_variance = initial_velocity_std**2
        self.axes: list[_Axis] | None = None
        self.last_time = 0.0

    def filter(self, value: Sequence[float], time_ms: float) -> list[float]:
        if self.axes is None or len(self.axes) != len(value):
            self.axes = [
                _Axis(position, 0.0, self.r, 0.0, self.initial_velocity_variance)
                for position in value
            ]
            self.last_time = time_ms
            return list(value)
        dt = (time_ms - self.last_time) / 1000
        if dt > 0:
            self.last_time = time_ms
        step = max(dt, 0.0)
        result: list[float] = []
        for axis, measured in zip(self.axes, value, strict=True):
            # Predict: x = F x, P = F P Fᵀ + Q
            position = axis.position + step * axis.velocity
            pp = axis.pp + 2 * step * axis.pv + step * step * axis.vv + self.q * step**3 / 3
            pv = axis.pv + step * axis.vv + self.q * step**2 / 2
            vv = axis.vv + self.q * step
            # Update: K = P Hᵀ (H P Hᵀ + R)⁻¹
            innovation = measured - position
            s = pp + self.r
            kp = pp / s
            kv = pv / s
            axis.position = position + kp * innovation
            axis.velocity = axis.velocity + kv * innovation
            axis.pp = (1 - kp) * pp
            axis.pv = (1 - kp) * pv
            axis.vv = vv - kv * pv
            result.append(axis.position)
        return result

    def reset(self) -> None:
        self.axes = None


# Strength 0 → 1 ranges, as in SMOOTHING_RANGES (src/signal/smoothing.ts).
EMA_TIME_CONSTANT_MS = (20.0, 180.0)
ONE_EURO_MIN_CUTOFF_HZ = (3.0, 0.15)
ONE_EURO_BETA = 20.0
ONE_EURO_DERIVATIVE_CUTOFF_HZ = 1.5
KALMAN_ACCELERATION_NOISE = (0.3, 0.001)
KALMAN_MEASUREMENT_NOISE = 0.002
KALMAN_INITIAL_VELOCITY_STD = 1.0
#: The app's default (Hand tracking → Smoothing).
DEFAULT_SMOOTHING: tuple[SmoothingKind, float] = ("one-euro", 0.5)


def _log_lerp(start: float, end: float, t: float) -> float:
    """Geometric interpolation: equal slider steps give equal ratios."""
    return float(start * (end / start) ** t)


def filter_parameters(kind: SmoothingKind, strength: float) -> dict[str, float | str]:
    """The filter parameters the app uses for a smoothing kind and strength in [0, 1]."""
    t = min(max(strength, 0.0), 1.0)
    if kind == "off":
        return {"kind": "off"}
    if kind == "ema":
        return {"kind": "ema", "timeConstantMs": _log_lerp(*EMA_TIME_CONSTANT_MS, t)}
    if kind == "one-euro":
        return {
            "kind": "one-euro",
            "minCutoffHz": _log_lerp(*ONE_EURO_MIN_CUTOFF_HZ, t),
            "beta": ONE_EURO_BETA,
            "derivativeCutoffHz": ONE_EURO_DERIVATIVE_CUTOFF_HZ,
        }
    return {
        "kind": "kalman",
        "accelerationNoise": _log_lerp(*KALMAN_ACCELERATION_NOISE, t),
        "measurementNoise": KALMAN_MEASUREMENT_NOISE,
        "initialVelocityStd": KALMAN_INITIAL_VELOCITY_STD,
    }


def create_filter(kind: SmoothingKind, strength: float) -> SignalFilter:
    parameters = filter_parameters(kind, strength)
    if kind == "ema":
        return EmaFilter(float(parameters["timeConstantMs"]))
    if kind == "one-euro":
        return OneEuroFilter(
            float(parameters["minCutoffHz"]),
            float(parameters["beta"]),
            float(parameters["derivativeCutoffHz"]),
        )
    if kind == "kalman":
        return KalmanFilter(
            float(parameters["accelerationNoise"]),
            float(parameters["measurementNoise"]),
            float(parameters["initialVelocityStd"]),
        )
    return PassThroughFilter()


def apply_filter(
    signal_filter: SignalFilter, values: FloatArray, times_ms: FloatArray
) -> FloatArray:
    """Filters an (N, d) array sampled at ``times_ms`` and returns the (N, d) estimates."""
    output = np.empty_like(values, dtype=np.float64)
    for index in range(len(values)):
        output[index] = signal_filter.filter(values[index].tolist(), float(times_ms[index]))
    return output
