"""C6 differential test: the TypeScript engine and the Python verifier must
agree on thousands of random closed-in lines.

Seeded, so a failure is reproducible. Needs Node 22.6+; skipped without it.
Compares whether the check applies, rejection of invalid input, the status,
the estimate flag and the outputs pressureRise (bar) and finalPressure (barg)
to one part in 10^9. Cases cover every rule row: lines that cannot be closed
in or say nothing, thermal relief in several spellings with and without its
PSV, each input missing, inputs set by the change, mixed units, no warming
and cooling, design pressure sitting on p_final, negative beta, kappa or
bulk modulus at or below zero, exchanger shells (C6-1.3.0), and changes that
set no C6 input or are on another kind of item.
"""

from __future__ import annotations

import copy
import json
import random
import subprocess
from pathlib import Path

import pytest

from c6 import Rejected, verify
from test_c2_differential import NODE

N_CASES = 3000
SEED = 20261205
BRIDGE = Path(__file__).with_name("run_engine_full.mjs")
CONFIG = {"g": {"value": 9.81, "unit": "m/s2", "source": "USER"}, "estimateBand": 0.1}
INPUTS = ["blockedInPressure", "blockedInTemperature", "maxTemperature",
          "thermalExpansionCoeff", "compressibility", "designPressure"]
SPELLINGS = ["thermal expansion", "Thermal Expansion", "Thermal  Expansion", " THERMAL\texpansion ",
             "thermal-expansion", "thermalexpansion", "thermal expansion of L-1", "fire", "blocked outlet: P-1"]


def q(value, unit, source="DATASHEET"):
    return {"value": value, "unit": unit, "source": source}


def pressure(rng, barg):
    unit = rng.choice(["barg", "barg", "kPag", "psig"])
    return q({"barg": barg, "kPag": barg * 100, "psig": barg * 14.503773773020923}[unit], unit)


def temperature(rng, c):
    unit = rng.choice(["degC", "degC", "K"])   # the engine has no degF (see KNOWN_GAPS)
    return q({"degC": c, "K": c + 273.15}[unit], unit)


def random_case(rng: random.Random, i: int) -> dict:
    p = rng.choice([0.0, 3.0, rng.uniform(0, 40)])
    tb = rng.uniform(5, 80)
    roll = rng.random()
    tmax = tb if roll < 0.1 else tb - rng.uniform(0, 15) if roll < 0.2 else tb + rng.choice([0.1, 5.0, rng.uniform(0, 30)])
    beta = rng.choice([3.03e-4, rng.uniform(1e-5, 1.5e-3)])
    kappa = rng.choice([4.48e-10, rng.uniform(2e-10, 2e-9)])
    if rng.random() < 0.03:
        beta = rng.choice([-1e-5, -2e-4])   # zero is gap G1
    if rng.random() < 0.03:
        kappa = rng.choice([0.0, -4e-10])
    final = p + beta / max(kappa, 1e-30) * max(tmax - tb, 0) / 1e5
    dp = rng.choice([10.0, rng.uniform(0.5, 80), final, final * (1 + 0.5e-9), final * (1 + 2e-9), p])
    if dp <= 0:
        dp = 1.0
    src = "ESTIMATE" if rng.random() < 0.1 else "DATASHEET"
    d = {
        "blockedInPressure": pressure(rng, p), "blockedInTemperature": temperature(rng, tb),
        "maxTemperature": temperature(rng, tmax), "thermalExpansionCoeff": q(beta, "1/K", src),
        "compressibility": q(kappa, "1/Pa"), "designPressure": pressure(rng, dp),
    }
    if rng.random() < 0.15:
        k = d.pop("compressibility")["value"]
        d["bulkModulus"] = q(1 / k / 1e6, "MPa") if k > 0 else q(rng.choice([0.0, -2000.0]), "MPa")
    roll = rng.random()
    if roll < 0.8:
        d["canBeBlockedIn"] = True
    elif roll < 0.9:
        d["canBeBlockedIn"] = False
    for name in INPUTS:
        if rng.random() < 0.04:
            d.pop(name, None)

    line = {"tag": "L-1", "kind": rng.choice(["line"] * 17 + ["exchanger"] * 2 + ["vessel"]) if rng.random() < 0.95 else rng.choice(["vessel", "pump"]), "design": d}
    plant = [line]
    if rng.random() < 0.3:
        line["reliefBasis"] = {"psvTag": "TRV-1", "scenariosCovered": rng.sample(SPELLINGS, rng.randint(1, 2))}
        if rng.random() < 0.8:
            plant.append({"tag": "TRV-1", "kind": "psv", "design": {"setPressure": q(10.0, "barg")}})

    # The change: move some inputs into newSpec, sometimes with a different value.
    new = {}
    for name in list(d):
        if rng.random() < 0.25:
            new[name] = d[name] if rng.random() < 0.5 else (
                not d[name] if name == "canBeBlockedIn" else dict(d[name], value=d[name]["value"] * rng.uniform(0.8, 1.2), source="USER"))
            if rng.random() < 0.2:
                d.pop(name)
    if not new and rng.random() < 0.9:
        new["maxTemperature"] = d.get("maxTemperature") or temperature(rng, tmax)
    if rng.random() < 0.05:
        new = {"material": "SS316"}
    old = {k: d[k] for k in new if k in d and rng.random() < 0.5}
    change = {"id": f"CHG-{i}", "assetTag": "L-1", "type": rng.choice(["permanent", "temporary"]),
              "oldSpec": old, "newSpec": new}
    if change["type"] == "temporary":
        change["expiry"] = "2027-01-31"
    return {"id": f"c6-rand-{i}", "checkId": "C6", "plant": plant, "change": change,
            "config": dict(CONFIG, now="2026-12-05T00:00:00.000Z")}


