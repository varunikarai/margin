"""Independent verifier for check C2: pump shutoff pressure.

Written from docs/ENGINEERING-BASIS.md (C2-1.3.0) and the shared vectors only,
without reading the TypeScript engine.

At zero flow the velocity terms of the pump energy balance vanish, so

    p_shutoff = p_suction,max + rho_max * g * H0

H0 is the vendor's shutoff head for the impeller actually fitted. Without it,
the shutoff head is scaled from the reference impeller with the tip-speed
relation H0 ~ (D * N)^2, and the result is flagged as an estimate.

A vendor H0 is cross-checked against that same scaled estimate. More than 25%
away from it, the vendor value is unconfirmed and the check cannot pass; a
known limit it already exceeds still blocks.

A maximum suction pressure below absolute zero (under -1.01325 barg) is
rejected as input, once the shutoff pressure can be computed: it would lower
p_max, and could turn a BLOCK into a PASS (C2-1.1.1).

P(exceed), display only (C2-1.2.0): the chance the true shutoff pressure
reaches the lowest known downstream design pressure if the true H0 is
uniform within +/-10% of the H0 used (API 610 shutoff-head test tolerance,
as reported in Chemical Processing, 2018). It never changes the verdict.

Relief (C2-1.3.0): an item at or above its design pressure is a BLOCK unless
the relief valve on record carries a blocked outlet from this pump in full
(relief.py). Then it is NEEDS_MOC, or NEEDS_DATA while p_max rests on an
estimate or an unconfirmed vendor head. C2-1.3.1 and 1.3.2: when the change
raises the pump's flow at the relieving pressure (a higher curve, suction
pressure or density) and gives no new flow, the flow on record is only a lower bound, so
relief cannot be shown to carry it: NEEDS_DATA, or BLOCK if even the record
flow is above the valve's capacity.

Close to the limit (C2-1.4.0): a firm p_max below the limit but inside the
band is NEEDS_MOC, so the review confirms the shutoff head, unless every pump
value the change gives equals the one on record.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import relief
from quantities import P_ATM, from_si, si

FORMULA_VERSION = "C2-1.4.1"
AT_LIMIT_REL = 1e-9  # within one part in 1e9 of the limit counts as at the limit
VENDOR_HEAD_TOLERANCE = 0.25  # relative to the affinity estimate; exactly 25% is consistent
SEVERITY = {"PASS": 0, "NEEDS_MOC": 1, "NEEDS_DATA": 2, "BLOCK": 3}
SHUTOFF_HEAD_TOLERANCE = 0.10  # half-width of the uniform error on H0 behind P(exceed)


class Rejected(ValueError):
    """Input that is non-physical or impossible for the equipment."""


@dataclass(frozen=True)
class C2Result:
    status: str  # PASS | NEEDS_MOC | NEEDS_DATA | BLOCK
    estimate: bool
    shutoff_head_m: float | None = None
    shutoff_pressure_barg: float | None = None
    limit_barg: float | None = None
    limit_tag: str | None = None
    vendor_head_unconfirmed: bool = False
    exceed_probability: float | None = None  # display only, never read by the verdict


def shutoff_head(h_ref: float, d_ref: float, d_new: float,
                 n_ref: float = 1.0, n_new: float = 1.0) -> float:
    """Scale a reference shutoff head to a new impeller diameter and speed."""
    return h_ref * (d_new / d_ref) ** 2 * (n_new / n_ref) ** 2


def shutoff_pressure(p_suction: float, rho: float, g: float, h0: float) -> float:
    """Absolute discharge pressure at shutoff, Pa: suction plus rho*g*H0."""
    return p_suction + rho * g * h0


def vendor_head_differs(h_vendor: float, h_affinity: float) -> bool:
    """True if a vendor H0 is more than the tolerance away from the affinity estimate.

    The difference is relative to the estimate. With an estimate of zero, only
    a vendor head of zero agrees with it.
    """
    if h_affinity == 0:
        return h_vendor != 0
    return abs(h_vendor - h_affinity) / h_affinity > VENDOR_HEAD_TOLERANCE


def exceed_probability(p_abs: float, rise: float, limit_abs: float,
                       tol: float = SHUTOFF_HEAD_TOLERANCE) -> float:
    """Chance that p_s + rho*g*H0*(1 + e) reaches the limit, e uniform on [-tol, tol].

    Pressures in Pa absolute, rise = rho*g*H0 in Pa. The true pressure reaches
    the limit when e >= (limit - p) / rise, and a uniform e does that with
    probability (tol - e*) / (2 tol), held between 0 and 1. With no rise the
    pressure is exact: 1 at or above the limit, 0 below it.
    """
    margin = limit_abs - p_abs
    if rise <= 0:
        return 1.0 if margin <= 0 else 0.0
    e_star = margin / rise
    return min(1.0, max(0.0, (tol - e_star) / (2 * tol)))


def _field(new_spec: dict, design: dict, name: str):
    """The changed value if the change sets it, else the equipment's design value."""
    return new_spec.get(name) or design.get(name)


