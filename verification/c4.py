"""Independent verifier for check C4: the temporary-change clock.

Written from docs/ENGINEERING-BASIS.md (C4-1.0.0) and the shared vectors only,
without reading the TypeScript check. The C4-1.2.0 time zone rules were added
in the same session as the engine change (see the basis), so they are not
independent until the other author signs them off.

A dead-man clock. A temporary change carries an approved end, and the check
compares it with the evaluation time:

    no expiry                         -> NEEDS_DATA
    now >= end                        -> BLOCK (overdue)
    end - now within the warning window -> PASS, with a note
    otherwise                         -> PASS

A date-only expiry ("2026-12-10") means the end of that day at the site's UTC
offset (config.siteUtcOffset, "+05:30" for India); the vectors take the end as
the last millisecond, 23:59:59.999 local, so "exactly at the end" is already
overdue (c4-005) and one millisecond before it is not (c4-006). With no site
offset the day ends at UTC+14:00, the earliest it ends anywhere (c4-009,
c4-010), so the clock is never late. An expiry time written with no offset is
read at the same offset. The check reads no clock: without an evaluation time
it is NEEDS_DATA, and so with one that carries no offset (c4-012), since that
names no instant. A site offset it cannot read is NEEDS_DATA (c4-013).

The day counts in the wording come from the vectors: "N days left" is the
whole days remaining (rounded down: 5.99 days is "5 days left"), and "N days
overdue" is the time past the end rounded up, at least 1 (exactly at the end
is "1 day overdue", 3.0 days past is "3 days overdue", 3.01 is "4"). The
vectors fit "rounded up" and "count the day the end fell in" alike; the
differential showed the engine rounds up, which reads naturally, so this does.

C4-1.1.0 (2026-12-05, review finding F4) changes only what the check
reports: its output is that same whole-day count, `daysOverdue` for a
BLOCK and `daysLeft` for a PASS, so the number shown under the results
always equals the number in the wording. Before, the output was the exact
fraction of days left, so a change 3 days and 1 ms past its end showed
"4 days overdue" beside "daysLeft -3". No status changes.

Where the basis is silent the choice is written here and the differential
test reports any disagreement: the warning window includes its edge (exactly
7 days left warns); an expiry that is not a readable date is rejected as
input rather than treated as missing; and "ISO 8601" means the extended
format with hyphens and colons (the RFC 3339 profile), so a basic-format
"20261210" is rejected too.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

FORMULA_VERSION = "C4-1.2.0"
WARNING_DAYS = 7.0
DAY_MS = 86_400_000

_DATE_ONLY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_EXTENDED = re.compile(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$")
_SITE = re.compile(r"^([+-])(\d{2}):(\d{2})$")
EARLIEST_OFFSET = "+14:00"  # Kiribati: where a date ends first


class Rejected(ValueError):
    """An expiry or evaluation time that is not a readable ISO 8601 time."""


@dataclass(frozen=True)
class C4Result:
    status: str  # PASS | BLOCK | NEEDS_DATA
    estimate: bool = False
    days_left: float | None = None
    phrase: str | None = None
    warns: bool = False

    @property
    def outputs(self) -> dict:
        """The whole-day count the wording gives, by name: daysOverdue (BLOCK) or daysLeft (PASS)."""
        if self.days_left is None:
            return {}
        return {("daysOverdue" if self.status == "BLOCK" else "daysLeft"): whole_days(self.days_left)}


def _ms(dt: datetime) -> int:
    return round(dt.timestamp() * 1000)


def site_minutes(site: str) -> int | None:
    """Minutes east of UTC for "+HH:MM" in [-12:00, +14:00]; None if unreadable.

    "-00:00" is refused: RFC 3339 writes "offset unknown" that way.
    """
    m = _SITE.match(site) if isinstance(site, str) else None
    if m is None or site == "-00:00":
        return None
    hours, minutes = int(m.group(2)), int(m.group(3))
    if minutes > 59:
        return None
    total = (hours * 60 + minutes) * (-1 if m.group(1) == "-" else 1)
    return total if -12 * 60 <= total <= 14 * 60 else None


def end_of_expiry_ms(expiry: str, site: str | None = None) -> int:
    """The approved end as epoch milliseconds.

    Date only: the last millisecond of that day at the site offset. A time with
    no offset: read at the site offset. No site offset: UTC+14:00.
    """
    minutes = site_minutes(EARLIEST_OFFSET if site is None else site)
    if minutes is None:
        raise Rejected(f"site UTC offset {site!r} is not +HH:MM in [-12:00, +14:00]")
    tz = timezone(timedelta(minutes=minutes))
    text = expiry.strip()
    try:
        if _DATE_ONLY.match(text):
            day = datetime.strptime(text, "%Y-%m-%d").replace(tzinfo=tz)
            return _ms(day + timedelta(days=1)) - 1
        if not _EXTENDED.match(text):
            raise ValueError("not the extended ISO 8601 format")
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError as err:
        raise Rejected(f"expiry {expiry!r} is not an ISO 8601 date or time") from err
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=tz)
    return _ms(dt)


def now_ms(now: str) -> int | None:
    """The evaluation time in epoch ms, or None when it carries no offset."""
    text = now.strip()
    try:
        if not _EXTENDED.match(text):
            raise ValueError("not the extended ISO 8601 format")
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError as err:
        raise Rejected(f"evaluation time {now!r} is not ISO 8601") from err
    if dt.tzinfo is None:
        return None  # names no instant; never guess a zone
    return _ms(dt)


def whole_days(days_left: float) -> int:
    """Days left rounded down while inside the period; days overdue rounded up, at least 1, once past it."""
    if days_left > 0:
        return math.floor(days_left)
    return max(1, math.ceil(-days_left))


def phrase(days_left: float) -> str:
    n = whole_days(days_left)
    return f"{n} day{'' if n == 1 else 's'} {'left' if days_left > 0 else 'overdue'}"


def applies(change: dict) -> bool:
    return change.get("type") == "temporary"


def verify(vector: dict) -> C4Result | None:
    """The C4 result, or None when the check does not apply (a permanent change)."""
    change = vector["change"]
    if not applies(change):
        return None
    expiry = change.get("expiry")
    if expiry is None or (isinstance(expiry, str) and not expiry.strip()):
        return C4Result(status="NEEDS_DATA")
    config = vector.get("config") or {}
    now = config.get("now")
    if now is None:
        return C4Result(status="NEEDS_DATA")
    site = config.get("siteUtcOffset")
    if site is not None and site_minutes(site) is None:
        return C4Result(status="NEEDS_DATA")
    now_at = now_ms(now)
    if now_at is None:
        return C4Result(status="NEEDS_DATA")
    left_ms = end_of_expiry_ms(expiry, site) - now_at
    days = left_ms / DAY_MS
    if left_ms <= 0:
        return C4Result(status="BLOCK", days_left=days, phrase=phrase(days))
    return C4Result(status="PASS", days_left=days, phrase=phrase(days), warns=days <= WARNING_DAYS)
