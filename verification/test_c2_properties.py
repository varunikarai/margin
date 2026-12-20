"""C2 properties from the engineering basis, checked on random inputs.

These test the physics and the verdict rules directly, not individual numbers,
so they catch errors that a handful of vectors could miss.
"""

import copy

import pytest
from hypothesis import assume, given
from hypothesis import strategies as st

from c2 import SHUTOFF_HEAD_TOLERANCE, Rejected, exceed_probability, shutoff_head, shutoff_pressure, verify
from quantities import from_si, to_si

G = 9.81
diam = st.floats(min_value=50, max_value=600)            # mm
head = st.floats(min_value=1, max_value=500)             # m
dens = st.floats(min_value=300, max_value=2000)          # kg/m3
suction = st.floats(min_value=-0.9, max_value=50)        # barg
speed = st.floats(min_value=500, max_value=4000)         # rpm
factor = st.floats(min_value=0.5, max_value=2.0)


def make_vector(d_old=240.0, d_new=260.0, h0=95.0, rho=850.0, ps=1.5,
                design_p=10.0, d_max=None, n_old=2950.0, n_new=None, vendor_h=None):
    """A minimal one-pump, one-exchanger vector in the shared format."""
    pump_design = {
        "suctionPressureMax": {"value": ps, "unit": "barg", "source": "DATASHEET"},
        "densityMax": {"value": rho, "unit": "kg/m3", "source": "DATASHEET"},
        "shutoffHead": {"value": h0, "unit": "m", "source": "VENDOR"},
        "impellerDiameter": {"value": d_old, "unit": "mm", "source": "VENDOR"},
    }
    if n_old is not None:
        pump_design["speed"] = {"value": n_old, "unit": "rpm", "source": "VENDOR"}
    if d_max is not None:
        pump_design["impellerDiameterMaxForCasing"] = {"value": d_max, "unit": "mm", "source": "VENDOR"}
    new = {"impellerDiameter": {"value": d_new, "unit": "mm", "source": "USER"}}
    if n_new is not None:
        new["speed"] = {"value": n_new, "unit": "rpm", "source": "USER"}
    if vendor_h is not None:
        new["shutoffHead"] = {"value": vendor_h, "unit": "m", "source": "VENDOR"}
    exchanger = {"tag": "E-1", "kind": "exchanger", "design": {}}
    if design_p is not None:
        exchanger["design"]["designPressure"] = {"value": design_p, "unit": "barg", "source": "DATASHEET"}
    return {
        "config": {"g": {"value": G, "unit": "m/s2", "source": "USER"}, "estimateBand": 0.1},
        "plant": [{"tag": "P-1", "kind": "pump", "design": pump_design, "downstream": ["E-1"]}, exchanger],
        "change": {
            "id": "T", "assetTag": "P-1", "type": "permanent",
            "oldSpec": {"impellerDiameter": {"value": d_old, "unit": "mm", "source": "VENDOR"}},
            "newSpec": new,
        },
    }


@pytest.mark.parametrize("change", [{"n_new": 0.0}, {"n_new": -2950.0}, {"d_new": 0.0, "n_new": 2950.0}, {"d_new": -245.0, "n_new": 2950.0}])
def test_an_impossible_diameter_or_speed_is_refused_with_no_speed_on_record(change):
    """No reference speed, so the vendor head is not cross-checked; the values are still refused."""
    assert verify(make_vector(d_new=245.0, n_old=None, n_new=2950.0, vendor_h=96.0, design_p=20.0)).status == "PASS"
    with pytest.raises(Rejected):
        verify(make_vector(**{"d_new": 245.0, "n_old": None, "vendor_h": 96.0, "design_p": 20.0, **change}))


# Physics ------------------------------------------------------------------

@given(d=diam, h=head, k=factor)
def test_head_scales_with_diameter_squared(d, h, k):
    assert shutoff_head(h, d, k * d) == pytest.approx(k * k * h, rel=1e-12)


@given(d=diam, h=head, k1=factor, k2=factor)
def test_scaling_steps_compose(d, h, k1, k2):
    one_step = shutoff_head(h, d, k1 * k2 * d)
    two_steps = shutoff_head(shutoff_head(h, d, k1 * d), k1 * d, k1 * k2 * d)
    assert two_steps == pytest.approx(one_step, rel=1e-9)


@given(d=diam, h=head, n=speed, k=factor)
def test_speed_enters_squared(d, h, n, k):
    assert shutoff_head(h, d, d, n, k * n) == pytest.approx(k * k * h, rel=1e-12)