def engine(cases: list[dict]) -> dict:
    proc = subprocess.run(
        [NODE, "--experimental-strip-types", "--no-warnings", str(BRIDGE)],
        input=json.dumps(cases), capture_output=True, text=True, check=True,
    )
    return {r["id"]: r for r in json.loads(proc.stdout)}


def _close(a: float, b: float) -> bool:
    return abs(a - b) <= 1e-9 * max(abs(a), abs(b), 1e-6)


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
        if py is None or ts.get("missing"):
            if (py is None) != bool(ts.get("missing")):
                bad.append((c["id"], "applies", py, ts.get("status")))
            continue
        if ts.get("rejected"):
            bad.append((c["id"], "engine rejected", py.status, ts.get("message")))
            continue
        if py.status != ts["status"]:
            bad.append((c["id"], "status", py.status, py.reason, ts["status"], ts["arithmetic"]))
            continue
        if py.estimate != ts["estimate"]:
            bad.append((c["id"], "estimate", py.estimate, ts["estimate"]))
            continue
        outs = ts.get("outputs") or {}
        if py.reason == "thermal relief carries the case":
            # The engine shows dp in its arithmetic here, not as an output, and
            # only when the closed-in pressure is known and the line warms; the
            # verifier shows it whenever beta, kappa and both temperatures are.
            shown = [a for a in ts["arithmetic"] if "Δp" in a]
            if shown and (py.pressure_rise_bar is None or f"= {py.pressure_rise_bar:.2f} bar" not in shown[0]):
                bad.append((c["id"], "relief dp", py.pressure_rise_bar, shown))
            continue
        for name, mine in (("pressureRise", py.pressure_rise_bar), ("finalPressure", py.final_pressure_barg)):
            theirs = outs.get(name)
            if mine is None or theirs is None:
                if py.status != "NEEDS_DATA" and (mine is None) != (theirs is None):
                    bad.append((c["id"], f"{name} shown", mine, theirs, py.reason))
                continue
            if not _close(mine, theirs["value"]):
                bad.append((c["id"], name, mine, theirs["value"]))
    return bad


needs_node = pytest.mark.skipif(NODE is None, reason="needs Node 22.6+ on PATH")


