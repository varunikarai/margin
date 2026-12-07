"""Independent verifier for check C4: the temporary-change clock.

Written from docs/ENGINEERING-BASIS.md (C4-1.0.0) and the shared vectors only,
without reading the TypeScript check.

A dead-man clock. A temporary change carries an approved end, and the check
compares it with the evaluation time:

    no expiry                         -> NEEDS_DATA
    now >= end                        -> BLOCK (overdue)
    end - now within the warning window -> PASS, with a note
    otherwise                         -> PASS

A date-only expiry ("2026-12-10") means the end of that day in the site's
time zone, default UTC; the vectors take the end as the last millisecond,
23:59:59.999, so "exactly at the end" is already overdue (c4-005) and one
millisecond before it is not (c4-006). The check reads no clock: without an
evaluation time it is NEEDS_DATA.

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

FORMULA_VERSION = "C4-1.1.0"
WARNING_DAYS = 7.0
DAY_MS = 86_400_000

_DATE_ONLY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_EXTENDED = re.compile(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$")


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


def end_of_expiry_ms(expiry: str) -> int:
    """The approved end as epoch milliseconds (date only: the day's last millisecond, UTC)."""
    text = expiry.strip()
    try:
        if _DATE_ONLY.match(text):
            day = datetime.strptime(text, "%Y-%m-%d").replace(tzinfo=timezone.utc)
            return _ms(day + timedelta(days=1)) - 1
        if not _EXTENDED.match(text):
            raise ValueError("not the extended ISO 8601 format")
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError as err:
        raise Rejected(f"expiry {expiry!r} is not an ISO 8601 date or time") from err
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)  # the site time zone, default UTC
    return _ms(dt)


def now_ms(now: str) -> int:
    try:
        dt = datetime.fromisoformat(now.strip().replace("Z", "+00:00"))
    except ValueError as err:
        raise Rejected(f"evaluation time {now!r} is not ISO 8601") from err
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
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
    now = (vector.get("config") or {}).get("now")
    if now is None:
        return C4Result(status="NEEDS_DATA")
    left_ms = end_of_expiry_ms(expiry) - now_ms(now)
    days = left_ms / DAY_MS
    if left_ms <= 0:
        return C4Result(status="BLOCK", days_left=days, phrase=phrase(days))
    return C4Result(status="PASS", days_left=days, phrase=phrase(days), warns=days <= WARNING_DAYS)
