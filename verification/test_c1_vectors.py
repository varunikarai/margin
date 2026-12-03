"""C1: the independent Python verifier must reproduce every shared vector."""

import pytest

from c1 import FORMULA_VERSION, verify
from vectors import load

DOC = load("c1-rik.json")


def test_verifier_matches_the_vector_formula_version():
    assert DOC["formulaVersion"] == FORMULA_VERSION


@pytest.mark.parametrize("vector", DOC["vectors"], ids=[v["id"] for v in DOC["vectors"]])
def test_vector(vector):
    got = verify(vector)
    assert got.status == vector["expected"]["status"]
    assert got.estimate is vector["expected"].get("estimate", False)