@needs_node
def test_engine_and_verifier_agree_on_random_closed_in_lines():
    rng = random.Random(SEED)
    cases = [random_case(rng, i) for i in range(N_CASES)]
    reasons = set()
    for c in cases:
        try:
            r = verify(c)
        except Rejected:
            reasons.add("rejected")
            continue
        reasons.add("not applicable" if r is None else r.reason)
    assert reasons >= {"rejected", "not applicable", "nothing to trap", "not recorded whether it can be closed in",
                       "thermal relief carries the case", "input missing", "can exceed design pressure",
                       "closed in at or above its design pressure", "below design pressure", "does not warm"}
    bad = compare(cases)
    assert not bad, f"{len(bad)} of {len(cases)} cases disagree; first 3: {bad[:3]}"


def _probe(i: int, d: dict, new: dict, relief: bool = False) -> dict:
    line = {"tag": "L-1", "kind": "line", "design": d}
    plant = [line]
    if relief:
        plant.append({"tag": "TRV-1", "kind": "psv", "design": {}})
    change = {"id": f"CHG-g{i}", "assetTag": "L-1", "type": "permanent", "oldSpec": {}, "newSpec": new}
    return {"id": f"c6-gap-{i}", "checkId": "C6", "plant": plant, "change": change, "config": CONFIG}


def _l101(**over) -> dict:
    d = {"canBeBlockedIn": True, "blockedInPressure": q(3.0, "barg"), "blockedInTemperature": q(25, "degC"),
         "maxTemperature": q(30, "degC"), "thermalExpansionCoeff": q(3.03e-4, "1/K"),
         "compressibility": q(4.48e-10, "1/Pa"), "designPressure": q(10.0, "barg")}
    d.update(over)
    return d


# The gaps this test found on 2026-12-05, all settled by 2026-12-12 (C6-1.3.0).
# Each case must now agree, on the result named.
_TRV = {"psvTag": "TRV-1", "scenariosCovered": ["thermal expansion"]}


def _loses_relief() -> dict:
    """The record's thermal relief, taken away by the change: C6 must run, and block."""
    c = _probe(5, _l101(), {"reliefBasis": {"psvTag": "TRV-1", "scenariosCovered": ["fire"]}}, relief=True)
    c["plant"][0]["reliefBasis"] = _TRV
    return c


SETTLED_GAPS = {
    # G1: the basis rejected only a negative beta, the engine zero too. The basis now says zero as well.
    "G1 zero beta": (_probe(1, _l101(thermalExpansionCoeff=q(0.0, "1/K")), {"canBeBlockedIn": True}),
                     "rejected"),
    # G2 (a changed bulk modulus ignored) fixed in C6-1.2.0; vector c6-010.
    # G3: a change to the relief basis alone did not run C6, so one that removed thermal relief was never checked.
    "G3 relief basis added": (_probe(3, _l101(), {"reliefBasis": _TRV}, relief=True), "PASS"),
    "G3 relief basis removed": (_loses_relief(), "BLOCK"),
    # G4: the engine had no degF.
    "G4 degF": (_probe(4, _l101(maxTemperature=q(86.0, "degF")), {"canBeBlockedIn": True}), "BLOCK"),
}


@needs_node
def test_the_gaps_the_verifier_found_stay_closed():
    ts_all = engine([c for c, _ in SETTLED_GAPS.values()])
    for name, (c, want) in SETTLED_GAPS.items():
        try:
            py = verify(c).status
        except Rejected:
            py = "rejected"
        ts = ts_all[c["id"]]
        got_ts = "rejected" if ts.get("rejected") else "missing" if ts.get("missing") else ts["status"]
        assert (py, got_ts) == (want, want), (name, py, ts)


N_BELOW = 800
SEED_BELOW = 20261207
BELOW_FIELDS = {   # field: (unit choices with scale, value under absolute zero, a plant value)
    "blockedInPressure": ("pressure", lambda rng: rng.choice([-1.0133, rng.uniform(-30, -1.0133)]), lambda rng: rng.uniform(0, 20)),
    "designPressure": ("pressure", lambda rng: rng.choice([-1.0133, rng.uniform(-30, -1.0133)]), lambda rng: rng.uniform(5, 60)),
    "blockedInTemperature": ("temperature", lambda rng: rng.choice([-273.15, rng.uniform(-500, -273.15)]), lambda rng: rng.uniform(5, 80)),
    "maxTemperature": ("temperature", lambda rng: rng.choice([-273.15, rng.uniform(-500, -273.15)]), lambda rng: rng.uniform(5, 110)),
}


