"""Build demo-plant/plant.json: the fictional 50-item demo plant.

Run `python3 demo-plant/build_plant.py` after editing; plant.json is generated
from this file and should not be edited by hand.

The plant is invented for the demo, not taken from a real site. Its numbers
are chosen to be physically plausible: every pump's present shutoff pressure
sits below the design pressure of what it feeds (a register in service should
pass), water properties are IAPWS values at the stated temperature, and a few
values a real register often lacks are left out on purpose, so the engine meets
missing data as well as complete data.

Area 100 is the original slice (P-101, P-102, E-101, E-102, PSV-101); the six
seeded demo changes and their pinned verdicts depend on it, so it must not
change. PSV-102 was named by E-102's relief basis but missing; it is added.
"""

from __future__ import annotations

import json
from pathlib import Path

OUT = Path(__file__).with_name("plant.json")


def m(value, unit, source="DATASHEET", ref=None):
    out = {"value": value, "unit": unit, "source": source}
    if ref:
        out["ref"] = ref
    return out


def pump(tag, name, *, suction, density, head, impeller, impeller_max, speed, downstream, flow=None, head_ref=None):
    design = {
        "suctionPressureMax": m(suction, "barg", ref="upstream vessel PSV set + max liquid level"),
        "densityMax": m(density, "kg/m3", ref="process datasheet, minimum operating temperature"),
        "shutoffHead": m(head, "m", "VENDOR", head_ref or f"vendor curve, {impeller} mm impeller"),
        "impellerDiameter": m(impeller, "mm", "VENDOR"),
        "impellerDiameterMaxForCasing": m(impeller_max, "mm", "VENDOR"),
        "speed": m(speed, "rpm", "VENDOR"),
    }
    if flow is not None:
        design["flowAtRelievingPressure"] = m(flow, "m3/h", "VENDOR", "vendor curve at relieving pressure")
    return {"tag": tag, "kind": "pump", "name": name, "design": design, "downstream": downstream}


def item(tag, kind, name, design_pressure, *, psv=None, scenarios=(), op=None, pah=None, pahh=None, ref="nameplate"):
    design = {"designPressure": m(design_pressure, "barg", ref=ref)}
    if op is not None:
        design["operatingPressureMax"] = m(op, "barg", ref="operating envelope")
    if pah is not None:
        design["alarmHigh"] = m(pah, "barg", ref="alarm list")
    if pahh is not None:
        design["tripHighHigh"] = m(pahh, "barg", ref="SIS cause and effect")
    out = {"tag": tag, "kind": kind, "name": name, "design": design}
    if psv:
        out["reliefBasis"] = {"psvTag": psv, "scenariosCovered": list(scenarios)}
    return out


def psv(tag, set_barg, *, capacity=None, name=None):
    design = {"setPressure": m(set_barg, "barg", ref="PSV datasheet")}
    if capacity is not None:
        design["ratedCapacity"] = m(capacity, "m3/h", ref="PSV datasheet, certified capacity")
    out = {"tag": tag, "kind": "psv", "design": design}
    if name:
        out["name"] = name
    return out


def line(tag, name, design_pressure, *, blockable=None, p0=None, t0=None, t1=None, beta=None, kappa=None, bulk=None,
         psv_tag=None, scenarios=(), props_ref=None):
    design = {"designPressure": m(design_pressure, "barg", ref="piping class")}
    if blockable is not None:
        design["canBeBlockedIn"] = blockable
    if p0 is not None:
        design["blockedInPressure"] = m(p0, "barg", ref="pump discharge at closing in")
    if t0 is not None:
        design["blockedInTemperature"] = m(t0, "degC", ref="operating temperature")
    if t1 is not None:
        design["maxTemperature"] = m(t1, "degC", ref="solar gain / adjacent heat")
    if beta is not None:
        design["thermalExpansionCoeff"] = m(beta, "1/K", ref=props_ref)
    if kappa is not None:
        design["compressibility"] = m(kappa, "1/Pa", ref=props_ref)
    if bulk is not None:
        design["bulkModulus"] = m(bulk, "MPa", ref=props_ref)
    out = {"tag": tag, "kind": "line", "name": name, "design": design}
    if psv_tag:
        out["reliefBasis"] = {"psvTag": psv_tag, "scenariosCovered": list(scenarios)}
    return out


