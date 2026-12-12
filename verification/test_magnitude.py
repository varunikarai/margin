"""The ten-times guard: shared vectors, and agreement with the engine on random jumps."""

import json
import random
import re
import subprocess

import pytest

from magnitude import FORMULA_VERSION, verify
from test_c3_differential import BRIDGE, PLANT
from test_c2_differential import NODE
from vectors import load

DOC = load("input-guard.json")


def test_verifier_matches_the_vector_formula_version():
    assert DOC["formulaVersion"] == FORMULA_VERSION


@pytest.mark.parametrize("vector", DOC["vectors"], ids=[v["id"] for v in DOC["vectors"]])
def test_vector(vector):
    assert verify(vector) == sorted(vector["expected"]["fields"])


@pytest.mark.skipif(NODE is None, reason="needs Node 22.6+ on PATH")
def test_engine_and_verifier_agree_on_random_jumps_on_the_demo_plant():
    """Every numeric design value on the demo plant, moved by a factor from 1/100 to 100."""
    rng = random.Random(20261212)
    pool = [(e["tag"], k, v) for e in PLANT for k, v in e["design"].items() if isinstance(v, dict) and isinstance(v.get("value"), (int, float))]
    cases = []
    for i in range(3000):
        tag, key, rec = rng.choice(pool)
        factor = rng.choice([0.1, 10, 14.5, 1 / 14.5, 10 ** rng.uniform(-2, 2)])
        new = {"value": rec["value"] * factor, "unit": rec["unit"], "source": "USER"}
        cases.append({"id": f"m-rand-{i}", "checkId": "UNITS", "plant": PLANT, "config": {"g": {"value": 9.81, "unit": "m/s2", "source": "USER"}, "estimateBand": 0.1},
                      "change": {"id": f"CHG-{i}", "assetTag": tag, "type": "permanent", "oldSpec": {}, "newSpec": {key: new}}})
    proc = subprocess.run([NODE, "--experimental-strip-types", "--no-warnings", str(BRIDGE)], input=json.dumps(cases), capture_output=True, text=True, check=True)
    ts = {r["id"]: r for r in json.loads(proc.stdout)}
    bad, flagged = [], 0
    for c in cases:
        r = ts[c["id"]]
        assert "error" not in r, r
        if r.get("rejected"):
            continue  # a check refused the value outright: NEEDS_DATA already
        named = sorted(m[1] for line in r.get("arithmetic", []) if (m := re.match(r"^[^.]+\.(\w+):", line)))
        want = verify(c)
        flagged += bool(want)
        if named != want or (want and r["status"] != "NEEDS_DATA"):
            bad.append((c["id"], want, named, c["change"]["newSpec"]))
    assert flagged > 500
    assert not bad, f"{len(bad)} disagree; first 3: {bad[:3]}"
