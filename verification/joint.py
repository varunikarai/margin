"""Independent mirror of B7: the joint evaluation of the open changes on one
pressure path (docs/ENGINEERING-BASIS.md#b7, J-1.3.0).

Written from the basis section and the shared vectors, with the single-change
verdicts taken from the independent verifiers (c2.py, c3.py, c5.py, c6.py),
never from the engine. Disclosure: this was written in the same Claude
session as the engine's joint.ts (2026-12-11), so the composition rules are
not independently verified until a second person signs them off.

The rules, in the order the basis gives them:

1. Pressure path of the candidate's asset: every group (an item and its
   `downstream` list) containing the asset, or an item whose relief basis
   names the asset; plus the asset; plus the relief valve named by each item
   in those groups.
2. The other open changes on that path, each counted once, sorted by id.
   None: PASS, nothing compounds, no runs.
3. Combined state of each asset: its changes (the candidate included),
   sorted by id, merged field by field; a change's fields are its newSpec with
   its proposedSetpoints over it, as C3 reads them.
   A field a later change sets to a value different from the first is a
   conflict; any conflict makes the verdict NEEDS_DATA with no runs. Not a
   conflict (J-1.1.0): an administrative field, or a value equal to the one on
   the plant record beside a value that differs from it (the new value is used).
4. For each asset with a combined change, in tag order, the checks C2, C3,
   C5, C6 that apply to it run on the plant with every other asset's combined
   numbers (value + unit) laid over its record; the asset's own record is not
   overlaid. "Alone" is the same check on each of the asset's changes against
   the plant record.
5. The verdict is the worst run (PASS with no runs).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

import c2
import c3
import c5
import c6
import relief

FORMULA_VERSION = "J-1.3.0"
SEVERITY = {"PASS": 0, "NEEDS_MOC": 1, "NEEDS_DATA": 2, "BLOCK": 3}
# Basis, B7 rule 3: no limit depends on these.
ADMINISTRATIVE = {"supplier", "purchaseOrder", "workOrder", "requestedBy", "notes", "label"}
C2_TRIGGERS = ("impellerDiameter", "speed", "shutoffHead", "suctionPressureMax", "densityMax")


class Rejected(ValueError):
    """A single-change verifier refused the combined (or a single) state as input."""


@dataclass(frozen=True)
class Run:
    asset: str
    check: str
    status: str
    alone: dict[str, str]
    p_max_barg: float | None = None
    shutoff_head_m: float | None = None


@dataclass(frozen=True)
class JointResult:
    status: str
    path: tuple[str, ...]
    contributing: tuple[str, ...]
    conflicts: tuple[str, ...] = ()
    runs: tuple[Run, ...] = field(default_factory=tuple)


def path_of(asset: str, plant: list[dict]) -> tuple[str, ...]:
    seeds = {asset} | {e["tag"] for e in plant if (e.get("reliefBasis") or {}).get("psvTag") == asset}
    tags = set(seeds)
    for e in plant:
        group = [e["tag"], *e.get("downstream", [])]
        if seeds & set(group):
            tags.update(group)
    by_tag = {e["tag"]: e for e in plant}
    for t in list(tags):
        psv = ((by_tag.get(t) or {}).get("reliefBasis") or {}).get("psvTag")
        if psv:
            tags.add(psv)
    return tuple(sorted(tags))


def _is_number(x: Any) -> bool:
    return isinstance(x, (int, float)) and not isinstance(x, bool)


def same(a: Any, b: Any) -> bool:
    """JSON equality: numbers by value (1 == 1.0), no bool/number mixing."""
    if _is_number(a) and _is_number(b):
        return a == b
    if type(a) is not type(b):
        return False
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(same(a[k], b[k]) for k in a)
    if isinstance(a, list):
        return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    return a == b


def _quantity(x: Any) -> bool:
    return (isinstance(x, dict) and _is_number(x.get("value")) and math.isfinite(x["value"])
            and isinstance(x.get("unit"), str))


def _on_record(v: Any, recorded: Any) -> bool:
    if _quantity(v) and _quantity(recorded):
        return v["value"] == recorded["value"] and v["unit"] == recorded["unit"]
    return same(v, recorded)


FLOW = "flowAtRelievingPressure"


def _fields(ch: dict) -> dict:
    return {**(ch.get("newSpec") or {}), **(ch.get("proposedSetpoints") or {})}


def _merge(changes: list[dict], record: dict) -> tuple[dict, int]:
    """One value per field. The values that move the field off its record count;
    with none, the first value stands. Every moving value that differs from the
    first moving one is a conflict, unless the field is administrative."""
    asked: dict[str, list] = {}
    for ch in changes:
        for k, v in _fields(ch).items():
            asked.setdefault(k, []).append(v)
    out: dict[str, Any] = {}
    conflicts = 0
    for k, values in asked.items():
        moving = [v for v in values if not _on_record(v, record.get(k))]
        out[k] = (moving or values)[0]
        if k not in ADMINISTRATIVE:
            conflicts += sum(not same(out[k], v) for v in moving)
    return out, conflicts


def _run(check: str, change: dict, plant: list[dict], config: dict) -> Any | None:
    """The single-change verifier for one check, or None when it does not apply."""
    asset = next((e for e in plant if e["tag"] == change["assetTag"]), None)
    vector = {"plant": plant, "change": change, "config": config}
    try:
        if check in ("C2", "C5"):
            if asset is None or asset.get("kind") != "pump":
                return None
            if not any(k in (change.get("newSpec") or {}) for k in C2_TRIGGERS):
                return None
            return c2.verify(vector) if check == "C2" else c5.verify(vector)
        if check == "C3":
            if asset is None:
                return None
            return c3.verify(vector)
        return c6.verify(vector)
    except (c2.Rejected, c3.Rejected, c5.Rejected, c6.Rejected) as err:
        raise Rejected(str(err)) from err


def verify(vector: dict[str, Any]) -> JointResult:
    plant = vector["plant"]
    cand = vector["change"]
    config = vector["config"]
    path = path_of(cand["assetTag"], plant)

    seen, others = {cand["id"]}, []
    for ch in vector.get("openChanges", []):
        if ch["id"] in seen or ch["assetTag"] not in path:
            continue
        seen.add(ch["id"])
        others.append(ch)
    others.sort(key=lambda c: c["id"])
    contributing = tuple(c["id"] for c in others)
    if not others:
        return JointResult("PASS", path, contributing)

    everyone = sorted([cand, *others], key=lambda c: c["id"])
    assets: dict[str, list[dict]] = {}
    for ch in everyone:
        assets.setdefault(ch["assetTag"], []).append(ch)

    combined: dict[str, dict] = {}
    n_conflicts = 0
    for tag in sorted(assets):
        item = next((e for e in plant if e["tag"] == tag), {})
        record = {**(item.get("design") or {}), "reliefBasis": item.get("reliefBasis")}
        new, k = _merge(assets[tag], record)
        n_conflicts += k
        ch = {"id": " + ".join(c["id"] for c in assets[tag]), "assetTag": tag,
              "type": "temporary" if any(c["type"] == "temporary" for c in assets[tag]) else "permanent",
              "oldSpec": {}, "newSpec": new}
        combined[tag] = ch
    if n_conflicts:
        return JointResult("NEEDS_DATA", path, contributing, ("conflict",) * n_conflicts)

    runs: list[Run] = []
    for tag, ch in combined.items():
        laid = []
        for e in plant:
            other = combined.get(e["tag"])
            if other is None or e["tag"] == tag:
                laid.append(e)
                continue
            design = dict(e.get("design") or {})
            item = {**e, "design": design}
            for k, v in other["newSpec"].items():
                # J-1.2.0: numbers, a relief basis (or its removal), routing and true/false facts.
                if _quantity(v) or isinstance(v, bool):
                    design[k] = v
                elif k == "reliefBasis":
                    if v is None:
                        item.pop("reliefBasis", None)
                    elif isinstance(v, dict) and isinstance(v.get("psvTag"), str) and isinstance(v.get("scenariosCovered"), list):
                        item["reliefBasis"] = v
                    else:
                        raise Rejected(f"{e['tag']}: reliefBasis must be a relief valve tag and a list of scenarios")
                elif k == "downstream" and isinstance(v, list):
                    item["downstream"] = v
            laid.append(item)
        # J-1.3.0: a flow given by one change does not hold once another raises it.
        pump = next((e for e in plant if e["tag"] == tag), None)
        flow = ch["newSpec"].get(FLOW)
        if pump is not None and _quantity(flow) and any(
                FLOW not in _fields(c) and relief.raises_flow(c.get("newSpec") or {}, pump.get("design") or {}) for c in assets[tag]):
            ch = {**ch, "newSpec": {k: v for k, v in ch["newSpec"].items() if k != FLOW}}
            laid = [{**e, "design": {**(e.get("design") or {}), FLOW: flow}} if e["tag"] == tag else e for e in laid]
        for check in ("C2", "C3", "C5", "C6"):
            r = _run(check, ch, laid, config)
            if r is None:
                continue
            alone = {}
            for single in assets[tag]:
                a = _run(check, single, plant, config)
                if a is not None:
                    alone[single["id"]] = a.status
            runs.append(Run(tag, check, r.status, alone,
                            getattr(r, "shutoff_pressure_barg", None) if check == "C2" else None,
                            getattr(r, "shutoff_head_m", None) if check == "C2" else None))
    status = max((r.status for r in runs), key=SEVERITY.__getitem__, default="PASS")
    return JointResult(status, path, contributing, (), tuple(runs))
