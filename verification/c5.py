"""Independent verifier for check C5: relief basis.

Written from docs/ENGINEERING-BASIS.md (C5-1.0.0) and the shared vectors. The
shutoff pressure p_max comes from the independent C2 verifier (c2.py), not
from the engine. Disclosure: the session that wrote this had read lines 155
to 215 of c5-relief.ts (its limit cases) on 2026-12-04 while building the
panel gauge; it did not open the file while writing this.

Protection by design: if the changed pump's shutoff pressure stays below an
item's design pressure, a blocked outlet cannot overpressure that item, so no
relief valve was ever sized for it. C5 asks, for each item downstream of the
pump, whether the change removed that protection without the relief basis
covering it. Per item:

    no design pressure, or no p_max from C2       -> NEEDS_DATA
    p_max below design pressure                    -> PASS (protection holds)
    no relief device                               -> BLOCK
    PSV set pressure above design pressure         -> BLOCK
    "blocked outlet: <pump>" not in the basis      -> BLOCK (basis invalidated)
    capacity or pump flow at relieving missing     -> NEEDS_DATA
    negative pump flow, or capacity <= 0           -> Rejected (C5-1.0.1)
    pump flow above rated capacity                 -> BLOCK (undersized)
    otherwise                                      -> PASS

The worst item decides; the result is an estimate when p_max is. "At or
above" uses the same rule as C2: within one part in 10^9 of the limit
(gauge) counts as at it.

Where the basis is silent, the choice is written here and the differential
test reports any disagreement:
- The set-pressure row is checked only once p_max reaches design pressure
  (row order in the basis: a PASS by protection comes first).
- A relief basis naming a PSV that is not in the plant, or a PSV with no set
  pressure, is NEEDS_DATA.
- A scenario matches "blocked outlet: <pump>" ignoring case and all
  whitespace; a bare "blocked outlet" does not (basis, and vector c5-006).
- Pump flow at relieving pressure comes from the change first, then the
  pump's design data. Capacity and flow that are not both volumetric flows
  are NEEDS_DATA.

C5-1.0.1 (2026-12-08), mirrored from the basis change in the same Claude
session as the engine change: a negative pump flow at relieving pressure, or
a rated capacity of zero or less, is refused as input where the two are
compared (after the volumetric row), as C2 and C6 refuse a value below
absolute zero. Zero flow stays valid (shutoff below the relieving pressure).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

import c2
from quantities import P_ATM, si, ureg

# Flow units the vectors use; quantities.py has no aliases for them.
_FLOW = {"m3/h": "m**3/hour", "m3/s": "m**3/s"}


def _flow_si(field: dict) -> float | None:
    unit = _FLOW.get(field["unit"])
    if unit is None:
        return None
    return ureg.Quantity(float(field["value"]), unit).to("m**3/s").magnitude

FORMULA_VERSION = "C5-1.0.1"
AT_LIMIT_REL = 1e-9
SEVERITY = {"PASS": 0, "NEEDS_MOC": 1, "NEEDS_DATA": 2, "BLOCK": 3}


class Rejected(ValueError):
    """Input the engine refuses as impossible (from C2, or C5's own flow and capacity)."""


@dataclass(frozen=True)
class ItemResult:
    tag: str
    status: str
    reason: str


@dataclass(frozen=True)
class C5Result:
    status: str
    estimate: bool
    p_max_barg: float | None
    items: tuple[ItemResult, ...]


def _norm(s: str) -> str:
    return re.sub(r"\s+", "", s).lower()


def covers_blocked_outlet(scenarios: list[str], pump_tag: str) -> bool:
    want = _norm(f"blocked outlet:{pump_tag}")
    return any(_norm(s) == want for s in scenarios)


def _at_or_above(value_abs: float, limit_abs: float) -> bool:
    return value_abs - P_ATM >= (limit_abs - P_ATM) * (1 - AT_LIMIT_REL)


def _above(value_abs: float, limit_abs: float) -> bool:
    return value_abs - P_ATM > (limit_abs - P_ATM) * (1 + AT_LIMIT_REL)


def _item(plant: dict, tag: str, pump_tag: str, p_abs: float | None, flow: dict | None) -> ItemResult:
    item = plant.get(tag)
    dp = (item or {}).get("design", {}).get("designPressure")
    if dp is None or p_abs is None:
        return ItemResult(tag, "NEEDS_DATA", "no design pressure" if dp is None else "no p_max")
    d_abs = si(dp)
    if not _at_or_above(p_abs, d_abs):
        return ItemResult(tag, "PASS", "protection by design holds")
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
    return ItemResult(tag, "PASS", "capacity sufficient")


def verify(vector: dict[str, Any]) -> C5Result:
    try:
        r2 = c2.verify(vector)
    except c2.Rejected as err:
        raise Rejected(str(err)) from err
    plant = {e["tag"]: e for e in vector["plant"]}
    change = vector["change"]
    pump = plant[change["assetTag"]]
    p_abs = None if r2.shutoff_pressure_barg is None else r2.shutoff_pressure_barg * 1e5 + P_ATM
    flow = (change.get("newSpec") or {}).get("flowAtRelievingPressure") or pump.get("design", {}).get("flowAtRelievingPressure")
    items = tuple(_item(plant, t, pump["tag"], p_abs, flow) for t in pump.get("downstream", []))
    if not items:
        return C5Result("NEEDS_DATA", r2.estimate, r2.shutoff_pressure_barg, items)
    status = max((i.status for i in items), key=SEVERITY.__getitem__)
    return C5Result(status, r2.estimate, r2.shutoff_pressure_barg, items)
