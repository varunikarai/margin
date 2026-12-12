"""C3 differential test: the TypeScript engine and the Python verifier must
agree on thousands of random setpoint changes on the demo plant.

Each case takes demo-plant/plant.json, sometimes removes values from the
record (an alarm, a trip, a design pressure, a set pressure, a relief basis),
and proposes one or two of the five values on a vessel, exchanger, line or
relief valve, usually on the right item and sometimes on the wrong one, in
barg, kPag, psig, bara or psia, through `newSpec` or `proposedSetpoints`. Proposed
values are drawn around the values on record so both sides of every pair are
reached.

Compared: whether the check applies, the status, every broken pair (the
vectors pin its wording, "alarm (PAH) 9.600 barg ≥ trip (PAHH) 9.500 barg"),
and on a PASS what the notes say: which layers each item lacks, which item
has no relief device, and the 90% note. (The engine lists an item's absent
layers in one note and the verifier in one each; the vectors' note counts
fit both.)

Seeded, so a failure is reproducible. Needs Node 22.6+; skipped without it.
"""

from __future__ import annotations

import copy
import json
import random
import re
import subprocess
from pathlib import Path

import pytest

from c3 import LABEL, ORDER, Rejected, verify
from test_c2_differential import NODE

N_CASES = 3000
SEED = 20261205
BRIDGE = Path(__file__).with_name("run_engine_full.mjs")
PLANT = json.loads((Path(__file__).resolve().parent.parent / "demo-plant" / "plant.json").read_text(encoding="utf-8"))["items"]
ITEM_KEYS = ("operatingPressureMax", "alarmHigh", "tripHighHigh", "designPressure")
TO_UNIT = {"barg": lambda b: b, "kPag": lambda b: b * 100, "psig": lambda b: b * 14.503773773020923, "bara": lambda b: b + 1.01325, "psia": lambda b: (b + 1.01325) * 14.503773773020923}


def _m(value, unit, source="USER"):
    return {"value": value, "unit": unit, "source": source}


def _scale(plant: list[dict], tag: str) -> float:
    """A typical pressure (barg) for the asset, to draw proposals around."""
    item = next(e for e in plant if e["tag"] == tag)
    d = item.get("design", {})
    for k in ("setPressure", "designPressure", "alarmHigh", "operatingPressureMax"):
        if k in d:
            return d[k]["value"]
    return 8.0


def _value(rng: random.Random, plant: list[dict], tag: str) -> float:
    base = _scale(plant, tag)
    roll = rng.random()
    if roll < 0.15:  # land exactly on a value already on record: equal pairs
        item = next(e for e in plant if e["tag"] == tag)
        psv = (item.get("reliefBasis") or {}).get("psvTag")
        pool = [v["value"] for v in item.get("design", {}).values() if isinstance(v, dict) and v.get("unit") == "barg"]
        pool += [v["value"] for e in plant if e["tag"] == psv for v in e.get("design", {}).values() if isinstance(v, dict) and v.get("unit") == "barg"]
        if pool:
            return rng.choice(pool)
    return round(base * rng.uniform(0.4, 1.3), rng.choice([1, 2, 3]))


