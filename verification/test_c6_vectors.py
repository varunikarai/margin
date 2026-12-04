"""C6: the independent Python verifier must reproduce every shared vector."""

import pytest

from c6 import FORMULA_VERSION, verify
from vectors import close, load

DOC = load("c6-thermal.json")
REL = DOC["tolerance"]["relative"]
OUTPUT = {"pressureRise": "pressure_rise_bar", "finalPressure": "final_pressure_barg"}
REASON = {
    "36.817 barg ≥ design 10.000 barg": "can exceed design pressure",
    "thermal relief carries the case": "thermal relief carries the case",
    "nothing to trap": "nothing to trap",
    "does not warm": "does not warm",
    "closed in at or above its design pressure": "closed in at or above its design pressure",
}


def test_verifier_matches_the_vector_formula_version():
    assert DOC["formulaVersion"] == FORMULA_VERSION


@pytest.mark.parametrize("vector", DOC["vectors"], ids=[v["id"] for v in DOC["vectors"]])
def test_vector(vector):
    got = verify(vector)
    want = vector["expected"]
    assert got is not None
    assert got.status == want["status"]
    if "arithmeticContains" in want:
        assert got.reason == REASON[want["arithmeticContains"]]
    for name, out in want.get("outputs", {}).items():
        value = getattr(got, OUTPUT[name])
        assert value is not None and close(value, out["value"], REL), (name, value, out["value"])


def test_reference_case_l101_reaches_36_8_barg():
    got = verify(DOC["vectors"][0])
    assert round(got.final_pressure_barg, 1) == 36.8
    assert round(got.pressure_rise_bar / 5, 2) == 6.76  # bar per kelvin at 30 C
