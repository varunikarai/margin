"""Independent verifier for the ten-times guard on inputs (M-1.0.0).

Written from docs/ENGINEERING-BASIS.md#input-guard, without reusing the
engine's code. A value the change sets is suspect when, against the same field
on the asset's record, either holds:

- in absolute SI it is at least ten times larger or at most a tenth;
- both are gauge pressures, the record is at least 1 bar gauge and the new
  value is above zero gauge, and as gauge pressures it is at least ten times
  larger, or at most a tenth for the two fields where lower is the risky way
  (suctionPressureMax, blockedInPressure).

Values of different kinds, and values at or below zero in SI, are left to the
checks that read them.
"""

from __future__ import annotations

import math
from typing import Any

from quantities import P_ATM, dimension, to_si

FORMULA_VERSION = "M-1.0.0"
FACTOR = 10.0
REL = 1e-9  # exactly ten times counts, whatever the unit conversion rounds to
GAUGE = ("barg", "kPag", "psig")
LOWER_IS_RISKY = ("suctionPressureMax", "blockedInPressure")
_SPELLING = {"psia": "psi"}  # the one spelling pint does not know here


def _read(v: Any) -> tuple[float, str, str] | None:
    """(SI value, dimension, unit as written), or None when it is not a measurement."""
    if not isinstance(v, dict) or isinstance(v.get("value"), bool) or not isinstance(v.get("value"), (int, float)):
        return None
    unit = v.get("unit")
    if not isinstance(unit, str) or not math.isfinite(v["value"]):
        return None
    try:
        known = _SPELLING.get(unit, unit)
        return to_si(float(v["value"]), known), dimension(known), unit
    except Exception:  # an unknown unit is refused by the check that reads the value
        return None


def _up(ratio: float) -> bool:
    return ratio >= FACTOR * (1 - REL)


def _down(ratio: float) -> bool:
    return ratio <= (1 + REL) / FACTOR


def suspect(field: str, record: Any, new: Any) -> bool:
    old, now = _read(record), _read(new)
    if old is None or now is None or old[1] != now[1]:
        return False
    a, b = old[0], now[0]
    if a <= 0 or b <= 0:
        return False
    if _up(b / a) or _down(b / a):
        return True
    if old[2] in GAUGE and now[2] in GAUGE:
        ga, gb = a - P_ATM, b - P_ATM
        if ga >= 1e5 and gb > 0:
            return _up(gb / ga) or (field in LOWER_IS_RISKY and _down(gb / ga))
    return False


def verify(vector: dict[str, Any]) -> list[str]:
    """The fields the guard refuses, in name order; empty when it is silent."""
    change = vector["change"]
    asset = next((e for e in vector["plant"] if e["tag"] == change["assetTag"]), None)
    if asset is None:
        return []
    given = [*(change.get("newSpec") or {}).items(), *(change.get("proposedSetpoints") or {}).items()]
    design = asset.get("design", {})
    return sorted({k for k, v in given if k in design and suspect(k, design[k], v)})
