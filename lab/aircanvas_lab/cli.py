"""Command line: ``aircanvas-lab extract | info | evaluate``."""

from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence
from itertools import pairwise
from pathlib import Path

from .filters import SMOOTHING_KINDS, SmoothingKind
from .recording import RecordingFormatError, load_recording, save_recording


def _extract(arguments: argparse.Namespace) -> int:
    from .extract import ExtractionError, ExtractOptions, default_model_path, extract

    options = ExtractOptions(
        model_path=Path(arguments.model) if arguments.model else default_model_path(),
        num_hands=arguments.hands,
        every=arguments.every,
        max_frames=arguments.max_frames,
    )
    try:
        recording = extract(arguments.input, options)
    except ExtractionError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    save_recording(recording, arguments.output)
    with_hands = sum(1 for frame in recording.frames if frame.hands)
    print(
        f"Wrote {arguments.output}: {len(recording.frames)} frames "
        f"({with_hands} with hands), {recording.frame_width}×{recording.frame_height}, "
        f"{recording.duration_ms / 1000:.1f} s."
    )
    return 0


def _info(arguments: argparse.Namespace) -> int:
    recording = load_recording(arguments.recording)
    counts = [len(frame.hands) for frame in recording.frames]
    intervals = [b.t - a.t for a, b in pairwise(recording.frames)]
    print(f"source        {recording.source}")
    print(f"created       {recording.created_at}")
    print(f"frame size    {recording.frame_width}×{recording.frame_height}")
    print(f"tracker       {recording.tracker_model}, {recording.tracker_delegate or 'n/a'}")
    print(f"frames        {len(recording.frames)}, {recording.duration_ms / 1000:.2f} s")
    print(f"with hands    {sum(1 for count in counts if count)}  (max {max(counts, default=0)})")
    if intervals:
        ordered = sorted(intervals)
        print(f"interval      median {ordered[len(ordered) // 2]:.1f} ms, max {ordered[-1]:.1f} ms")
    return 0


def _parse_configuration(text: str) -> tuple[SmoothingKind, float]:
    kind, _, strength = text.partition(":")
    if kind not in SMOOTHING_KINDS:
        raise argparse.ArgumentTypeError(f"filter must be one of {', '.join(SMOOTHING_KINDS)}")
    try:
        value = float(strength) if strength else 0.5
    except ValueError as error:
        raise argparse.ArgumentTypeError("strength must be a number in [0, 1]") from error
    if not 0 <= value <= 1:
        raise argparse.ArgumentTypeError("strength must be a number in [0, 1]")
    return kind, value


def _evaluate(arguments: argparse.Namespace) -> int:
    from .evaluate import evaluate, format_table, plot_evaluation

    recording = load_recording(arguments.recording)
    configurations = arguments.filter or [(kind, 0.5) for kind in SMOOTHING_KINDS]
    try:
        track, results = evaluate(recording, configurations)
    except ValueError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    print(format_table(recording, track, results))
    if arguments.plot:
        plot_evaluation(track, configurations, arguments.plot, recording.frame_height)
        print(f"\nWrote {arguments.plot}.")
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="aircanvas-lab",
        description="Offline tools for AirCanvas hand-landmark recordings.",
    )
    commands = parser.add_subparsers(dest="command", required=True)

    extract = commands.add_parser(
        "extract", help="extract landmarks from a video file or an image (needs mediapipe)"
    )
    extract.add_argument("input", help="video file (any format OpenCV reads) or image")
    extract.add_argument("-o", "--output", required=True, help="recording to write (.json)")
    extract.add_argument("--model", help="hand_landmarker.task (default: public/models/)")
    extract.add_argument("--hands", type=int, default=2, help="maximum hands (default 2)")
    extract.add_argument("--every", type=int, default=1, help="use every n-th video frame")
    extract.add_argument("--max-frames", type=int, help="stop after this many frames")
    extract.set_defaults(run=_extract)

    info = commands.add_parser("info", help="summarise a recording")
    info.add_argument("recording")
    info.set_defaults(run=_info)

    evaluate = commands.add_parser(
        "evaluate", help="compare the cursor filters on a recording (table, optional plot)"
    )
    evaluate.add_argument("recording")
    evaluate.add_argument(
        "--filter",
        action="append",
        type=_parse_configuration,
        metavar="KIND[:STRENGTH]",
        help="off, ema, one-euro or kalman, strength 0–1 (repeatable; default: all at 0.5)",
    )
    evaluate.add_argument("--plot", help="write a PNG plot to this path")
    evaluate.set_defaults(run=_evaluate)

    arguments = parser.parse_args(argv)
    try:
        return int(arguments.run(arguments))
    except (OSError, RecordingFormatError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
