"""The verifier's unit handling, checked before any physics relies on it."""

import pytest
from hypothesis import given
from hypothesis import strategies as st

from quantities import P_ATM, dimension, from_si, to_si

PRESSURE_UNITS = ["Pa", "kPa", "bar", "bara", "barg", "kPag", "psi", "psig"]


def test_gauge_offset_is_one_standard_atmosphere():
    assert to_si(0.0, "barg") == pytest.approx(P_ATM)
    assert to_si(1.5, "barg") == pytest.approx(150_000 + 101_325)


def test_barg_is_bara_minus_atmosphere():
    assert to_si(9.0, "barg") == pytest.approx(to_si(9.0 + 1.01325, "bara"))


def test_known_conversions():
    assert to_si(240, "mm") == pytest.approx(0.240)
    assert to_si(850, "kg/m3") == pytest.approx(850.0)
    assert to_si(9.81, "m/s2") == pytest.approx(9.81)
    assert to_si(1, "psi") == pytest.approx(6894.757, rel=1e-6)


def test_rotational_speed_in_rpm_and_per_second_agree():
    """pint reads a revolution as 2 pi radians, so 2950 rpm came back as 308.9 and not 49.2 per second."""
    assert to_si(2950, "rpm") == pytest.approx(2950 / 60)
    assert to_si(2950, "rpm") == pytest.approx(to_si(2950 / 60, "1/s"))
    assert from_si(to_si(2950, "rpm"), "rpm") == pytest.approx(2950)


def test_dimensions_differ_where_they_should():
    assert dimension("barg") == dimension("Pa")
    assert dimension("m") != dimension("Pa")


@given(
    value=st.floats(min_value=-0.5, max_value=1e3, allow_nan=False),
    unit=st.sampled_from(PRESSURE_UNITS),
    via=st.sampled_from(PRESSURE_UNITS),
)
def test_pressure_round_trips(value, unit, via):
    pa = to_si(value, unit)
    back = to_si(from_si(pa, via), via)
    assert back == pytest.approx(pa, rel=1e-9, abs=1e-6)
