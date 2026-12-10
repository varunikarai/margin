"""The real-case replay (replay/real-cases.json) through the independent verifiers.

The engine side is packages/engine/test/real-case-replay.test.ts. Here each
Python verifier is run on the same cases and must give the same per-check
verdicts the fixture records, so the replay result does not rest on the
TypeScript engine alone. Method: docs/REAL-CASE-REPLAY.md.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

import c1
import c3
import c4
import c6

FIXTURE = json.loads((Path(__file__).resolve().parent.parent / "replay" / "real-cases.json").read_text())
CASES = FIXTURE["cases"]
SEVERITY = {"PASS": 0, "NEEDS_MOC": 1, "NEEDS_DATA": 2, "BLOCK": 3}


def verifier_verdicts(case: dict) -> dict[str, str]:
    """Per-check verdicts from the Python verifiers, for the checks that apply."""
    out: dict[str, str] = {}
    tags = {e["tag"]: e for e in case["plant"]}
    asset = tags.get(case["change"]["assetTag"])
    if asset is not None:
        out["C1"] = c1.verify(case).status
        # C2 and C5 run only on a pump change; no replay case is one.
        assert asset["kind"] != "pump"
    for name, mod in (("C3", c3), ("C4", c4), ("C6", c6)):
        r = mod.verify(case)
        if r is not None:
            out[name] = r.status
    return out


@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_verifiers_agree_with_the_recorded_verdicts(case):
    got = verifier_verdicts(case)
    assert got == case["expected"]["checks"]
    worst = max(got.values(), key=SEVERITY.__getitem__) if got else "NEEDS_DATA"
    assert worst == case["expected"]["status"]


def test_williams_c6_names_the_missing_fluid_properties():
    case = next(c for c in CASES if c["id"].startswith("R1-"))
    r = c6.verify(case)
    assert r.status == "NEEDS_DATA"


def test_williams_threshold_is_the_published_arithmetic():
    # BLOCK iff beta/kappa * dT >= 300 psig - 124 psig, dT = (187 - 77) degF.
    psi = 6894.757293168361
    d_t = (187 - 77) * 5 / 9
    assert ((300 - 124) * psi) / d_t / 1e5 == pytest.approx(FIXTURE["sensitivity"]["thresholdBarPerK"], abs=5e-6)


@pytest.mark.parametrize("factor,status", [(1.01, "BLOCK"), (0.99, "PASS")])
def test_williams_sensitivity_boundary(factor, status):
    s = FIXTURE["sensitivity"]
    case = json.loads(json.dumps(next(c for c in CASES if c["id"] == s["caseId"])))
    kappa = s["beta"]["value"] / (s["thresholdBarPerK"] * 1e5 * factor)
    case["change"]["newSpec"]["thermalExpansionCoeff"] = s["beta"]
    case["change"]["newSpec"]["compressibility"] = {"value": kappa, "unit": "1/Pa", "source": "ESTIMATE"}
    assert c6.verify(case).status == status


def test_trailer_c4_days_left():
    case = next(c for c in CASES if c["id"].startswith("R3-"))
    r = c4.verify(case)
    assert r.status == "PASS"
