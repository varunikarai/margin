"""Load the shared test vectors in test-vectors/.

Each verifier reads the same JSON the TypeScript engine reads, computes the
result with its own independent implementation, and must match within the
file's tolerance.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

VECTOR_DIR = Path(__file__).resolve().parent.parent / "test-vectors"
STATUSES = {"PASS", "BLOCK", "NEEDS_MOC", "NEEDS_DATA"}


def vector_files() -> list[Path]:
    return sorted(VECTOR_DIR.glob("*.json"))


def load(name: str) -> dict[str, Any]:
    return json.loads((VECTOR_DIR / name).read_text(encoding="utf-8"))


def close(got: float, want: float, rel: float) -> bool:
    return abs(got - want) <= rel * max(abs(want), 1e-12)