@given(h=head, rho=dens, ps=suction, dp=st.floats(min_value=0.001, max_value=10))
def test_suction_passes_straight_through(h, rho, ps, dp):
    """dp_shutoff / dp_suction = 1."""
    p1 = shutoff_pressure(to_si(ps, "barg"), rho, G, h)
    p2 = shutoff_pressure(to_si(ps + dp, "barg"), rho, G, h)
    assert p2 - p1 == pytest.approx(dp * 1e5, rel=1e-9)


@given(d=diam, h=head, rho=dens, ps=suction)
def test_unchanged_impeller_gives_the_vendor_head(d, h, rho, ps):
    r = verify(make_vector(d_old=d, d_new=d, h0=h, rho=rho, ps=ps, design_p=1e6))
    assert r.estimate is False
    assert r.shutoff_head_m == pytest.approx(h)


@given(d=diam, h=head, rho=dens, ps=suction, k1=factor, k2=factor)
def test_pressure_rises_with_diameter(d, h, rho, ps, k1, k2):
    assume(abs(k1 - k2) > 1e-6)
    lo, hi = sorted([k1, k2])
    p_lo = verify(make_vector(d_old=d, d_new=lo * d, h0=h, rho=rho, ps=ps, design_p=1e6)).shutoff_pressure_barg
    p_hi = verify(make_vector(d_old=d, d_new=hi * d, h0=h, rho=rho, ps=ps, design_p=1e6)).shutoff_pressure_barg
    assert p_hi > p_lo


@given(h=head, ps=suction, r1=dens, r2=dens)
def test_pressure_rises_with_density(h, ps, r1, r2):
    assume(abs(r1 - r2) > 1e-6)
    lo, hi = sorted([r1, r2])
    assert shutoff_pressure(to_si(ps, "barg"), hi, G, h) > shutoff_pressure(to_si(ps, "barg"), lo, G, h)


# Verdict rules ------------------------------------------------------------

def test_exactly_at_the_limit_blocks():
    """With a vendor head, choose the design pressure equal to p_shutoff."""
    p = 1.5 + 850 * G * 111.0 / 1e5
    r = verify(make_vector(vendor_h=111.0, design_p=p))
    assert r.status == "BLOCK"


@given(h=head, rho=dens, ps=st.floats(min_value=0, max_value=20),
       lim1=st.floats(min_value=0.5, max_value=200), lim2=st.floats(min_value=0.5, max_value=200))
def test_verdict_is_monotonic_in_the_limit(h, rho, ps, lim1, lim2):
    """Raising the downstream design pressure never makes the verdict stricter."""
    order = {"PASS": 0, "NEEDS_DATA": 1, "BLOCK": 2}
    lo, hi = sorted([lim1, lim2])
    strict = verify(make_vector(d_new=270, d_old=240, h0=h, rho=rho, ps=ps, design_p=lo)).status
    loose = verify(make_vector(d_new=270, d_old=240, h0=h, rho=rho, ps=ps, design_p=hi)).status
    assert order[loose] <= order[strict]


def test_vendor_head_gives_a_firm_verdict():
    assert verify(make_vector(vendor_h=111.0)).estimate is False
    assert verify(make_vector()).estimate is True


def test_missing_downstream_design_pressure_needs_data():
    assert verify(make_vector(design_p=None)).status == "NEEDS_DATA"


def test_missing_density_needs_data():
    v = make_vector()
    del v["plant"][0]["design"]["densityMax"]
    assert verify(v).status == "NEEDS_DATA"


def _add_downstream(v, tag, design_p):
    item = {"tag": tag, "kind": "exchanger", "design": {}}
    if design_p is not None:
        item["design"]["designPressure"] = {"value": design_p, "unit": "barg", "source": "DATASHEET"}
    v["plant"].append(item)
    v["plant"][0]["downstream"].append(tag)


def test_known_exceedance_blocks_despite_missing_data_elsewhere():
    v = make_vector(vendor_h=111.0, design_p=10.0)   # 10.76 barg against 10.0
    _add_downstream(v, "E-2", None)
    assert verify(v).status == "BLOCK"


def test_missing_data_on_one_item_never_passes():
    v = make_vector(vendor_h=111.0, design_p=40.0)   # comfortably below 40
    _add_downstream(v, "E-2", None)
    assert verify(v).status == "NEEDS_DATA"


