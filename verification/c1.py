"""Independent verifier for check C1: replacement in kind.

Written from docs/ENGINEERING-BASIS.md (C1-1.0.0) and the shared vectors only,
without reading the TypeScript check. C1-1.1.0 (2026-12-08) is mirrored from
the basis's new rule on old values: the plant record's value whenever the
record has the field; the change's oldSpec only fills a gap (user-given); an
oldSpec that disagrees with the record is NEEDS_DATA, ahead of every other row.
Field names are a dict's own keys here, so `constructor` or `toString` are
unknown fields like any other, as the engine now reads them too.

OSHA 29 CFR 1910.119(b): a replacement in kind is "a replacement which
satisfies the design specification". So the question is field by field: does
every design-relevant value in the proposed change equal the value it
replaces? The requester's label ("like-for-like") is never read.

Where the basis is silent, this verifier makes the choice written here, and
test_c1_differential.py names every place the engine chose differently
(gaps G1 and G2, for the C1 author to settle in the basis):

- G1, which field names are administrative. The basis gives two examples,
  "supplier name or purchase order number". This verifier lists exactly
  those two, as `supplier` (vector c1-003) and `purchaseOrder` (the spelling
  the engine answers to, found by black-box probing). The engine also treats
  `workOrder` and `notes` as administrative; the basis does not say so.
- G2, a permanent change with one field missing its old value and another
  differing: the worse status wins here (NEEDS_DATA, refused at approval).
  The engine says NEEDS_MOC (allowed at approval). A temporary change is
  NEEDS_MOC whatever its fields say: the basis's first row, confirmed by
  vector c1-005.
- Values of different kinds (a measurement against one of another dimension,
  against a bare number, or against text) are different values, so
  NEEDS_MOC. The engine's C1 agrees; the engine as a whole may still reject
  such a change when another check (C2) cannot read the value.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from quantities import dimension, to_si

FORMULA_VERSION = "C1-1.1.0"
EQUAL_REL = 1e-9  # numbers equal within one part in 1e9, after conversion to SI

# Basis: "supplier name or purchase order number" (gap G1 above). Default-deny:
# anything not listed here is part of the design specification.
ADMINISTRATIVE = frozenset({"supplier", "purchaseOrder"})


class Rejected(ValueError):
    """Input the check cannot read at all (not missing data, which is NEEDS_DATA)."""


@dataclass(frozen=True)
class C1Result:
    status: str  # PASS | NEEDS_MOC | NEEDS_DATA
    estimate: bool = False
    differs: tuple[str, ...] = field(default_factory=tuple)
    missing_old: tuple[str, ...] = field(default_factory=tuple)
    temporary: bool = False
    conflicts: tuple[str, ...] = field(default_factory=tuple)  # oldSpec disagrees with the record
    user_given: tuple[str, ...] = field(default_factory=tuple)  # old value only in oldSpec


def _is_measurement(v: Any) -> bool:
    return isinstance(v, dict) and "value" in v and "unit" in v


def same_value(old: Any, new: Any) -> bool:
    """Equal per the basis: numbers in SI within 1e-9 relative, text exactly after trimming."""
    if _is_measurement(old) and _is_measurement(new):
        if dimension(old["unit"]) != dimension(new["unit"]):
            return False
        a, b = to_si(float(old["value"]), old["unit"]), to_si(float(new["value"]), new["unit"])
        return abs(a - b) <= EQUAL_REL * max(abs(a), abs(b))
    if _is_measurement(old) or _is_measurement(new):
        return False
    if isinstance(old, str) and isinstance(new, str):
        return old.strip() == new.strip()
    if isinstance(old, bool) or isinstance(new, bool):
        return type(old) is type(new) and old == new
    if isinstance(old, (int, float)) and isinstance(new, (int, float)):
        return abs(old - new) <= EQUAL_REL * max(abs(old), abs(new))
    return old == new


def verify(vector: dict[str, Any]) -> C1Result:
    change = vector["change"]
    plant = {e["tag"]: e for e in vector["plant"]}
    asset = plant.get(change["assetTag"])
    if asset is None:
        raise Rejected(f"asset {change['assetTag']} is not in the plant")
    design = asset.get("design", {})
    old_spec = change.get("oldSpec") or {}
    new_spec = change.get("newSpec") or {}

    differs: list[str] = []
    missing: list[str] = []
    conflicts: list[str] = []
    user_given: list[str] = []
    for name, new in new_spec.items():
        if name in ADMINISTRATIVE:
            continue
        # C1-1.1.0: the plant record first; oldSpec only where the record has no value.
        if name in design:
            old = design[name]
            if name in old_spec and not same_value(old, old_spec[name]):
                conflicts.append(name)
        elif name in old_spec:
            old = old_spec[name]
            user_given.append(name)
        else:
            missing.append(name)
            continue
        if not same_value(old, new):
            differs.append(name)

    temporary = change.get("type") == "temporary"
    if conflicts:
        status = "NEEDS_DATA"
    elif temporary:
        status = "NEEDS_MOC"
    elif missing:
        status = "NEEDS_DATA"
    elif differs:
        status = "NEEDS_MOC"
    else:
        status = "PASS"
    return C1Result(
        status=status, differs=tuple(differs), missing_old=tuple(missing), temporary=temporary,
        conflicts=tuple(conflicts), user_given=tuple(user_given),
    )
