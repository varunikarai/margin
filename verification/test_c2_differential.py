"""C2 differential test: the TypeScript engine and the Python verifier must
agree on thousands of random plant changes.

The cases come from a seeded generator, so a failure is reproducible. Needs
Node 22+ (it imports the engine's TypeScript directly); skipped when Node is
not on the PATH.
"""

from __future__ import annotations

import json
import random
import shutil
import subprocess
from pathlib import Path

import pytest

from c2 import Rejected, verify
from quantities import from_si, to_si

N_CASES = 3000
SEED = 20261129
BRIDGE = Path(__file__).with_name("run_engine.mjs")
def _node_with_type_stripping() -> str | None:
    """Path to a Node that can import TypeScript directly (22.6+), else None."""
    node = shutil.which("node")
    if node is None:
        return None
    version = subprocess.run([node, "--version"], capture_output=True, text=True).stdout
    major, minor = (int(x) for x in version.lstrip("v").split(".")[:2])
    return node if (major, minor) >= (22, 6) else None


NODE = _node_with_type_stripping()


def _m(value, unit, source="DATASHEET"):
    return {"value": value, "unit": unit, "source": source}


def random_case(rng: random.Random, i: int) -> dict:
    """One random pump change: impeller, speed, suction, vendor data, limits."""
    d_old = rng.uniform(120, 450)
    d_max = d_old * rng.uniform(1.0, 1.3)
    roll = rng.random()
    if roll < 0.05:
        d_new = d_max * rng.uniform(1.01, 1.2)          # too big for the casing
    elif roll < 0.15:
        d_new = d_old                                  # unchanged impeller
    else:
        d_new = rng.uniform(0.7 * d_old, d_max)
    h0 = rng.uniform(10, 300)
    rho = rng.uniform(500, 1600)
    ps = rng.uniform(-0.5, 20)
    g = rng.choice([9.81, 9.80665])
    n_old = rng.choice([1450, 1480, 2900, 2950, 3550])

    new = {"impellerDiameter": _m(d_new, "mm", "USER")}
    if rng.random() < 0.2:
        new["speed"] = _m(n_old * rng.uniform(0.8, 1.2), "rpm", "USER")
    if rng.random() < 0.2:
        new["shutoffHead"] = _m(h0 * rng.uniform(0.7, 1.5), "m", "VENDOR")
    if rng.random() < 0.1:
        new["suctionPressureMax"] = _m(ps + rng.uniform(0, 5), "barg", "USER")

    # Predicted pressure, so limits can be placed near it to exercise the band.
    p_guess = ps + rho * g * h0 * (d_new / d_old) ** 2 / 1e5
    downstream, plant_extra = [], []
    for k in range(rng.choice([1, 1, 1, 2, 3])):
        tag = f"E-{i}-{k}"
        design = {}
        if rng.random() > 0.03:                          # sometimes missing data
            design["designPressure"] = _m(max(0.5, p_guess * rng.uniform(0.7, 1.4)), "barg")
        plant_extra.append({"tag": tag, "kind": "exchanger", "design": design})
        downstream.append(tag)

    pump = {
        "tag": f"P-{i}", "kind": "pump", "downstream": downstream,
        "design": {
            "suctionPressureMax": _m(ps, "barg"),
            "densityMax": _m(rho, "kg/m3"),
            "shutoffHead": _m(h0, "m", "VENDOR"),
            "impellerDiameter": _m(d_old, "mm", "VENDOR"),
            "impellerDiameterMaxForCasing": _m(d_max, "mm", "VENDOR"),
            "speed": _m(n_old, "rpm", "VENDOR"),
        },
    }
    return {
        "id": f"rand-{i}",
        "config": {"g": _m(g, "m/s2", "USER"), "estimateBand": rng.choice([0.05, 0.1, 0.2])},
        "plant": [pump, *plant_extra],
        "change": {
            "id": f"CHG-{i}", "assetTag": pump["tag"], "type": "permanent",
            "oldSpec": {"impellerDiameter": _m(d_old, "mm", "VENDOR")},
            "newSpec": new,
        },
    }


def python_result(case: dict) -> dict:
    try:
        r = verify(case)
    except Rejected:
        return {"rejected": True}
    return {"status": r.status, "estimate": r.estimate, "p": r.shutoff_pressure_barg}


def engine_pressure_barg(outputs: dict) -> float | None:
    out = (outputs or {}).get("shutoffDischargePressure")
    if out is None:
        return None
    return from_si(to_si(out["value"], out["unit"]), "barg")


def has_missing_limit(case: dict) -> bool:
    """True if any downstream item of the changed pump lacks a design pressure."""
    plant = {e["tag"]: e for e in case["plant"]}
    pump = plant[case["change"]["assetTag"]]
    return any("designPressure" not in plant[t]["design"] for t in pump["downstream"])


@pytest.fixture(scope="module")
def runs():
    rng = random.Random(SEED)
    cases = [random_case(rng, i) for i in range(N_CASES)]
    proc = subprocess.run(
        [NODE, "--experimental-strip-types", "--no-warnings", str(BRIDGE)],
        input=json.dumps(cases), capture_output=True, text=True, check=True,
    )
    engine = {r["id"]: r for r in json.loads(proc.stdout)}
    return [(c, python_result(c), engine[c["id"]]) for c in cases]


def mismatches(runs) -> list:
    found = []
    for case, py, ts in runs:
        assert "error" not in ts, f"{case['id']}: engine crashed: {ts['error']}"
        if py.get("rejected") or ts.get("rejected"):
            if py.get("rejected") != ts.get("rejected"):
                found.append((case["id"], "rejected", py, ts))
            continue
        if (py["status"], py["estimate"]) != (ts["status"], ts["estimate"]):
            found.append((case["id"], "verdict", py, ts))
            continue
        p_ts = engine_pressure_barg(ts.get("outputs"))
        if py["p"] is not None and p_ts is not None and abs(py["p"] - p_ts) > 1e-6 * max(1.0, abs(py["p"])):
            found.append((case["id"], "pressure", py["p"], p_ts))
    return found


needs_node = pytest.mark.skipif(NODE is None, reason="needs Node 22.6+ on PATH")


@needs_node
def test_engine_and_verifier_agree_when_all_data_is_present(runs):
    complete = [r for r in runs if not has_missing_limit(r[0])]
    assert len(complete) > 0.9 * N_CASES
    bad = mismatches(complete)
    assert not bad, f"{len(bad)} of {len(complete)} cases disagree; first 5: {bad[:5]}"


@needs_node
@pytest.mark.xfail(
    strict=True,
    reason=(
        "Open: with a downstream design pressure missing, the engine can return PASS "
        "(basis: missing data is NEEDS_DATA) and reports estimate=false without computing. "
        "Remove this marker once the engine and the basis agree."
    ),
)
def test_engine_and_verifier_agree_when_a_limit_is_missing(runs):
    partial = [r for r in runs if has_missing_limit(r[0])]
    assert partial, "generator produced no missing-limit cases"
    bad = mismatches(partial)
    assert not bad, f"{len(bad)} of {len(partial)} cases disagree; first 5: {bad[:5]}"
