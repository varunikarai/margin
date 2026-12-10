"""C1 differential test: the TypeScript engine and the Python verifier must
agree on thousands of random changes.

Seeded, so a failure is reproducible. Needs Node 22.6+ (the engine's
TypeScript is imported directly); skipped without it. Uses the same bridge as
the C2 differential, asking it for the C1 result.

The generator stays inside what the basis decides. Cases where the basis is
silent are exercised in a separate test that passes only if every
disagreement is one of the known gaps G1 and G2 (see c1.py); a new kind of
disagreement fails it.
"""

from __future__ import annotations

import json
import random
import subprocess

import pytest

from c1 import Rejected, verify
from test_c2_differential import BRIDGE, NODE

N_CASES = 3000
SEED = 20261204

# Units both unit systems know (the engine has no cm, for one).
LENGTH_UNITS = [("mm", 1.0), ("m", 1e-3), ("in", 1 / 25.4), ("ft", 1 / 304.8)]
PRESSURE_UNITS = [("barg", 1.0), ("kPag", 100.0), ("psig", 14.503773773)]
TEXT_FIELDS = ["sealPartNumber", "sealMaterial", "bearingType", "casingMaterial"]


def _m(value, unit, source="DATASHEET"):
    return {"value": value, "unit": unit, "source": source}


def _pick_old(rng, design, old_spec, name, value):
    """Put the old value in oldSpec, in design data, or in both (C1-1.1.0: the
    record decides; an oldSpec that disagrees with it is NEEDS_DATA)."""
    where = rng.random()
    if where < 0.4:
        old_spec[name] = value
    elif where < 0.8:
        design[name] = value
    elif where < 0.9:
        old_spec[name] = value
        design[name] = value
    else:
        old_spec[name] = value
        design[name] = "stale design value" if isinstance(value, str) else _m(value["value"] * 3, value["unit"])


def random_case(rng: random.Random, i: int, silent: bool = False) -> dict:
    design: dict = {}
    old_spec: dict = {}
    new_spec: dict = {}

    if rng.random() < 0.7:
        d = rng.uniform(100, 500)
        _pick_old(rng, design, old_spec, "impellerDiameter", _m(d, "mm", "VENDOR"))
        unit, k = rng.choice(LENGTH_UNITS)
        d_new = d if rng.random() < 0.5 else d * rng.choice([rng.uniform(0.8, 0.999), rng.uniform(1.001, 1.2)])
        new_spec["impellerDiameter"] = _m(d_new * k, unit, "USER")
    if rng.random() < 0.3:
        p = rng.uniform(5, 40)
        _pick_old(rng, design, old_spec, "casingDesignPressure", _m(p, "barg"))
        unit, k = rng.choice(PRESSURE_UNITS)
        new_spec["casingDesignPressure"] = _m((p if rng.random() < 0.6 else p * 1.1) * k, unit, "USER")
    for name in rng.sample(TEXT_FIELDS, rng.randint(0, 2)):
        old = f"{name[:3].upper()}-{rng.randint(100, 999)}"
        _pick_old(rng, design, old_spec, name, old)
        new = old if rng.random() < 0.6 else f"{name[:3].upper()}-{rng.randint(100, 999)}"
        new_spec[name] = rng.choice(["", " "]) + new + rng.choice(["", " "])

    if silent:
        # Inputs the basis does not settle: administrative names other than
        # `supplier`, a missing old value next to a difference, mixed kinds.
        roll = rng.random()
        if roll < 0.4:
            new_spec[rng.choice(["purchaseOrder", "workOrder", "notes"])] = f"X-{rng.randint(1, 99)}"
        elif roll < 0.7:
            new_spec["newFieldNobodyClassified"] = "set"
        elif roll < 0.85:
            old_spec["sealPartNumber"] = _m(240, "mm")
            new_spec["sealPartNumber"] = "240 mm"
        else:
            old_spec["casingDesignPressure"] = _m(16, "barg")
            new_spec["casingDesignPressure"] = rng.choice([_m(16, "mm"), 16])
    elif rng.random() < 0.15:
        new_spec["unrecordedField"] = "value"          # no old value anywhere: NEEDS_DATA
    elif rng.random() < 0.05:
        new_spec[rng.choice(["constructor", "toString", "valueOf"])] = "single"   # inherited names: unknown too
    if rng.random() < 0.3:
        old_spec["supplier"] = "Acme"
        new_spec["supplier"] = rng.choice(["Acme", "Bharat Seals"])
    if not new_spec:
        new_spec["sealPartNumber"] = "JC-1"
        design["sealPartNumber"] = "JC-1"

    return {
        "id": f"c1-rand-{'s' if silent else 'd'}{i}",
        "checkId": "C1",
        "config": {"g": _m(9.81, "m/s2", "USER"), "estimateBand": 0.1},
        "plant": [{"tag": f"P-{i}", "kind": "pump", "design": design, "downstream": []}],
        "change": {
            "id": f"CHG-{i}", "assetTag": f"P-{i}",
            "type": "temporary" if rng.random() < 0.1 else "permanent",
            **({"expiry": "2099-01-01"} if rng.random() < 0.5 else {}),
            "summary": rng.choice(["like-for-like", "same as before", "upgrade"]),
            "oldSpec": old_spec, "newSpec": new_spec,
        },
    }


