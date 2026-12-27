"""Pure timezone & default timetable helpers for DayPilot (zero DB deps)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from ultron.daypilot import DEFAULT_TZ

DEFAULT_WEEKDAY_TIMETABLE: list[dict[str, Any]] = [
    {
        "start_hhmm": "06:15",
        "end_hhmm": "06:40",
        "category": "anchor",
        "title": "Exercise (25m)",
        "protected": True,
    },
    {
        "start_hhmm": "06:40",
        "end_hhmm": "06:55",
        "category": "anchor",
        "title": "Meditation (15m)",
        "protected": True,
    },
    {
        "start_hhmm": "07:15",
        "end_hhmm": "08:30",
        "category": "youtube",
        "title": "Morning Creator Sprint (Optional)",
        "protected": False,
    },
    {
        "start_hhmm": "09:00",
        "end_hhmm": "13:00",
        "category": "office",
        "title": "Innodata — Remote Focus Block 1",
        "protected": True,
    },
    {
        "start_hhmm": "13:00",
        "end_hhmm": "14:00",
        "category": "anchor",
        "title": "Protected Lunch & Reset",
        "protected": True,
    },
    {
        "start_hhmm": "14:00",
        "end_hhmm": "18:00",
        "category": "office",
        "title": "Innodata — Remote Focus Block 2",
        "protected": True,
    },
    {
        "start_hhmm": "18:00",
        "end_hhmm": "18:45",
        "category": "anchor",
        "title": "Family Transition & Unwind",
        "protected": True,
    },
    {
        "start_hhmm": "18:45",
        "end_hhmm": "20:15",
        "category": "youtube",
        "title": "Evening Creator Block (Ceiling)",
        "protected": False,
    },
    {
        "start_hhmm": "20:15",
        "end_hhmm": "21:00",
        "category": "anchor",
        "title": "Protected Dinner",
        "protected": True,
    },
    {
        "start_hhmm": "21:00",
        "end_hhmm": "21:30",
        "category": "life",
        "title": "Evening Review & Wind-Down",
        "protected": False,
    },
]

DEFAULT_WEEKEND_TIMETABLE: list[dict[str, Any]] = [
    {
        "start_hhmm": "07:30",
        "end_hhmm": "08:15",
        "category": "anchor",
        "title": "Slow Morning & Movement",
        "protected": True,
    },
    {
        "start_hhmm": "10:00",
        "end_hhmm": "12:00",
        "category": "youtube",
        "title": "Weekend YouTube Creative Block",
        "protected": False,
    },
    {
        "start_hhmm": "13:00",
        "end_hhmm": "14:00",
        "category": "anchor",
        "title": "Lunch & Recharge",
        "protected": True,
    },
    {
        "start_hhmm": "15:00",
        "end_hhmm": "17:00",
        "category": "life",
        "title": "Family, Errands & Rest",
        "protected": False,
    },
    {
        "start_hhmm": "21:00",
        "end_hhmm": "21:30",
        "category": "life",
        "title": "Weekly Reset & Next-Week Prep",
        "protected": False,
    },
]


def resolve_tz(tz_name: str = DEFAULT_TZ) -> ZoneInfo | timezone:
    try:
        return ZoneInfo(tz_name)
    except Exception:
        return timezone(timedelta(hours=5, minutes=30))


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def local_today_str(
    tz_name: str = DEFAULT_TZ, *, now_utc: datetime | None = None
) -> str:
    dt = now_utc or datetime.now(timezone.utc)
    return dt.astimezone(resolve_tz(tz_name)).strftime("%Y-%m-%d")


def utc_iso_to_local_date(iso_str: str, tz_name: str = DEFAULT_TZ) -> str:
    dt = datetime.fromisoformat(iso_str)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(resolve_tz(tz_name)).strftime("%Y-%m-%d")
