"""C4 differential test: the TypeScript engine and the Python verifier must
agree on thousands of random expiries and evaluation times.

Seeded, so a failure is reproducible. Needs Node 22.6+; skipped without it.
Compares the status, the approved end and the evaluation time the engine
read (to the millisecond, from its listed inputs), the whole-day output
(daysOverdue or daysLeft, C4-1.1.0), the "N days left / overdue" wording and
whether a warning note is given. Every case carries an
evaluation time: evaluate() falls back to the real clock without one, so C4's
own "no clock, NEEDS_DATA" rule is covered by the property tests instead.

Since C4-1.2.0 most cases also carry a site UTC offset (none, UTC, India,
Nepal, New York, the two extremes, or a random one), so a date-only end moves
with the site, and an evaluation time with no offset must give no verdict.
"""

from __future__ import annotations

import json
import random
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from c4 import DAY_MS, Rejected, end_of_expiry_ms, now_ms, verify
from test_c2_differential import NODE

N_CASES = 3000
SEED = 20261205
BRIDGE = Path(__file__).with_name("run_engine_full.mjs")
CONFIG = {"g": {"value": 9.81, "unit": "m/s2", "source": "USER"}, "estimateBand": 0.1}


def iso(ms: int, hours: int = 0) -> str:
    tz = timezone(timedelta(hours=hours))
    text = datetime.fromtimestamp(ms / 1000, tz=tz).isoformat(timespec="milliseconds")
    return text.replace("+00:00", "Z")


def make(i: int, expiry, now: str | None, ctype: str = "temporary", site: str | None = None) -> dict:
    change = {"id": f"CHG-{i}", "assetTag": "V-201", "type": ctype, "oldSpec": {}, "newSpec": {"bypass": "installed"}}
    if expiry is not None:
        change["expiry"] = expiry
    config = dict(CONFIG, **({"now": now} if now is not None else {}))
    if site is not None:
        config["siteUtcOffset"] = site
    return {
        "id": f"c4-rand-{i}", "checkId": "C4", "config": config, "change": change,
        "plant": [{"tag": "V-201", "kind": "vessel", "design": {}}],
    }


# Offsets from the approved end that sit on the rules' edges.
EDGES = [0, -1, 1, -DAY_MS, DAY_MS, -7 * DAY_MS, -7 * DAY_MS + 1, -7 * DAY_MS - 1, 3 * DAY_MS, -3 * DAY_MS]


def random_site(rng: random.Random) -> str | None:
    pick = rng.choice([None, None, "+00:00", "+05:30", "+05:45", "-05:00", "+14:00", "-12:00", "random"])
    if pick != "random":
        return pick
    minutes = rng.randint(-12 * 60, 14 * 60)
    return f"{'-' if minutes < 0 else '+'}{abs(minutes) // 60:02d}:{abs(minutes) % 60:02d}"


def random_case(rng: random.Random, i: int) -> dict:
    base = datetime(2026, 1, 1, tzinfo=timezone.utc) + timedelta(days=rng.randint(0, 900))
    site = random_site(rng)
    roll = rng.random()
    if roll < 0.5:
        expiry = base.date().isoformat()                       # date only
    elif roll < 0.6:
        expiry = iso(int(base.timestamp() * 1000) + rng.randint(0, DAY_MS - 1))[:-1]  # no offset
    elif roll < 0.8:
        expiry = iso(int(base.timestamp() * 1000) + rng.randint(0, DAY_MS - 1))
    else:
        expiry = iso(int(base.timestamp() * 1000) + rng.randint(0, DAY_MS - 1), rng.randint(-12, 14))
    end = end_of_expiry_ms(expiry, site)
    offset = rng.choice(EDGES) if rng.random() < 0.3 else rng.randint(-40 * DAY_MS, 40 * DAY_MS)
    now = iso(end + offset, rng.choice([0, 0, 5, -8]))
    if rng.random() < 0.03:
        return make(i, None, now, site=site)
    if rng.random() < 0.05:
        return make(i, expiry, now, "permanent", site=site)
    return make(i, expiry, now, site=site)


def engine(cases: list[dict]) -> dict:
    proc = subprocess.run(
        [NODE, "--experimental-strip-types", "--no-warnings", str(BRIDGE)],
        input=json.dumps(cases), capture_output=True, text=True, check=True,
    )
    return {r["id"]: r for r in json.loads(proc.stdout)}