def test_lowest_downstream_design_pressure_binds():
    v = make_vector(design_p=16.0)
    weak = copy.deepcopy(v["plant"][1])
    weak["tag"] = "E-2"
    weak["design"]["designPressure"]["value"] = 10.0
    v["plant"].append(weak)
    v["plant"][0]["downstream"].append("E-2")
    r = verify(v)
    assert r.limit_tag == "E-2" and r.status == "BLOCK"


# Vendor head cross-check (C2-1.1.0) ----------------------------------------
# With the impeller and speed unchanged the affinity estimate is the reference
# head itself, so an integer reference head 4k and a vendor head 3k or 5k sit
# exactly 25% away, with no rounding in the relative difference.

@given(k=st.integers(min_value=1, max_value=100), up=st.booleans())
def test_vendor_head_exactly_25_percent_away_is_consistent(k, up):
    r = verify(make_vector(d_new=240.0, h0=4.0 * k, vendor_h=(5.0 if up else 3.0) * k, design_p=1e6))
    assert not r.vendor_head_unconfirmed
    assert (r.status, r.estimate) == ("PASS", False)


@given(d=diam, h=head, k=factor, rho=dens, ps=st.floats(min_value=0, max_value=20),
       off=st.floats(min_value=0.26, max_value=3.0), up=st.booleans())
def test_vendor_head_beyond_25_percent_never_passes(d, h, k, rho, ps, off, up):
    """Never PASS, and p_max still comes from the vendor head."""
    h_aff = shutoff_head(h, d, k * d)
    vendor = h_aff * (1 + off) if up else h_aff * (1 - min(off, 1.0))
    r = verify(make_vector(d_old=d, d_new=k * d, h0=h, rho=rho, ps=ps, vendor_h=vendor, design_p=1e6))
    assert r.vendor_head_unconfirmed
    assert r.status == "NEEDS_DATA"
    assert r.shutoff_head_m == pytest.approx(vendor)


@given(d=diam, h=head, k=factor, rho=dens, ps=st.floats(min_value=0, max_value=20),
       off=st.floats(min_value=0.26, max_value=3.0), below=st.floats(min_value=0.05, max_value=0.95))
def test_vendor_head_beyond_25_percent_still_blocks_on_an_exceeded_limit(d, h, k, rho, ps, off, below):
    """A limit the vendor head already exceeds blocks, unconfirmed or not."""
    vendor = shutoff_head(h, d, k * d) * (1 + off)
    p = ps + rho * G * vendor / 1e5  # barg
    r = verify(make_vector(d_old=d, d_new=k * d, h0=h, rho=rho, ps=ps, vendor_h=vendor, design_p=p * below))
    assert r.vendor_head_unconfirmed
    assert r.status == "BLOCK"


def test_vendor_head_cross_check_scales_with_speed():
    """98 m is within 25% of 99.0 m at the same speed, but not of 99.0 x 1.2^2."""
    assert verify(make_vector(d_new=245.0, vendor_h=98.0, design_p=1e6)).status == "PASS"
    r = verify(make_vector(d_new=245.0, n_new=2950.0 * 1.2, vendor_h=98.0, design_p=1e6))
    assert r.vendor_head_unconfirmed and r.status == "NEEDS_DATA"


def test_vendor_head_cross_check_skipped_for_a_new_speed_with_no_reference_speed():
    r = verify(make_vector(d_new=245.0, n_old=None, n_new=3550.0, vendor_h=8.0, design_p=1e6))
    assert not r.vendor_head_unconfirmed
    assert r.status == "PASS"


@pytest.mark.parametrize("kwargs", [
    {"rho": 0}, {"rho": -850}, {"d_new": 0}, {"h0": -1},
    {"d_new": 280, "d_max": 270},
])
def test_impossible_input_is_rejected(kwargs):
    with pytest.raises(Rejected):
        verify(make_vector(**kwargs))


# Suction pressure below absolute zero (C2-1.1.1) ----------------------------
# Under -1.01325 barg is under 0 Pa absolute. It is a typo, never a plant value,
# and used to lower p_max: a BLOCK could become a PASS.

def with_suction(v, barg, unit="barg", on_record=False):
    spec = {"value": barg, "unit": unit, "source": "USER"}
    if on_record:
        v["plant"][0]["design"]["suctionPressureMax"] = spec
    else:
        v["change"]["newSpec"]["suctionPressureMax"] = spec
    return v


@given(ps=st.floats(min_value=-500.0, max_value=-1.01326), on_record=st.booleans(), design_p=st.floats(min_value=0.5, max_value=300))
def test_a_suction_pressure_below_absolute_zero_is_rejected_never_a_verdict(ps, on_record, design_p):
    with pytest.raises(Rejected, match="below absolute zero"):
        verify(with_suction(make_vector(design_p=design_p), ps, on_record=on_record))