def random_case(rng: random.Random, i: int) -> dict:
    plant = copy.deepcopy(PLANT)
    targets = [e for e in plant if e["kind"] in ("vessel", "exchanger", "psv")]
    targets += [e for e in plant if e["kind"] == "line" and e.get("reliefBasis")]
    targets += [e for e in plant if e["kind"] in ("transmitter", "pump")][:3]  # compared with nothing: NEEDS_DATA
    # Thin the record: values a real register may lack.
    for e in plant:
        d = e.get("design", {})
        for k in ("operatingPressureMax", "alarmHigh", "tripHighHigh"):
            if k in d and rng.random() < 0.12:
                del d[k]
        for k in ("designPressure", "setPressure"):
            if k in d and rng.random() < 0.04:
                del d[k]
        if e.get("reliefBasis") and rng.random() < 0.04:
            del e["reliefBasis"]
    if rng.random() < 0.03:  # a relief basis naming a valve that is not in the plant
        rng.choice([e for e in plant if e.get("reliefBasis")] or [{}]).setdefault("reliefBasis", {})["psvTag"] = "PSV-999"
    if rng.random() < 0.04:  # a valve that no item names
        plant.append({"tag": "PSV-998", "kind": "psv", "design": {"setPressure": _m(6.0, "barg", "DATASHEET")}})
        targets.append(plant[-1])

    asset = rng.choice(targets)
    is_psv = asset["kind"] == "psv"
    change = {"id": f"CHG-c3-{i}", "assetTag": asset["tag"], "type": "permanent", "oldSpec": {}, "newSpec": {}}
    for _ in range(rng.choice([1, 1, 1, 2])):
        right = ["setPressure"] if is_psv else list(ITEM_KEYS)
        wrong = list(ITEM_KEYS) if is_psv else ["setPressure"]
        key = rng.choice(wrong if rng.random() < 0.08 else right)
        unit = rng.choice(["barg", "barg", "barg", "kPag", "psig", "bara", "psia"])
        where = "proposedSetpoints" if rng.random() < 0.3 else "newSpec"
        change.setdefault(where, {})[key] = _m(TO_UNIT[unit](_value(rng, plant, asset["tag"])), unit)
    if rng.random() < 0.05:  # no C3 value at all: the check must not apply
        change["newSpec"] = {"material": "SS316L"}
        change.pop("proposedSetpoints", None)
    return {
        "id": f"c3-rand-{i}", "checkId": "C3",
        "config": {"g": _m(9.81, "m/s2"), "estimateBand": 0.1},
        "plant": plant, "change": change,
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
        except Rejected as err:
            if not ts.get("rejected"):
                bad.append((c["id"], "python rejected", str(err), ts.get("status")))
            continue
        if ts.get("rejected"):
            bad.append((c["id"], "engine rejected", ts["message"], None if py is None else py.status))
            continue
        if py is None or ts.get("missing"):
            if not (py is None and ts.get("missing")):
                bad.append((c["id"], "applies?", py is not None, not ts.get("missing")))
            continue
        arithmetic = "\n".join(ts["arithmetic"])
        lost = [p.phrase() for p in py.broken if p.phrase() not in arithmetic]
        if py.status != ts["status"] or lost:
            bad.append((c["id"], py.status, ts["status"], lost, py.lines, ts["arithmetic"]))
        elif py.status == "PASS" and pass_notes(py) != engine_notes(ts["notes"]):
            bad.append((c["id"], "notes", pass_notes(py), ts["notes"]))
    return bad


ABSENT = re.compile(r"^(\S+): not on record, taken as absent: (.*?)\. If the item has one, add it\.$")
NO_RELIEF = re.compile(r"^(\S+) has no relief device on record")


def pass_notes(py) -> tuple:
    """What a PASS must tell the reader: absent layers per item, items with no relief device, 90% notes."""
    absent = {i.tag: frozenset(LABEL[k] for k in i.absent) for i in py.items if i.absent}
    return absent, frozenset(i.tag for i in py.items if not i.relief), sum(i.simmer for i in py.items)


def engine_notes(notes: list[str]) -> tuple:
    absent, no_relief, simmer, other = {}, set(), 0, []
    for n in notes:
        if m := ABSENT.match(n):
            absent[m[1]] = frozenset(m[2].split(", "))
        elif m := NO_RELIEF.match(n):
            no_relief.add(m[1])
        elif "90%" in n:
            simmer += 1
        else:
            other.append(n)
    return absent, frozenset(no_relief), simmer, *other


needs_node = pytest.mark.skipif(NODE is None, reason="needs Node 22.6+ on PATH")


@needs_node
def test_engine_and_verifier_agree_on_random_setpoint_changes_on_the_demo_plant():
    rng = random.Random(SEED)
    cases = [random_case(rng, i) for i in range(N_CASES)]
    results = [verify(c) for c in cases]
    statuses = {r.status for r in results if r is not None}
    assert statuses == {"PASS", "BLOCK", "NEEDS_DATA"}
    assert None in results
    assert {(p.low, p.high) for r in results if r for p in r.broken} >= {
        (a, b) for i, a in enumerate(ORDER) for b in ORDER[i + 1 :]
    }
    assert any(r and r.misplaced for r in results)
    bad = compare(cases)
    assert not bad, f"{len(bad)} of {len(cases)} cases disagree; first 3: {bad[:3]}"


def _gap_case(cid: str, tag: str, key: str, value: float) -> dict:
    change = {"id": cid, "assetTag": tag, "type": "permanent", "oldSpec": {}, "newSpec": {key: _m(value, "barg")}}
    return {"id": cid, "checkId": "C3", "config": {"g": _m(9.81, "m/s2"), "estimateBand": 0.1}, "plant": PLANT, "change": change}


@needs_node
def test_the_two_gaps_the_verifier_found_stay_closed():
    """None left. G1 (C3 never ran on a transmitter or a pump) was settled in C3-1.3.0: NEEDS_DATA on both.
    G2 (a pressure below absolute zero accepted) was fixed in C3-1.2.0: both reject it."""
    g1 = [_gap_case("g1-transmitter", "PT-201", "alarmHigh", 12.5), _gap_case("g1-pump", "P-101", "designPressure", 5.0)]
    g2 = [_gap_case("g2-vacuum", "V-201", "operatingPressureMax", -3.0)]
    ts = engine(g1 + g2)
    for c in g1:
        assert ts[c["id"]].get("status") == "NEEDS_DATA" and verify(c).status == "NEEDS_DATA"
    for c in g2:
        assert ts[c["id"]].get("rejected")
        with pytest.raises(Rejected):
            verify(c)
