"""C6 properties on random inputs (Hypothesis), straight from the basis rules."""

from __future__ import annotations

import pytest
from hypothesis import assume, given, strategies as st

from c6 import Rejected, verify
from quantities import to_si

PRESSURE = st.floats(min_value=0.0, max_value=50.0)           # barg
TEMP = st.floats(min_value=5.0, max_value=95.0)               # degC
BETA = st.floats(min_value=1e-5, max_value=1.5e-3)            # 1/K
KAPPA = st.floats(min_value=2e-10, max_value=2e-9)            # 1/Pa
DESIGN = st.floats(min_value=0.5, max_value=200.0)            # barg
INPUTS = ["blockedInPressure", "blockedInTemperature", "maxTemperature",
          "thermalExpansionCoeff", "compressibility", "designPressure"]


def q(value, unit):
    return {"value": value, "unit": unit, "source": "DATASHEET"}


def design(p=3.0, tb=25.0, tmax=30.0, beta=3.03e-4, kappa=4.48e-10, dp=10.0, blockable=True):
    d = {
        "blockedInPressure": q(p, "barg"), "blockedInTemperature": q(tb, "degC"),
        "maxTemperature": q(tmax, "degC"), "thermalExpansionCoeff": q(beta, "1/K"),
        "compressibility": q(kappa, "1/Pa"), "designPressure": q(dp, "barg"),
    }
    if blockable is not None:
        d["canBeBlockedIn"] = blockable
    return d


def case(d, new=None, kind="line", relief=None, psv_on_record=True):
    line = {"tag": "L-1", "kind": kind, "design": d}
    plant = [line]
    if relief is not None:
        line["reliefBasis"] = {"psvTag": "TRV-1", "scenariosCovered": relief}
        if psv_on_record:
            plant.append({"tag": "TRV-1", "kind": "psv", "design": {"setPressure": q(10.0, "barg")}})
    if new is None:
        new = {"maxTemperature": d.get("maxTemperature") or q(30.0, "degC")}
    change = {"id": "C", "assetTag": "L-1", "type": "permanent", "oldSpec": {}, "newSpec": new}
    return {"plant": plant, "change": change, "config": {}}


# --- rule order -------------------------------------------------------------

@given(p=PRESSURE, tb=TEMP, tmax=TEMP, beta=BETA, kappa=KAPPA, dp=DESIGN)
def test_cannot_be_closed_in_is_pass_whatever_the_numbers(p, tb, tmax, beta, kappa, dp):
    r = verify(case(design(p, tb, tmax, beta, kappa, dp, blockable=False)))
    assert r.status == "PASS" and r.reason == "nothing to trap"


@given(p=PRESSURE, tb=TEMP, tmax=TEMP, beta=BETA, kappa=KAPPA, dp=DESIGN,
       relief=st.booleans())
def test_not_recorded_whether_it_can_be_closed_in_is_needs_data(p, tb, tmax, beta, kappa, dp, relief):
    d = design(p, tb, tmax, beta, kappa, dp, blockable=None)
    r = verify(case(d, relief=["thermal expansion"] if relief else None))
    assert r.status == "NEEDS_DATA"


@given(p=PRESSURE, tb=TEMP, tmax=TEMP, beta=BETA, kappa=KAPPA, dp=DESIGN,
       drop=st.sets(st.sampled_from(INPUTS)),
       spelling=st.sampled_from(["thermal expansion", "Thermal  Expansion", " THERMAL\texpansion "]))
def test_thermal_relief_with_its_psv_on_record_is_pass_even_with_inputs_missing(p, tb, tmax, beta, kappa, dp, drop, spelling):
    d = design(p, tb, tmax, beta, kappa, dp)
    for name in drop:
        d.pop(name)
    r = verify(case(d, new={"canBeBlockedIn": True}, relief=["fire", spelling]))
    assert r.status == "PASS" and r.reason == "thermal relief carries the case"
    if not drop & {"blockedInTemperature", "maxTemperature", "thermalExpansionCoeff", "compressibility"}:
        assert r.pressure_rise_bar is not None   # dp shown when computable


