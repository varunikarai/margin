"""B7 differential test: the engine's evaluateJoint() and the independent
mirror (joint.py, on top of the c2, c3, c5 and c6 verifiers) must agree on
thousands of random sets of open changes on random pressure paths.

Seeded, so a failure is reproducible. Needs Node 22.6+; skipped without it.
"""

from __future__ import annotations

import json
import random
import subprocess
from pathlib import Path

import pytest

from joint import Rejected, verify
from test_c2_differential import NODE

N_CASES = 2000
SEED = 20261211
BRIDGE = Path(__file__).with_name("run_engine_joint.mjs")
REL = 1e-9


def _m(value, unit, source="DATASHEET"):
    return {"value": value, "unit": unit, "source": source}


def random_case(rng: random.Random, i: int) -> dict:
    ps, rho, h0 = rng.uniform(0, 4), rng.uniform(600, 1200), rng.uniform(30, 150)
    d_ref = rng.uniform(150, 400)
    p_guess = ps + rho * 9.81 * h0 / 1e5
    pump_tag, other_tag = f"P-{i}", f"P-{i}b"

    plant, downstream, items, psvs = [], [], [], []
    for k in range(rng.choice([1, 1, 2])):
        tag, psv_tag = f"E-{i}-{k}", f"PSV-{i}-{k}"
        dp = p_guess * rng.uniform(0.97, 1.3)
        item = {"tag": tag, "kind": rng.choice(["exchanger", "vessel"]), "design": {}}
        if rng.random() > 0.03:
            item["design"]["designPressure"] = _m(dp, "barg")
        if rng.random() < 0.8:
            scen = ["fire"] + ([f"blocked outlet: {pump_tag}"] if rng.random() < 0.4 else [])
            item["reliefBasis"] = {"psvTag": psv_tag, "scenariosCovered": scen}
            plant.append({"tag": psv_tag, "kind": "psv", "design": {
                "setPressure": _m(dp * rng.choice([1.0, 0.95, rng.uniform(0.85, 1.05)]), "barg"),
                "ratedCapacity": _m(rng.uniform(5, 60), "m3/h")}})
            psvs.append((psv_tag, dp))
        plant.append(item)
        downstream.append(tag)
        items.append((tag, dp))

    if rng.random() < 0.3:
        # A booster pump in series: its casing design pressure is a downstream limit of P-i.
        tag, dp = f"P-{i}c", p_guess * rng.uniform(0.97, 1.3)
        plant.append({"tag": tag, "kind": "pump", "design": {"designPressure": _m(dp, "barg")}})
        downstream.append(tag)
        items.append((tag, dp))

    pump_design = {
        "suctionPressureMax": _m(ps, "barg"), "densityMax": _m(rho, "kg/m3"),
        "shutoffHead": _m(h0, "m", "VENDOR"), "impellerDiameter": _m(d_ref, "mm", "VENDOR"),
        "impellerDiameterMaxForCasing": _m(d_ref * 1.3, "mm", "VENDOR"), "speed": _m(2950, "rpm", "VENDOR"),
    }
    if rng.random() < 0.7:
        pump_design["flowAtRelievingPressure"] = _m(rng.uniform(5, 60), "m3/h", "VENDOR")
    plant.insert(0, {"tag": pump_tag, "kind": "pump", "design": pump_design, "downstream": downstream})
    plant.append({"tag": other_tag, "kind": "pump", "downstream": [f"V-{i}b"], "design": {
        "suctionPressureMax": _m(1.0, "barg"), "densityMax": _m(1000, "kg/m3"),
        "shutoffHead": _m(50.0, "m", "VENDOR"), "impellerDiameter": _m(200, "mm", "VENDOR")}})
    plant.append({"tag": f"V-{i}b", "kind": "vessel", "design": {"designPressure": _m(10.0, "barg")}})

    def one_change() -> tuple[str, dict]:
        roll = rng.random()
        if roll < 0.22:
            return pump_tag, {"suctionPressureMax": _m(ps * rng.uniform(1.0, 1.5) + rng.uniform(0, 0.6), "barg", "USER")}
        if roll < 0.32:
            return pump_tag, {"densityMax": _m(rho * rng.uniform(1.0, 1.1), "kg/m3", "USER")}
        if roll < 0.55:
            d = d_ref * rng.uniform(0.95, 1.1)
            new = {"impellerDiameter": _m(d, "mm", "USER")}
            if rng.random() < 0.3:
                new["shutoffHead"] = _m(h0 * (d / d_ref) ** 2 * rng.uniform(0.9, 1.1), "m", "VENDOR")
                if rng.random() < 0.6:  # the flow that goes with this impeller, and with nothing else
                    new["flowAtRelievingPressure"] = _m(rng.uniform(5, 60), "m3/h", "VENDOR")
            return pump_tag, new
        if roll < 0.72:
            tag, dp = rng.choice(items)
            return tag, {"designPressure": _m(dp * rng.uniform(0.85, 1.0), "barg", "USER")}
        if roll < 0.85 and psvs:
            tag, dp = rng.choice(psvs)
            if rng.random() < 0.5:
                return tag, {"setPressure": _m(dp * rng.uniform(0.85, 1.05), "barg", "USER")}
            return tag, {"ratedCapacity": _m(rng.uniform(5, 60), "m3/h", "USER")}
        if roll < 0.89 and items:
            tag, dp = rng.choice([t for t in items if t[0].startswith("E-")])
            return tag, {"alarmHigh": _m(dp * rng.uniform(0.8, 1.02), "barg", "USER")}
        if roll < 0.93:
            return other_tag, {"suctionPressureMax": _m(rng.uniform(1, 3), "barg", "USER")}
        return pump_tag, {"speed": _m(2950 * rng.uniform(0.95, 1.05), "rpm", "USER")}

    changes = []
    ids = rng.sample(range(100, 999), rng.randint(2, 5))
    for n in ids:
        if changes and rng.random() < 0.1:
            prev = rng.choice(changes)
            tag, new = prev["assetTag"], json.loads(json.dumps({**prev["newSpec"], **prev.get("proposedSetpoints", {})}))  # same values: no conflict
        else:
            tag, new = one_change()
        if rng.random() < 0.15:  # like for like: keeps a value the record already has
            design = next(e for e in plant if e["tag"] == tag)["design"]
            k = rng.choice(sorted(set(new) & set(design)) or [None])
            if k:
                new = {**new, k: {**design[k], "source": "USER"}}
        if rng.random() < 0.3:
            new = {**new, rng.choice(["notes", "supplier"]): rng.choice(["a", "b"])}
        change = {"id": f"MOC-{n}", "assetTag": tag, "type": rng.choice(["temporary", "permanent"]),
                  "oldSpec": {}, "newSpec": new}
        layers = {k: new[k] for k in ("alarmHigh", "setPressure") if k in new}
        if layers and rng.random() < 0.5:  # the same setpoint, written as a proposed one
            change["newSpec"] = {k: v for k, v in new.items() if k not in layers}
            change["proposedSetpoints"] = layers
        changes.append(change)
    cand, rest = changes[0], changes[1:]
    if rng.random() < 0.1:
        rest.insert(rng.randrange(len(rest) + 1), cand)
    return {"id": f"j-rand-{i}", "config": {"g": _m(9.81, "m/s2", "USER"), "estimateBand": 0.1},
            "plant": plant, "change": cand, "openChanges": rest}


