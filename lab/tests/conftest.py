from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

LAB = Path(__file__).resolve().parents[1]
REPO = LAB.parent
FIXTURES = REPO / "src" / "test" / "fixtures" / "landmarks"
FIXTURE_NAMES = ("right_hands", "thumb_up", "pointing_up", "victory", "fist")


@pytest.fixture(scope="session")
def reference() -> dict[str, Any]:
    """Values computed by the app's TypeScript code (``npm run lab:reference``)."""
    data: dict[str, Any] = json.loads(
        (LAB / "tests" / "data" / "reference.json").read_text(encoding="utf-8")
    )
    return data
