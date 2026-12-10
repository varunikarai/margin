"""Every vector file must be well formed before any verifier runs on it."""

import pytest

from vectors import STATUSES, load, vector_files

FILES = vector_files()


def test_there_are_vector_files():
    assert FILES, "no vector files found in test-vectors/"


@pytest.mark.parametrize("path", FILES, ids=[p.name for p in FILES])
def test_file_shape(path):
    doc = load(path.name)
    assert isinstance(doc["check"], str)
    assert isinstance(doc["formulaVersion"], str)
    assert 0 < doc["tolerance"]["relative"] < 1e-3
    ids = [v["id"] for v in doc["vectors"]]
    assert len(ids) == len(set(ids)), "duplicate vector ids"
    for v in doc["vectors"]:
        assert v["expected"]["status"] in STATUSES
        if "rejected" in v["expected"]:
            # Input the check refuses outright; the verdict shows it as NEEDS_DATA.
            assert v["expected"]["rejected"] is True and v["expected"]["status"] == "NEEDS_DATA"
        assert {"plant", "change", "config", "expected"} <= v.keys()
        for out in v["expected"].get("outputs", {}).values():
            assert isinstance(out["value"], (int, float)) and isinstance(out["unit"], str)
