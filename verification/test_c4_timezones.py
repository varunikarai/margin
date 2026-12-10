"""C4-1.2.0: the two wrong-PASS paths found in the 2026-12-06 review.

P1: an evaluation time with no offset names no instant. JavaScript reads it in
the server's time zone, this verifier read it as UTC, so the two could disagree
and a server in India passed a change that had ended. It is now NEEDS_DATA.

P2: a date-only expiry was the end of that day in UTC whatever the site. In
India a change "approved until 2026-12-10" passed until 05:29 IST on Dec 11.
The end is now local midnight at the site's UTC offset, and with no offset set
the earliest moment the date ends anywhere (UTC+14:00).
"""

import pytest

from c4 import Rejected, end_of_expiry_ms, verify


def case(expiry, now, site=None):
    config = {"now": now}
    if site is not None:
        config["siteUtcOffset"] = site
    change = {"id": "C", "assetTag": "V-201", "type": "temporary", "oldSpec": {}, "newSpec": {"bypass": "installed"}, "expiry": expiry}
    return {"plant": [{"tag": "V-201", "kind": "vessel", "design": {}}], "change": change, "config": config}


@pytest.mark.parametrize("now", ["2026-12-11T03:00", "2026-12-11T03:00:00", "2026-12-11 03:00:00.000"])
@pytest.mark.parametrize("site", [None, "+05:30", "+00:00"])
def test_p1_an_evaluation_time_with_no_offset_is_needs_data(now, site):
    assert verify(case("2026-12-10", now, site)).status == "NEEDS_DATA"


@pytest.mark.parametrize("now", ["Fri, 11 Dec 2026 03:00:00 GMT", "12/11/2026", "20261211T030000Z"])
def test_p1_an_evaluation_time_not_in_iso_8601_is_rejected(now):
    with pytest.raises(Rejected):
        verify(case("2026-12-10", now, "+00:00"))


def test_p2_india_site_blocks_at_local_midnight():
    assert verify(case("2026-12-10", "2026-12-10T18:30:00.000Z", "+05:30")).status == "BLOCK"
    before = verify(case("2026-12-10", "2026-12-10T18:29:59.998Z", "+05:30"))
    assert before.status == "PASS" and before.phrase == "0 days left"


def test_p2_no_site_offset_blocks_where_the_utc_reading_passed():
    # 04:30 IST on Dec 11: C4-1.0.0 said PASS, "0 days left".
    assert verify(case("2026-12-10", "2026-12-10T23:00:00.000Z")).status == "BLOCK"
    assert verify(case("2026-12-10", "2026-12-10T09:59:59.998Z")).status == "PASS"
    assert verify(case("2026-12-10", "2026-12-10T09:59:59.999Z")).status == "BLOCK"


def test_p2_a_site_west_of_utc_ends_later_than_utc():
    assert end_of_expiry_ms("2026-12-10", "-05:00") - end_of_expiry_ms("2026-12-10", "+00:00") == 5 * 3_600_000


def test_an_offset_less_expiry_time_is_read_at_the_site_offset():
    assert end_of_expiry_ms("2026-12-10T10:00", "+05:30") == end_of_expiry_ms("2026-12-10T04:30:00Z")
    assert end_of_expiry_ms("2026-12-10T10:00") == end_of_expiry_ms("2026-12-09T20:00:00Z")


def test_an_offset_in_the_expiry_wins_over_the_site_offset():
    assert end_of_expiry_ms("2026-12-10T08:00:00+05:30", "-05:00") == end_of_expiry_ms("2026-12-10T02:30:00Z")


@pytest.mark.parametrize("site", ["Asia/Kolkata", "IST", "+15:00", "-12:30", "+05:60", "5:30", "+0530", ""])
def test_a_site_offset_that_cannot_be_read_is_needs_data(site):
    assert verify(case("2026-12-10", "2026-12-05T00:00:00Z", site)).status == "NEEDS_DATA"
