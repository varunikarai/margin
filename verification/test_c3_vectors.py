"""C3: the independent Python verifier must reproduce every shared vector."""

import pytest

from c3 import FORMULA_VERSION, verify
from vectors import load

DOC = load("c3-setpoints.json")


def test_verifier_matches_the_vector_formula_version():
    assert DOC["formulaVersion"] == FORMULA_VERSION


@pytest.mark.parametrize("vector", DOC["vectors"], ids=[v["id"] for v in DOC["vectors"]])
def test_vector(vector):
    got = verify(vector)
    want = vector["expected"]
    assert got is not None
    assert got.status == want["status"]
    if "arithmeticContains" in want:
        assert any(want["arithmeticContains"] in line for line in got.lines), got.lines
    if "notes" in want:
        assert len(got.notes) == want["notes"], got.notes