def compare(cases: list[dict]) -> list:
    ts_all = engine(cases)
    bad = []
    for c in cases:
        ts = ts_all[c["id"]]
        assert "error" not in ts, f"{c['id']}: engine crashed: {ts['error']}"
        try:
            py = verify(c)
        except Rejected:
            if not ts.get("rejected"):
                bad.append((c["id"], "python rejected", ts.get("status"), c["change"].get("expiry")))
            continue
        if py is None or ts.get("missing"):
            if (py is None) != bool(ts.get("missing")):
                bad.append((c["id"], "applies", py, ts))
            continue
        if ts.get("rejected"):
            bad.append((c["id"], "engine rejected", py.status, ts.get("message")))
            continue
        if py.status != ts["status"]:
            bad.append((c["id"], "status", py.status, ts["status"], c["change"].get("expiry"), c["config"].get("now")))
            continue
        if py.days_left is None:
            continue
        read = ts.get("textInputs") or {}
        end_ref = (read.get("expiry") or {}).get("ref", "")
        got_end = end_of_expiry_ms(end_ref.removeprefix("read as ")) if end_ref.startswith("read as ") else None
        got_now = now_ms(read["now"]["value"]) if "now" in read else None
        want_end = end_of_expiry_ms(c["change"]["expiry"], c["config"].get("siteUtcOffset"))
        want_now = now_ms(c["config"]["now"])
        outputs = {k: v["value"] for k, v in (ts.get("outputs") or {}).items()}
        if (got_end, got_now) != (want_end, want_now):
            bad.append((c["id"], "inputs read", (want_end, want_now), read))
        elif outputs != py.outputs or any(v["unit"] != "d" for v in ts["outputs"].values()):
            bad.append((c["id"], "outputs", py.outputs, ts.get("outputs")))
        elif not any(py.phrase in line for line in ts["arithmetic"]):
            bad.append((c["id"], "phrase", py.phrase, ts["arithmetic"]))
        elif py.status == "PASS" and py.warns != bool(ts["notes"]):
            bad.append((c["id"], "warning note", py.warns, py.days_left, ts["notes"]))
    return bad


needs_node = pytest.mark.skipif(NODE is None, reason="needs Node 22.6+ on PATH")


@needs_node
def test_engine_and_verifier_agree_on_random_clocks():
    rng = random.Random(SEED)
    cases = [random_case(rng, i) for i in range(N_CASES)]
    statuses = {r.status for r in (verify(c) for c in cases) if r is not None}
    assert statuses == {"PASS", "BLOCK", "NEEDS_DATA"}
    bad = compare(cases)
    assert not bad, f"{len(bad)} of {len(cases)} cases disagree; first 3: {bad[:3]}"


@needs_node
def test_engine_and_verifier_both_reject_unreadable_expiries():
    cases = [make(i, e, "2026-12-05T00:00:00.000Z") for i, e in enumerate(["next week", "2026-13-01", "2026-12-10T25:00", "20261210"])]
    bad = compare(cases)
    assert not bad, f"{len(bad)} cases disagree: {bad}"


@needs_node
# Fixed in the engine 2026-12-05: it used to accept these through JavaScript's Date parser.
def test_engine_rejects_non_iso_dates():
    cases = [make(i, e, "2026-12-05T00:00:00.000Z") for i, e in enumerate(["12/10/2026", "10/12/2026", "Dec 10 2026", "2026/12/10"])]
    bad = compare(cases)
    assert not bad, f"{len(bad)} cases disagree: {bad}"


@needs_node
def test_engine_and_verifier_agree_on_site_offsets_they_cannot_read():
    sites = ["Asia/Kolkata", "IST", "+15:00", "-12:30", "+05:60", "5:30", "+0530", ""]
    cases = [make(i, "2026-12-10", "2026-12-05T00:00:00.000Z", site=s) for i, s in enumerate(sites)]
    assert {verify(c).status for c in cases} == {"NEEDS_DATA"}
    bad = compare(cases)
    assert not bad, f"{len(bad)} cases disagree: {bad}"


@needs_node
# C4-1.2.0: an evaluation time with no offset gives no verdict on either side.
# evaluate() refuses it as input; the check, called alone, is NEEDS_DATA.
def test_neither_side_gives_a_verdict_for_a_clock_with_no_offset():
    nows = ["2026-12-11T03:00", "2026-12-11T03:00:00", "2026-12-11 03:00:00.000", "2026-12-10T23:59:59.999"]
    cases = [make(i, "2026-12-10", n, site=s) for i, (n, s) in enumerate((n, s) for n in nows for s in (None, "+05:30"))]
    ts = engine(cases)
    for c in cases:
        assert ts[c["id"]].get("rejected"), f"{c['id']}: engine gave {ts[c['id']]}"
        assert verify(c).status == "NEEDS_DATA"
