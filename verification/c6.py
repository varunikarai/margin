"""Independent verifier for check C6: trapped-liquid thermal expansion.

Written from docs/ENGINEERING-BASIS.md (C6-1.3.0) and the shared vectors only,
without reading the TypeScript check.

A liquid-full section closed in at both ends that then warms cannot grow, so
it is compressed instead. At constant volume, 0 = beta dT - kappa dp, so

    dp      = (beta / kappa) * (T_max - T_blocked)     (0 if it does not warm)
    p_final = p_blocked + dp

with beta at T_max and kappa where it is lowest in the warming range (the
record's job, not this file's: the values are taken as given). Rules, in the
basis's order:

    change sets no C6 input on a line            -> does not apply (None)
    canBeBlockedIn false                         -> PASS (nothing to trap)
    canBeBlockedIn not recorded                  -> NEEDS_DATA
    relief basis lists "thermal expansion" and
      its PSV is on record                       -> PASS (dp shown if computable)
    pressure, temperatures, beta, kappa or
      design pressure missing                    -> NEEDS_DATA
    T_max <= T_blocked                           -> dp = 0, p_final = p_blocked
    p_final at or above design (1 part in 1e9)   -> BLOCK
    otherwise                                    -> PASS

A negative beta or a kappa (or bulk modulus) <= 0 is rejected as input. So is a
value no plant can have (C6-1.2.1): a blocked-in or design pressure below
absolute zero (under -1.01325 barg), or a blocked-in or maximum temperature at
or below 0 K. A temperature typed below absolute zero would read as a cooling
and pass.

Water data, checked independently against IAPWS-95 (the iapws package, at
1 atm) on 2026-12-05: at 30 C beta = 3.034e-4 1/K and kappa = 4.477e-10 1/Pa,
so beta/kappa = 6.78 bar/K; the basis's 3.03e-4, 4.48e-10 and 6.76 bar/K agree
to 0.2%. Kappa's minimum is 4.415e-10 1/Pa at 46.5 C (basis: about 46 C,
4.42e-10). test_c6_properties.py pins these against Kell's 1975 correlation.

Where the basis is silent, the choice is written here and the differential
test reports any disagreement:
- Each input comes from the change's newSpec if it sets it, else the line's
  design data; a relief basis set in newSpec replaces the line's.
- Compressibility wins over bulk modulus at the same level; a change setting
  either one overrides the record's value of both.
- "thermal expansion" matches ignoring case and all whitespace (as C5 reads
  "spacing ignored"), as a whole scenario, not as part of a longer one.
- "PSV on record" means the relief basis names a tag that is in the plant.
- Invalid beta or kappa is rejected once the section can be closed in,
  before the relief row: the first two rows decide without the numbers. A
  pressure or temperature below absolute zero is rejected at the same point.
- The result is never an estimate (the basis does not mark one).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from quantities import P_ATM, si

FORMULA_VERSION = "C6-1.3.0"
AT_LIMIT_REL = 1e-9

INPUTS = (
    "canBeBlockedIn", "blockedInPressure", "blockedInTemperature", "maxTemperature",
    "thermalExpansionCoeff", "compressibility", "bulkModulus", "designPressure", "reliefBasis",
)


class Rejected(ValueError):
    """Input the basis rejects: negative beta, or kappa / bulk modulus not positive."""


@dataclass(frozen=True)
class C6Result:
    status: str  # PASS | BLOCK | NEEDS_DATA
    reason: str
    estimate: bool = False
    pressure_rise_bar: float | None = None
    final_pressure_barg: float | None = None


def pressure_rise(beta: float, kappa: float, dT: float) -> float:
    """Pa. Constant-volume rise of a liquid warmed by dT kelvin; none if it does not warm."""
    return beta / kappa * dT if dT > 0 else 0.0


def covers_thermal(scenarios: list[str]) -> bool:
    return any(re.sub(r"\s+", "", s).lower() == "thermalexpansion" for s in scenarios)


def _at_or_above(value_abs: float, limit_abs: float) -> bool:
    return value_abs - P_ATM >= (limit_abs - P_ATM) * (1 - AT_LIMIT_REL)


def _kappa(new: dict, design: dict) -> float | None:
    for spec in (new, design):
        if spec.get("compressibility") is not None:
            k = si(spec["compressibility"])
            if k <= 0:
                raise Rejected(f"compressibility must be positive, got {k}")
            return k
        if spec.get("bulkModulus") is not None:
            b = si(spec["bulkModulus"])
            if b <= 0:
                raise Rejected(f"bulk modulus must be positive, got {b}")
            return 1.0 / b
    return None


def verify(vector: dict[str, Any]) -> C6Result | None:
    plant = {e["tag"]: e for e in vector["plant"]}
    change = vector["change"]
    line = plant.get(change["assetTag"])
    new = change.get("newSpec") or {}
    if line is None or line.get("kind") not in ("line", "exchanger") or not any(k in new for k in INPUTS):
        return None
    design = line.get("design") or {}

    def field(name: str):
        return new[name] if new.get(name) is not None else design.get(name)

    blockable = field("canBeBlockedIn")
    if blockable is False:
        return C6Result("PASS", "nothing to trap")
    if blockable is not True:
        return C6Result("NEEDS_DATA", "not recorded whether it can be closed in")

    beta = si(field("thermalExpansionCoeff"))
    if beta is not None and beta < 0:
        raise Rejected(f"expansion coefficient cannot be negative, got {beta}")
    kappa = _kappa(new, design)

    p_b = si(field("blockedInPressure"))
    t_b = si(field("blockedInTemperature"))
    t_max = si(field("maxTemperature"))
    design_p = si(field("designPressure"))

    # Typos, never plant data: refused once the section can be closed in, before
    # the relief row and before any missing-data row, as the engine does (PR 77).
    for name, x in (("blocked-in pressure", p_b), ("design pressure", design_p)):
        if x is not None and x < 0:
            raise Rejected(f"{name} is below absolute zero pressure")
    for name, x in (("blocked-in temperature", t_b), ("maximum temperature", t_max)):
        if x is not None and x <= 0:
            raise Rejected(f"{name} is at or below absolute zero")

    dp = None if None in (beta, kappa, t_b, t_max) else pressure_rise(beta, kappa, t_max - t_b)
    rise = None if dp is None else dp / 1e5
    final = None if dp is None or p_b is None else (p_b + dp - P_ATM) / 1e5

    basis = new.get("reliefBasis") or line.get("reliefBasis") or {}
    psv = basis.get("psvTag")
    if psv and psv in plant and covers_thermal(basis.get("scenariosCovered") or []):
        return C6Result("PASS", "thermal relief carries the case", False, rise, final)

    if None in (p_b, t_b, t_max, beta, kappa, design_p):
        return C6Result("NEEDS_DATA", "input missing", False, rise, final)

    warms = t_max > t_b
    if _at_or_above(p_b + dp, design_p):
        reason = "can exceed design pressure" if warms else "closed in at or above its design pressure"
        return C6Result("BLOCK", reason, False, rise, final)
    return C6Result("PASS", "below design pressure" if warms else "does not warm", False, rise, final)
