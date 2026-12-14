"""C5 differential test: the TypeScript engine and the Python verifier (with
p_max from the independent C2 verifier) must agree on thousands of random
pump changes and relief arrangements.

Seeded, so a failure is reproducible. Needs Node 22.6+; skipped without it.
"""

from __future__ import annotations

import json
import random
import subprocess
from pathlib import Path

import pytest

import c2
from c5 import Rejected, verify
from test_c2_differential import NODE

N_CASES = 3000
SEED = 20261206
BRIDGE = Path(__file__).with_name("run_engine_full.mjs")


def _m(value, unit, source="DATASHEET"):
    return {"value": value, "unit": unit, "source": source}


def random_case(rng: random.Random, i: int) -> dict:
    d_old = rng.uniform(150, 400)
    d_new = d_old * rng.uniform(0.85, 1.15)
    h0 = rng.uniform(30, 200)
    rho = rng.uniform(600, 1200)
    ps = rng.uniform(0, 5)
    p_guess = ps + rho * 9.81 * h0 * (d_new / d_old) ** 2 / 1e5
    pump_tag = f"P-{i}"

    plant, downstream = [], []
    for k in range(rng.choice([1, 1, 2, 3])):
        tag, psv_tag = f"E-{i}-{k}", f"PSV-{i}-{k}"
        design = {}
        dp = max(0.5, p_guess * rng.uniform(0.7, 1.3))
        if rng.random() > 0.03:
            design["designPressure"] = _m(dp, "barg")
        item = {"tag": tag, "kind": "exchanger", "design": design}
        if rng.random() > 0.1:
            scen = rng.sample(["fire", "tube rupture", "external fire", "cooling failure"], rng.randint(0, 2))
            roll = rng.random()
            if roll < 0.4:
                scen.append(rng.choice([f"blocked outlet: {pump_tag}", f"Blocked  Outlet :{pump_tag.lower()}", f"BLOCKED OUTLET: {pump_tag}"]))
            elif roll < 0.5:
                scen.append("blocked outlet")
            elif roll < 0.55:
                scen.append(f"blocked outlet: P-{i + 1}")
            item["reliefBasis"] = {"psvTag": psv_tag, "scenariosCovered": scen}
            if rng.random() > 0.05:
                psv_design = {}
                if rng.random() > 0.05:
                    psv_design["setPressure"] = _m(dp * rng.choice([1.0, 1.0, 0.95, rng.uniform(0.8, 1.1)]), "barg")
                if rng.random() > 0.2:
                    psv_design["ratedCapacity"] = _m(rng.uniform(5, 80), rng.choice(["m3/h", "m3/h", "m3/s"]))
                    if psv_design["ratedCapacity"]["unit"] == "m3/s":
                        psv_design["ratedCapacity"]["value"] /= 3600
                plant.append({"tag": psv_tag, "kind": "psv", "design": psv_design})
        plant.append(item)
        downstream.append(tag)

    pump_design = {
        "suctionPressureMax": _m(ps, "barg"), "densityMax": _m(rho, "kg/m3"),
        "shutoffHead": _m(h0, "m", "VENDOR"), "impellerDiameter": _m(d_old, "mm", "VENDOR"),
        "impellerDiameterMaxForCasing": _m(d_old * 1.3, "mm", "VENDOR"), "speed": _m(2950, "rpm", "VENDOR"),
    }
    new = {"impellerDiameter": _m(d_new, "mm", "USER")}
    if rng.random() < 0.6:
        flow = _m(rng.uniform(5, 80), "m3/h", "VENDOR")
        (new if rng.random() < 0.3 else pump_design)["flowAtRelievingPressure"] = flow
    if rng.random() < 0.15:
        new["shutoffHead"] = _m(h0 * (d_new / d_old) ** 2 * rng.uniform(0.9, 1.1), "m", "VENDOR")
    if rng.random() < 0.25:
        new["suctionPressureMax"] = _m(ps * rng.uniform(0.7, 1.5), "barg", "USER")
    if rng.random() < 0.25:
        new["densityMax"] = _m(rho * rng.uniform(0.9, 1.1), "kg/m3", "USER")
    if "flowAtRelievingPressure" in pump_design and rng.random() < 0.4:  # only suction or density moves
        new["impellerDiameter"] = _m(d_old * rng.uniform(0.97, 1.0), "mm", "USER")
        new.pop("shutoffHead", None)
    pump = {"tag": pump_tag, "kind": "pump", "design": pump_design, "downstream": downstream}
    return {
        "id": f"c5-rand-{i}", "checkId": "C5",
        "config": {"g": _m(9.81, "m/s2", "USER"), "estimateBand": 0.1},
        "plant": [pump, *plant],
        "change": {"id": f"CHG-{i}", "assetTag": pump_tag, "type": "permanent",
                   "oldSpec": {"impellerDiameter": _m(d_old, "mm", "VENDOR")}, "newSpec": new},
    }