@given(p=PRESSURE, tb=TEMP, tmax=TEMP, beta=BETA, kappa=KAPPA, dp=DESIGN)
def test_thermal_relief_counts_only_with_its_psv_on_record_and_the_scenario_listed(p, tb, tmax, beta, kappa, dp):
    d = design(p, tb, tmax, beta, kappa, dp)
    bare = verify(case(d))
    for c in (case(d, relief=["thermal expansion"], psv_on_record=False),
              case(d, relief=["fire", "blocked outlet: P-1"]),
              case(d, relief=["thermal expansion of L-2"])):
        assert verify(c).status == bare.status


@given(p=PRESSURE, tb=TEMP, tmax=TEMP, beta=BETA, kappa=KAPPA, dp=DESIGN,
       drop=st.sets(st.sampled_from(INPUTS), min_size=1))
def test_any_input_missing_is_needs_data(p, tb, tmax, beta, kappa, dp, drop):
    d = design(p, tb, tmax, beta, kappa, dp)
    for name in drop:
        d.pop(name)
    assert verify(case(d, new={"canBeBlockedIn": True})).status == "NEEDS_DATA"


@pytest.mark.parametrize("name", INPUTS)
@pytest.mark.parametrize("tmax", [30.0, 25.0, 20.0])   # warming, none, cooling
def test_each_input_missing_alone_is_needs_data(name, tmax):
    d = design(tmax=tmax)
    d.pop(name)
    assert verify(case(d, new={"canBeBlockedIn": True})).status == "NEEDS_DATA"


# --- the design comparison --------------------------------------------------

@given(p=PRESSURE, tb=TEMP, tmax=TEMP, beta=BETA, kappa=KAPPA)
def test_block_exactly_at_design_within_one_part_in_a_billion(p, tb, tmax, beta, kappa):
    final = verify(case(design(p, tb, tmax, beta, kappa, 1e6))).final_pressure_barg
    assume(final > 0.1)
    at = verify(case(design(p, tb, tmax, beta, kappa, final * (1 + 0.5e-9))))
    above = verify(case(design(p, tb, tmax, beta, kappa, final * (1 + 2e-9))))
    assert at.status == "BLOCK"
    assert above.status == "PASS"


@given(p=PRESSURE, tb=TEMP, tmax=TEMP, beta=BETA, kappa=KAPPA, dp=DESIGN)
def test_block_iff_final_pressure_reaches_design(p, tb, tmax, beta, kappa, dp):
    r = verify(case(design(p, tb, tmax, beta, kappa, dp)))
    assert r.status in {"PASS", "BLOCK"}
    assert (r.status == "BLOCK") == (r.final_pressure_barg >= dp * (1 - 1e-9))


@given(p=PRESSURE, tb=TEMP, tmax=TEMP, beta=BETA, kappa=KAPPA, dp=DESIGN)
def test_the_rise_is_beta_over_kappa_times_the_warming_and_zero_without_it(p, tb, tmax, beta, kappa, dp):
    r = verify(case(design(p, tb, tmax, beta, kappa, dp)))
    want = beta / kappa * max(tmax - tb, 0.0) / 1e5
    assert r.pressure_rise_bar == pytest.approx(want, rel=1e-9, abs=1e-9)
    assert r.final_pressure_barg == pytest.approx(p + want, rel=1e-9, abs=1e-9)
    if tmax <= tb:
        assert r.pressure_rise_bar == 0.0 and r.final_pressure_barg == pytest.approx(p, abs=1e-12)


@given(p=PRESSURE, tb=TEMP, t1=TEMP, t2=TEMP, beta=BETA, kappa=KAPPA, dp=DESIGN)
def test_monotonic_in_warming(p, tb, t1, t2, beta, kappa, dp):
    lo, hi = sorted((t1, t2))
    a = verify(case(design(p, tb, lo, beta, kappa, dp)))
    b = verify(case(design(p, tb, hi, beta, kappa, dp)))
    assert b.pressure_rise_bar >= a.pressure_rise_bar
    assert not (a.status == "BLOCK" and b.status == "PASS")


