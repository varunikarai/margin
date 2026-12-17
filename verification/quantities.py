"""Physical quantities for the Python verifiers, built on pint.

This is deliberately a separate unit system from the TypeScript engine's, so a
unit bug in one cannot hide in the other. Pressures are converted to absolute
pascals; gauge units are offset by the standard atmosphere, 101 325 Pa.
"""

from __future__ import annotations

from typing import Any

import pint

ureg = pint.UnitRegistry()

P_ATM = 101_325.0  # Pa, standard atmosphere

# Gauge pressure units: the value is relative to P_ATM. pint has no notion of
# gauge pressure, so these are handled here and never passed to pint.
GAUGE = {"barg": "bar", "kPag": "kPa", "psig": "psi"}

# Vector unit spellings that pint does not parse as written.
ALIASES = {
    "bara": "bar",
    "kg/m3": "kg/m**3",
    "m/s2": "m/s**2",
    "rpm": "1/minute",  # turns, as "1/s" is: pint's revolution is 2 pi radians
    "m3/h": "m**3/hour",
    "m3/s": "m**3/s",
}


def to_si(value: float, unit: str) -> float:
    """Return the value in SI base units; pressures come back absolute, in Pa."""
    if unit in GAUGE:
        return ureg.Quantity(value, GAUGE[unit]).to("Pa").magnitude + P_ATM
    q = ureg.Quantity(value, ALIASES.get(unit, unit))
    return q.to_base_units().magnitude


def from_si(value: float, unit: str) -> float:
    """Convert an SI value (absolute Pa for pressures) to the given unit."""
    if unit in GAUGE:
        return ureg.Quantity(value - P_ATM, "Pa").to(GAUGE[unit]).magnitude
    base = ureg.Quantity(1, ALIASES.get(unit, unit)).to_base_units()
    return value / base.magnitude


def dimension(unit: str) -> str:
    """The pint dimensionality of a unit, e.g. '[mass] / [length] / [time] ** 2'."""
    if unit in GAUGE:
        unit = GAUGE[unit]
    return str(ureg.Quantity(1, ALIASES.get(unit, unit)).dimensionality)


def si(field: dict[str, Any] | None) -> float | None:
    """Read a vector field like {"value": 1.5, "unit": "barg"} into SI."""
    if field is None:
        return None
    return to_si(float(field["value"]), field["unit"])
