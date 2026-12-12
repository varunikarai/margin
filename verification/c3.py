"""Independent verifier for check C3: setpoint ordering.

Written from docs/ENGINEERING-BASIS.md (C3-1.3.0) and the shared vectors only,
without reading the TypeScript check.

Five values protect an item as pressure rises, and every pair on record must
keep the order (compared in absolute pressure)

    operatingPressureMax < alarmHigh < tripHighHigh < setPressure <= designPressure

Every pair, not only neighbours, so an item with no trip still has its alarm
compared with the relief set. Non-neighbour pairs inherit the strict `<`
(op < alarm < set <= design gives op < design). Values within one part in
10^9 of each other count as equal, so an equal pair breaks a strict `<` and
satisfies set <= design.

The four item values come from the protected item's design data; the set
pressure from the PSV named in its `reliefBasis.psvTag`. A value the change
proposes (`newSpec` or `proposedSetpoints`) replaces the record for the asset
being changed. A set pressure proposed on the item, or an item value proposed
on a PSV, is never compared (C3-1.1.0).

    the change sets none of the five values            -> does not apply (None)
    one of the five set on a transmitter or a pump      -> NEEDS_DATA (compared with nothing)
    a PSV change that no item's relief basis names      -> NEEDS_DATA
    any pair out of order                               -> BLOCK (every broken pair listed)
    design pressure missing, or the named PSV has no
      set pressure on record                            -> NEEDS_DATA
    a value proposed on the wrong item                  -> NEEDS_DATA
    otherwise                                           -> PASS

A PSV change checks every item whose relief basis names it; the worst item
decides. An absent operating max, alarm or trip, or no relief device at all,
is a note, not a failure. Operating max above 90% of the set pressure (gauge)
is a note only.

Where the basis is silent the choice is written here and the differential
test reports any disagreement:
- A change "sets" a value when the key is in `newSpec` or `proposedSetpoints`.
  When both carry it, `proposedSetpoints` wins.
- A vessel, an exchanger or a line can be the protected item (a line with a
  thermal relief valve, say).

Gaps this verifier found, both settled by the C3 author:
- G1: a change to a transmitter or pump that sets one of the five values
  (PT-201's alarm moved above V-201's trip, say) did not run C3 in the
  engine; C3-1.3.0 makes it NEEDS_DATA on both sides.
- G2: a proposed pressure below absolute zero (operating max -3 barg) was
  accepted by the engine and could PASS; fixed in C3-1.2.0, both reject it.
- A relief basis naming a PSV that is not in the plant is the same as a named
  PSV with no set pressure: NEEDS_DATA.
- A proposed value that is not a pressure, or below absolute zero, is rejected
  as impossible input (Rejected), as the engine does with EngineInputError.
  The differential found the engine accepts a value below absolute zero
  (gap G2 below).
- The notes are one per absent layer per item ("no relief device" stands for
  the absent set pressure), plus the 90% note; on a PSV change, each protected
  item contributes its own.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

from quantities import P_ATM, dimension, to_si

FORMULA_VERSION = "C3-1.3.0"
EQUAL_REL = 1e-9
SIMMER_FRACTION = 0.90
SEVERITY = {"PASS": 0, "NEEDS_MOC": 1, "NEEDS_DATA": 2, "BLOCK": 3}

# The order, lowest first; every value but the set pressure lives on the item.
ORDER = ("operatingPressureMax", "alarmHigh", "tripHighHigh", "setPressure", "designPressure")
ITEM_KEYS = frozenset(ORDER) - {"setPressure"}
LABEL = {
    "operatingPressureMax": "operating max",
    "alarmHigh": "alarm (PAH)",
    "tripHighHigh": "trip (PAHH)",
    "setPressure": "relief set",
    "designPressure": "design",
}
PROTECTED_KINDS = ("vessel", "exchanger", "line")
_PRESSURE_DIM = dimension("Pa")
# Absolute pressure spellings pint does not know (the engine accepts psia).
_UNITS = {"psia": "psi"}


class Rejected(ValueError):
    """Input the engine refuses as impossible: not a pressure, or below vacuum."""


@dataclass(frozen=True)
class Pair:
    low: str
    low_abs: float
    high: str
    high_abs: float

    @property
    def strict(self) -> bool:
        return not (self.low == "setPressure" and self.high == "designPressure")

    def phrase(self) -> str:
        sign = "≥" if self.strict else ">"
        return f"{LABEL[self.low]} {barg(self.low_abs):.3f} barg {sign} {LABEL[self.high]} {barg(self.high_abs):.3f} barg"


@dataclass(frozen=True)
class ItemResult:
    tag: str
    status: str
    broken: tuple[Pair, ...]
    missing: tuple[str, ...]  # required values not on record
    notes: tuple[str, ...]
    absent: tuple[str, ...] = ()  # operating max, alarm, trip: noted, not failed
    relief: bool = True  # False: no relief device on record
    simmer: bool = False  # operating max above 90% of set (gauge)


@dataclass(frozen=True)
class C3Result:
    status: str
    items: tuple[ItemResult, ...]
    misplaced: tuple[str, ...] = ()  # proposed keys that belong on another item
    lines: tuple[str, ...] = field(default=())  # arithmetic-style sentences

    @property
    def notes(self) -> tuple[str, ...]:
        return tuple(n for i in self.items for n in i.notes)

    @property
    def broken(self) -> tuple[Pair, ...]:
        return tuple(p for i in self.items for p in i.broken)


def barg(p_abs: float) -> float:
    return (p_abs - P_ATM) / 1e5


def equal(a: float, b: float) -> bool:
    return abs(a - b) <= EQUAL_REL * max(abs(a), abs(b))


def in_order(pair: Pair) -> bool:
    if equal(pair.low_abs, pair.high_abs):
        return not pair.strict
    return pair.low_abs < pair.high_abs


def _pressure(field_: Any, where: str) -> float:
    if not isinstance(field_, dict) or "value" not in field_ or "unit" not in field_:
        raise Rejected(f"{where}: not a measured value")
    value = field_["value"]
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise Rejected(f"{where}: value is not a finite number")
    unit = _UNITS.get(field_["unit"], field_["unit"])
    try:
        if dimension(unit) != _PRESSURE_DIM:
            raise Rejected(f"{where}: {field_['unit']} is not a pressure unit")
        p = to_si(float(value), unit)
    except Rejected:
        raise
    except Exception as err:  # pint: unknown unit
        raise Rejected(f"{where}: unknown unit {field_['unit']!r}") from err
    if p < 0:
        raise Rejected(f"{where}: below absolute zero pressure")
    return p


def proposed(change: dict) -> dict[str, Any]:
    """The five values the change sets; proposedSetpoints wins over newSpec."""
    out: dict[str, Any] = {}
    for source in (change.get("newSpec") or {}, change.get("proposedSetpoints") or {}):
        for k in ORDER:
            if k in source:
                out[k] = source[k]
    return out


def applies(change: dict) -> bool:
    return bool(proposed(change))


def _design(asset: dict | None, key: str) -> Any:
    return ((asset or {}).get("design") or {}).get(key)


def check_item(plant: dict[str, dict], item: dict, overrides: dict[str, float], set_override: float | None) -> ItemResult:
    """One protected item, with the change's correctly placed values applied."""
    values: dict[str, float] = {}
    for k in ITEM_KEYS:
        if k in overrides:
            values[k] = overrides[k]
        elif (f := _design(item, k)) is not None:
            values[k] = _pressure(f, f"{item['tag']}.{k}")

    missing: list[str] = []
    notes: list[str] = []
    psv_tag = (item.get("reliefBasis") or {}).get("psvTag")
    if psv_tag:
        if set_override is not None:
            values["setPressure"] = set_override
        elif (f := _design(plant.get(psv_tag), "setPressure")) is not None:
            values["setPressure"] = _pressure(f, f"{psv_tag}.setPressure")
        else:
            missing.append("setPressure")
    else:
        notes.append(f"{item['tag']}: no relief device on record")
    if "designPressure" not in values:
        missing.append("designPressure")
    for k in ("operatingPressureMax", "alarmHigh", "tripHighHigh"):
        if k not in values:
            notes.append(f"{item['tag']}: {LABEL[k]} not on record")

    present = [k for k in ORDER if k in values]
    broken = tuple(
        p
        for i, lo in enumerate(present)
        for hi in present[i + 1 :]
        if not in_order(p := Pair(lo, values[lo], hi, values[hi]))
    )

    simmer = False
    op, sp = values.get("operatingPressureMax"), values.get("setPressure")
    if op is not None and sp is not None:
        op_g, limit_g = op - P_ATM, SIMMER_FRACTION * (sp - P_ATM)
        simmer = op_g > limit_g and not equal(op_g, limit_g)
        if simmer:
            notes.append(f"{item['tag']}: operating max above 90% of set pressure; check the valve's simmer and reseat data")

    if broken:
        status = "BLOCK"
    elif missing:
        status = "NEEDS_DATA"
    else:
        status = "PASS"
    absent = tuple(k for k in ("operatingPressureMax", "alarmHigh", "tripHighHigh") if k not in values)
    return ItemResult(item["tag"], status, broken, tuple(missing), tuple(notes), absent, bool(psv_tag), simmer)