@given(p=PRESSURE, dp=DESIGN, tb=TEMP, cooler=st.floats(min_value=0.0, max_value=20.0))
def test_no_warming_compares_the_closed_in_pressure_with_design(p, dp, tb, cooler):
    r = verify(case(design(p, tb, tb - cooler, 3.03e-4, 4.48e-10, dp)))
    assert r.status == ("BLOCK" if p >= dp * (1 - 1e-9) else "PASS")


# --- inputs -----------------------------------------------------------------

@given(beta=st.floats(min_value=-1e-3, max_value=-1e-12), relief=st.booleans())
def test_negative_beta_is_rejected_once_the_section_can_be_closed_in(beta, relief):
    with pytest.raises(Rejected):
        verify(case(design(beta=beta), relief=["thermal expansion"] if relief else None))
    # The first two rows decide without reading the numbers.
    assert verify(case(design(beta=beta, blockable=False))).status == "PASS"
    assert verify(case(design(beta=beta, blockable=None))).status == "NEEDS_DATA"


def test_zero_beta_is_rejected_like_a_negative_one():
    """Water at 4 C: the basis rejects zero too since 2026-12-12, as the engine always did."""
    with pytest.raises(Rejected):
        verify(case(design(beta=0.0, p=3.0, dp=10.0)))


@given(kappa=st.floats(min_value=-1e-9, max_value=0.0))
def test_non_positive_kappa_is_rejected(kappa):
    with pytest.raises(Rejected):
        verify(case(design(kappa=kappa)))


@given(k=st.floats(min_value=-5e3, max_value=0.0))
def test_non_positive_bulk_modulus_is_rejected(k):
    d = design()
    d.pop("compressibility")
    d["bulkModulus"] = q(k, "MPa")
    with pytest.raises(Rejected):
        verify(case(d))


@given(kappa=KAPPA, beta=BETA, tmax=TEMP)
def test_bulk_modulus_is_the_inverse_of_compressibility(kappa, beta, tmax):
    d = design(beta=beta, tmax=tmax, kappa=kappa)
    a = verify(case(d))
    d.pop("compressibility")
    d["bulkModulus"] = q(1 / kappa / 1e6, "MPa")
    b = verify(case(d))
    assert a.status == b.status
    assert b.pressure_rise_bar == pytest.approx(a.pressure_rise_bar, rel=1e-9, abs=1e-12)


@given(p=PRESSURE, tb=TEMP, tmax=TEMP, dp=DESIGN)
def test_units_do_not_change_the_answer(p, tb, tmax, dp):
    a = verify(case(design(p, tb, tmax, dp=dp)))
    d = design(p, tb, tmax, dp=dp)
    d["blockedInPressure"] = q(p * 100, "kPag")
    d["designPressure"] = q(dp * 14.503773773, "psig")
    d["blockedInTemperature"] = q(tb * 9 / 5 + 32, "degF")
    d["maxTemperature"] = q(tmax * 9 / 5 + 32, "degF")
    b = verify(case(d, new={"canBeBlockedIn": True}))
    assert b.pressure_rise_bar == pytest.approx(a.pressure_rise_bar, rel=1e-9, abs=1e-9)
    assume(abs(a.final_pressure_barg - dp) > 1e-6 * dp)
    assert a.status == b.status


def test_the_change_overrides_the_record():
    d = design(tmax=30.0, dp=10.0)
    assert verify(case(d, new={"maxTemperature": q(25.0, "degC")})).status == "PASS"
    assert verify(case(d, new={"designPressure": q(40.0, "barg")})).status == "PASS"
    assert verify(case(d, new={"canBeBlockedIn": False})).status == "PASS"


# --- where it applies -------------------------------------------------------

@pytest.mark.parametrize("name", INPUTS + ["canBeBlockedIn", "bulkModulus"])
def test_applies_to_a_line_whose_change_sets_a_c6_input(name):
    d = design()
    d["bulkModulus"] = q(2232.0, "MPa")
    assert verify(case(d, new={name: d.get(name, True)})) is not None


