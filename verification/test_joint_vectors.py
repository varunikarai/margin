"""B7: the independent joint mirror must reproduce every shared vector."""

import pytest

from joint import FORMULA_VERSION, verify
from vectors import close, load

DOC = load("b7-joint.json")
REL = DOC["tolerance"]["relative"]
OUTPUT = {"shutoffDischargePressure": "p_max_barg", "shutoffHead": "shutoff_head_m"}


def test_mirror_matches_the_vector_formula_version():
    assert DOC["formulaVersion"] == FORMULA_VERSION


@pytest.mark.parametrize("vector", DOC["vectors"], ids=[v["id"] for v in DOC["vectors"]])
def test_vector(vector):
    want = vector["expected"]
    got = verify(vector)
    assert got.status == want["status"]
    assert list(got.contributing) == want["contributing"]
    assert len(got.conflicts) == want["conflicts"]
    assert [(r.asset, r.check) for r in got.runs] == [(r["assetTag"], r["checkId"]) for r in want["runs"]]
    for run, w in zip(got.runs, want["runs"]):
        assert run.status == w["status"], f"{w['checkId']} on {w['assetTag']}"
        assert run.alone == w["alone"]
        for key, o in w["outputs"].items():
            assert close(getattr(run, OUTPUT[key]), o["value"], REL), key


def test_headline_each_is_allowed_alone_and_blocks_together():
    got = verify(DOC["vectors"][0])
    assert got.status == "BLOCK"
    for run in got.runs:
        assert set(run.alone.values()) <= {"PASS", "NEEDS_MOC"} and run.status == "BLOCK"


def test_order_of_open_changes_does_not_matter():
    v = DOC["vectors"][3]
    extra = {**DOC["vectors"][0]["change"], "id": "MOC-300"}
    a = verify({**v, "openChanges": [*v["openChanges"], extra]})
    b = verify({**v, "openChanges": [extra, *v["openChanges"]][::-1]})
    assert a == b