def engine(cases: list[dict]) -> dict:
    proc = subprocess.run(
        [NODE, "--experimental-strip-types", "--no-warnings", str(BRIDGE)],
        input=json.dumps(cases), capture_output=True, text=True, check=True,
    )
    return {r["id"]: r for r in json.loads(proc.stdout)}


def _close(a, b) -> bool:
    if a is None or b is None:
        return a is b
    return abs(a - b) <= REL * max(abs(b), 1e-12)


def compare(cases: list[dict]) -> tuple[list, dict]:
    ts_all = engine(cases)
    bad, seen = [], {"compounded": 0, "conflict": 0, "nothing on path": 0, "overlay block": 0, "booster": 0, "kept record": 0, "setpoint block": 0, "rejected": 0}
    for c in cases:
        ts = ts_all[c["id"]]
        assert "error" not in ts, f"{c['id']}: engine crashed: {ts['error']}"
        try:
            py = verify(c)
        except Rejected:
            seen["rejected"] += 1
            if not ts.get("rejected"):
                bad.append((c["id"], "python rejected", ts.get("status")))
            continue
        if ts.get("rejected"):
            bad.append((c["id"], "engine rejected", py.status, ts["message"]))
            continue
        top = (py.status, list(py.path), list(py.contributing), len(py.conflicts))
        if top != (ts["status"], ts["pathTags"], ts["contributing"], ts["conflicts"]):
            bad.append((c["id"], top, ts))
            continue
        py_runs = [(r.asset, r.check, r.status, r.alone) for r in py.runs]
        ts_runs = [(r["assetTag"], r["checkId"], r["status"], r["alone"]) for r in ts["runs"]]
        if py_runs != ts_runs:
            bad.append((c["id"], py_runs, ts_runs))
            continue
        for p, t in zip(py.runs, ts["runs"]):
            if p.check == "C2":
                o = t["outputs"]
                if not (_close(p.p_max_barg, (o.get("shutoffDischargePressure") or {}).get("value"))
                        and _close(p.shutoff_head_m, (o.get("shutoffHead") or {}).get("value"))):
                    bad.append((c["id"], "C2 outputs", p, o))
        seen["conflict"] += bool(py.conflicts)
        derated = {ch["assetTag"] for ch in [c["change"], *c["openChanges"]] if ch["assetTag"].endswith("c")}
        seen["booster"] += any(r.check == "C2" for r in py.runs) and bool(derated & set(py.path))
        design = {e["tag"]: e["design"] for e in c["plant"]}
        asked: dict = {}
        for ch in {x["id"]: x for x in [c["change"], *c["openChanges"]]}.values():
            for k, v in ch["newSpec"].items():
                if isinstance(v, dict) and k in design[ch["assetTag"]]:
                    asked.setdefault((ch["assetTag"], k), set()).add(v["value"] == design[ch["assetTag"]][k]["value"])
        seen["kept record"] += any(len(s) == 2 and t in py.path for (t, _), s in asked.items()) and not py.conflicts
        seen["nothing on path"] += not py.contributing
        proposed = any(ch.get("proposedSetpoints") for ch in [c["change"], *c["openChanges"]])
        for r in py.runs:
            if proposed and r.check == "C3" and r.status == "BLOCK" and set(r.alone.values()) == {"PASS"}:
                seen["setpoint block"] += 1
            if r.alone and set(r.alone.values()) == {"PASS"} and r.status == "BLOCK":
                seen["compounded"] += 1
            if r.check == "C2" and r.status == "BLOCK" and set(r.alone.values()) == {"PASS"} and len(r.alone) == 1:
                seen["overlay block"] += 1

    return bad, seen


needs_node = pytest.mark.skipif(NODE is None, reason="needs Node 22.6+ on PATH")


@needs_node
def test_engine_and_mirror_agree_on_random_sets_of_open_changes():
    rng = random.Random(SEED)
    cases = [random_case(rng, i) for i in range(N_CASES)]
    bad, seen = compare(cases)
    assert not bad, f"{len(bad)} of {len(cases)} cases disagree; first 2: {bad[:2]}"
    # Every rule is reached: changes that pass alone and block together, on one
    # pump and through a derate laid over a downstream item; conflicts; nothing
    # on the path; a derate on a booster pump's casing.
    assert all(v >= 5 for k, v in seen.items() if k != "rejected"), seen
    print(seen)
