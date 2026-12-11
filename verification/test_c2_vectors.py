"""C2: the independent Python verifier must reproduce every shared vector."""

import pytest

from c2 import FORMULA_VERSION, verify
from vectors import close, load

DOC = load("c2-shutoff.json")
TOL = DOC["tolerance"]["relative"]
OUTPUT_FIELDS = {
    "shutoffHead": "shutoff_head_m",
    "shutoffDischargePressure": "shutoff_pressure_barg",
    "exceedProbability": "exceed_probability",
}


def test_verifier_matches_the_vector_formula_version():
    assert DOC["formulaVersion"] == FORMULA_VERSION


@pytest.mark.parametrize("vector", DOC["vectors"], ids=[v["id"] for v in DOC["vectors"]])
def test_vector(vector):
    got = verify(vector)
    want = vector["expected"]
    assert got.status == want["status"]
    assert got.estimate == want["estimate"]
    for name, out in want.get("outputs", {}).items():
        value = getattr(got, OUTPUT_FIELDS[name])
        assert value is not None, f"{name} not computed"
        assert close(value, out["value"], TOL), f"{name}: got {value}, want {out['value']}"