@pytest.mark.parametrize("kind", ["vessel", "pump", "psv"])
def test_does_not_apply_to_other_kinds(kind):
    assert verify(case(design(), kind=kind)) is None


def test_an_exchanger_shell_is_checked_like_a_line():
    # C6-1.3.0: a liquid-full exchanger shell closed in at both ends.
    as_line = verify(case(design()))
    as_shell = verify(case(design(), kind="exchanger"))
    assert as_shell is not None
    assert as_shell.status == as_line.status
    assert as_shell.pressure_rise_bar == as_line.pressure_rise_bar
    assert as_shell.final_pressure_barg == as_line.final_pressure_barg


@pytest.mark.parametrize("new", [{}, {"material": "SS316"}, {"setPressure": q(10.0, "barg")}])
def test_does_not_apply_when_the_change_sets_no_c6_input(new):
    assert verify(case(design(), new=new)) is None


# --- the basis's water data, against Kell (1975) ----------------------------
# Kell, J. Chem. Eng. Data 20 (1975) 97: density and isothermal compressibility
# of air-free water at 1 atm, 0 to 150 C. Agrees with IAPWS-95 to 1e-4 here.

def kell_density(t):
    return (999.83952 + 16.945176 * t - 7.9870401e-3 * t**2 - 46.170461e-6 * t**3
            + 105.56302e-9 * t**4 - 280.54253e-12 * t**5) / (1 + 16.879850e-3 * t)


def kell_beta(t, h=1e-3):
    return -(kell_density(t + h) - kell_density(t - h)) / (2 * h) / kell_density(t)


def kell_kappa(t):
    per_bar = (50.88496 + 0.6163813 * t + 1.459187e-3 * t**2 + 20.08438e-6 * t**3
               - 58.47727e-9 * t**4 + 410.4110e-12 * t**5) / (1 + 19.67348e-3 * t) * 1e-6
    return per_bar / 1e5


def test_basis_water_data_at_30c_matches_published_values():
    assert kell_beta(30) == pytest.approx(3.03e-4, rel=5e-3)
    assert kell_kappa(30) == pytest.approx(4.48e-10, rel=5e-3)
    assert kell_beta(30) / kell_kappa(30) / 1e5 == pytest.approx(6.76, rel=5e-3)
    assert kell_beta(20) == pytest.approx(2.1e-4, rel=2e-2)     # basis, near 20 C
    assert kell_kappa(20) == pytest.approx(4.6e-10, rel=5e-3)
    assert kell_beta(50) == pytest.approx(4.6e-4, rel=1e-2)     # basis, at 50 C


def test_water_kappa_is_lowest_near_46c():
    t_min = min((t / 10 for t in range(300, 700)), key=kell_kappa)
    assert 45.5 <= t_min <= 47.0
    assert kell_kappa(t_min) == pytest.approx(4.42e-10, rel=5e-3)
    assert kell_kappa(25) > kell_kappa(30) > kell_kappa(t_min) < kell_kappa(60) < kell_kappa(80)


# --- below absolute zero (C6-1.2.1) -------------------------------------------
# A pressure under -1.01325 barg or a temperature at or below 0 K is a typo. A
# maximum temperature of -300 degC read as a cooling, and the line passed.

BELOW_PRESSURE = st.floats(min_value=-500.0, max_value=-1.01326)       # barg
BELOW_TEMP = st.floats(min_value=-1000.0, max_value=-273.15)           # degC, 0 K included
PRESSURE_FIELDS = {"blockedInPressure": "p", "designPressure": "dp"}
TEMPERATURE_FIELDS = {"blockedInTemperature": "tb", "maxTemperature": "tmax"}


@given(bad=BELOW_PRESSURE, name=st.sampled_from(sorted(PRESSURE_FIELDS)), in_change=st.booleans())
def test_a_pressure_below_absolute_zero_is_rejected(bad, name, in_change):
    d = design()
    new = {name: q(bad, "barg")} if in_change else None
    if not in_change:
        d[name] = q(bad, "barg")
    with pytest.raises(Rejected, match="below absolute zero"):
        verify(case(d, new))


