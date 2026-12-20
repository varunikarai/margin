"""The relief valve rule shared by C2 and C5: can the valve on record carry a
blocked outlet from this pump?

Written from docs/ENGINEERING-BASIS.md#c5, without reading the TypeScript.
C5 reports it; C2 asks it before refusing an item the pump can push to or
above its design pressure (C2-1.3.0).
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass

from quantities import P_ATM, dimension, si, ureg

AT_LIMIT_REL = 1e-9

# Flow units the vectors use; quantities.py has no aliases for them.
_FLOW = {"m3/h": "m**3/hour", "m3/s": "m**3/s"}


def _flow_si(field: dict) -> float | None:
    unit = _FLOW.get(field["unit"])
    if unit is None:
        return None
    return ureg.Quantity(float(field["value"]), unit).to("m**3/s").magnitude


# More of any of these means more flow at the relieving pressure Pr: the pump meets
# H(Q) = (Pr - Ps) / (rho g), and H falls as Q grows.
FLOW_FIELDS = ("impellerDiameter", "speed", "shutoffHead", "suctionPressureMax", "densityMax")


def raises_flow(new_spec: dict, pump_design: dict) -> bool:
    """A larger impeller, or a higher speed, vendor head, suction pressure or density than on record; anything not comparable counts."""
    for k in FLOW_FIELDS:
        if k not in new_spec:
            continue
        rec = pump_design.get(k)
        try:
            if rec is None or si(new_spec[k]) > si(rec):
                return True
        except Exception:
            return True
    return False


def lowers_flow(new_spec: dict, pump_design: dict) -> bool:
    """Any flow field below the record; a value that cannot be compared does not count."""
    for k in FLOW_FIELDS:
        if k not in new_spec or pump_design.get(k) is None:
            continue
        try:
            if si(new_spec[k]) < si(pump_design[k]):
                return True
        except Exception:
            continue
    return False


# A flow the change gives that is not a finite number with a known unit. Refused where
# it is compared, never replaced by the record's, as C2 refuses its other fields.
UNREADABLE: dict = {"unreadable": True}


def _readable(field) -> bool:
    if not isinstance(field, dict) or not isinstance(field.get("unit"), str):
        return False
    value = field.get("value")
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        return False
    try:
        dimension(field["unit"])
    except Exception:  # pint: unknown unit
        return False
    return True


def pump_flow(new_spec: dict, pump_design: dict) -> tuple[dict | None, bool]:
    """The pump flow at relieving pressure, and whether it is only a lower bound.

    The change's own value wins. The value on record is an upper bound unless
    the change raises the flow; then it is a lower bound, which can show
    the valve undersized but never large enough (C5-1.2.0, C2-1.3.2).
    """
    if "flowAtRelievingPressure" in new_spec and not _readable(new_spec["flowAtRelievingPressure"]):
        return UNREADABLE, False
    fresh = new_spec.get("flowAtRelievingPressure")
    rec = pump_design.get("flowAtRelievingPressure")
    if fresh:
        # A change that only raises the flow cannot bring it below the record.
        if rec and raises_flow(new_spec, pump_design) and not lowers_flow(new_spec, pump_design):
            g, r = _flow_si(fresh), _flow_si(rec)
            if g is not None and r is not None and 0 < g < r:
                return rec, True
        return fresh, False
    return rec, bool(rec) and raises_flow(new_spec, pump_design)


LOWER_BOUND = "flow on record is a lower bound once the change is in"


class Rejected(ValueError):
    """A flow or capacity that cannot be real."""


@dataclass(frozen=True)
class ItemResult:
    tag: str
    status: str
    reason: str


def _norm(s: str) -> str:
    return re.sub(r"\s+", "", s).lower()


def covers_blocked_outlet(scenarios: list[str], pump_tag: str) -> bool:
    want = _norm(f"blocked outlet:{pump_tag}")
    return any(_norm(s) == want for s in scenarios)


def at_or_above(value_abs: float, limit_abs: float) -> bool:
    return value_abs - P_ATM >= (limit_abs - P_ATM) * (1 - AT_LIMIT_REL)


def _above(value_abs: float, limit_abs: float) -> bool:
    return value_abs - P_ATM > (limit_abs - P_ATM) * (1 + AT_LIMIT_REL)


def blocked_outlet_relief(plant: dict, item: dict, pump_tag: str, d_abs: float, flow: dict | None, lower_bound: bool = False) -> ItemResult:
    """PASS only when a valve set at or below design is sized for this pump's blocked outlet."""
    tag = item["tag"]
    basis = item.get("reliefBasis")
    if not basis or not basis.get("psvTag"):
        return ItemResult(tag, "BLOCK", "no relief device")
    psv = plant.get(basis["psvTag"])
    set_p = (psv or {}).get("design", {}).get("setPressure")
    if set_p is None:
        return ItemResult(tag, "NEEDS_DATA", "PSV or its set pressure not on record")
    if _above(si(set_p), d_abs):
        return ItemResult(tag, "BLOCK", "set pressure above design pressure")
    if not covers_blocked_outlet(basis.get("scenariosCovered", []), pump_tag):
        return ItemResult(tag, "BLOCK", "relief basis invalidated")
    if flow is UNREADABLE:
        raise Rejected(f"{pump_tag}: the flow at relieving pressure given is not a number with a known unit")
    cap = psv.get("design", {}).get("ratedCapacity")
    if cap is None or flow is None:
        return ItemResult(tag, "NEEDS_DATA", "capacity or flow missing")
    q_cap, q_flow = _flow_si(cap), _flow_si(flow)
    if q_cap is None or q_flow is None:
        return ItemResult(tag, "NEEDS_DATA", "capacity and flow must be volumetric")
    if q_flow < 0:
        raise Rejected(f"{pump_tag}: flow at relieving pressure is negative")
    if q_cap <= 0:
        raise Rejected(f"{basis['psvTag']}: rated capacity is not positive")
    if q_flow > q_cap * (1 + AT_LIMIT_REL):
        return ItemResult(tag, "BLOCK", "undersized")
    if lower_bound:
        return ItemResult(tag, "NEEDS_DATA", LOWER_BOUND)
    return ItemResult(tag, "PASS", "capacity sufficient")
