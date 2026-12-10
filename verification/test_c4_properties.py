"""C4 properties on random times (Hypothesis), straight from the basis rules."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from hypothesis import given, strategies as st

from c4 import DAY_MS, end_of_expiry_ms, phrase, verify

DAYS = st.dates(min_value=datetime(2020, 1, 1).date(), max_value=datetime(2035, 12, 31).date())
OFFSET_MS = st.integers(min_value=-60 * DAY_MS, max_value=60 * DAY_MS)


def case(expiry, now, ctype="temporary", site=None):
    change = {"id": "C", "assetTag": "V-1", "type": ctype, "oldSpec": {}, "newSpec": {"bypass": "installed"}}
    if expiry is not None:
        change["expiry"] = expiry
    config = {} if now is None else {"now": now}
    if site is not None:
        config["siteUtcOffset"] = site
    return {"plant": [{"tag": "V-1", "kind": "vessel", "design": {}}], "change": change, "config": config}


def iso(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


@given(day=DAYS, offset=OFFSET_MS)
def test_overdue_exactly_when_now_reaches_the_end(day, offset):
    end = end_of_expiry_ms(day.isoformat())
    r = verify(case(day.isoformat(), iso(end + offset)))
    assert r.status == ("BLOCK" if offset >= 0 else "PASS")


@given(day=DAYS)
def test_a_date_only_expiry_ends_at_the_last_millisecond_of_that_day(day):
    end = end_of_expiry_ms(day.isoformat(), "+00:00")
    start_next = int(datetime(day.year, day.month, day.day, tzinfo=timezone.utc).timestamp() * 1000) + DAY_MS
    assert end == start_next - 1


SITE_MINUTES = st.integers(min_value=-12 * 60, max_value=14 * 60)


def offset_text(minutes: int) -> str:
    sign = "-" if minutes < 0 else "+"
    return f"{sign}{abs(minutes) // 60:02d}:{abs(minutes) % 60:02d}"


@given(day=DAYS, minutes=SITE_MINUTES)
def test_a_date_only_expiry_ends_at_local_midnight_at_the_site(day, minutes):
    tz = timezone(timedelta(minutes=minutes))
    next_midnight = datetime(day.year, day.month, day.day, tzinfo=tz) + timedelta(days=1)
    assert end_of_expiry_ms(day.isoformat(), offset_text(minutes)) == int(next_midnight.timestamp() * 1000) - 1


@given(day=DAYS, minutes=SITE_MINUTES)
def test_with_no_site_offset_the_end_is_never_later_than_at_any_site(day, minutes):
    assert end_of_expiry_ms(day.isoformat()) <= end_of_expiry_ms(day.isoformat(), offset_text(minutes))
    assert end_of_expiry_ms(day.isoformat()) == end_of_expiry_ms(day.isoformat(), "+14:00")


@given(day=DAYS, hours=st.integers(0, 23), minutes=SITE_MINUTES)
def test_an_evaluation_time_with_no_offset_is_needs_data(day, hours, minutes):
    now = datetime(day.year, day.month, day.day, hours).isoformat()
    r = verify(case(day.isoformat(), now, site=offset_text(minutes)))
    assert r.status == "NEEDS_DATA"


@given(day=DAYS, offset=OFFSET_MS)
def test_the_clock_reads_only_the_given_time(day, offset):
    end = end_of_expiry_ms(day.isoformat())
    a = verify(case(day.isoformat(), iso(end + offset)))
    b = verify(case(day.isoformat(), iso(end + offset)))
    assert a == b


@given(day=DAYS)
def test_no_evaluation_time_is_needs_data(day):
    assert verify(case(day.isoformat(), None)).status == "NEEDS_DATA"


@given(now=st.integers(min_value=0, max_value=2_000_000_000_000))
def test_no_expiry_is_needs_data(now):
    assert verify(case(None, iso(now))).status == "NEEDS_DATA"


@given(day=DAYS, offset=OFFSET_MS)
def test_a_permanent_change_is_not_checked(day, offset):
    assert verify(case(day.isoformat(), iso(end_of_expiry_ms(day.isoformat()) + offset), ctype="permanent")) is None


@given(days=st.floats(0.001, 60))
def test_days_left_round_down(days):
    n = int(days)
    assert phrase(days) == f"{n} day{'' if n == 1 else 's'} left"


@given(days=st.floats(0, 60))
def test_overdue_rounds_up_and_is_at_least_one_day(days):
    import math
    n = max(1, math.ceil(days))
    assert phrase(-days) == f"{n} day{'' if n == 1 else 's'} overdue"


@given(day=DAYS, hours=st.integers(-14, 14))
def test_an_offset_time_means_the_same_instant(day, hours):
    tz = timezone(timedelta(hours=hours))
    local = datetime(day.year, day.month, day.day, 12, 0, tzinfo=tz)
    assert end_of_expiry_ms(local.isoformat()) == int(local.timestamp() * 1000)