@given(bad=BELOW_TEMP, name=st.sampled_from(sorted(TEMPERATURE_FIELDS)), in_change=st.booleans())
def test_a_temperature_at_or_below_absolute_zero_is_rejected(bad, name, in_change):
    d = design()
    new = {name: q(bad, "degC")} if in_change else None
    if not in_change:
        d[name] = q(bad, "degC")
    with pytest.raises(Rejected, match="absolute zero"):
        verify(case(d, new))


def test_a_maximum_temperature_below_absolute_zero_was_a_cooling_that_passed():
    """-300 degC is -26.85 K: under the blocked-in 25 degC, so unchecked it reads as a cooling (Δp = 0) and passes."""
    assert to_si(-300.0, "degC") < 0 < to_si(25.0, "degC")
    cooling = verify(case(design(tb=25.0, tmax=-26.0, dp=10.0)))      # a real cooling to -26 degC
    assert (cooling.status, cooling.pressure_rise_bar) == ("PASS", 0.0)
    with pytest.raises(Rejected):
        verify(case(design(tb=25.0, tmax=-300.0, dp=10.0)))


@pytest.mark.parametrize("name, unit, bad", [
    ("blockedInTemperature", "K", 0.0), ("maxTemperature", "K", -5.0), ("maxTemperature", "K", 0.0),
    ("blockedInTemperature", "degC", -273.15), ("maxTemperature", "degC", -273.15),
    ("blockedInPressure", "kPag", -110.0), ("designPressure", "kPag", -110.0),
    ("blockedInPressure", "psig", -15.0), ("designPressure", "psig", -15.0),
])
def test_the_units_do_not_change_what_is_below_absolute_zero(name, unit, bad):
    d = design()
    d[name] = q(bad, unit)
    with pytest.raises(Rejected):
        verify(case(d))


@pytest.mark.parametrize("name, unit, ok", [
    ("blockedInTemperature", "degC", -273.14), ("maxTemperature", "K", 1e-3),
    ("blockedInPressure", "kPag", -101.0), ("blockedInPressure", "barg", -1.01324),
    ("designPressure", "kPag", -101.0), ("designPressure", "barg", -1.01324),
    ("blockedInPressure", "barg", -1.01325), ("blockedInPressure", "kPag", -101.325),   # exactly 0 Pa absolute
    ("designPressure", "barg", -1.01325), ("designPressure", "kPag", -101.325),
])
def test_a_value_at_or_just_above_absolute_zero_is_still_computed(name, unit, ok):
    d = design()
    d[name] = q(ok, unit)
    assert verify(case(d)).status in ("PASS", "BLOCK")


@pytest.mark.parametrize("p", [-0.5, -1.0])
def test_a_vacuum_above_absolute_zero_is_still_a_value_it_computes_with(p):
    assert verify(case(design(p=p))).status in ("PASS", "BLOCK")


def test_the_refusal_comes_after_whether_it_can_be_closed_in_and_before_everything_else():
    """The first two rows decide without the numbers; every later row reads them."""
    for bad in (design(tmax=-300.0), design(p=-5.0), design(dp=-2.0), design(tb=-300.0)):
        bad = dict(bad, canBeBlockedIn=False)
        assert verify(case(bad)).status == "PASS"                   # nothing to trap
        unrecorded = {k: v for k, v in bad.items() if k != "canBeBlockedIn"}
        assert verify(case(unrecorded)).status == "NEEDS_DATA"
    # Rejected before the thermal relief row, and before a missing input is NEEDS_DATA.
    with pytest.raises(Rejected):
        verify(case(design(tmax=-300.0), relief=["thermal expansion"]))
    d = design(dp=-2.0)
    del d["thermalExpansionCoeff"]
    with pytest.raises(Rejected):
        verify(case(d))
    d = design(p=-5.0)
    del d["designPressure"]
    with pytest.raises(Rejected):
        verify(case(d))
