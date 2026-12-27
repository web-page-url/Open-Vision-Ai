"""Natural-language date & time parser for conversational DayPilot voice/chat (Plan 15).

Parses human date strings ("today", "tomorrow", "next Monday", "2026-12-28")
and time expressions ("6 PM", "6:30 pm", "18:30", "noon", "evening") into
validated ``YYYY-MM-DD`` dates and minute-of-day integers (``0..1440``).
"""

from __future__ import annotations

import re
from datetime import date, timedelta

from ultron.daypilot.schedule import local_today_str

_WEEKDAYS = {
    "monday": 0,
    "mon": 0,
    "tuesday": 1,
    "tue": 1,
    "tues": 1,
    "wednesday": 2,
    "wed": 2,
    "thursday": 3,
    "thu": 3,
    "thur": 3,
    "thurs": 3,
    "friday": 4,
    "fri": 4,
    "saturday": 5,
    "sat": 5,
    "sunday": 6,
    "sun": 6,
}

_NAMED_TIMES = {
    "midnight": 0,
    "early morning": 7 * 60,
    "morning": 9 * 60,
    "noon": 12 * 60,
    "midday": 12 * 60,
    "afternoon": 14 * 60,
    "evening": 18 * 60,
    "night": 20 * 60,
    "tonight": 20 * 60,
}

_TIME_RE = re.compile(
    r"^\s*(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?\s*$",
    re.I,
)


def parse_natural_date(raw: str | None, tz_name: str = "Asia/Kolkata") -> str:
    """Resolve a human date reference into ``YYYY-MM-DD``."""
    today = date.fromisoformat(local_today_str(tz_name))
    text = (raw or "").strip().lower()
    if not text or text in ("today", "tonight", "now"):
        return today.isoformat()
    if text == "tomorrow":
        return (today + timedelta(days=1)).isoformat()
    if text == "yesterday":
        return (today - timedelta(days=1)).isoformat()

    # Exact ISO date
    if re.match(r"^\d{4}-\d{2}-\d{2}$", text):
        return date.fromisoformat(text).isoformat()

    # "in N days"
    m_in = re.match(r"^in\s+(\d{1,2})\s+days?$", text)
    if m_in:
        return (today + timedelta(days=int(m_in.group(1)))).isoformat()

    # "[this|next] <weekday>"
    cleaned = re.sub(r"^(?:this|next|on)\s+", "", text).strip()
    if cleaned in _WEEKDAYS:
        target_wd = _WEEKDAYS[cleaned]
        delta = (target_wd - today.weekday()) % 7
        if delta == 0 and text.startswith("next "):
            delta = 7
        return (today + timedelta(days=delta)).isoformat()

    raise ValueError(f"Could not parse date: {raw!r}")


def parse_natural_time(raw: str | int | None) -> int:
    """Parse a human time string (e.g. '6 PM', '18:30', 'noon') into minutes 0..1439."""
    if isinstance(raw, int):
        if 0 <= raw <= 1439:
            return raw
        raise ValueError(f"Minute value out of range: {raw}")
    text = (raw or "").strip().lower()
    if not text:
        raise ValueError("Time is empty")
    if text in _NAMED_TIMES:
        return _NAMED_TIMES[text]

    m = _TIME_RE.match(text)
    if not m:
        raise ValueError(f"Could not parse time: {raw!r}")
    hour = int(m.group(1))
    minute = int(m.group(2) or 0)
    meridiem = (m.group(3) or "").replace(".", "").lower()

    if minute < 0 or minute > 59:
        raise ValueError(f"Invalid minute in time: {raw!r}")
    if meridiem:
        if hour < 1 or hour > 12:
            raise ValueError(f"Invalid 12-hour value: {raw!r}")
        if meridiem == "am":
            hour = 0 if hour == 12 else hour
        else:
            hour = 12 if hour == 12 else hour + 12
    else:
        if hour < 0 or hour > 23:
            raise ValueError(f"Invalid 24-hour value: {raw!r}")
    return hour * 60 + minute


def parse_natural_time_range(
    start_time: str | int,
    *,
    end_time: str | int | None = None,
    duration_min: int | None = None,
) -> tuple[int, int]:
    """Return validated ``(start_min, end_min)`` within ``[0, 1440]``."""
    start_min = parse_natural_time(start_time)
    if end_time is not None and str(end_time).strip() != "":
        end_min = parse_natural_time(end_time)
        start_has_meridiem = isinstance(start_time, str) and bool(
            re.search(r"[ap]\.?m\.?$", start_time.strip(), re.I)
        )
        end_is_pm = isinstance(end_time, str) and bool(
            re.search(r"p\.?m\.?$", end_time.strip(), re.I)
        )
        if (
            not start_has_meridiem
            and end_is_pm
            and start_min < 12 * 60
            and start_min + 12 * 60 < end_min
        ):
            start_min += 12 * 60
        if end_min <= start_min:
            raise ValueError(
                f"End time ({end_time!r}) must be after start time ({start_time!r})."
            )
        return start_min, min(1440, end_min)

    dur = max(10, min(480, int(duration_min or 60)))
    end_min = min(1440, start_min + dur)
    if end_min <= start_min:
        raise ValueError("Time block extends past midnight.")
    return start_min, end_min
