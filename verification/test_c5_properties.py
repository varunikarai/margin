"""C5 properties on random relief arrangements (Hypothesis), straight from the
basis rules in docs/ENGINEERING-BASIS.md (C5-1.0.1).

Every case is a pump change with a vendor shutoff head for the new impeller,
so p_max = p_s,max + rho_max * g * H0 is known here exactly and is never an
estimate. Each downstream item's design pressure is drawn relative to p_max,
so both sides of "protection by design" are reached.
"""

from __future__ import annotations

from hypothesis import assume, given, strategies as st

import pytest

from c5 import SEVERITY, Rejected, covers_blocked_outlet, verify

G = 9.81
PUMP = "P-1"


def _m(value, unit, source="DATASHEET"):
    return {"value": value, "unit": unit, "source": source}


PUMPS = st.fixed_dictionaries({
    "ps": st.floats(0, 5),
    "rho": st.floats(600, 1200),
    "h0": st.floats(30, 200),
})

BELOW = st.floats(0.5, 0.999)   # a ratio clearly under 1
ABOVE = st.floats(1.001, 1.5)   # a ratio clearly over 1


def items(**fixed) -> st.SearchStrategy:
    """One downstream item; keyword arguments pin a field to a value or a strategy."""
    fields = {
        "dp_ratio": st.floats(0.5, 1.5),    # design pressure / p_max
        "design_known": st.booleans(),
        "relief": st.booleans(),
        "set_ratio": st.floats(0.8, 1.2),   # set pressure / design pressure
        "covered": st.booleans(),
        "cap": st.one_of(st.none(), st.floats(5, 80)),
    }
    for k, v in fixed.items():
        fields[k] = v if isinstance(v, st.SearchStrategy) else st.just(v)
    return st.fixed_dictionaries(fields)


ITEMS = items()

FLOWS = st.one_of(st.none(), st.floats(5, 80))


def p_max_barg(pump: dict) -> float:
    return pump["ps"] + pump["rho"] * G * pump["h0"] / 1e5


def case(pump: dict, items: list[dict], flow: float | None, wording: str = "blocked outlet: P-1") -> dict:
    p = p_max_barg(pump)
    plant, downstream = [], []
    for k, it in enumerate(items):
        tag, psv = f"E-{k}", f"PSV-{k}"
        dp = it["dp_ratio"] * p
        item = {"tag": tag, "kind": "exchanger", "design": {}}
        if it["design_known"]:
            item["design"]["designPressure"] = _m(dp, "barg")
        if it["relief"]:
            item["reliefBasis"] = {"psvTag": psv, "scenariosCovered": ["fire"] + ([wording] if it["covered"] else [])}
            psv_design = {"setPressure": _m(dp * it["set_ratio"], "barg")}
            if it["cap"] is not None:
                psv_design["ratedCapacity"] = _m(it["cap"], "m3/h")
            plant.append({"tag": psv, "kind": "psv", "design": psv_design})
        plant.append(item)
        downstream.append(tag)
    design = {
        "suctionPressureMax": _m(pump["ps"], "barg"),
        "densityMax": _m(pump["rho"], "kg/m3"),
        "shutoffHead": _m(pump["h0"] * 0.8, "m", "VENDOR"),
        "impellerDiameter": _m(240, "mm", "VENDOR"),
        "impellerDiameterMaxForCasing": _m(300, "mm", "VENDOR"),
        "speed": _m(2950, "rpm", "VENDOR"),
    }
    new = {"impellerDiameter": _m(260, "mm", "USER"), "shutoffHead": _m(pump["h0"], "m", "VENDOR")}
    if flow is not None:
        new["flowAtRelievingPressure"] = _m(flow, "m3/h", "VENDOR")
    return {
        "config": {"g": _m(G, "m/s2", "USER"), "estimateBand": 0.1},
        "plant": [{"tag": PUMP, "kind": "pump", "design": design, "downstream": downstream}, *plant],
        "change": {"id": "C", "assetTag": PUMP, "type": "permanent",
                   "oldSpec": {"impellerDiameter": _m(240, "mm", "VENDOR")}, "newSpec": new},
    }


