"""Run the independent Python verifiers on every benchmark case.

    python benchmark/verify_cases.py          # rewrite benchmark/verifier.json
    python benchmark/verify_cases.py --check  # fail if it is stale

Each verifier in verification/ decides for itself whether it applies, except
C1 (runs when the asset is in the plant) and C2/C5 (run on a pump change that
sets a hydraulic field), which follow docs/ENGINEERING-BASIS.md. An input a
verifier rejects as impossible is NEEDS_DATA, as in the app; a verifier
that crashes is recorded as ERROR and counts as a disagreement. No verifier
applying is NEEDS_DATA, as in the engine. `npm run benchmark` reads the file
this writes and compares it with the engine; verification/
test_benchmark_verifiers.py keeps it current in CI.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "verification"))

import c1, c2, c3, c4, c5, c6  # noqa: E402

CASES = HERE / "cases.json"
OUT = HERE / "verifier.json"
SEVERITY = {"PASS": 0, "NEEDS_MOC": 1, "NEEDS_DATA": 2, "BLOCK": 3}
PUMP_FIELDS = ("impellerDiameter", "speed", "shutoffHead", "suctionPressureMax", "densityMax")
CONFIG = {"g": {"value": 9.81, "unit": "m/s2", "source": "CONSTANT"}, "estimateBand": 0.1}


def vector(case: dict) -> dict:
    return {"plant": case["plant"], "change": case["change"], "config": {**CONFIG, **case["config"]}}


def _run(module, v: dict, applies: bool = True) -> str | None:
    if not applies:
        return None
    try:
        r = module.verify(v)
    except module.Rejected:
        return "NEEDS_DATA"
    except Exception as err:  # a verifier crash is reported, never hidden
        return f"ERROR: {type(err).__name__}: {err}"
    return None if r is None else r.status


def verify_case(case: dict) -> dict:
    v = vector(case)
    change = case["change"]
    asset = next((e for e in case["plant"] if e["tag"] == change["assetTag"]), None)
    pump_change = asset is not None and asset.get("kind") == "pump" and any(k in change["newSpec"] for k in PUMP_FIELDS)
    checks = {
        "C1": _run(c1, v, asset is not None),
        "C2": _run(c2, v, pump_change),
        "C3": _run(c3, v),
        "C4": _run(c4, v),
        "C5": _run(c5, v, pump_change),
        "C6": _run(c6, v),
    }
    ran = {k: s for k, s in checks.items() if s is not None}
    if any(s.startswith("ERROR") for s in ran.values()):
        overall = "ERROR"
    else:
        overall = max(ran.values(), key=SEVERITY.__getitem__) if ran else "NEEDS_DATA"
    return {"checks": ran, "overall": overall}


def build() -> dict:
    cases = json.loads(CASES.read_text())["cases"]
    return {
        "about": "Python verifier statuses per benchmark case, written by benchmark/verify_cases.py. Do not edit by hand.",
        "cases": {c["id"]: verify_case(c) for c in cases},
    }


def text(data: dict) -> str:
    return json.dumps(data, indent=2, sort_keys=False) + "\n"


def main(argv: list[str]) -> int:
    want = text(build())
    if "--check" in argv:
        if not OUT.exists() or OUT.read_text() != want:
            print("benchmark/verifier.json is stale: run python benchmark/verify_cases.py", file=sys.stderr)
            return 1
        return 0
    OUT.write_text(want)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