@pytest.mark.parametrize("value, unit", [(-110.0, "kPag"), (-15.0, "psig"), (-1.01326, "barg")])
def test_the_units_do_not_change_what_is_below_absolute_zero(value, unit):
    with pytest.raises(Rejected):
        verify(with_suction(make_vector(), value, unit))


@pytest.mark.parametrize("value, unit", [(-100.0, "kPag"), (-14.5, "psig"), (-1.01324, "barg"), (-1.0, "barg"),
                                         (-1.01325, "barg"), (-101.325, "kPag")])   # the last two: exactly 0 Pa absolute
def test_a_vacuum_down_to_absolute_zero_is_still_computed(value, unit):
    r = verify(with_suction(make_vector(design_p=100.0), value, unit))
    assert r.status in ("PASS", "BLOCK", "NEEDS_DATA") and r.shutoff_pressure_barg is not None


def test_the_rejection_was_a_wrong_pass_before():
    """Taken at face value, -5 barg lowers p_max from 10.80 barg (over the 10 barg limit) to 4.30 (under it)."""
    v = make_vector(d_new=260.0, h0=95.0, rho=850.0, ps=1.5, design_p=10.0)
    assert verify(v).status == "BLOCK"
    h0 = shutoff_head(95.0, 240.0, 260.0)
    assert from_si(shutoff_pressure(to_si(-5.0, "barg"), 850.0, G, h0), "barg") < 10.0
    with pytest.raises(Rejected):
        verify(with_suction(v, -5.0))


def test_a_pump_whose_shutoff_pressure_cannot_be_computed_is_needs_data_not_rejected():
    """The refusal sits where p_max is computed, as in the engine: no density, no p_max, no rejection."""
    v = with_suction(make_vector(), -5.0)
    del v["plant"][0]["design"]["densityMax"]
    assert verify(v).status == "NEEDS_DATA"
    v = with_suction(make_vector(), -5.0)
    del v["plant"][0]["design"]["shutoffHead"]
    assert verify(v).status == "NEEDS_DATA"


# P(exceed), display only (C2-1.2.0) -----------------------------------------
# True H0 assumed uniform within +/-10% of the H0 used: the upper end of the
# 5 to 10% in Webber et al., Chemical Processing, 2018 (API 610 itself not read).

def test_p_exceed_on_the_baseline_by_hand():
    """c2-001: p_max 9.421575 barg, rise 7.921575 bar, limit 10 barg.
    e* = 0.578425 / 7.921575 = 0.073020; P = (0.10 - 0.073020) / 0.20 = 0.13490."""
    r = verify(make_vector(d_new=240.0))
    assert r.status == "PASS" and not r.estimate
    assert abs(r.exceed_probability - (0.10 - 0.578425 / 7.921575) / 0.20) < 1e-6


@given(p=st.floats(min_value=1e5, max_value=1e8), rise=st.floats(min_value=1e3, max_value=1e7))
def test_p_exceed_is_one_half_at_the_limit_and_clamps_beyond_the_tolerance(p, rise):
    assert abs(exceed_probability(p, rise, p) - 0.5) < 1e-12
    tol = SHUTOFF_HEAD_TOLERANCE
    assert exceed_probability(p, rise, p + 1.001 * tol * rise) == 0.0
    assert exceed_probability(p, rise, p - 1.001 * tol * rise) == 1.0


@given(d_new=diam, h0=head, rho=dens, ps=suction, lo=st.floats(min_value=0.5, max_value=300), k=st.floats(min_value=1.0, max_value=3.0))
def test_p_exceed_never_rises_with_the_limit(d_new, h0, rho, ps, lo, k):
    assume(d_new <= 240.0 * 1.3)
    try:
        a = verify(make_vector(d_new=d_new, h0=h0, rho=rho, ps=ps, design_p=lo))
        b = verify(make_vector(d_new=d_new, h0=h0, rho=rho, ps=ps, design_p=lo * k))
    except Rejected:
        return
    assert 0.0 <= b.exceed_probability <= a.exceed_probability <= 1.0


@given(d_new=st.floats(min_value=180, max_value=300), h0=head, rho=dens, ps=st.floats(min_value=0, max_value=50),
       design_p=st.floats(min_value=0.5, max_value=300))