def worse_or_equal(a: str, b: str) -> bool:
    return SEVERITY[a] >= SEVERITY[b]


def clear_of(ratio: float) -> bool:
    """True when the design pressure is clearly on one side of p_max, away from the 1e-9 band."""
    return abs(ratio - 1) > 1e-6


@given(pump=PUMPS, items=st.lists(ITEMS, min_size=1, max_size=4), flow=FLOWS)
def test_p_max_is_never_an_estimate_with_a_vendor_head(pump, items, flow):
    r = verify(case(pump, items, flow))
    assert r.estimate is False
    assert abs(r.p_max_barg - p_max_barg(pump)) <= 1e-9 * max(1.0, p_max_barg(pump))


@given(pump=PUMPS, items=st.lists(ITEMS, min_size=1, max_size=4), flow=FLOWS)
def test_a_pass_means_every_item_is_protected_by_design_or_by_a_relief_valve_that_covers_it(pump, items, flow):
    for it in items:
        assume(clear_of(it["dp_ratio"]) and clear_of(it["set_ratio"]))
    r = verify(case(pump, items, flow))
    if r.status != "PASS":
        return
    for it in items:
        assert it["design_known"]
        if it["dp_ratio"] > 1:
            continue  # p_max below design pressure: protection by design
        assert it["relief"] and it["covered"]
        assert it["set_ratio"] < 1
        assert it["cap"] is not None and flow is not None and flow <= it["cap"]


@given(pump=PUMPS, protected=st.lists(items(design_known=True, dp_ratio=ABOVE), min_size=1, max_size=4), flow=FLOWS)
def test_items_whose_design_pressure_p_max_cannot_reach_pass_whatever_their_relief_data(pump, protected, flow):
    assert verify(case(pump, protected, flow)).status == "PASS"


@given(pump=PUMPS, it=items(design_known=True, relief=False, dp_ratio=BELOW), flow=FLOWS)
def test_p_max_at_or_above_design_with_no_relief_device_is_a_block(pump, it, flow):
    assert verify(case(pump, [it], flow)).status == "BLOCK"


@given(pump=PUMPS, it=items(design_known=False), flow=FLOWS)
def test_a_missing_design_pressure_is_never_a_pass(pump, it, flow):
    assert verify(case(pump, [it], flow)).status == "NEEDS_DATA"


@given(pump=PUMPS, it=items(design_known=True, relief=True, dp_ratio=BELOW, set_ratio=ABOVE), flow=FLOWS)
def test_a_relief_valve_set_above_design_pressure_is_a_block_once_p_max_reaches_design(pump, it, flow):
    assert verify(case(pump, [it], flow)).status == "BLOCK"


@given(pump=PUMPS, it=items(design_known=True, relief=True, covered=True, dp_ratio=BELOW, set_ratio=BELOW, cap=st.floats(5, 80)),
       ratio=st.one_of(st.floats(0.2, 0.999), st.floats(1.001, 3.0)))
def test_a_covering_relief_valve_passes_exactly_when_its_capacity_takes_the_pump_flow(pump, it, ratio):
    uncovered = verify(case(pump, [dict(it, covered=False)], it["cap"] * 0.5))
    assert uncovered.status == "BLOCK"  # a valve not sized for this pump's blocked outlet does not protect
    r = verify(case(pump, [it], it["cap"] * ratio))
    assert r.status == ("PASS" if ratio < 1 else "BLOCK")
    assert verify(case(pump, [it], None)).status == "NEEDS_DATA"


@given(pump=PUMPS, items=st.lists(ITEMS, min_size=1, max_size=4), flow=FLOWS, extra=st.floats(0, 100))
def test_more_relief_capacity_never_makes_the_verdict_worse(pump, items, flow, extra):
    before = verify(case(pump, items, flow)).status
    bigger = [dict(it, cap=None if it["cap"] is None else it["cap"] + extra) for it in items]
    assert worse_or_equal(before, verify(case(pump, bigger, flow)).status)


@given(pump=PUMPS, items=st.lists(ITEMS, min_size=1, max_size=4), flow=st.floats(5, 80), extra=st.floats(0, 100))
def test_more_pump_flow_at_relieving_pressure_never_makes_the_verdict_better(pump, items, flow, extra):
    before = verify(case(pump, items, flow)).status
    assert worse_or_equal(verify(case(pump, items, flow + extra)).status, before)