def _marked(m: Any) -> bool:
    """True for a value marked as an estimate in its own record (basis E2)."""
    return isinstance(m, dict) and m.get("source") == "ESTIMATE"


def _positive(name: str, value: float | None) -> None:
    if value is not None and value <= 0:
        raise Rejected(f"{name} must be positive, got {value}")


def changes_pump(new: dict, design: dict) -> bool:
    """True if the change gives a pump value that differs from the record, or that the record lacks."""
    for name in ("suctionPressureMax", "densityMax", "impellerDiameter", "speed", "shutoffHead"):
        if name not in new:
            continue
        if design.get(name) is None:
            return True
        a, b = si(new[name]), si(design[name])
        if abs(a - b) > 1e-9 * abs(b):
            return True
    return False


def verify(vector: dict[str, Any]) -> C2Result:
    """Compute the C2 verdict for one shared test vector."""
    plant = {e["tag"]: e for e in vector["plant"]}
    change = vector["change"]
    pump = plant[change["assetTag"]]
    design = pump.get("design", {})
    new = change.get("newSpec", {})
    old = change.get("oldSpec", {})
    g = si(vector["config"]["g"])
    band = float(vector["config"].get("estimateBand", 0.1))

    p_s = si(_field(new, design, "suctionPressureMax"))
    rho = si(_field(new, design, "densityMax"))
    d_ref = si(old.get("impellerDiameter") or design.get("impellerDiameter"))
    d_new = si(_field(new, design, "impellerDiameter"))
    d_max = si(design.get("impellerDiameterMaxForCasing"))
    n_ref = si(old.get("speed") or design.get("speed"))
    n_new = si(_field(new, design, "speed"))
    h_ref = si(design.get("shutoffHead"))
    h_vendor_new = new.get("shutoffHead")

    for name, value in [("density", rho), ("g", g), ("impeller diameter", d_new),
                        ("reference diameter", d_ref), ("speed", n_new), ("reference speed", n_ref)]:
        _positive(name, value)
    if h_ref is not None and h_ref < 0:
        raise Rejected("shutoff head cannot be negative")
    if h_vendor_new is not None and si(h_vendor_new) < 0:
        raise Rejected("vendor shutoff head cannot be negative")
    if d_new is not None and d_max is not None and d_new > d_max * (1 + AT_LIMIT_REL):
        raise Rejected("new impeller is larger than the casing accepts")

    # Shutoff head of the impeller actually fitted.
    unconfirmed = False
    scaled = False
    if h_vendor_new is None:
        # Missing design data, never a guess: a new impeller or speed with no
        # reference on record has nothing to scale from (E3: nothing estimated).
        if "impellerDiameter" in new and d_ref is None:
            return C2Result("NEEDS_DATA", estimate=False)
        if "speed" in new and n_ref is None:
            return C2Result("NEEDS_DATA", estimate=False)
    if h_vendor_new is not None:
        h0, estimate = si(h_vendor_new), h_vendor_new.get("source") == "ESTIMATE"
        # Cross-check it against the affinity estimate from the reference
        # impeller on record. Skipped only when the change sets a new speed
        # and there is no reference speed to scale from. Without a reference
        # head or diameter the vendor value cannot be confirmed, so it cannot
        # pass either.
        if not ("speed" in new and n_ref is None):
            if h_ref is None or d_ref is None or d_new is None:
                unconfirmed = True
            else:
                scale_speed = n_ref is not None and n_new is not None
                h_aff = shutoff_head(h_ref, d_ref, d_new,
                                     n_ref if scale_speed else 1.0, n_new if scale_speed else 1.0)
                unconfirmed = vendor_head_differs(h0, h_aff)
    elif h_ref is None:
        return C2Result("NEEDS_DATA", estimate=False)
    else:
        same_d = d_new is None or d_ref is None or d_new == d_ref
        same_n = n_new is None or n_ref is None or n_new == n_ref
        if same_d and same_n:
            h0, estimate = h_ref, False
        elif None in (d_new, d_ref) or (not same_n and None in (n_new, n_ref)):
            return C2Result("NEEDS_DATA", estimate=True)
        else:
            h0 = shutoff_head(h_ref, d_ref, d_new, n_ref or 1.0, n_new or 1.0)
            estimate = True
            scaled = True

    if p_s is None or rho is None or g is None:
        return C2Result("NEEDS_DATA", estimate=estimate, shutoff_head_m=h0,
                        vendor_head_unconfirmed=unconfirmed)

    if p_s < 0:
        raise Rejected("maximum suction pressure is below absolute zero pressure")

    # E2: an estimate also when an input the verdict rests on is marked ESTIMATE:
    # suction, density, the H0 used (with the diameters and speeds when it is
    # scaled), and the downstream design pressures. The reference H0 does not
    # count when a vendor value is given.
    used = [_field(new, design, "suctionPressureMax"), _field(new, design, "densityMax")]
    if h_vendor_new is not None:
        used.append(h_vendor_new)
    else:
        used.append(design.get("shutoffHead"))
        if scaled:
            used += [old.get("impellerDiameter") or design.get("impellerDiameter"), _field(new, design, "impellerDiameter")]
            if n_ref is not None and n_new is not None:
                used += [old.get("speed") or design.get("speed"), _field(new, design, "speed")]
    used += [plant[t]["design"].get("designPressure") for t in pump.get("downstream", []) if t in plant and "design" in plant[t]]
    if any(_marked(m) for m in used):
        estimate = True
    p_abs = shutoff_pressure(p_s, rho, g, h0)
    p_barg = from_si(p_abs, "barg")

    # Known downstream limits, and whether any downstream item lacks one.
    limits, missing = [], False
    for tag in pump.get("downstream", []):
        dp = plant.get(tag, {}).get("design", {}).get("designPressure")
        if dp is None:
            missing = True
        else:
            limits.append((si(dp), tag))
    if not limits:
        return C2Result("NEEDS_DATA", estimate, h0, p_barg, vendor_head_unconfirmed=unconfirmed)

    # The binding limit is the lowest known design pressure. Compare in gauge
    # terms, the way the basis states the band.
    limit_abs, limit_tag = min(limits)
    limit_barg = from_si(limit_abs, "barg")
    p_gauge = p_abs - P_ATM
    p_exceed = exceed_probability(p_abs, rho * g * h0, limit_abs)

    # Item by item, the worst wins. A known limit exceeded blocks even if
    # another item's data is missing or the vendor head is unconfirmed, unless
    # relief carries it; otherwise either means NEEDS_DATA, never a pass.
    # p_max above still comes from the vendor head.
    flow, lower_bound = relief.pump_flow(new, design)
    found = {"NEEDS_DATA"} if missing or unconfirmed else {"PASS"}
    for item_abs, tag in limits:
        item_gauge = item_abs - P_ATM
        if p_gauge >= item_gauge * (1 - AT_LIMIT_REL):
            try:
                r = relief.blocked_outlet_relief(plant, plant[tag], pump["tag"], item_abs, flow, lower_bound)
            except relief.Rejected as err:
                raise Rejected(str(err)) from err
            if r.status == "PASS":
                found.add("NEEDS_DATA" if estimate or unconfirmed else "NEEDS_MOC")
            elif r.reason == relief.LOWER_BOUND:
                found.add("NEEDS_DATA")  # listed for the case, but the new curve's flow is not given
            else:
                found.add("BLOCK")
        elif p_gauge >= item_gauge * (1 - band):
            if estimate:
                found.add("NEEDS_DATA")
            elif changes_pump(new, design):
                found.add("NEEDS_MOC")
    status = max(found, key=SEVERITY.__getitem__)
    return C2Result(status, estimate, h0, p_barg, limit_barg, limit_tag, unconfirmed, p_exceed)
