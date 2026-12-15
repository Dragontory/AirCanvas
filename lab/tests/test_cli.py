from __future__ import annotations

from pathlib import Path

import pytest

from aircanvas_lab.cli import main
from aircanvas_lab.recording import save_recording

from .conftest import FIXTURES
from .synthetic import moving_hand_recording


def test_info_summarises_a_recording(capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["info", str(FIXTURES / "right_hands.json")]) == 0
    output = capsys.readouterr().out
    assert "frame size    720×382" in output
    assert "with hands    1  (max 2)" in output


def test_evaluate_prints_a_table_and_writes_a_plot(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    recording_path = tmp_path / "moving.json"
    save_recording(
        moving_hand_recording(lambda t: (0.3 + 0.1 * t / 1000, 0.5), noise=0.002), recording_path
    )
    plot = tmp_path / "plot.png"
    code = main(
        [
            "evaluate",
            str(recording_path),
            "--filter",
            "one-euro:0.7",
            "--filter",
            "off",
            "--plot",
            str(plot),
        ]
    )
    assert code == 0
    output = capsys.readouterr().out
    assert "| one-euro | 0.70 |" in output
    assert "| off | 0.50 |" in output
    assert plot.is_file()


def test_evaluate_rejects_unknown_filters() -> None:
    with pytest.raises(SystemExit):
        main(["evaluate", "x.json", "--filter", "median"])


def test_reports_invalid_files(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    bad = tmp_path / "bad.json"
    bad.write_text('{"format": "other"}', encoding="utf-8")
    assert main(["info", str(bad)]) == 1
    assert "Not an AirCanvas landmark recording" in capsys.readouterr().err
    assert main(["info", str(tmp_path / "missing.json")]) == 1


def test_extract_reports_a_missing_model_or_mediapipe(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    image = tmp_path / "frame.png"
    image.write_bytes(b"")
    code = main(
        [
            "extract",
            str(image),
            "-o",
            str(tmp_path / "out.json"),
            "--model",
            str(tmp_path / "none.task"),
        ]
    )
    assert code == 1
    error = capsys.readouterr().err
    assert "Model not found" in error or "MediaPipe is not installed" in error
