"""C4: the independent Python verifier must reproduce every shared vector."""

import pytest

from c4 import FORMULA_VERSION, verify
from vectors import load

DOC = load("c4-clock.json")


def test_verifier_matches_the_vector_formula_version():
    assert DOC["formulaVersion"] == FORMULA_VERSION


@pytest.mark.parametrize("vector", DOC["vectors"], ids=[v["id"] for v in DOC["vectors"]])
def test_vector(vector):
    got = verify(vector)
    want = vector["expected"]
    assert got is not None
    assert got.status == want["status"]
    if "arithmeticContains" in want:
        assert got.phrase == want["arithmeticContains"]
    if "notes" in want:
        assert int(got.warns) == want["notes"]
    if "outputs" in want:
        assert got.outputs == {k: v["value"] for k, v in want["outputs"].items()}
