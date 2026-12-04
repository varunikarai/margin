"""C3 properties on random setpoint arrangements (Hypothesis), straight from
the basis rules in docs/ENGINEERING-BASIS.md (C3-1.1.0).

Each case is one vessel V-1 (optionally a second, V-2, sharing its relief
valve PSV-1), with any of the five values on record or absent, and a change
that proposes one value on the vessel or on the valve. The expected order is
re-derived here from the basis table, pair by pair, not taken from c3.py.
"""

from __future__ import annotations

from hypothesis import assume, given, settings, strategies as st

from c3 import ORDER, SEVERITY, verify

ITEM_KEYS = ("operatingPressureMax", "alarmHigh", "tripHighHigh", "designPressure")
P_ATM_BAR = 1.01325


def _m(value, unit="barg", source="DATASHEET"):
    return {"value": value, "unit": unit, "source": source}


# A layer value in barg; an ordered chain is drawn by sorting, a broken one by not.
BARG = st.floats(0.5, 20.0, allow_nan=False).map(lambda x: round(x, 3))


@st.composite
def layers(draw, ordered=None, present=None):
    """Five values (barg) keyed by ORDER, some absent; `ordered` forces the chain."""
    vals = draw(st.lists(BARG, min_size=5, max_size=5, unique=True))
    if ordered is None:
        ordered = draw(st.booleans())
    if ordered:
        vals.sort()
    out = dict(zip(ORDER, vals))
    keep = present if present is not None else {k for k in ORDER if draw(st.booleans()) or k == "designPressure"}
    return {k: v for k, v in out.items() if k in keep}


def plant(v1: dict, relief=True, v2: dict | None = None) -> list[dict]:
    items = []
    for tag, vals in (("V-1", v1), ("V-2", v2)):
        if vals is None:
            continue
        item = {"tag": tag, "kind": "vessel", "design": {k: _m(vals[k]) for k in ITEM_KEYS if k in vals}}
        if relief:
            item["reliefBasis"] = {"psvTag": "PSV-1", "scenariosCovered": ["fire"]}
        items.append(item)
    set_p = v1.get("setPressure")
    items.append({"tag": "PSV-1", "kind": "psv", "design": {} if set_p is None else {"setPressure": _m(set_p)}})
    return items


def change(asset: str, key: str, value_barg: float, unit="barg", where="newSpec") -> dict:
    value = {"barg": value_barg, "kPag": value_barg * 100, "psig": value_barg * 14.503773773, "bara": value_barg + P_ATM_BAR}[unit]
    ch = {"id": "CHG-1", "assetTag": asset, "type": "permanent", "oldSpec": {}, "newSpec": {}}
    ch.setdefault(where, {})[key] = _m(value, unit, "USER")
    return ch


def case(plant_: list[dict], change_: dict) -> dict:
    return {"plant": plant_, "change": change_, "config": {"g": _m(9.81, "m/s2", "USER"), "estimateBand": 0.1}}


def broken_pairs(vals: dict) -> set[tuple[str, str]]:
    """Every pair, in ORDER, that breaks the basis rule (set <= design, all else <)."""
    present = [k for k in ORDER if k in vals]
    out = set()
    for i, lo in enumerate(present):
        for hi in present[i + 1 :]:
            a, b = vals[lo], vals[hi]
            if (lo, hi) == ("setPressure", "designPressure"):
                ok = a <= b
            else:
                ok = a < b
            if not ok:
                out.add((lo, hi))
    return out


def names(result) -> set[tuple[str, str]]:
    return {(p.low, p.high) for p in result.broken}


# --- every pair, not only neighbours ------------------------------------------


@given(vals=layers())
def test_block_iff_some_pair_is_out_of_order_and_every_broken_pair_is_listed(vals):
    """Change the alarm to its own value: the record decides, pair by pair."""
    assume("alarmHigh" in vals)
    r = verify(case(plant(vals), change("V-1", "alarmHigh", vals["alarmHigh"])))
    want = broken_pairs(vals)
    assert names(r) == want
    assert (r.status == "BLOCK") == bool(want)


