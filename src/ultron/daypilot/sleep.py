"""Cross-midnight sleep opportunity calculations for DayPilot.

Pure domain module: zero database, framework, or LLM dependencies.
"""

from __future__ import annotations

from ultron.daypilot.models import SleepEvaluation

MIN_HEALTHY_SLEEP_MINUTES = 450  # 7h 30m


def parse_hhmm(hhmm: str) -> int:
    """Parse ``HH:MM`` into minutes since midnight (0..1439)."""
    parts = hhmm.strip().split(":")
    if len(parts) != 2 or not (parts[0].isdigit() and parts[1].isdigit()):
        raise ValueError(f"Invalid HH:MM time: {hhmm!r}")
    hh, mm = int(parts[0]), int(parts[1])
    if not (0 <= hh <= 23 and 0 <= mm <= 59):
        raise ValueError(f"Out-of-range HH:MM time: {hhmm!r}")
    return hh * 60 + mm


def format_minutes_hhmm(minutes: int) -> str:
    """Format minutes since midnight (0..1440) as ``HH:MM``."""
    clamped = max(0, min(1440, minutes))
    hh, mm = divmod(clamped, 60)
    return f"{hh:02d}:{mm:02d}"


def sleep_opportunity_minutes(bedtime_hhmm: str, wake_hhmm: str) -> int:
    """Compute sleep opportunity in minutes, handling cross-midnight spans.

    Example: ``22:30 -> 06:15`` returns ``465`` (7h 45m).
    """
    bed = parse_hhmm(bedtime_hhmm)
    wake = parse_hhmm(wake_hhmm)
    if wake <= bed:
        return (24 * 60 - bed) + wake
    return wake - bed


def evaluate_sleep(
    bedtime_hhmm: str,
    wake_hhmm: str,
    target_min: int = 465,
) -> SleepEvaluation:
    """Evaluate sleep opportunity with supportive, non-punitive feedback."""
    minutes = sleep_opportunity_minutes(bedtime_hhmm, wake_hhmm)
    hours, rem = divmod(minutes, 60)
    hours_label = f"{hours}h {rem:02d}m"
    gentle_flag = minutes < MIN_HEALTHY_SLEEP_MINUTES
    if gentle_flag:
        note = (
            f"Sleep window is {hours_label} (under 7h 30m). "
            "Consider Light Evening Mode to protect recovery tonight."
        )
    elif minutes >= target_min:
        note = f"Protected sleep window: {hours_label} (meets your target)."
    else:
        note = f"Healthy sleep window: {hours_label}."
    return SleepEvaluation(
        bedtime_hhmm=bedtime_hhmm,
        wake_hhmm=wake_hhmm,
        minutes=minutes,
        hours_label=hours_label,
        gentle_flag=gentle_flag,
        note=note,
    )


def is_in_quiet_hours(
    local_hhmm: str,
    quiet_start_hhmm: str = "22:00",
    quiet_end_hhmm: str = "06:15",
) -> bool:
    """Return True if ``local_hhmm`` falls within quiet hours (cross-midnight ok)."""
    now = parse_hhmm(local_hhmm)
    start = parse_hhmm(quiet_start_hhmm)
    end = parse_hhmm(quiet_end_hhmm)
    if start == end:
        return False
    if start > end:
        # Cross-midnight (e.g. 22:00 .. 06:15)
        return now >= start or now < end
    return start <= now < end