def engine(cases: list[dict]) -> dict:
    proc = subprocess.run(
        [NODE, "--experimental-strip-types", "--no-warnings", str(BRIDGE)],
        input=json.dumps(cases), capture_output=True, text=True, check=True,
    )
    return {r["id"]: r for r in json.loads(proc.stdout)}


def compare(cases: list[dict]) -> list:
    ts_all = engine(cases)
    bad = []
    for c in cases:
        ts = ts_all[c["id"]]
        assert "error" not in ts, f"{c['id']}: engine crashed: {ts['error']}"
        try:
            py = verify(c)
        except Rejected:
            if not ts.get("rejected"):
                bad.append((c["id"], "python rejected", ts.get("status")))
            continue
        if ts.get("rejected") or ts.get("missing"):
            bad.append((c["id"], "engine rejected or C5 missing", py.status, ts))
            continue
        if (py.status, py.estimate) != (ts["status"], ts["estimate"]):
            bad.append((c["id"], (py.status, py.estimate), (ts["status"], ts["estimate"]), [(i.tag, i.status, i.reason) for i in py.items], ts["arithmetic"]))
    return bad


needs_node = pytest.mark.skipif(NODE is None, reason="needs Node 22.6+ on PATH")


@needs_node
def test_engine_and_verifier_agree_on_random_relief_arrangements():
    rng = random.Random(SEED)
    cases = [random_case(rng, i) for i in range(N_CASES)]
    reasons = {i.reason for c in cases for i in verify(c).items}
    assert {"protection by design holds", "no relief device", "set pressure above design pressure",
            "relief basis invalidated", "capacity or flow missing", "undersized", "capacity sufficient"} <= reasons
    bad = compare(cases)
    assert not bad, f"{len(bad)} of {len(cases)} cases disagree; first 2: {bad[:2]}"


@needs_node
def test_c2_agrees_on_when_relief_carries_an_item_above_its_design_pressure():
    """C2-1.3.0 on the same arrangements, half of them with a firm vendor head:
    above design is NEEDS_MOC only when the relief rule passes and p_max is firm."""
    rng = random.Random(SEED + 13)
    cases = []
    for i in range(N_CASES):
        c = random_case(rng, 500_000 + i)
        c["checkId"] = "C2"
        d, new = c["plant"][0]["design"], c["change"]["newSpec"]
        if rng.random() < 0.5:
            scale = (new["impellerDiameter"]["value"] / d["impellerDiameter"]["value"]) ** 2
            new["shutoffHead"] = _m(d["shutoffHead"]["value"] * scale * rng.uniform(0.7, 1.35), "m", "VENDOR")
        cases.append(c)
    ts_all = engine(cases)
    seen, bad = set(), []
    for c in cases:
        py, ts = c2.verify(c), ts_all[c["id"]]
        seen.add(py.status)
        if (py.status, py.estimate) != (ts["status"], ts["estimate"]):
            bad.append((c["id"], py.status, ts["status"], ts["arithmetic"]))
    assert seen == {"PASS", "NEEDS_MOC", "NEEDS_DATA", "BLOCK"}
    assert not bad, f"{len(bad)} of {len(cases)} cases disagree; first 2: {bad[:2]}"


N_SIGN = 600


def sign_case(rng: random.Random, i: int) -> dict:
    """A random arrangement where C5 compares flow with capacity for at least
    one item, then the pump flow or that item's PSV capacity set negative, to
    zero, or just either side of zero, in the change or on the record."""
    j = 0
    while True:
        c = random_case(rng, 100_000 + 1_000 * i + j)
        j += 1
        compared = [it.tag for it in verify(c).items if it.reason in ("capacity sufficient", "undersized")]
        if compared:
            break
    c["id"] = f"c5-sign-{i}"
    plant = {e["tag"]: e for e in c["plant"]}
    pump = c["plant"][0]
    value = rng.choice([-250.0, -1.0, -1e-6, 0.0, 1e-6, 1.0, rng.uniform(-80, 80)])
    unit = rng.choice(["m3/h", "m3/s"])
    if rng.random() < 0.5:
        # The change's flow wins over the record's, so set it where it is read.
        where = c["change"]["newSpec"] if "flowAtRelievingPressure" in c["change"]["newSpec"] else pump["design"]
        where["flowAtRelievingPressure"] = _m(value, unit, "USER")
    else:
        psv = plant[plant[rng.choice(compared)]["reliefBasis"]["psvTag"]]
        psv["design"]["ratedCapacity"] = _m(value, unit)
    return c


@needs_node
def test_both_refuse_or_both_compute_a_non_positive_flow_or_capacity():
    rng = random.Random(SEED + 8)
    cases = [sign_case(rng, i) for i in range(N_SIGN)]
    refused = 0
    for c in cases:
        try:
            verify(c)
        except Rejected:
            refused += 1
    assert refused > N_SIGN // 3, "generator rarely reaches the refusal"
    bad = compare(cases)
    print(f"C5 sign differential: {N_SIGN - len(bad)}/{N_SIGN} agree, {refused} refused by the verifier")
    assert not bad, f"{len(bad)} of {N_SIGN} cases disagree; first 2: {bad[:2]}"