@given(alarm=BARG, frac=st.floats(0.1, 0.99))
def test_alarm_is_compared_with_the_relief_set_when_there_is_no_trip(alarm, frac):
    vals = {"alarmHigh": alarm, "setPressure": alarm * frac, "designPressure": alarm + 10}
    r = verify(case(plant(vals), change("V-1", "alarmHigh", alarm)))
    assert r.status == "BLOCK"
    assert ("alarmHigh", "setPressure") in names(r)


@given(op=BARG, frac=st.floats(0.1, 0.99))
def test_operating_max_is_compared_with_design_when_nothing_lies_between(op, frac):
    vals = {"operatingPressureMax": op, "designPressure": op * frac}
    r = verify(case(plant(vals, relief=False), change("V-1", "operatingPressureMax", op)))
    assert r.status == "BLOCK"
    assert names(r) == {("operatingPressureMax", "designPressure")}


# --- absent layers are notes; design and a named PSV's set are required --------


@given(vals=layers(ordered=True, present=set(ORDER)), drop=st.sets(st.sampled_from(["operatingPressureMax", "tripHighHigh"])))
def test_an_absent_layer_is_noted_not_failed(vals, drop):
    """Alarm proposed equal to the record; absent op or trip each add one note, status stays PASS."""
    full = verify(case(plant(vals), change("V-1", "alarmHigh", vals["alarmHigh"])))
    part = {k: v for k, v in vals.items() if k not in drop}
    r = verify(case(plant(part), change("V-1", "alarmHigh", vals["alarmHigh"])))
    assert full.status == r.status == "PASS"
    simmer = [n for n in full.notes if "90%" in n]
    assert len(r.notes) == len(full.notes) - len(simmer) * ("operatingPressureMax" in drop) + len(drop)


@given(vals=layers(ordered=True, present={"alarmHigh", "designPressure"}))
def test_no_relief_device_is_a_note_not_needs_data(vals):
    r = verify(case(plant(vals, relief=False), change("V-1", "alarmHigh", vals["alarmHigh"])))
    assert r.status == "PASS"
    assert any("no relief device" in n for n in r.notes)


@given(vals=layers(ordered=True))
def test_missing_design_pressure_is_needs_data_when_the_order_holds(vals):
    vals = {k: v for k, v in vals.items() if k != "designPressure"}
    vals["alarmHigh"] = vals.get("alarmHigh", 0.25)
    assume(not broken_pairs(vals))
    r = verify(case(plant(vals), change("V-1", "alarmHigh", vals["alarmHigh"])))
    assert r.status == "NEEDS_DATA"


@given(vals=layers(ordered=True))
def test_a_named_psv_without_a_set_pressure_is_needs_data_when_the_order_holds(vals):
    vals = {k: v for k, v in vals.items() if k != "setPressure"}
    r = verify(case(plant(vals), change("V-1", "designPressure", vals["designPressure"])))
    assert r.status == "NEEDS_DATA"


@given(vals=layers(ordered=False), missing=st.sampled_from(["designPressure", "setPressure"]))
def test_a_broken_order_blocks_even_when_required_data_is_missing(vals, missing):
    vals = {k: v for k, v in vals.items() if k != missing}
    assume(broken_pairs(vals))
    key = next(k for k in ITEM_KEYS if k in vals)
    r = verify(case(plant(vals), change("V-1", key, vals[key])))
    assert r.status == "BLOCK"


# --- 90% of set is a note, never a BLOCK ---------------------------------------


@given(set_p=st.floats(2, 20), frac=st.floats(0.5, 0.98))
def test_operating_above_90_percent_of_set_is_a_note_only(set_p, frac):
    op = set_p * frac
    a, t = op + (set_p - op) / 3, op + 2 * (set_p - op) / 3
    vals = {"operatingPressureMax": op, "alarmHigh": a, "tripHighHigh": t, "setPressure": set_p, "designPressure": set_p}
    assume(not broken_pairs(vals) and abs(frac - 0.9) > 1e-6)
    r = verify(case(plant(vals), change("V-1", "operatingPressureMax", op)))
    assert r.status == "PASS"
    assert any("90%" in n for n in r.notes) == (frac > 0.9)