@given(pump=PUMPS, items=st.lists(ITEMS, min_size=1, max_size=4), flow=FLOWS)
def test_listing_the_blocked_outlet_scenario_never_makes_the_verdict_worse(pump, items, flow):
    before = verify(case(pump, items, flow)).status
    covered = [dict(it, covered=True) for it in items]
    assert worse_or_equal(before, verify(case(pump, covered, flow)).status)


@given(pump=PUMPS, items=st.lists(ITEMS, min_size=1, max_size=4), flow=FLOWS)
def test_the_worst_item_decides(pump, items, flow):
    whole = verify(case(pump, items, flow)).status
    alone = [verify(case(pump, [it], flow)).status for it in items]
    assert whole == max(alone, key=SEVERITY.__getitem__)


SPACES = st.text(alphabet=" \t", max_size=3)


@given(a=SPACES, b=SPACES, c=SPACES, upper=st.booleans())
def test_the_scenario_matches_ignoring_case_and_whitespace(a, b, c, upper):
    words = f"{a}blocked{b}outlet{c}:{a}{PUMP}{c}"
    assert covers_blocked_outlet([words.upper() if upper else words], PUMP)
    assert not covers_blocked_outlet(["blocked outlet"], PUMP)
    assert not covers_blocked_outlet(["blocked outlet: P-2"], PUMP)


# Non-positive flow and capacity (C5-1.0.1) -----------------------------------

COVERING = items(design_known=True, relief=True, covered=True, dp_ratio=BELOW, set_ratio=BELOW, cap=st.floats(5, 80))


@given(pump=PUMPS, it=COVERING, flow=st.floats(-1000, -1e-6))
def test_a_negative_pump_flow_is_refused_where_it_is_compared(pump, it, flow):
    with pytest.raises(Rejected):
        verify(case(pump, [it], flow))


@pytest.mark.parametrize("flow", [250, "250 m3/h", None, {"value": "250", "unit": "m3/h"}, {"value": 250}, {"value": float("nan"), "unit": "m3/h"}, {"value": 250, "unit": "furlong3/h"}])
@given(pump=PUMPS, it=COVERING)
def test_a_flow_that_cannot_be_read_is_refused_not_replaced_by_the_record(flow, pump, it):
    c = case(pump, [it], None)
    c["plant"][0]["design"]["flowAtRelievingPressure"] = _m(1, "m3/h", "VENDOR")
    c["change"]["newSpec"]["flowAtRelievingPressure"] = flow
    with pytest.raises(Rejected):
        verify(c)


@given(pump=PUMPS, it=COVERING)
def test_zero_pump_flow_is_valid_and_within_any_positive_capacity(pump, it):
    assert verify(case(pump, [it], 0.0)).status == "PASS"


@given(pump=PUMPS, it=COVERING, cap=st.one_of(st.just(0.0), st.floats(-500, -1e-6)), flow=st.floats(0, 80))
def test_a_rated_capacity_of_zero_or_less_is_refused(pump, it, cap, flow):
    with pytest.raises(Rejected):
        verify(case(pump, [dict(it, cap=cap)], flow))


@given(pump=PUMPS, it=items(design_known=True, dp_ratio=ABOVE), flow=st.floats(-1000, -1e-6), cap=st.floats(-500, 0))
def test_values_c5_never_compares_are_not_refused(pump, it, flow, cap):
    # Protection by design: C5 never reads capacity or flow for this item.
    assert verify(case(pump, [dict(it, cap=cap)], flow)).status == "PASS"


@given(pump=PUMPS, it=COVERING, flow=st.floats(-1000, -1e-6))
def test_the_sign_slip_that_used_to_pass_an_undersized_valve_is_refused(pump, it, flow):
    # The same magnitude, positive, is above the capacity: an undersized valve.
    assume(abs(flow) > it["cap"] * 1.001)
    assert verify(case(pump, [it], abs(flow))).status == "BLOCK"
    with pytest.raises(Rejected):
        verify(case(pump, [it], flow))