def basis_is_silent(case: dict) -> bool:
    """A permanent change with one field missing its old value and another
    differing, and no oldSpec disagreeing with the record (which decides)."""
    if case["change"]["type"] == "temporary":
        return False
    r = verify(case)
    return bool(r.missing_old and r.differs and not r.conflicts)


def _engine(cases: list[dict]) -> dict:
    proc = subprocess.run(
        [NODE, "--experimental-strip-types", "--no-warnings", str(BRIDGE)],
        input=json.dumps(cases), capture_output=True, text=True, check=True,
    )
    return {r["id"]: r for r in json.loads(proc.stdout)}


def _python(case: dict) -> dict:
    try:
        r = verify(case)
    except Rejected:
        return {"rejected": True}
    return {"status": r.status, "estimate": r.estimate}


def _compare(cases: list[dict]) -> list:
    engine = _engine(cases)
    bad = []
    for c in cases:
        py, ts = _python(c), engine[c["id"]]
        assert "error" not in ts, f"{c['id']}: engine crashed: {ts['error']}"
        if ts.get("missing"):
            bad.append((c["id"], "C1 did not run", py))
        elif py.get("rejected") or ts.get("rejected"):
            if py.get("rejected") != ts.get("rejected"):
                bad.append((c["id"], "rejected", py, ts))
        elif (py["status"], py["estimate"]) != (ts["status"], ts["estimate"]):
            bad.append((c["id"], py, {"status": ts["status"], "estimate": ts["estimate"]}, c["change"]))
    return bad


needs_node = pytest.mark.skipif(NODE is None, reason="needs Node 22.6+ on PATH")


@needs_node
def test_engine_and_verifier_agree_where_the_basis_decides():
    rng = random.Random(SEED)
    cases = [c for c in (random_case(rng, i) for i in range(N_CASES)) if not basis_is_silent(c)]
    assert len(cases) > 0.9 * N_CASES
    statuses = {_python(c).get("status") for c in cases}
    assert {"PASS", "NEEDS_MOC", "NEEDS_DATA"} <= statuses, "generator does not reach every C1 status"
    results = [verify(c) for c in cases]
    assert sum(bool(r.conflicts) for r in results) > 100, "generator rarely puts a disagreeing oldSpec"
    assert sum(bool(r.user_given) for r in results) > 100, "generator rarely leaves oldSpec to fill a gap"
    bad = _compare(cases)
    print(f"C1 differential: {len(cases) - len(bad)}/{len(cases)} agree, "
          f"{sum(bool(r.conflicts) for r in results)} with an oldSpec that disagrees with the record")
    assert not bad, f"{len(bad)} of {len(cases)} cases disagree; first 3: {bad[:3]}"


# Field names the engine treats as administrative that the basis does not list (G1).
ENGINE_ONLY_ADMINISTRATIVE = {"workOrder", "notes"}


def known_gap(case: dict) -> str | None:
    new_spec = case["change"]["newSpec"]
    if ENGINE_ONLY_ADMINISTRATIVE & new_spec.keys():
        return "G1"
    if basis_is_silent(case):
        return "G2"
    return None


@needs_node
def test_where_the_basis_is_silent_only_the_known_gaps_disagree():
    """Settle G1 and G2 in the basis, then fold these cases into the test above."""
    rng = random.Random(SEED + 1)
    silent = [random_case(rng, i, silent=True) for i in range(500)]
    rng = random.Random(SEED)
    silent += [c for c in (random_case(rng, i) for i in range(N_CASES)) if basis_is_silent(c)]
    bad = _compare(silent)
    gaps = {known_gap(c) for c in silent if c["id"] in {b[0] for b in bad}}
    unknown = [b for b in bad if known_gap(next(c for c in silent if c["id"] == b[0])) is None]
    assert not unknown, f"{len(unknown)} disagreements outside G1/G2; first 3: {unknown[:3]}"
    assert gaps <= {"G1", "G2"}