def verify(vector: dict[str, Any]) -> C3Result | None:
    """The C3 result, or None when the change sets none of the five values."""
    change = vector["change"]
    props = proposed(change)
    if not props:
        return None
    plant = {e["tag"]: e for e in vector["plant"]}
    asset = plant.get(change["assetTag"]) or {"tag": change["assetTag"], "kind": None, "design": {}}
    is_psv = asset.get("kind") == "psv"

    misplaced = tuple(k for k in props if (k in ITEM_KEYS) == is_psv)
    placed = {k: _pressure(v, f"{change['assetTag']}.{k} (proposed)") for k, v in props.items() if k not in misplaced}
    # Proposed values that are not compared are still read, so an impossible one is refused.
    for k in misplaced:
        _pressure(props[k], f"{change['assetTag']}.{k} (proposed)")

    lines: list[str] = []
    if not is_psv and asset.get("kind") not in (None, *PROTECTED_KINDS):
        for k in placed:
            lines.append(f"{LABEL[k]} proposed on {asset['tag']}, a {asset['kind']}: not compared with any other layer")
        return C3Result("NEEDS_DATA", (), tuple(props), tuple(lines))
    if is_psv:
        protected = [e for e in vector["plant"] if (e.get("reliefBasis") or {}).get("psvTag") == asset["tag"]]
        items = tuple(check_item(plant, e, {}, placed.get("setPressure")) for e in protected)
    else:
        items = (check_item(plant, asset, placed, None),)

    lines += [p.phrase() for i in items for p in i.broken]
    for k in misplaced:
        where = "its relief valve" if not is_psv else "the item it protects"
        lines.append(f"{LABEL[k]} proposed on {asset['tag']}: not compared (it belongs on {where})")

    if not items:
        return C3Result("NEEDS_DATA", items, misplaced, tuple(lines))
    status = max((i.status for i in items), key=SEVERITY.__getitem__)
    if misplaced and status != "BLOCK":
        status = "NEEDS_DATA"
    return C3Result(status, items, misplaced, tuple(lines))
