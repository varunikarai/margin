"""benchmark/verifier.json must be what the Python verifiers give on benchmark/cases.json today."""

import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("verify_cases", ROOT / "benchmark" / "verify_cases.py")
verify_cases = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verify_cases)


def test_verifier_results_are_current():
    want = verify_cases.text(verify_cases.build())
    assert (ROOT / "benchmark" / "verifier.json").read_text() == want, "run: python benchmark/verify_cases.py"


def test_every_case_has_a_verifier_result():
    import json

    cases = json.loads((ROOT / "benchmark" / "cases.json").read_text())["cases"]
    got = json.loads((ROOT / "benchmark" / "verifier.json").read_text())["cases"]
    assert sorted(got) == sorted(c["id"] for c in cases)
