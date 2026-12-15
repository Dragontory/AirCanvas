from __future__ import annotations

from typing import Any

import numpy as np
import pytest

from aircanvas_lab.filters import (
    SMOOTHING_KINDS,
    EmaFilter,
    KalmanFilter,
    OneEuroFilter,
    apply_filter,
    create_filter,
    filter_parameters,
)


def test_reference_covers_every_filter(reference: dict[str, Any]) -> None:
    kinds = {entry["kind"] for entry in reference["filters"]}
    assert kinds == set(SMOOTHING_KINDS)


def test_parameters_match_the_app(reference: dict[str, Any]) -> None:
    for entry in reference["filters"]:
        expected = entry["parameters"]
        actual = filter_parameters(entry["kind"], entry["strength"])
        assert actual.keys() == expected.keys()
        for key, value in expected.items():
            if isinstance(value, str):
                assert actual[key] == value
            else:
                assert actual[key] == pytest.approx(value, rel=1e-9)


def test_filters_match_the_apps_typescript_output(reference: dict[str, Any]) -> None:
    times = np.asarray(reference["signal"]["times"], dtype=np.float64)
    values = np.asarray(reference["signal"]["values"], dtype=np.float64)
    for entry in reference["filters"]:
        signal_filter = create_filter(entry["kind"], entry["strength"])
        output = apply_filter(signal_filter, values, times)
        expected = np.asarray(entry["output"], dtype=np.float64)
        np.testing.assert_allclose(
            output, expected, rtol=1e-9, atol=1e-11, err_msg=f"{entry['kind']} {entry['strength']}"
        )


def test_first_sample_passes_through_and_reset_forgets() -> None:
    for signal_filter in (
        EmaFilter(50),
        OneEuroFilter(1, 20, 1.5),
        KalmanFilter(0.01, 0.002),
    ):
        assert signal_filter.filter([0.2, 0.4], 0) == [0.2, 0.4]
        signal_filter.filter([0.3, 0.5], 33)
        signal_filter.reset()
        assert signal_filter.filter([0.9, 0.1], 66) == [0.9, 0.1]


def test_ema_covers_63_percent_of_a_step_after_one_time_constant() -> None:
    ema = EmaFilter(100)
    ema.filter([0.0], 0)
    assert ema.filter([1.0], 100)[0] == pytest.approx(1 - np.exp(-1))