# --- a value on the wrong item is NEEDS_DATA unless the record already blocks ---


@given(vals=layers(), wrong=BARG)
def test_a_set_pressure_proposed_on_the_vessel_is_not_compared_and_never_passes(vals, wrong):
    r = verify(case(plant(vals), change("V-1", "setPressure", wrong)))
    assert r.status == ("BLOCK" if broken_pairs(vals) else "NEEDS_DATA")
    assert names(r) == broken_pairs(vals)  # the 'wrong' value is in no pair


@given(vals=layers(), key=st.sampled_from(ITEM_KEYS), wrong=BARG)
def test_an_item_value_proposed_on_the_psv_is_not_compared_and_never_passes(vals, key, wrong):
    r = verify(case(plant(vals), change("PSV-1", key, wrong)))
    assert r.status == ("BLOCK" if broken_pairs(vals) else "NEEDS_DATA")
    assert names(r) == broken_pairs(vals)


# --- a PSV change: every item that names it, the worst decides ------------------


@given(v1=layers(present=set(ORDER)), v2=layers(present=set(ITEM_KEYS)), new_set=BARG)
def test_a_psv_change_checks_every_protected_item_and_the_worst_decides(v1, v2, new_set):
    both = verify(case(plant(v1, v2=v2), change("PSV-1", "setPressure", new_set)))
    alone = [verify(case(plant(v), change("PSV-1", "setPressure", new_set))) for v in (v1, {**v2, "setPressure": v1["setPressure"]})]
    assert [i.tag for i in both.items] == ["V-1", "V-2"]
    assert [i.status for i in both.items] == [a.items[0].status for a in alone]
    assert both.status == max((a.status for a in alone), key=SEVERITY.__getitem__)
    for item, v in zip(both.items, (v1, v2)):
        assert {(p.low, p.high) for p in item.broken} == broken_pairs({**v, "setPressure": new_set})


def test_a_psv_that_no_item_names_is_needs_data():
    p = [{"tag": "PSV-9", "kind": "psv", "design": {"setPressure": _m(7.0)}}]
    assert verify(case(p, change("PSV-9", "setPressure", 8.0))).status == "NEEDS_DATA"


# --- the change replaces the record; units and the 1e-9 equality ---------------


@given(vals=layers(present=set(ORDER)), key=st.sampled_from(ITEM_KEYS), new=BARG,
       unit=st.sampled_from(["barg", "kPag", "psig", "bara"]), where=st.sampled_from(["newSpec", "proposedSetpoints"]))
def test_the_proposed_value_replaces_the_record_in_any_pressure_unit(vals, key, new, unit, where):
    after = {**vals, key: new}
    assume(all(abs(after[a] - after[b]) > 1e-6 for a in after for b in after if a != b))
    r = verify(case(plant(vals), change("V-1", key, new, unit, where)))
    assert names(r) == broken_pairs(after)


@given(x=BARG, nudge=st.sampled_from([0.0, 1e-12, -1e-12]))
def test_values_within_one_part_in_a_billion_count_as_equal(x, nudge):
    # alarm == trip breaks the strict order; set == design satisfies set <= design.
    vals = {"alarmHigh": x, "tripHighHigh": x * (1 + nudge), "setPressure": x + 5, "designPressure": (x + 5) * (1 + nudge)}
    r = verify(case(plant(vals), change("V-1", "alarmHigh", x)))
    assert names(r) == {("alarmHigh", "tripHighHigh")}


@settings(max_examples=50)
@given(vals=layers(present=set(ORDER)))
def test_a_change_that_sets_none_of_the_five_values_does_not_apply(vals):
    ch = {"id": "CHG-1", "assetTag": "V-1", "type": "permanent", "oldSpec": {}, "newSpec": {"material": "SS316"}}
    assert verify(case(plant(vals), ch)) is None