def test_an_estimate_that_passes_has_no_chance_of_exceeding_when_suction_is_not_a_vacuum(d_new, h0, rho, ps, design_p):
    """Why a 10% band covers a 10% head tolerance: an estimate passes only below 90% of the gauge limit, and with
    suction at or above 0 barg, a 10% rise in H0 raises gauge p_max by under 10%, so it stays below the limit."""
    assume(abs(d_new - 240.0) > 1e-6)
    r = verify(make_vector(d_new=d_new, h0=h0, rho=rho, ps=ps, design_p=design_p, d_max=400.0))
    assert r.estimate
    if r.status == "PASS":
        assert r.exceed_probability == 0.0


@given(d_new=diam, h0=head, rho=dens, ps=suction, design_p=st.floats(min_value=0.5, max_value=300))
def test_the_verdict_does_not_read_p_exceed(d_new, h0, rho, ps, design_p):
    """The verdict is the same whatever the tolerance: rerun with exceed_probability replaced by a constant."""
    import c2
    assume(d_new <= 240.0 * 1.3)
    v = make_vector(d_new=d_new, h0=h0, rho=rho, ps=ps, design_p=design_p)
    try:
        before = verify(v)
    except Rejected:
        return
    original = c2.exceed_probability
    c2.exceed_probability = lambda *a, **k: 0.5
    try:
        after = c2.verify(v)
    finally:
        c2.exceed_probability = original
    assert (after.status, after.estimate, after.shutoff_pressure_barg) == (before.status, before.estimate, before.shutoff_pressure_barg)


@pytest.mark.parametrize("ps", [0.0, 0.5, 5.0])
def test_an_estimate_just_inside_the_pass_side_of_the_band_has_p_exceed_zero(ps):
    """The edge the random test above rarely reaches: gauge p_max at 89.99% of the gauge limit. A head tolerance
    above 1/0.9 - 1 = 11.1% would give P > 0 here, so this pins the band and the tolerance together."""
    rise_bar = 850.0 * G * shutoff_head(95.0, 240.0, 260.0) / 1e5
    limit = (ps + rise_bar) / 0.8999
    r = verify(make_vector(d_new=260.0, ps=ps, design_p=limit))
    assert r.estimate and r.status == "PASS"
    assert r.exceed_probability == 0.0


def test_a_speed_on_record_per_second_is_the_same_pump_as_in_rpm():
    v = make_vector(d_new=240.0, n_new=2950.0)
    same = copy.deepcopy(v)
    same["plant"][0]["design"]["speed"] = {"value": 2950 / 60, "unit": "1/s", "source": "VENDOR"}
    a, b = verify(v), verify(same)
    assert b.shutoff_head_m == pytest.approx(a.shutoff_head_m)
    assert b.shutoff_pressure_barg == pytest.approx(a.shutoff_pressure_barg)


# The basis's verdict table and E2, case by case (H-1217 §4.6).

def test_new_impeller_with_none_on_record_is_needs_data():
    v = make_vector(d_new=300.0, design_p=12.0)
    del v["plant"][0]["design"]["impellerDiameter"]
    del v["change"]["oldSpec"]  # nothing left to scale from
    r = verify(v)
    assert r.status == "NEEDS_DATA" and r.estimate is False


def test_new_speed_with_none_on_record_and_no_vendor_head_is_needs_data():
    v = make_vector(d_new=240.0, n_old=None, n_new=3500.0, design_p=12.0)
    r = verify(v)
    assert r.status == "NEEDS_DATA" and r.estimate is False


def test_negative_vendor_head_is_rejected():
    with pytest.raises(Rejected):
        verify(make_vector(vendor_h=-9.0, design_p=12.0))


@pytest.mark.parametrize("where", ["suctionPressureMax", "densityMax", "shutoffHead"])
def test_estimate_mark_on_a_pump_input_is_read(where):
    v = make_vector(d_new=240.0, design_p=40.0)  # same impeller: firm unless an input is marked
    assert verify(v).estimate is False
    v["plant"][0]["design"][where]["source"] = "ESTIMATE"
    assert verify(v).estimate is True


def test_estimate_mark_on_the_downstream_design_pressure_is_read():
    v = make_vector(d_new=240.0, design_p=40.0)
    v["plant"][1]["design"]["designPressure"]["source"] = "ESTIMATE"
    assert verify(v).estimate is True


def test_reference_head_does_not_count_when_a_vendor_head_is_given():
    v = make_vector(d_new=240.0, vendor_h=95.0, design_p=40.0)
    v["plant"][0]["design"]["shutoffHead"]["source"] = "ESTIMATE"
    assert verify(v).estimate is False