def transmitter(tag, name, lo, hi, unit):
    return {
        "tag": tag,
        "kind": "transmitter",
        "name": name,
        "design": {"rangeMin": m(lo, unit, ref="instrument datasheet"), "rangeMax": m(hi, unit, ref="instrument datasheet")},
    }


AREA_100 = [
    # Unchanged original slice (the demo changes are pinned against it).
    pump("P-101", "Feed pump P-101", suction=1.5, density=850, head=95.0, impeller=240, impeller_max=270, speed=2950,
         downstream=["E-101"]),
    {"tag": "E-101", "kind": "exchanger", "name": "Exchanger E-101",
     "design": {"designPressure": m(10.0, "barg", ref="nameplate")},
     "reliefBasis": {"psvTag": "PSV-101", "scenariosCovered": ["fire", "tube rupture"]}},
    {"tag": "PSV-101", "kind": "psv", "design": {"setPressure": m(10.0, "barg", ref="PSV datasheet")}},
    pump("P-102", "Feed pump P-102", suction=1.5, density=850, head=95.0, impeller=240, impeller_max=270, speed=2950,
         downstream=["E-102"]),
    {"tag": "E-102", "kind": "exchanger", "name": "Exchanger E-102",
     "design": {"designPressure": m(16.0, "barg", ref="nameplate")},
     "reliefBasis": {"psvTag": "PSV-102", "scenariosCovered": ["fire", "tube rupture"]}},
    psv("PSV-102", 16.0),
    line("L-101", "Cooling water supply to E-101", 10.0, blockable=False, p0=3.0, t0=25, t1=30, beta=3.03e-4,
         kappa=4.48e-10, props_ref="water at 30 °C (IAPWS-95)"),
    transmitter("PT-101", "P-101 discharge pressure", 0, 16, "barg"),
]

AREA_200 = [
    pump("P-201A", "Crude charge pump P-201A", suction=2.0, density=900, head=160.0, impeller=300, impeller_max=330,
         speed=2950, downstream=["E-201", "E-202"], flow=180),
    pump("P-201B", "Crude charge pump P-201B (spare)", suction=2.0, density=900, head=160.0, impeller=300,
         impeller_max=330, speed=2950, downstream=["E-201", "E-202"], flow=180),
    item("E-201", "exchanger", "Crude preheat exchanger E-201", 20.0, psv="PSV-202",
         scenarios=["fire", "blocked outlet: P-201A", "blocked outlet: P-201B"]),
    item("E-202", "exchanger", "Crude preheat exchanger E-202", 18.0, psv="PSV-203", scenarios=["fire", "tube rupture"]),
    psv("PSV-202", 20.0, capacity=200),
    psv("PSV-203", 18.0, capacity=40),
    item("V-201", "vessel", "Desalter V-201", 14.0, psv="PSV-201", scenarios=["fire"], op=10.0, pah=11.0, pahh=12.0),
    psv("PSV-201", 13.5),
    line("L-201", "Crude transfer E-201 to E-202", 20.0, blockable=False),
    transmitter("PT-201", "V-201 pressure", 0, 25, "barg"),
]

AREA_300 = [
    item("V-301", "vessel", "Overhead reflux drum V-301", 5.0, psv="PSV-301", scenarios=["fire", "cooling failure"],
         op=3.0, pah=3.5, pahh=4.0),
    psv("PSV-301", 5.0, capacity=30),
    pump("P-301A", "Reflux pump P-301A", suction=5.4, density=700, head=120.0, impeller=250, impeller_max=280,
         speed=2950, downstream=["E-302"], flow=60),
    pump("P-301B", "Reflux pump P-301B (spare)", suction=5.4, density=700, head=120.0, impeller=250, impeller_max=280,
         speed=2950, downstream=["E-302"], flow=60),
    item("E-301", "exchanger", "Overhead condenser E-301", 5.0, psv="PSV-301", scenarios=["fire"]),
    item("E-302", "exchanger", "Reflux trim cooler E-302", 16.0, psv="PSV-302", scenarios=["fire", "tube rupture"]),
    psv("PSV-302", 16.0, capacity=20),
    line("L-301", "Cooling water return from E-301", 10.0, blockable=True, p0=2.5, t0=35, t1=45, beta=4.22e-4,
         kappa=4.42e-10, psv_tag="TRV-301", scenarios=["thermal expansion"],
         props_ref="water: β at 45 °C, κ at its lowest in 35 to 45 °C (IAPWS-95)"),
    psv("TRV-301", 10.0, capacity=0.1, name="Thermal relief valve on L-301"),
    transmitter("PT-301", "V-301 pressure", 0, 6, "barg"),
]