def with_value(case: dict, name: str, field: str, value: float, kind: str, rng_state: random.Random, in_change: bool) -> dict:
    """A copy of the case with one input set, in the change or on the line, in a random unit."""
    case = copy.deepcopy(case)
    case["id"] = name
    spec = pressure(rng_state, value) if kind == "pressure" else temperature(rng_state, value)
    line = case["plant"][0]
    new = case["change"]["newSpec"]
    # A design pressure set by the change is also read by C3, whose own refusal (C3-1.2.0) rejects the whole
    # evaluation, so a design pressure under absolute zero goes on the record, with the change not setting it.
    if in_change and field != "designPressure":
        new[field] = spec
    else:
        new.pop(field, None)
        line["design"][field] = spec
        if not any(k in new for k in INPUTS):
            new["maxTemperature"] = line["design"].get("maxTemperature") or temperature(rng_state, 30.0)
    return case


@needs_node
def test_both_refuse_a_pressure_or_temperature_below_absolute_zero():
    """PR 77: a blocked-in or design pressure under 0 Pa absolute, or a temperature at or below 0 K, in the
    change or on the line, in any unit the engine has, once the section can be closed in.

    The same random line is run twice, with one input under absolute zero and with a plant value in its place.
    Where the second one reaches the numbers (not "cannot be closed in", not "not recorded", applies at all),
    the first must be rejected by both; where it does not, neither rejects. Both sets must agree throughout.
    """
    rng = random.Random(SEED_BELOW)
    below, ok = [], []
    for i in range(N_BELOW):
        base = random_case(rng, i)
        field = rng.choice(sorted(BELOW_FIELDS))
        kind, bad, fine = BELOW_FIELDS[field]
        in_change = rng.random() < 0.5
        spill = random.Random(rng.random())
        below.append(with_value(base, f"c6-below-{i}", field, bad(rng), kind, spill, in_change))
        spill = random.Random(spill.random())
        ok.append(with_value(base, f"c6-ok-{i}", field, fine(rng), kind, spill, in_change))
    assert not compare(below), compare(below)[:3]
    assert not compare(ok), compare(ok)[:3]
    reached = 0
    for b, o in zip(below, ok):
        try:
            r = verify(o)
        except Rejected:
            continue                                    # rejected for another reason (beta or kappa)
        reaches_numbers = r is not None and r.reason not in ("nothing to trap", "not recorded whether it can be closed in")
        if reaches_numbers:
            reached += 1
        try:
            verify(b)
            refused = False
        except Rejected:
            refused = True
        assert refused == reaches_numbers, (b["id"], r)
    assert reached > 0.5 * N_BELOW


@needs_node
def test_both_compute_at_and_just_above_absolute_zero():
    cases = []
    for i, (field, unit, value) in enumerate([
        ("blockedInTemperature", "degC", -273.14), ("maxTemperature", "degC", -273.14), ("maxTemperature", "K", 1e-3),
        ("blockedInPressure", "barg", -1.01324), ("blockedInPressure", "kPag", -101.3), ("blockedInPressure", "barg", -1.0),
        ("designPressure", "barg", -1.01324), ("designPressure", "kPag", -101.3),
        ("blockedInPressure", "barg", -1.01325), ("blockedInPressure", "kPag", -101.325),   # exactly 0 Pa absolute
        ("designPressure", "barg", -1.01325), ("designPressure", "kPag", -101.325),
    ]):
        cases.append(_probe(100 + i, _l101(**{field: q(value, unit)}), {"canBeBlockedIn": True}))
    assert not compare(cases), compare(cases)
    assert all(not _rejects(c) for c in cases)


def _rejects(case: dict) -> bool:
    try:
        verify(case)
    except Rejected:
        return True
    return False
