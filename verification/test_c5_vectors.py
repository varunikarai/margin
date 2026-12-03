"""C5: the independent Python verifier must reproduce every shared vector."""

import pytest

from c5 import FORMULA_VERSION, verify
from vectors import load

DOC = load("c5-relief.json")
REASON = {
    "does not list \"blocked outlet: P-101\"": "relief basis invalidated",
    "protection by design holds": "protection by design holds",
    "undersized": "undersized",
    "no relief device": "no relief device",
    "must not exceed design pressure": "set pressure above design pressure",
}


def test_verifier_matches_the_vector_formula_version():
    assert DOC["formulaVersion"] == FORMULA_VERSION


@pytest.mark.parametrize("vector", DOC["vectors"], ids=[v["id"] for v in DOC["vectors"]])
def test_vector(vector):
    got = verify(vector)
    want = vector["expected"]
    assert got.status == want["status"]
    assert got.estimate == want["estimate"]
    if "arithmeticContains" in want:
        assert REASON[want["arithmeticContains"]] in {i.reason for i in got.items}
