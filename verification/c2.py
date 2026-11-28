"""Independent verifier for check C2: pump shutoff pressure.

Written from docs/ENGINEERING-BASIS.md (C2-1.0.0) and the shared vectors only,
without reading the TypeScript engine.

At zero flow the velocity terms of the pump energy balance vanish, so

    p_shutoff = p_suction,max + rho_max * g * H0

H0 is the vendor's shutoff head for the impeller actually fitted. Without it,
the shutoff head is scaled from the reference impeller with the tip-speed
relation H0 ~ (D * N)^2, and the result is flagged as an estimate.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from quantities import P_ATM, from_si, si

FORMULA_VERSION = "C2-1.0.0"
AT_LIMIT_REL = 1e-9  # within one part in 1e9 of the limit counts as at the limit


class Rejected(ValueError):
    """Input that is non-physical or impossible for the equipment."""


@dataclass(frozen=True)
class C2Result:
    status: str  # PASS | BLOCK | NEEDS_DATA
    estimate: bool
    shutoff_head_m: float | None = None
    shutoff_pressure_barg: float | None = None
    limit_barg: float | None = None
    limit_tag: str | None = None


def shutoff_head(h_ref: float, d_ref: float, d_new: float,
                 n_ref: float = 1.0, n_new: float = 1.0) -> float:
    """Scale a reference shutoff head to a new impeller diameter and speed."""
    return h_ref * (d_new / d_ref) ** 2 * (n_new / n_ref) ** 2


def shutoff_pressure(p_suction: float, rho: float, g: float, h0: float) -> float:
    """Absolute discharge pressure at shutoff, Pa: suction plus rho*g*H0."""
    return p_suction + rho * g * h0


def _field(new_spec: dict, design: dict, name: str):
    """The changed value if the change sets it, else the equipment's design value."""
    return new_spec.get(name) or design.get(name)


def _positive(name: str, value: float | None) -> None:
    if value is not None and value <= 0:
        raise Rejected(f"{name} must be positive, got {value}")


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
    if d_new is not None and d_max is not None and d_new > d_max * (1 + AT_LIMIT_REL):
        raise Rejected("new impeller is larger than the casing accepts")

    # Shutoff head of the impeller actually fitted.
    if h_vendor_new is not None:
        h0, estimate = si(h_vendor_new), h_vendor_new.get("source") == "ESTIMATE"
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

    if p_s is None or rho is None or g is None:
        return C2Result("NEEDS_DATA", estimate=estimate, shutoff_head_m=h0)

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
        return C2Result("NEEDS_DATA", estimate, h0, p_barg)

    # The binding limit is the lowest known design pressure. Compare in gauge
    # terms, the way the basis states the band.
    limit_abs, limit_tag = min(limits)
    limit_barg = from_si(limit_abs, "barg")
    limit_gauge = limit_abs - P_ATM
    p_gauge = p_abs - P_ATM

    # A known limit exceeded blocks even if another item's data is missing;
    # otherwise missing data means NEEDS_DATA, never a pass.
    if p_gauge >= limit_gauge * (1 - AT_LIMIT_REL):
        status = "BLOCK"
    elif missing:
        status = "NEEDS_DATA"
    elif estimate and p_gauge >= limit_gauge * (1 - band):
        status = "NEEDS_DATA"
    else:
        status = "PASS"
    return C2Result(status, estimate, h0, p_barg, limit_barg, limit_tag)