AREA_400 = [
    pump("P-401", "Product rundown pump P-401", suction=0.5, density=780, head=70.0, impeller=200, impeller_max=230,
         speed=2950, downstream=["E-401", "V-401"], flow=45),
    item("E-401", "exchanger", "Product cooler E-401", 10.0, psv="PSV-401", scenarios=["fire", "tube rupture"]),
    psv("PSV-401", 10.0, capacity=15),
    # PAHH not on record, PSV-402 capacity not on record: gaps on purpose.
    item("V-401", "vessel", "Rundown drum V-401", 7.0, psv="PSV-402", scenarios=["fire", "blocked outlet: P-401"],
         op=2.0, pah=3.0),
    psv("PSV-402", 7.0),
    # Whether L-401 can be closed in is not on record: a gap on purpose.
    line("L-401", "Product rundown line to storage", 19.6, p0=5.0, t0=30, t1=45, beta=1.0e-3, bulk=1100,
         props_ref="product datasheet at 45 °C"),
    line("L-402", "E-401 bypass", 10.0, blockable=False),
    transmitter("TT-401", "Product rundown temperature", 0, 150, "degC"),
]

AREA_500 = [
    pump("P-501A", "Cooling water pump P-501A", suction=0.3, density=1000, head=45.0, impeller=350, impeller_max=400,
         speed=1475, downstream=["E-501"], flow=900),
    pump("P-501B", "Cooling water pump P-501B (spare)", suction=0.3, density=1000, head=45.0, impeller=350,
         impeller_max=400, speed=1475, downstream=["E-501"], flow=900),
    item("E-501", "exchanger", "Lube oil cooler E-501", 7.0, psv="PSV-501", scenarios=["fire", "tube rupture"]),
    psv("PSV-501", 7.0, capacity=5),
    item("V-501", "vessel", "Instrument air receiver V-501", 10.0, psv="PSV-502", scenarios=["fire", "regulator failure"],
         op=7.5, pah=8.0),
    psv("PSV-502", 9.0),
    line("L-501", "Cooling water header", 7.0, blockable=False),
    line("L-502", "Cooling water branch to E-501", 7.0, blockable=True, p0=4.0, t0=28, t1=40, beta=3.85e-4,
         kappa=4.42e-10, psv_tag="TRV-502", scenarios=["thermal expansion"],
         props_ref="water: β at 40 °C, κ at its lowest in 28 to 40 °C (IAPWS-95)"),
    psv("TRV-502", 7.0, capacity=0.1, name="Thermal relief valve on L-502"),
    transmitter("PT-501", "Cooling water header pressure", 0, 10, "barg"),
]

AREA_600 = [
    pump("P-601", "Caustic transfer pump P-601", suction=0.2, density=1530, head=40.0, impeller=160, impeller_max=180,
         speed=2950, downstream=["V-601"], flow=10),
    item("V-601", "vessel", "Caustic dosing drum V-601", 8.0, psv="PSV-601", scenarios=["fire", "blocked outlet: P-601"],
         op=4.0, pah=5.0, pahh=6.0),
    psv("PSV-601", 8.0, capacity=12),
    # Expansion coefficient of the caustic not on record: a gap on purpose.
    line("L-601", "Caustic dosing line", 10.0, blockable=False, p0=6.0, t0=25, t1=40, bulk=2900,
         props_ref="50% NaOH, supplier data"),
]

ITEMS = AREA_100 + AREA_200 + AREA_300 + AREA_400 + AREA_500 + AREA_600


def check(items):
    tags = [e["tag"] for e in items]
    assert len(tags) == len(set(tags)), "duplicate tag"
    known = set(tags)
    for e in items:
        for t in e.get("downstream", []):
            assert t in known, f"{e['tag']} feeds unknown {t}"
        rb = e.get("reliefBasis")
        if rb:
            assert rb["psvTag"] in known, f"{e['tag']} names unknown {rb['psvTag']}"


def main():
    check(ITEMS)
    OUT.write_text(json.dumps({"plant": "Demo Plant", "items": ITEMS}, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {OUT.name}: {len(ITEMS)} items")


if __name__ == "__main__":
    main()
