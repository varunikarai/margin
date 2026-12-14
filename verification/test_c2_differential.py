"""C2 differential test: the TypeScript engine and the Python verifier must
agree on thousands of random plant changes.

The cases come from a seeded generator, so a failure is reproducible. Needs
Node 22+ (it imports the engine's TypeScript directly); skipped when Node is
not on the PATH.
"""

from __future__ import annotations

import copy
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
    return {"status": r.status, "estimate": r.estimate, "p": r.shutoff_pressure_barg,
            "p_exceed": r.exceed_probability}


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


def run_both(cases: list[dict]) -> list:
    """Each case with the verifier's result and the engine's."""
    proc = subprocess.run(
        [NODE, "--experimental-strip-types", "--no-warnings", str(BRIDGE)],
        input=json.dumps(cases), capture_output=True, text=True, check=True,
    )
    engine = {r["id"]: r for r in json.loads(proc.stdout)}
    return [(c, python_result(c), engine[c["id"]]) for c in cases]


@pytest.fixture(scope="module")
def runs():
    rng = random.Random(SEED)
    return run_both([random_case(rng, i) for i in range(N_CASES)])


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
            continue
        # P(exceed), display only (C2-1.2.0): both give it, or neither, and to 1e-9.
        pe_ts = ((ts.get("outputs") or {}).get("exceedProbability") or {}).get("value")
        if (py["p_exceed"] is None) != (pe_ts is None):
            found.append((case["id"], "P(exceed) present", py["p_exceed"], pe_ts))
        elif pe_ts is not None and abs(py["p_exceed"] - pe_ts) > 1e-9:
            found.append((case["id"], "P(exceed)", py["p_exceed"], pe_ts))
    return found


needs_node = pytest.mark.skipif(NODE is None, reason="needs Node 22.6+ on PATH")


@needs_node
def test_engine_and_verifier_agree_when_all_data_is_present(runs):
    complete = [r for r in runs if not has_missing_limit(r[0])]
    assert len(complete) > 0.9 * N_CASES
    bad = mismatches(complete)
    assert not bad, f"{len(bad)} of {len(complete)} cases disagree; first 5: {bad[:5]}"


@needs_node
def test_engine_and_verifier_agree_when_a_limit_is_missing(runs):
    partial = [r for r in runs if has_missing_limit(r[0])]
    assert partial, "generator produced no missing-limit cases"
    bad = mismatches(partial)
    assert not bad, f"{len(bad)} of {len(partial)} cases disagree; first 5: {bad[:5]}"


@needs_node
def test_p_exceed_is_compared_on_enough_cases_and_spans_its_range(runs):
    """C2-1.2.0: the P(exceed) comparison above is not vacuous. Many cases carry it, and
    the generator reaches 0, 1 and values strictly between, so the clamp and the slope are both exercised."""
    values = [ts["outputs"]["exceedProbability"]["value"] for _, _, ts in runs
              if (ts.get("outputs") or {}).get("exceedProbability")]
    assert len(values) > 0.8 * N_CASES
    assert any(v == 0 for v in values) and any(v == 1 for v in values)
    assert sum(1 for v in values if 0 < v < 1) > 100


@needs_node
def test_the_review_band_is_reached_on_both_sides(runs):
    """C2-1.4.0: the agreement above covers a firm pressure sent to review and the pump on record that is not."""
    def in_band(case, py):
        limit = min((e["design"]["designPressure"]["value"] for e in case["plant"][1:] if e["design"]), default=None)
        return limit is not None and not py.get("rejected") and not py["estimate"] and \
            limit * (1 - case["config"]["estimateBand"]) <= py["p"] < limit
    got = [py["status"] for case, py, _ in runs if in_band(case, py)]
    assert got.count("NEEDS_MOC") > 30 and got.count("PASS") > 20


N_BELOW = 600
SEED_BELOW = 20261207


def with_suction(case: dict, name: str, barg: float, unit: str, scale: float, in_change: bool) -> dict:
    """A copy of the case with its maximum suction pressure set, in the change or on the pump."""
    case = copy.deepcopy(case)
    case["id"] = name
    spec = _m(barg * scale, unit, "USER")
    if in_change:
        case["change"]["newSpec"]["suctionPressureMax"] = spec
    else:
        case["change"]["newSpec"].pop("suctionPressureMax", None)
        case["plant"][0]["design"]["suctionPressureMax"] = spec
    return case


@needs_node
def test_both_refuse_a_suction_pressure_below_absolute_zero_and_compute_just_above_it():
    """PR 77: under -1.01325 barg is below 0 Pa absolute, in the change or on the pump, in any pressure unit.

    The same random change is run twice, once with a suction under absolute zero and once with the nearest
    vacuum above it (down to exactly -1.01325 barg, which is 0 Pa absolute, where the engine computes). Where the second is accepted by both
    (the other rejections, an impeller too big for the casing, are shared), the first must be rejected by both.
    """
    rng = random.Random(SEED_BELOW)
    below, above = [], []
    for i in range(N_BELOW):
        base = random_case(rng, i)
        unit, scale = rng.choice([("barg", 1.0), ("kPag", 100.0), ("psig", 14.503773773020923)])
        in_change = rng.random() < 0.5
        bad = rng.choice([-1.0133, -1.1, rng.uniform(-5, -1.0133), rng.uniform(-60, -5)])
        below.append(with_suction(base, f"below-{i}", bad, unit, scale, in_change))
        # Exactly 0 Pa absolute only in units whose conversion is exact; -14.69... psig is 0 Pa to within rounding
        # noise (about 1e-10 Pa), which the two unit systems round to either side of zero.
        edge = [-1.01325] if unit != "psig" else []
        above.append(with_suction(base, f"above-{i}", rng.choice(edge + [rng.uniform(-1.0132, -0.9)]), unit, scale, in_change))
    runs_below, runs_above = run_both(below), run_both(above)
    assert not mismatches(runs_below), mismatches(runs_below)[:5]
    assert not mismatches(runs_above), mismatches(runs_above)[:5]
    tested = 0
    for (_, py_b, ts_b), (_, py_a, ts_a) in zip(runs_below, runs_above):
        if py_a.get("rejected") or ts_a.get("rejected"):
            continue                                    # rejected for another reason in both
        tested += 1
        assert py_b.get("rejected") and ts_b.get("rejected"), (py_b, ts_b)
        assert py_a["status"] in ("PASS", "NEEDS_MOC", "BLOCK", "NEEDS_DATA")
    assert tested > 0.8 * N_BELOW
